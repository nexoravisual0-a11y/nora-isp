import crypto from "crypto";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { getGroqClient } from "@/lib/groq";
import { sendEmail } from "@/lib/email-service";
import { dispatchOutboundMessage } from "@/core/services/inbox-service";
import {
  acquireSyncLock,
  getMaxAutoRepliesPerDay,
  getPersistentSyncState,
  hasAdminWhatsAppBeenSent,
  hasMessageBeenReplied,
  incrementAutoRepliesToday,
  isMessageAlreadyProcessed,
  isWithinBusinessHours,
  markAdminLimitAlertSentToday,
  markTriageAdminWhatsAppStatus,
  markTriageReplied,
  releaseSyncLock,
  upsertPaymentReceipt,
  upsertTriageRecord,
  type AdminWhatsAppMirrorScope,
  type BounceReason,
  type EmailTriageRecord,
  type TriageFlowType,
} from "@/lib/email-payments-store";

export const ADMIN_WHATSAPP_NUMBER = "+54 9 11 6689-6008";

export const MAX_EMAILS_PER_RUN = 10;
export const MAX_SMTP_SENDS_PER_RUN = 10;
export const LOOKBACK_DAYS = 3;
export const SYNC_LOCK_TTL_SECONDS = 120;
export const DEFENSIVE_TIMEOUT_MS = 8_000;

export const GMAIL_LABELS = {
  comprobante_pago: "CARALE/Pagos-Pendientes",
  rebote_saldo_deudor: "CARALE/No-Entregados",
  respuesta_sin_comprobante: "CARALE/Sin-Comprobante",
  otro: "CARALE/Consultas",
} as const;

export interface EmailSyncResult {
  ok: boolean;
  partial?: boolean;
  message?: string;
  locked?: boolean;
  paused?: boolean;
  processed: number;
  skipped: number;
  duplicates: number;
  remaining: number;
  hasMore: boolean;
  lookback_days: number;
  unread_only: boolean;
  sync_window_from: string;
  older_unread_outside_window?: number;
  auto_reply_enabled: boolean;
  move_classified_in_gmail: boolean;
  notify_per_interaction: boolean;
  admin_wa_mirror_enabled: boolean;
  admin_wa_mirror_scope: AdminWhatsAppMirrorScope;
  admin_wa_sent: number;
  admin_wa_failed: number;
  moved_in_gmail: number;
  auto_replies_sent: number;
  auto_replies_today: number;
  max_auto_replies_per_day: number;
  flows: {
    rebote_saldo_deudor: number;
    respuesta_sin_comprobante: number;
    comprobante_pago: number;
    otro: number;
    errors: number;
  };
  error?: string;
}

const RECEIPT_EXT_REGEX = /\.(pdf|jpe?g|png|webp|heic)$/i;
const BOUNCE_FROM_REGEX = /(mailer-daemon|postmaster|mail delivery subsystem|bounce|noreply.*googlemail)/i;
const NO_AUTO_REPLY_FROM_REGEX =
  /(mailer-daemon|postmaster|no-?reply|do-?not-?reply|bounce|sac\.carale@gmail\.com)/i;
const BOUNCE_SUBJECT_REGEX =
  /(delivery status notification|undelivered|undeliverable|returned mail|failure notice|bandeja llena|mailbox full|no se pudo enviar|message blocked)/i;
const DEBT_NOTICE_REGEX = /(aviso\s*saldo\s*deudor|saldo\s*deudor|deuda|factura|vencimiento)/i;
const PAYMENT_KEYWORD_REGEX =
  /(comprobante|transferencia|pago|pagu[eé]|abon[eé]|mercado\s*pago|cbu|alias|dep[oó]sito|recibo)/i;
const URGENCY_KEYWORD_REGEX = /(corte|sin\s*servicio|urgente|baja|reclamo)/i;

function getImapCredentials() {
  const user = (process.env.GMAIL_USER || "sac.carale@gmail.com").trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || "").replace(/\s+/g, "").trim();
  if (!user || !pass || pass.includes("PEGAR_AQUI")) {
    throw new Error("Falta configurar GMAIL_USER o GMAIL_APP_PASSWORD en el entorno del servidor.");
  }
  return { user, pass };
}

function buildGmailThreadUrl(messageId: string, subject: string): string {
  const cleanId = messageId.replace(/^<|>$/g, "");
  const query = cleanId ? `rfc822msgid:${cleanId}` : subject;
  return `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(query)}`;
}

function extractAmountHintCheap(text: string): string | null {
  const match = text.match(/(?:ARS|\$)\s?(\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?)/i);
  return match ? match[0].trim() : null;
}

export function resolveAdminMirrorStatusLabel(params: {
  didReply: boolean;
  flowType: TriageFlowType;
  isUrgent: boolean;
  isDerived: boolean;
}): "rebote / no entregado" | "urgente" | "sin comprobante" | "derivado" | "respondido" {
  if (params.flowType === "rebote_saldo_deudor") return "rebote / no entregado";
  if (params.isUrgent) return "urgente";
  if (params.flowType === "respuesta_sin_comprobante") return "sin comprobante";
  if (params.isDerived) return "derivado";
  return "respondido";
}

export function shouldMirrorEmailToAdminWhatsApp(params: {
  enabled: boolean;
  scope: AdminWhatsAppMirrorScope;
  didReply: boolean;
  flowType: TriageFlowType;
  isUrgent: boolean;
  isDerived: boolean;
}): boolean {
  if (!params.enabled) return false;
  const isImportantOrDerived =
    params.isUrgent ||
    params.flowType === "respuesta_sin_comprobante" ||
    params.isDerived;
  if (params.scope === "important_only") {
    return isImportantOrDerived;
  }
  return params.didReply || isImportantOrDerived;
}

export function buildAdminWhatsAppMirrorMessage(params: {
  fromEmail: string;
  subject: string;
  statusLabel: string;
  shortSummary: string;
  replySent: string | null;
  bouncedRecipient?: string | null;
  bounceReason?: string | null;
}): string {
  const summaryClean = params.shortSummary.replace(/\s+/g, " ").trim().slice(0, 240);
  const lines = [
    params.statusLabel === "rebote / no entregado"
      ? "⚠️ Correo rebotado — Caralita"
      : "📩 Registro de correo — Caralita",
    `• Remitente: ${params.fromEmail}`,
    `• Asunto: ${params.subject.slice(0, 140)}`,
    `• Estado: ${params.statusLabel}`,
  ];

  if (params.bouncedRecipient) {
    lines.push(`• Destinatario afectado: ${params.bouncedRecipient}`);
  }
  if (params.bounceReason) {
    lines.push(`• Motivo: ${params.bounceReason.replace(/_/g, " ")}`);
  }

  lines.push(`• Acción sugerida: ${summaryClean}`);

  if (params.replySent) {
    lines.push(
      `• Respuesta enviada: ${params.replySent.replace(/\s+/g, " ").trim().slice(0, 320)}`
    );
  } else if (params.statusLabel !== "rebote / no entregado") {
    lines.push("• Respuesta enviada: Sin respuesta automática enviada (derivado a Administración).");
  }

  return lines.join("\n");
}

export async function mirrorTriageRecordToAdminWhatsApp(
  record: EmailTriageRecord
): Promise<{
  ok: boolean;
  delivered: boolean;
  alreadySent: boolean;
  admin_wa_status: "sent" | "failed";
  admin_wa_error: string | null;
}> {
  const alreadyMirrored = await hasAdminWhatsAppBeenSent(record.message_id);
  if (alreadyMirrored) {
    return {
      ok: true,
      delivered: true,
      alreadySent: true,
      admin_wa_status: "sent",
      admin_wa_error: null,
    };
  }

  const isDerived =
    record.status.startsWith("Pendiente Administración") ||
    record.flow_type === "rebote_saldo_deudor";
  const didReply = Boolean(record.replied_at);
  const statusLabel = resolveAdminMirrorStatusLabel({
    didReply,
    flowType: record.flow_type,
    isUrgent: false,
    isDerived,
  });
  const mirrorText = buildAdminWhatsAppMirrorMessage({
    fromEmail: record.from_email,
    subject: record.subject,
    statusLabel,
    shortSummary: record.proposed_action,
    replySent: didReply ? record.proposed_reply : null,
    bouncedRecipient: record.bounced_recipient,
    bounceReason: record.bounce_reason,
  });
  const adminTarget = process.env.ADMIN_WHATSAPP_NUMBER?.trim() || ADMIN_WHATSAPP_NUMBER;

  try {
    const waRes = await dispatchOutboundMessage({
      to: adminTarget,
      text: mirrorText,
      session: "public",
    });
    if (waRes.delivered && waRes.transport !== "simulated") {
      await markTriageAdminWhatsAppStatus(record.message_id, "sent", null);
      return {
        ok: true,
        delivered: true,
        alreadySent: false,
        admin_wa_status: "sent",
        admin_wa_error: null,
      };
    }

    const cleanErr = sanitizeWhatsAppBridgeError(waRes.error);
    console.warn("[EMAIL-TRIAGE MANUAL ADMIN WA MIRROR FAILED]:", {
      messageId: record.message_id,
      transport: waRes.transport,
      error: waRes.error,
    });
    await markTriageAdminWhatsAppStatus(record.message_id, "failed", cleanErr);
    return {
      ok: false,
      delivered: false,
      alreadySent: false,
      admin_wa_status: "failed",
      admin_wa_error: cleanErr,
    };
  } catch (waErr) {
    const cleanErr = sanitizeWhatsAppBridgeError(
      waErr instanceof Error ? waErr.message : null
    );
    console.warn("[EMAIL-TRIAGE MANUAL ADMIN WA MIRROR ERROR]:", {
      messageId: record.message_id,
      error: waErr,
    });
    await markTriageAdminWhatsAppStatus(record.message_id, "failed", cleanErr).catch(() => {});
    return {
      ok: false,
      delivered: false,
      alreadySent: false,
      admin_wa_status: "failed",
      admin_wa_error: cleanErr,
    };
  }
}

export function sanitizeWhatsAppBridgeError(rawError?: string | null): string {
  const text = (rawError || "").toLowerCase();
  if (
    !text ||
    text.includes("simulado") ||
    text.includes("edge_bridge") ||
    text.includes("whatsapp_access_token") ||
    text.includes("not connected") ||
    text.includes("no conectad") ||
    text.includes("session") ||
    text.includes("qr")
  ) {
    return "Sin sesión activa de WhatsApp para enviar el aviso.";
  }
  if (text.includes("abort") || text.includes("timeout") || text.includes("econnrefused") || text.includes("fetch")) {
    return "No se pudo conectar con WhatsApp en este momento (reintento pendiente).";
  }
  return "No se pudo entregar el aviso por WhatsApp (revisar conexión de WhatsApp).";
}

/**
 * Extrae el destinatario afectado y el motivo del rebote desde el cuerpo/cabeceras de Mailer-Daemon.
 */
function parseBounceDetails(subject: string, body: string): {
  bounced_recipient: string | null;
  bounce_reason: BounceReason;
} {
  const text = `${subject}\n${body}`;

  // Extraer destinatario afectado (ignorando sac.carale@gmail.com y mailer-daemon)
  const recipientPatterns = [
    /Final-Recipient:\s*rfc822;\s*([^\s<>]+@[^\s<>]+)/i,
    /Original-Recipient:\s*rfc822;\s*([^\s<>]+@[^\s<>]+)/i,
    /(?:delivered to|enviado a|entregar a|address not found|no se encontr[oó])\s*[:\s]*<?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})>?/i,
    /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g,
  ];

  let bouncedRecipient: string | null = null;
  for (const pat of recipientPatterns) {
    if (pat.global) {
      const matches = text.match(pat) || [];
      const found = matches.find(
        (m) =>
          !m.toLowerCase().includes("sac.carale@gmail.com") &&
          !m.toLowerCase().includes("mailer-daemon") &&
          !m.toLowerCase().includes("postmaster")
      );
      if (found) {
        bouncedRecipient = found.toLowerCase();
        break;
      }
    } else {
      const m = text.match(pat);
      if (m?.[1] && !m[1].toLowerCase().includes("sac.carale@gmail.com")) {
        bouncedRecipient = m[1].toLowerCase();
        break;
      }
    }
  }

  let bounceReason: BounceReason = "otro";
  if (/(quota|mailbox full|over quota|bandeja llena|sin espacio|storage|552\s+5\.2\.2)/i.test(text)) {
    bounceReason = "buzon_lleno";
  } else if (
    /(address not found|user unknown|no such user|does not exist|invalid recipient|550\s+5\.1\.1|direcci[oó]n no encontrada|no existe)/i.test(
      text
    )
  ) {
    bounceReason = "direccion_invalida";
  } else if (/(blocked|rejected|spam|policy|550|554|421|timed out|rechaz)/i.test(text)) {
    bounceReason = "rechazo_servidor";
  }

  return { bounced_recipient: bouncedRecipient, bounce_reason: bounceReason };
}

async function extractAmountWithGroq(subject: string, body: string): Promise<string | null> {
  if (!process.env.GROQ_API_KEY) return extractAmountHintCheap(`${subject}\n${body}`);
  try {
    const groq = getGroqClient();
    const completion = await groq.chat.completions.create({
      model: "llama-3.1-8b-instant",
      temperature: 0,
      max_tokens: 40,
      messages: [
        {
          role: "system",
          content:
            "Extraé únicamente el monto abonado si aparece en el texto (ej: '$ 28.500'). Si no hay monto claro, respondé exactamente 'NONE'.",
        },
        {
          role: "user",
          content: `Asunto: ${subject}\nTexto: ${body.slice(0, 1200)}`,
        },
      ],
    });
    const out = completion.choices?.[0]?.message?.content?.trim() || "";
    if (!out || out.toUpperCase() === "NONE") return null;
    return out.slice(0, 40);
  } catch {
    return extractAmountHintCheap(`${subject}\n${body}`);
  }
}

async function ensureGmailMailboxes(client: ImapFlow): Promise<void> {
  for (const label of Object.values(GMAIL_LABELS)) {
    try {
      await client.mailboxCreate(label);
    } catch {
      // Ya existe la etiqueta/carpeta en Gmail
    }
  }
}

export async function runGuardedEmailSync(options?: {
  maxEmails?: number;
  days?: number;
}): Promise<EmailSyncResult> {
  const maxEmails = Math.min(Math.max(options?.maxEmails ?? MAX_EMAILS_PER_RUN, 1), MAX_EMAILS_PER_RUN);
  // Ventana máxima estricta de 3 días (cubre fines de semana/feriados) y solo UNSEEN para no pisar historial
  const windowDays = Math.min(Math.max(options?.days ?? LOOKBACK_DAYS, 1), LOOKBACK_DAYS);
  const sinceDate = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const syncWindowFrom = sinceDate.toISOString();

  const state = await getPersistentSyncState();
  const moveInGmail = state.move_classified_in_gmail;
  const maxAutoRepliesPerDay = state.max_auto_replies_per_day || getMaxAutoRepliesPerDay();
  const businessHours = isWithinBusinessHours(
    state.business_hour_start,
    state.business_hour_end,
    state.business_timezone
  );
  const canSendInCurrentHour = !state.business_hours_only || businessHours.within;
  let autoRepliesToday = state.auto_replies_sent_today;
  let autoRepliesSentInRun = 0;

  if (!state.email_sync_enabled) {
    return {
      ok: true,
      paused: true,
      processed: 0,
      skipped: 0,
      duplicates: 0,
      remaining: 0,
      hasMore: false,
      lookback_days: windowDays,
      unread_only: true,
      sync_window_from: syncWindowFrom,
      auto_reply_enabled: state.auto_reply_enabled,
      move_classified_in_gmail: moveInGmail,
      notify_per_interaction: state.notify_per_interaction,
      admin_wa_mirror_enabled: state.admin_wa_mirror_enabled,
      admin_wa_mirror_scope: state.admin_wa_mirror_scope,
      admin_wa_sent: 0,
      admin_wa_failed: 0,
      moved_in_gmail: 0,
      auto_replies_sent: 0,
      auto_replies_today: autoRepliesToday,
      max_auto_replies_per_day: maxAutoRepliesPerDay,
      flows: {
        rebote_saldo_deudor: 0,
        respuesta_sin_comprobante: 0,
        comprobante_pago: 0,
        otro: 0,
        errors: 0,
      },
    };
  }

  const acquired = await acquireSyncLock(SYNC_LOCK_TTL_SECONDS);

  if (!acquired) {
    return {
      ok: true,
      locked: true,
      processed: 0,
      skipped: 0,
      duplicates: 0,
      remaining: 0,
      hasMore: false,
      lookback_days: windowDays,
      unread_only: true,
      sync_window_from: syncWindowFrom,
      auto_reply_enabled: state.auto_reply_enabled,
      move_classified_in_gmail: moveInGmail,
      notify_per_interaction: state.notify_per_interaction,
      admin_wa_mirror_enabled: state.admin_wa_mirror_enabled,
      admin_wa_mirror_scope: state.admin_wa_mirror_scope,
      admin_wa_sent: 0,
      admin_wa_failed: 0,
      moved_in_gmail: 0,
      auto_replies_sent: 0,
      auto_replies_today: autoRepliesToday,
      max_auto_replies_per_day: maxAutoRepliesPerDay,
      flows: {
        rebote_saldo_deudor: 0,
        respuesta_sin_comprobante: 0,
        comprobante_pago: 0,
        otro: 0,
        errors: 0,
      },
    };
  }

  const flows = {
    rebote_saldo_deudor: 0,
    respuesta_sin_comprobante: 0,
    comprobante_pago: 0,
    otro: 0,
    errors: 0,
  };

  let processed = 0;
  let skipped = 0;
  let duplicates = 0;
  let remaining = 0;
  let movedInGmail = 0;
  let adminWaSent = 0;
  let adminWaFailed = 0;
  let highestUid = state.last_uid;
  let lastMessageId: string | null = state.last_message_id;

  const { user, pass } = getImapCredentials();
  const client = new ImapFlow({
    host: "imap.gmail.com",
    port: 993,
    secure: true,
    auth: { user, pass },
    logger: false,
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 7_000,
  });

  const runStartedAt = Date.now();
  let connected = false;
  let timedOut = false;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

  const closeImapCleanly = async () => {
    if (!connected) return;
    connected = false;
    try {
      await Promise.race([
        client.logout(),
        new Promise<void>((resolve) => setTimeout(resolve, 1_000)),
      ]);
    } catch {
      // Fallback a cierre inmediato
    }
    try {
      client.close();
    } catch {
      // Ignorar si ya estaba cerrado
    }
  };

  const timeoutPromise = new Promise<"timeout">((resolve) => {
    timeoutHandle = setTimeout(() => {
      timedOut = true;
      try {
        client.close();
      } catch {
        // Ignorar
      }
      resolve("timeout");
    }, DEFENSIVE_TIMEOUT_MS);
  });

  const executeImapSync = async (): Promise<"completed"> => {
    await client.connect();
    connected = true;
    if (timedOut) return "completed";

    if (moveInGmail) {
      await ensureGmailMailboxes(client);
    }
    if (timedOut) return "completed";

    // Política estricta: consultar ÚNICAMENTE INBOX (nunca [Gmail]/Todos ni carpetas históricas)
    const lock = await client.getMailboxLock("INBOX");

    try {
      // Filtro directo en IMAP/Gmail: solo UNSEEN + SINCE (últimos 3 días exactos).
      // Prohibido descargar UIDs o cabeceras anteriores al corte.
      const searchResult = await client.search({ seen: false, since: sinceDate }, { uid: true });
      const allWindowUids = Array.isArray(searchResult) ? searchResult.sort((a, b) => a - b) : [];

      const batchUids: number[] = [];
      for (let i = 0; i < allWindowUids.length; i++) {
        if (batchUids.length < maxEmails) {
          batchUids.push(allWindowUids[i]);
        } else {
          remaining++;
        }
      }

      if (batchUids.length > 0 && !timedOut) {
        const uidSet = batchUids.join(",");
        for await (const msg of client.fetch(
          uidSet,
          { uid: true, envelope: true, source: true },
          { uid: true }
        )) {
          if (timedOut || Date.now() - runStartedAt >= DEFENSIVE_TIMEOUT_MS - 500) {
            timedOut = true;
            remaining++;
            break;
          }
          const fallbackMsgId = `uid-${msg.uid}@sac.carale.local`;
          const rawMsgId = msg.envelope?.messageId || fallbackMsgId;

          try {
            const already = await isMessageAlreadyProcessed(rawMsgId);
            if (already) {
              skipped++;
              if (msg.uid > highestUid) highestUid = msg.uid;
              continue;
            }

            if (!msg.source) {
              skipped++;
              continue;
            }

            const parsed = await simpleParser(msg.source);
            const messageId = parsed.messageId || rawMsgId;
            const subject = (parsed.subject || msg.envelope?.subject || "(Sin asunto)").trim();
            const fromEmail =
              parsed.from?.value?.[0]?.address ||
              msg.envelope?.from?.[0]?.address ||
              "desconocido@sin-remitente";
            const receivedAt = new Date(parsed.date || msg.envelope?.date || Date.now()).toISOString();
            const textBody = (parsed.text || "").trim();
            const combinedText = `${subject}\n${textBody}`;

            const validAttachments = (parsed.attachments || []).filter((att) => {
              const name = att.filename || "";
              const ct = (att.contentType || "").toLowerCase();
              return (
                RECEIPT_EXT_REGEX.test(name) ||
                ct.includes("pdf") ||
                ct.startsWith("image/")
              );
            });

            // PRE-FILTRO BARATO ANTES DE IA
            const isBounce =
              BOUNCE_FROM_REGEX.test(fromEmail) ||
              BOUNCE_SUBJECT_REGEX.test(subject) ||
              (BOUNCE_SUBJECT_REGEX.test(textBody.slice(0, 600)) && DEBT_NOTICE_REGEX.test(combinedText));

            const hasReceiptAttachment = validAttachments.length > 0;
            const mentionsPaymentOrDebt =
              PAYMENT_KEYWORD_REGEX.test(combinedText) || DEBT_NOTICE_REGEX.test(combinedText);

            let flowType: TriageFlowType = "otro";
            let proposedAction = "Sin acción automática (correo informativo / consulta general).";
            let proposedReply: string | null = null;
            let bouncedRecipient: string | null = null;
            let bounceReason: BounceReason | null = null;

            if (isBounce) {
              // FLUJO 1: Rebote / No entregado
              flowType = "rebote_saldo_deudor";
              const parsedBounce = parseBounceDetails(subject, textBody);
              bouncedRecipient = parsedBounce.bounced_recipient;
              bounceReason = parsedBounce.bounce_reason;
              proposedAction = `Rebote (${bounceReason})${bouncedRecipient ? ` para ${bouncedRecipient}` : ""}: corregir correo en ISPCube y contactar por WhatsApp.`;
              flows.rebote_saldo_deudor++;
            } else if (hasReceiptAttachment && mentionsPaymentOrDebt) {
              // FLUJO 3: Comprobante de pago adjunto -> Repositorio "Pagos recibidos" (+48h) y queda EN INBOX
              flowType = "comprobante_pago";
              const hash = crypto.createHash("sha256");
              for (const att of validAttachments) {
                hash.update(att.content);
              }
              const attachmentHash = hash.digest("hex");
              const attachmentNames = validAttachments.map(
                (a, idx) => a.filename || `comprobante-${idx + 1}`
              );
              const amountHint =
                extractAmountHintCheap(combinedText) ||
                (await extractAmountWithGroq(subject, textBody));

              const paymentRes = await upsertPaymentReceipt({
                message_id: messageId,
                attachment_hash: attachmentHash,
                from_email: fromEmail,
                subject,
                received_at: receivedAt,
                amount_hint: amountHint,
                attachment_names: attachmentNames,
                gmail_thread_url: buildGmailThreadUrl(messageId, subject),
                notes: "Ingresado automáticamente en modo seguro (permanece en INBOX hasta imputación humana).",
              });

              if (paymentRes.duplicate) {
                duplicates++;
                proposedAction = `Posible comprobante duplicado (#${paymentRes.record.id}). Revisar antes de imputar.`;
              } else {
                proposedAction = `Comprobante registrado en Pagos recibidos (#${paymentRes.record.id}, compromiso 48hs). Queda en INBOX para José.`;
              }
              flows.comprobante_pago++;
            } else if (DEBT_NOTICE_REGEX.test(combinedText) && !hasReceiptAttachment) {
              // FLUJO 2: Respuesta a "Aviso saldo deudor" sin comprobante adjunto
              flowType = "respuesta_sin_comprobante";
              proposedAction =
                "Respuesta sin comprobante adjunto. Informar que sin comprobante (PDF/imagen) no se puede imputar el pago ni rehabilitar, y derivar a Administración (+54 9 11 6689-6008).";
              proposedReply = `Hola, gracias por comunicarte con CARALE Comunicaciones.\n\nRecibimos tu correo, pero no encontramos un comprobante de pago adjunto (PDF o imagen). Hasta tanto no recibamos el comprobante, no podemos imputar el pago ni realizar el alta o la rehabilitación del servicio.\n\nPor favor, envianos el comprobante respondiendo a este correo o por WhatsApp a Administración (+54 9 11 6689-6008), indicando tu número de cliente (si lo tenés disponible) y un teléfono de contacto.\n\nSaludos,\nCaralita — CARALE Comunicaciones`;
              flows.respuesta_sin_comprobante++;
            } else {
              flows.otro++;
            }

            const isUrgentMessage = !isBounce && !hasReceiptAttachment && URGENCY_KEYWORD_REGEX.test(combinedText);
            if (isUrgentMessage && !proposedReply) {
              proposedAction =
                "Mensaje de máxima urgencia (corte/sin servicio/baja/reclamo). Priorizar atención y derivar a Administración / Guardia NOC.";
              proposedReply = `Hola, gracias por comunicarte con CARALE Comunicaciones.\n\nRecibimos tu mensaje con prioridad y ya lo derivamos a nuestro equipo de Administración / Soporte para atenderlo a la brevedad. Si necesitás asistencia inmediata, podés escribirnos por WhatsApp al +54 9 11 6689-6008 indicando tu nombre y número de cliente.\n\nSaludos,\nCaralita — CARALE Comunicaciones`;
            }

            const targetLabel = GMAIL_LABELS[flowType];
            const isEligibleForAutoReply =
              flowType === "respuesta_sin_comprobante" || isUrgentMessage;
            const limitReached = autoRepliesToday >= maxAutoRepliesPerDay;

            let triageStatus = "pendiente";
            if (state.auto_reply_enabled && isEligibleForAutoReply) {
              if (!canSendInCurrentHour) {
                triageStatus = "Pendiente Administración (fuera de horario)";
              } else if (limitReached) {
                triageStatus = "Pendiente Administración (tope diario)";
                await markAdminLimitAlertSentToday().catch(() => {});
              }
            }

            // Guardar en Postgres antes de cualquier etiquetado/movimiento en Gmail
            await upsertTriageRecord({
              uid: msg.uid,
              message_id: messageId,
              from_email: fromEmail,
              subject,
              received_at: receivedAt,
              flow_type: flowType,
              proposed_action: proposedAction,
              proposed_reply: proposedReply,
              bounced_recipient: bouncedRecipient,
              bounce_reason: bounceReason,
              gmail_label: targetLabel,
              status: triageStatus,
            });

            // Auto-respuesta acotada SOLO dentro de horario laboral (10-18 hs AR), ventana 3 días,
            // tope diario y máximo 10 envíos SMTP por corrida del cron
            let didSendAutoReply = false;
            const isWithinWindow =
              Date.now() - new Date(receivedAt).getTime() <= windowDays * 24 * 60 * 60 * 1000;
            if (
              state.auto_reply_enabled &&
              canSendInCurrentHour &&
              isWithinWindow &&
              isEligibleForAutoReply &&
              proposedReply &&
              !NO_AUTO_REPLY_FROM_REGEX.test(fromEmail) &&
              fromEmail.includes("@") &&
              autoRepliesToday < maxAutoRepliesPerDay &&
              autoRepliesSentInRun < MAX_SMTP_SENDS_PER_RUN
            ) {
              const alreadyReplied = await hasMessageBeenReplied(messageId);
              if (!alreadyReplied) {
                try {
                  const replySubject = subject.toLowerCase().startsWith("re:")
                    ? subject
                    : `Re: ${subject}`;
                  await sendEmail({
                    to: fromEmail,
                    subject: replySubject,
                    text: proposedReply,
                    inReplyTo: messageId,
                    references: messageId,
                  });
                  await markTriageReplied(messageId);
                  didSendAutoReply = true;
                  autoRepliesToday = await incrementAutoRepliesToday();
                  autoRepliesSentInRun++;
                  if (autoRepliesToday >= maxAutoRepliesPerDay) {
                    await markAdminLimitAlertSentToday().catch(() => {});
                  }
                } catch {
                  // Si falla SMTP, no frena el lote ni marca replied_at
                }
              }
            }

            // Reenvío/registro opcional al WhatsApp de Administración (+54 9 11 6689-6008)
            // Idempotente por message_id y aislado: nunca rompe el email-sync si WhatsApp falla.
            const isDerivedToAdmin =
              triageStatus.startsWith("Pendiente Administración") ||
              flowType === "rebote_saldo_deudor";
            if (
              shouldMirrorEmailToAdminWhatsApp({
                enabled: state.admin_wa_mirror_enabled,
                scope: state.admin_wa_mirror_scope,
                didReply: didSendAutoReply,
                flowType,
                isUrgent: isUrgentMessage,
                isDerived: isDerivedToAdmin,
              })
            ) {
              try {
                const alreadyMirrored = await hasAdminWhatsAppBeenSent(messageId);
                if (!alreadyMirrored) {
                  const statusLabel = resolveAdminMirrorStatusLabel({
                    didReply: didSendAutoReply,
                    flowType,
                    isUrgent: isUrgentMessage,
                    isDerived: isDerivedToAdmin,
                  });
                  const mirrorText = buildAdminWhatsAppMirrorMessage({
                    fromEmail,
                    subject,
                    statusLabel,
                    shortSummary: proposedAction,
                    replySent: didSendAutoReply ? proposedReply : null,
                    bouncedRecipient,
                    bounceReason,
                  });
                  const adminTarget =
                    process.env.ADMIN_WHATSAPP_NUMBER?.trim() || ADMIN_WHATSAPP_NUMBER;
                  const waRes = await dispatchOutboundMessage({
                    to: adminTarget,
                    text: mirrorText,
                    session: "public",
                  });
                  if (waRes.delivered && waRes.transport !== "simulated") {
                    await markTriageAdminWhatsAppStatus(messageId, "sent", null);
                    adminWaSent++;
                  } else {
                    const cleanErr = sanitizeWhatsAppBridgeError(waRes.error);
                    console.warn("[EMAIL-SYNC ADMIN WA MIRROR FAILED]:", {
                      messageId,
                      transport: waRes.transport,
                      error: waRes.error,
                    });
                    await markTriageAdminWhatsAppStatus(messageId, "failed", cleanErr);
                    adminWaFailed++;
                  }
                }
              } catch (waErr) {
                const cleanErr = sanitizeWhatsAppBridgeError(
                  waErr instanceof Error ? waErr.message : null
                );
                console.warn("[EMAIL-SYNC ADMIN WA MIRROR ERROR]:", {
                  messageId,
                  error: waErr,
                });
                await markTriageAdminWhatsAppStatus(messageId, "failed", cleanErr).catch(() => {});
                adminWaFailed++;
              }
            }

            // Etiquetado / movimiento en Gmail SOLO si MOVE_CLASSIFIED_IN_GMAIL está habilitado (false por defecto)
            if (moveInGmail) {
              try {
                if (flowType === "comprobante_pago") {
                  // Comprobante: etiquetar en CARALE/Pagos-Pendientes y DEJAR EN INBOX
                  await client.messageCopy(String(msg.uid), targetLabel, { uid: true });
                } else {
                  // Rebotes, sin comprobante y consultas: mover fuera de INBOX sin borrar
                  await client.messageMove(String(msg.uid), targetLabel, { uid: true });
                }
                movedInGmail++;
              } catch {
                // Si falla el etiquetado IMAP, no frena el lote ni borra el registro en Postgres
              }
            }

            processed++;
            if (msg.uid > highestUid) highestUid = msg.uid;
            lastMessageId = messageId;
          } catch (itemErr) {
            flows.errors++;
            await upsertTriageRecord({
              uid: msg.uid,
              message_id: rawMsgId,
              from_email: msg.envelope?.from?.[0]?.address || "error",
              subject: msg.envelope?.subject || "(Error al procesar)",
              received_at: new Date().toISOString(),
              flow_type: "otro",
              proposed_action: "Error al procesar correo; reintento automático (máx. 3).",
              status: "error",
              last_error: itemErr instanceof Error ? itemErr.message : "Error desconocido",
              incrementRetry: true,
            });
          }
        }
      }
    } finally {
      try {
        lock.release();
      } catch {
        // Ignorar si la conexión ya se cerró por timeout
      }
    }
    return "completed";
  };

  try {
    const raceOutcome = await Promise.race([
      executeImapSync().catch((err) => {
        if (timedOut) return "timeout" as const;
        throw err;
      }),
      timeoutPromise,
    ]);

    if (timeoutHandle) clearTimeout(timeoutHandle);

    const isPartial = timedOut || raceOutcome === "timeout";
    await closeImapCleanly();

    const summary = {
      partial: isPartial,
      processed,
      skipped,
      duplicates,
      remaining,
      hasMore: remaining > 0 || isPartial,
      lookback_days: windowDays,
      unread_only: true,
      sync_window_from: syncWindowFrom,
      move_classified_in_gmail: moveInGmail,
      notify_per_interaction: state.notify_per_interaction,
      admin_wa_mirror_enabled: state.admin_wa_mirror_enabled,
      admin_wa_mirror_scope: state.admin_wa_mirror_scope,
      admin_wa_sent: adminWaSent,
      admin_wa_failed: adminWaFailed,
      moved_in_gmail: movedInGmail,
      auto_replies_sent: autoRepliesSentInRun,
      auto_replies_today: autoRepliesToday,
      max_auto_replies_per_day: maxAutoRepliesPerDay,
      flows,
    };

    await releaseSyncLock({
      last_uid: highestUid,
      last_message_id: lastMessageId,
      sync_window_from: syncWindowFrom,
      summary,
    });

    return {
      ok: true,
      partial: isPartial || undefined,
      message: isPartial
        ? `Sincronización detenida preventivamente a los 8s (${processed} procesados). Reintentá en unos segundos para continuar.`
        : undefined,
      locked: false,
      processed,
      skipped,
      duplicates,
      remaining,
      hasMore: remaining > 0 || isPartial,
      lookback_days: windowDays,
      unread_only: true,
      sync_window_from: syncWindowFrom,
      auto_reply_enabled: state.auto_reply_enabled,
      move_classified_in_gmail: moveInGmail,
      notify_per_interaction: state.notify_per_interaction,
      admin_wa_mirror_enabled: state.admin_wa_mirror_enabled,
      admin_wa_mirror_scope: state.admin_wa_mirror_scope,
      admin_wa_sent: adminWaSent,
      admin_wa_failed: adminWaFailed,
      moved_in_gmail: movedInGmail,
      auto_replies_sent: autoRepliesSentInRun,
      auto_replies_today: autoRepliesToday,
      max_auto_replies_per_day: maxAutoRepliesPerDay,
      flows,
    };
  } catch (err) {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    await closeImapCleanly();
    await releaseSyncLock().catch(() => {});
    return {
      ok: false,
      locked: false,
      processed,
      skipped,
      duplicates,
      remaining,
      hasMore: remaining > 0,
      lookback_days: windowDays,
      unread_only: true,
      sync_window_from: syncWindowFrom,
      auto_reply_enabled: state.auto_reply_enabled,
      move_classified_in_gmail: moveInGmail,
      notify_per_interaction: state.notify_per_interaction,
      admin_wa_mirror_enabled: state.admin_wa_mirror_enabled,
      admin_wa_mirror_scope: state.admin_wa_mirror_scope,
      admin_wa_sent: adminWaSent,
      admin_wa_failed: adminWaFailed,
      moved_in_gmail: movedInGmail,
      auto_replies_sent: autoRepliesSentInRun,
      auto_replies_today: autoRepliesToday,
      max_auto_replies_per_day: maxAutoRepliesPerDay,
      flows,
      error: err instanceof Error ? err.message : "Error durante la sincronización IMAP.",
    };
  }
}
