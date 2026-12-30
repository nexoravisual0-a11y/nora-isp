import { sql, isDemoMode } from "@/lib/db";
import { getCubeAdapter } from "@/edge-bridge/cube-adapter";
import { routeAgentRequest } from "@/core/orchestrator/router";
import type { AgentChannel, CoreMessage } from "@/core/types";

export type ThreadStatus = "bot_active" | "requires_human" | "in_human_call" | "resolved";
export type WhatsAppSessionType = "public" | "tech";

/** Estados donde el bot debe abstenerse de responder para no pisar a un operador humano */
const HUMAN_OWNED_STATUSES = new Set<ThreadStatus>(["requires_human", "in_human_call", "resolved"]);

export const NOC_TIMEZONE = (process.env.WA_TIMEZONE || "America/Argentina/Buenos_Aires").trim();

/** Kill switch duro de respuestas automáticas de Caralita (default false) */
export function isWhatsAppAutoReplyEnabled(): boolean {
  return /^(1|true|yes|on)$/i.test((process.env.WA_AUTO_REPLY_ENABLED ?? "false").trim());
}

function normalizeIsoTimestamp(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed);
  const candidate = hasTz ? trimmed : `${trimmed.replace(" ", "T")}Z`;
  const parsed = new Date(candidate);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function normalizeReplyForDedup(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isFallbackOrIntermittencyText(text: string): boolean {
  return /(intermitencia|no pude procesar|no puedo completar|intenta(?:r)? nuevamente|derivamos|requiere asesor|en este momento no puedo|guardia t[eé]cnica|equipo de guardia)/i.test(
    text
  );
}

function isGreetingText(text: string): boolean {
  const normalized = normalizeReplyForDedup(text);
  return (
    /^(hola|buen(?:os|as)?\s+(?:dias?|tardes?|noches?)|bienvenid[oa])\b/.test(normalized) ||
    /(soy caralita|te habla caralita|asistente (?:virtual|inteligente) de carale)/.test(normalized)
  );
}

function isRepetitiveBotReply(candidate: string, history: CoreMessage[]): string | null {
  const lastAssistant = [...history].reverse().find((m) => m.role === "assistant")?.content?.trim();
  if (!lastAssistant) return null;
  if (normalizeReplyForDedup(candidate) === normalizeReplyForDedup(lastAssistant)) {
    return "mismo mensaje que el último turno";
  }
  if (isFallbackOrIntermittencyText(candidate) && isFallbackOrIntermittencyText(lastAssistant)) {
    return "repite fallback/intermitencia del último turno";
  }
  if (isGreetingText(candidate) && isGreetingText(lastAssistant)) {
    return "repite saludo del último turno";
  }
  return null;
}

export interface WhatsAppThreadRecord {
  id: number;
  phone_number: string;
  customer_name: string | null;
  dni_cuit: string | null;
  session: WhatsAppSessionType;
  status: ThreadStatus;
  assigned_operator: string | null;
  unread_count: number;
  last_message_preview: string | null;
  last_activity: string;
  created_at?: string;
}

export interface WhatsAppMessageRecord {
  id: number;
  thread_id: number;
  sender_type: "customer" | "bot" | "operator";
  content: string;
  media_url: string | null;
  external_message_id: string | null;
  created_at: string;
}

export interface OutboundDispatchParams {
  to: string;
  text: string;
  /** Canal lógico para doble QR en Edge Bridge ("public" = Caralita Público, "tech" = Nora Técnicos) */
  session?: WhatsAppSessionType;
  phoneNumberId?: string;
  mediaUrl?: string | null;
  threadId?: number;
}

export interface OutboundDispatchResult {
  delivered: boolean;
  transport: "edge-bridge-qr" | "meta-cloud-api" | "simulated";
  session: WhatsAppSessionType;
  externalMessageId?: string | null;
  error?: string;
}

export interface InboundWhatsAppInput {
  from: string;
  text: string;
  channel?: "whatsapp-public" | "whatsapp-tech";
  customerName?: string | null;
  externalMessageId?: string | null;
  mediaUrl?: string | null;
  imageBase64?: string | null;
  phoneNumberId?: string;
  techId?: string;
  timestamp?: string | null;
  /** Si es true, solo persiste el evento/mensaje en el NOC sin disparar respuesta automática */
  recordOnly?: boolean;
}

export interface InboundWhatsAppResult {
  threadId: number | null;
  session: WhatsAppSessionType;
  threadStatus: ThreadStatus;
  botSuppressed: boolean;
  suppressionReason?: string;
  replyText?: string;
  escalatedToHuman?: boolean;
  outbound?: OutboundDispatchResult;
}

let sessionColumnReadyPromise: Promise<boolean> | null = null;

/**
 * Migración segura e idempotente (una sola vez por proceso):
 * garantiza que `whatsapp_threads` cuente con la columna `session VARCHAR(20) DEFAULT 'public'`.
 */
export function ensureThreadSessionColumn(): Promise<boolean> {
  if (isDemoMode) return Promise.resolve(true);
  if (!sessionColumnReadyPromise) {
    sessionColumnReadyPromise = (async () => {
      try {
        await sql`
          ALTER TABLE whatsapp_threads
          ADD COLUMN IF NOT EXISTS session VARCHAR(20) DEFAULT 'public';
        `;
        return true;
      } catch (err) {
        console.warn("[INBOX] No se pudo verificar/agregar columna 'session' en whatsapp_threads:", err);
        return false;
      }
    })();
  }
  return sessionColumnReadyPromise;
}

function normalizePhone(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return raw.trim();
  return `+${digits}`;
}

function normalizeSession(raw?: string | null): WhatsAppSessionType {
  return raw === "tech" ? "tech" : "public";
}

/**
 * Despachador saliente desacoplado de WhatsApp.
 * Soporta:
 * 1) Edge Bridge QR doble sesión (`public` / `tech`) vía `EDGE_BRIDGE_WA_URL`
 * 2) Meta WhatsApp Cloud API (Graph API v18.0) vía `WHATSAPP_ACCESS_TOKEN`
 * 3) Modo simulado controlado (sin romper el flujo ni dejar fallos silenciosos)
 */
export async function dispatchOutboundMessage(
  params: OutboundDispatchParams
): Promise<OutboundDispatchResult> {
  const session: WhatsAppSessionType = normalizeSession(params.session);
  const preferredTransport = (process.env.WHATSAPP_TRANSPORT || "auto").toLowerCase();
  const rawBridgeUrl = (
    process.env.EDGE_BRIDGE_WA_URL ||
    process.env.WHATSAPP_BRIDGE_URL ||
    ""
  ).trim();
  const isProd = process.env.NODE_ENV === "production";
  const isLocalBridge = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(
    rawBridgeUrl
  );
  const bridgeUrl = rawBridgeUrl && !(isProd && isLocalBridge) ? rawBridgeUrl : "";
  const bridgeSecret = process.env.EDGE_BRIDGE_SECRET?.trim();
  const metaToken = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const metaPhoneId = params.phoneNumberId || process.env.WHATSAPP_PHONE_NUMBER_ID || "me";
  const cleanRecipient = params.to.replace(/^\+/, "");

  // 1. Transporte Edge Bridge QR (doble canal WhatsApp QR)
  if ((preferredTransport === "edge-bridge-qr" || preferredTransport === "auto") && bridgeUrl) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${bridgeUrl.replace(/\/+$/, "")}/api/whatsapp/send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(bridgeSecret ? { "x-bridge-secret": bridgeSecret } : {}),
        },
        body: JSON.stringify({
          to: cleanRecipient,
          text: params.text,
          session,
          mediaUrl: params.mediaUrl || undefined,
          threadId: params.threadId,
          skipNocSync: true,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error("[INBOX OUTBOUND EDGE-BRIDGE ERROR]:", data);
        return {
          delivered: false,
          transport: "edge-bridge-qr",
          session,
          error: data?.error || `HTTP ${res.status}`,
        };
      }

      return {
        delivered: true,
        transport: "edge-bridge-qr",
        session,
        externalMessageId: data?.messageId || data?.id || null,
      };
    } catch (err) {
      clearTimeout(timeoutId);
      console.error("[INBOX OUTBOUND EDGE-BRIDGE NETWORK ERROR]:", err);
      return {
        delivered: false,
        transport: "edge-bridge-qr",
        session,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // 2. Transporte Meta Cloud API (Graph API v18.0)
  if ((preferredTransport === "meta" || preferredTransport === "auto") && metaToken) {
    const url = `https://graph.facebook.com/v18.0/${metaPhoneId}/messages`;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${metaToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: cleanRecipient,
          type: "text",
          text: { preview_url: false, body: params.text },
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        console.error("[INBOX OUTBOUND META API ERROR]:", data);
        return {
          delivered: false,
          transport: "meta-cloud-api",
          session,
          error: data?.error?.message || `Meta HTTP ${res.status}`,
        };
      }

      const externalId = data?.messages?.[0]?.id || null;
      console.log(`[INBOX OUTBOUND META SENT]: Destino ${cleanRecipient} (ID: ${externalId})`);
      return {
        delivered: true,
        transport: "meta-cloud-api",
        session,
        externalMessageId: externalId,
      };
    } catch (err) {
      console.error("[INBOX OUTBOUND META NETWORK ERROR]:", err);
      return {
        delivered: false,
        transport: "meta-cloud-api",
        session,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // 3. Modo simulado (sin credenciales de transporte configuradas)
  console.warn(
    `[INBOX OUTBOUND SIMULADO]: Sin EDGE_BRIDGE_WA_URL ni WHATSAPP_ACCESS_TOKEN. Mensaje para ${params.to} (session=${session}):\n"${params.text.slice(0, 200)}"`
  );
  return {
    delivered: false,
    transport: "simulated",
    session,
    externalMessageId: null,
    error: "Transporte WhatsApp en modo simulado (sin WHATSAPP_ACCESS_TOKEN ni EDGE_BRIDGE_WA_URL).",
  };
}

/**
 * Busca o crea el hilo en `whatsapp_threads` enriquecido con CUBE y sesión (`public` | `tech`)
 */
async function upsertIncomingThread(params: {
  phoneNumber: string;
  session: WhatsAppSessionType;
  customerName?: string | null;
  dniCuit?: string | null;
  preview: string;
}): Promise<WhatsAppThreadRecord | null> {
  if (isDemoMode) {
    return {
      id: 999,
      phone_number: params.phoneNumber,
      customer_name: params.customerName || null,
      dni_cuit: params.dniCuit || null,
      session: params.session,
      status: "bot_active",
      assigned_operator: null,
      unread_count: 1,
      last_message_preview: params.preview.slice(0, 120),
      last_activity: new Date().toISOString(),
    };
  }

  const hasSessionCol = await ensureThreadSessionColumn();
  const digits = params.phoneNumber.replace(/\D/g, "");
  const suffix8 = digits.length >= 8 ? digits.slice(-8) : digits;

  const existing = (await sql`
    SELECT id, phone_number, customer_name, dni_cuit, status, assigned_operator, unread_count, last_message_preview, last_activity
    FROM whatsapp_threads
    WHERE phone_number = ${params.phoneNumber}
       OR (LENGTH(${suffix8}) >= 8 AND regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE ${"%" + suffix8})
    LIMIT 1;
  `) as unknown as Array<Omit<WhatsAppThreadRecord, "session">>;

  if (existing.length > 0) {
    const thread = existing[0];
    if (hasSessionCol) {
      const updated = (await sql`
        UPDATE whatsapp_threads
        SET
          customer_name = COALESCE(${params.customerName || null}, customer_name),
          dni_cuit = COALESCE(${params.dniCuit || null}, dni_cuit),
          session = ${params.session},
          unread_count = unread_count + 1,
          last_message_preview = ${params.preview.slice(0, 140)},
          last_activity = NOW()
        WHERE id = ${thread.id}
        RETURNING id, phone_number, customer_name, dni_cuit, COALESCE(session, 'public') AS session, status, assigned_operator, unread_count, last_message_preview, last_activity;
      `) as unknown as WhatsAppThreadRecord[];
      return updated[0] || { ...thread, session: params.session };
    }

    const updatedLegacy = (await sql`
      UPDATE whatsapp_threads
      SET
        customer_name = COALESCE(${params.customerName || null}, customer_name),
        dni_cuit = COALESCE(${params.dniCuit || null}, dni_cuit),
        unread_count = unread_count + 1,
        last_message_preview = ${params.preview.slice(0, 140)},
        last_activity = NOW()
      WHERE id = ${thread.id}
      RETURNING id, phone_number, customer_name, dni_cuit, status, assigned_operator, unread_count, last_message_preview, last_activity;
    `) as unknown as Array<Omit<WhatsAppThreadRecord, "session">>;

    return updatedLegacy[0]
      ? { ...updatedLegacy[0], session: params.session }
      : { ...thread, session: params.session };
  }

  if (hasSessionCol) {
    const inserted = (await sql`
      INSERT INTO whatsapp_threads (
        phone_number,
        customer_name,
        dni_cuit,
        session,
        status,
        unread_count,
        last_message_preview,
        last_activity
      )
      VALUES (
        ${params.phoneNumber},
        ${params.customerName || null},
        ${params.dniCuit || null},
        ${params.session},
        'bot_active',
        1,
        ${params.preview.slice(0, 140)},
        NOW()
      )
      RETURNING id, phone_number, customer_name, dni_cuit, COALESCE(session, 'public') AS session, status, assigned_operator, unread_count, last_message_preview, last_activity;
    `) as unknown as WhatsAppThreadRecord[];

    return inserted[0] || null;
  }

  const insertedLegacy = (await sql`
    INSERT INTO whatsapp_threads (
      phone_number,
      customer_name,
      dni_cuit,
      status,
      unread_count,
      last_message_preview,
      last_activity
    )
    VALUES (
      ${params.phoneNumber},
      ${params.customerName || null},
      ${params.dniCuit || null},
      'bot_active',
      1,
      ${params.preview.slice(0, 140)},
      NOW()
    )
    RETURNING id, phone_number, customer_name, dni_cuit, status, assigned_operator, unread_count, last_message_preview, last_activity;
  `) as unknown as Array<Omit<WhatsAppThreadRecord, "session">>;

  return insertedLegacy[0] ? { ...insertedLegacy[0], session: params.session } : null;
}

/**
 * Carga el historial reciente del hilo para dar memoria conversacional al Tren de Agentes
 */
async function loadRecentThreadHistory(threadId: number, limit = 10): Promise<CoreMessage[]> {
  if (isDemoMode) return [];

  try {
    const rows = (await sql`
      SELECT sender_type, content
      FROM whatsapp_messages
      WHERE thread_id = ${threadId}
      ORDER BY created_at DESC
      LIMIT ${limit};
    `) as Array<{ sender_type: string; content: string }>;

    return rows.reverse().map((r) => ({
      role: r.sender_type === "customer" ? "user" : "assistant",
      content: r.content,
    }));
  } catch (err) {
    console.warn("[INBOX] Error cargando historial de hilo:", err);
    return [];
  }
}

/**
 * Flujo unificado de entrada WhatsApp -> Inbox Postgres -> Guard de derivación humana -> Tren de Agentes -> Despacho saliente
 */
export async function handleIncomingWhatsAppMessage(
  input: InboundWhatsAppInput
): Promise<InboundWhatsAppResult> {
  const normalizedPhone = normalizePhone(input.from);
  const channel: AgentChannel = input.channel || "whatsapp-public";
  const session: WhatsAppSessionType = channel === "whatsapp-tech" ? "tech" : "public";
  const cleanText = input.text.trim();

  // 1. Enriquecer identidad del remitente desde CUBE (sin romper si no existe)
  let resolvedName = input.customerName || null;
  let resolvedDni: string | null = null;
  let resolvedClienteId: string | undefined;

  try {
    const cube = getCubeAdapter();
    const subscriber = await cube.findSubscriber(normalizedPhone);
    if (subscriber) {
      resolvedName = resolvedName || subscriber.nombre;
      resolvedDni = subscriber.dni;
      resolvedClienteId = subscriber.id;
    }
  } catch (err) {
    console.warn("[INBOX CUBE LOOKUP WARNING]:", err);
  }

  // 2. Registrar o actualizar hilo en `whatsapp_threads` con su sesión (`public` | `tech`) y persistir entrante
  const thread = await upsertIncomingThread({
    phoneNumber: normalizedPhone,
    session,
    customerName: resolvedName,
    dniCuit: resolvedDni,
    preview: cleanText,
  });

  if (thread && !isDemoMode) {
    const incomingIso = normalizeIsoTimestamp(input.timestamp);
    if (incomingIso) {
      await sql`
        INSERT INTO whatsapp_messages (thread_id, sender_type, content, media_url, external_message_id, created_at)
        VALUES (${thread.id}, 'customer', ${cleanText}, ${input.mediaUrl || null}, ${input.externalMessageId || null}, ${incomingIso}::timestamptz);
      `;
    } else {
      await sql`
        INSERT INTO whatsapp_messages (thread_id, sender_type, content, media_url, external_message_id)
        VALUES (${thread.id}, 'customer', ${cleanText}, ${input.mediaUrl || null}, ${input.externalMessageId || null});
      `;
    }
  }

  const currentStatus: ThreadStatus = thread?.status || "bot_active";

  if (input.recordOnly) {
    return {
      threadId: thread?.id ?? null,
      session,
      threadStatus: currentStatus,
      botSuppressed: true,
      suppressionReason: "Registro unificado en NOC (solo lectura / sin auto-reply).",
    };
  }

  // 3. KILL SWITCH DURO: impide cualquier respuesta automática de Caralita aunque llegue trigger o devuelva control
  if (!isWhatsAppAutoReplyEnabled()) {
    console.log(
      `[INBOX KILL-SWITCH]: Auto-reply desactivado (WA_AUTO_REPLY_ENABLED=false) para hilo #${thread?.id} (${normalizedPhone}, session=${session}).`
    );
    return {
      threadId: thread?.id ?? null,
      session,
      threadStatus: currentStatus,
      botSuppressed: true,
      suppressionReason: "Auto-reply desactivado por kill-switch duro (WA_AUTO_REPLY_ENABLED=false).",
    };
  }

  // 4. GUARD DE DERIVACIÓN HUMANA: nunca pisar a un operador humano ni reactivar hilos resueltos/derivados
  if (HUMAN_OWNED_STATUSES.has(currentStatus)) {
    console.log(
      `[INBOX HANDOFF GUARD]: Bot pausado para hilo #${thread?.id} (${normalizedPhone}, session=${session}) — estado actual: "${currentStatus}".`
    );
    return {
      threadId: thread?.id ?? null,
      session,
      threadStatus: currentStatus,
      botSuppressed: true,
      suppressionReason: `Hilo en estado "${currentStatus}" gestionado por operador humano.`,
    };
  }

  // 5. Cargar historial reciente y delegar al Tren de Agentes (`router.ts`)
  const history = thread ? await loadRecentThreadHistory(thread.id, 10) : [];
  const messagesForRouter: CoreMessage[] =
    history.length > 0 ? history : [{ role: "user", content: cleanText }];

  let replyText = "";
  let escalatedToHuman = false;

  try {
    const aiResponse = await routeAgentRequest({
      messages: messagesForRouter,
      channel,
      clienteId: resolvedClienteId,
      phoneNumber: normalizedPhone,
      techId: input.techId,
      image: input.imageBase64,
      temperature: 0.35,
    });

    replyText = aiResponse.content?.trim() || "";
    escalatedToHuman = Boolean(aiResponse.requiresHumanHandoff);
  } catch (aiErr) {
    console.error("[INBOX AI ORCHESTRATION ERROR]:", aiErr);
    replyText =
      "Hola, te habla Caralita, la asistente inteligente de Carale Internet. En este momento estamos experimentando una breve intermitencia. Derivamos tu mensaje a nuestro equipo de guardia técnica.";
    escalatedToHuman = true;
  }

  // Freno anti-repetición en Core: si repite saludo/fallback/intermitencia del último turno, no enviar
  const repeatReason = replyText ? isRepetitiveBotReply(replyText, history) : null;
  if (repeatReason) {
    console.warn(
      `[INBOX ANTI-REPEAT]: Respuesta omitida para hilo #${thread?.id} (${normalizedPhone}) — ${repeatReason}.`
    );
    return {
      threadId: thread?.id ?? null,
      session,
      threadStatus: currentStatus,
      botSuppressed: true,
      suppressionReason: `Freno anti-repetición: ${repeatReason}.`,
    };
  }

  // 5. Despachar respuesta saliente por la sesión correcta (`public` o `tech`)
  const outbound = await dispatchOutboundMessage({
    to: normalizedPhone,
    text: replyText,
    session,
    phoneNumberId: input.phoneNumberId,
    threadId: thread?.id,
  });

  // 6. Persistir respuesta del bot y escalar estado a `requires_human` si corresponde
  const nextStatus: ThreadStatus = escalatedToHuman ? "requires_human" : "bot_active";

  if (thread && !isDemoMode) {
    await sql`
      INSERT INTO whatsapp_messages (thread_id, sender_type, content, external_message_id)
      VALUES (${thread.id}, 'bot', ${replyText}, ${outbound.externalMessageId || null});
    `;

    await sql`
      UPDATE whatsapp_threads
      SET
        status = ${nextStatus},
        last_message_preview = ${replyText.slice(0, 140)},
        last_activity = NOW()
      WHERE id = ${thread.id};
    `;
  }

  return {
    threadId: thread?.id ?? null,
    session,
    threadStatus: nextStatus,
    botSuppressed: false,
    replyText,
    escalatedToHuman,
    outbound,
  };
}

/**
 * Envío de mensaje de un operador humano desde la Mesa de Entrada NOC:
 * 1) Lee el teléfono y la sesión (`public` | `tech`) del hilo en Postgres
 * 2) Despacha por `dispatchOutboundMessage` usando la sesión exacta del hilo
 * 3) Persiste en `whatsapp_messages` y actualiza el hilo a `in_human_call`
 */
export async function sendOperatorReply(params: {
  threadId: number;
  content: string;
  operatorName?: string;
  session?: WhatsAppSessionType;
}): Promise<{
  record: WhatsAppMessageRecord;
  outbound: OutboundDispatchResult;
}> {
  const operatorName = params.operatorName || "Operador NOC";
  const trimmed = params.content.trim();

  if (isDemoMode) {
    const resolvedSession = normalizeSession(params.session);
    const outbound = await dispatchOutboundMessage({
      to: "+5490000000000",
      text: trimmed,
      session: resolvedSession,
      threadId: params.threadId,
    });
    return {
      record: {
        id: Date.now(),
        thread_id: params.threadId,
        sender_type: "operator",
        content: trimmed,
        media_url: null,
        external_message_id: outbound.externalMessageId || null,
        created_at: new Date().toISOString(),
      },
      outbound,
    };
  }

  const hasSessionCol = await ensureThreadSessionColumn();

  const threadRows = hasSessionCol
    ? ((await sql`
        SELECT id, phone_number, COALESCE(session, 'public') AS session
        FROM whatsapp_threads
        WHERE id = ${params.threadId}
        LIMIT 1;
      `) as Array<{ id: number; phone_number: string; session: string }>)
    : ((await sql`
        SELECT id, phone_number
        FROM whatsapp_threads
        WHERE id = ${params.threadId}
        LIMIT 1;
      `) as Array<{ id: number; phone_number: string; session?: string }>);

  if (threadRows.length === 0) {
    throw new Error(`Hilo de WhatsApp #${params.threadId} no encontrado.`);
  }

  const targetPhone = threadRows[0].phone_number;
  const resolvedSession: WhatsAppSessionType = normalizeSession(
    params.session || threadRows[0].session
  );

  // Despachar hacia WhatsApp por la sesión correcta (`public` o `tech`)
  const outbound = await dispatchOutboundMessage({
    to: targetPhone,
    text: trimmed,
    session: resolvedSession,
    threadId: params.threadId,
  });

  const insertRes = (await sql`
    INSERT INTO whatsapp_messages (thread_id, sender_type, content, external_message_id)
    VALUES (${params.threadId}, 'operator', ${trimmed}, ${outbound.externalMessageId || null})
    RETURNING id, thread_id, sender_type, content, media_url, external_message_id, created_at;
  `) as unknown as WhatsAppMessageRecord[];

  await sql`
    UPDATE whatsapp_threads
    SET
      status = 'in_human_call',
      assigned_operator = ${operatorName},
      unread_count = 0,
      last_message_preview = ${`[Operador]: ${trimmed.slice(0, 80)}`},
      last_activity = NOW()
    WHERE id = ${params.threadId};
  `;

  return {
    record: insertRes[0],
    outbound,
  };
}

/**
 * Sincroniza en la Mesa de Entrada del NOC cualquier mensaje saliente enviado directamente por el Edge Bridge.
 * Es idempotente: evita duplicados por `external_message_id` o por contenido idéntico reciente (< 60s).
 */
export async function syncBridgeOutboundMessage(params: {
  to: string;
  text: string;
  session?: WhatsAppSessionType;
  senderType?: "bot" | "operator";
  externalMessageId?: string | null;
  sentAt?: string | null;
  autoPause?: boolean;
}): Promise<{ synced: boolean; deduplicated: boolean; threadId: number | null; threadStatus?: ThreadStatus }> {
  const normalizedPhone = normalizePhone(params.to);
  const session = normalizeSession(params.session);
  const senderType: "bot" | "operator" = params.senderType === "operator" ? "operator" : "bot";
  const shouldAutoPause = senderType === "operator" && params.autoPause !== false;
  const cleanText = params.text.trim();
  const sentAtIso = normalizeIsoTimestamp(params.sentAt) || new Date().toISOString();

  if (!cleanText || isDemoMode) {
    return { synced: true, deduplicated: false, threadId: isDemoMode ? 999 : null };
  }

  const hasSessionCol = await ensureThreadSessionColumn();
  const digits = normalizedPhone.replace(/\D/g, "");
  const suffix8 = digits.length >= 8 ? digits.slice(-8) : digits;

  const existingThreads = (await sql`
    SELECT id
    FROM whatsapp_threads
    WHERE phone_number = ${normalizedPhone}
       OR (LENGTH(${suffix8}) >= 8 AND regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE ${"%" + suffix8})
    LIMIT 1;
  `) as Array<{ id: number }>;

  const initialStatus: ThreadStatus = shouldAutoPause ? "in_human_call" : "bot_active";
  let threadId: number;
  if (existingThreads.length > 0) {
    threadId = existingThreads[0].id;
  } else if (hasSessionCol) {
    const inserted = (await sql`
      INSERT INTO whatsapp_threads (phone_number, session, status, assigned_operator, unread_count, last_message_preview, last_activity)
      VALUES (${normalizedPhone}, ${session}, ${initialStatus}, ${shouldAutoPause ? "Operador WhatsApp" : null}, 0, ${cleanText.slice(0, 140)}, ${sentAtIso}::timestamptz)
      RETURNING id;
    `) as Array<{ id: number }>;
    threadId = inserted[0].id;
  } else {
    const inserted = (await sql`
      INSERT INTO whatsapp_threads (phone_number, status, assigned_operator, unread_count, last_message_preview, last_activity)
      VALUES (${normalizedPhone}, ${initialStatus}, ${shouldAutoPause ? "Operador WhatsApp" : null}, 0, ${cleanText.slice(0, 140)}, ${sentAtIso}::timestamptz)
      RETURNING id;
    `) as Array<{ id: number }>;
    threadId = inserted[0].id;
  }

  if (params.externalMessageId) {
    const existingById = (await sql`
      SELECT id FROM whatsapp_messages
      WHERE thread_id = ${threadId} AND external_message_id = ${params.externalMessageId}
      LIMIT 1;
    `) as Array<{ id: number }>;
    if (existingById.length > 0) {
      return { synced: true, deduplicated: true, threadId, threadStatus: shouldAutoPause ? "in_human_call" : undefined };
    }
  }

  const recentSame = (await sql`
    SELECT id, external_message_id
    FROM whatsapp_messages
    WHERE thread_id = ${threadId}
      AND sender_type = ${senderType}
      AND content = ${cleanText}
      AND created_at >= NOW() - INTERVAL '60 seconds'
    ORDER BY created_at DESC
    LIMIT 1;
  `) as Array<{ id: number; external_message_id: string | null }>;

  if (recentSame.length > 0) {
    if (params.externalMessageId && !recentSame[0].external_message_id) {
      await sql`
        UPDATE whatsapp_messages
        SET external_message_id = ${params.externalMessageId}
        WHERE id = ${recentSame[0].id};
      `;
    }
    return { synced: true, deduplicated: true, threadId, threadStatus: shouldAutoPause ? "in_human_call" : undefined };
  }

  await sql`
    INSERT INTO whatsapp_messages (thread_id, sender_type, content, external_message_id, created_at)
    VALUES (${threadId}, ${senderType}, ${cleanText}, ${params.externalMessageId || null}, ${sentAtIso}::timestamptz);
  `;

  const preview =
    senderType === "operator" ? `[Operador]: ${cleanText.slice(0, 80)}` : cleanText.slice(0, 140);
  if (shouldAutoPause) {
    await sql`
      UPDATE whatsapp_threads
      SET
        status = 'in_human_call',
        assigned_operator = COALESCE(assigned_operator, 'Operador WhatsApp'),
        unread_count = 0,
        last_message_preview = ${preview},
        last_activity = ${sentAtIso}::timestamptz
      WHERE id = ${threadId};
    `;
  } else {
    await sql`
      UPDATE whatsapp_threads
      SET
        last_message_preview = ${preview},
        last_activity = ${sentAtIso}::timestamptz
      WHERE id = ${threadId};
    `;
  }

  return { synced: true, deduplicated: false, threadId, threadStatus: shouldAutoPause ? "in_human_call" : undefined };
}

/**
 * Permite pausar o reanudar Caralita en un hilo específico desde un comando de operador en WhatsApp.
 */
export async function setThreadBotStateByPhone(params: {
  phoneNumber: string;
  session?: WhatsAppSessionType;
  action: "pause" | "resume";
  operatorName?: string;
}): Promise<{ ok: boolean; threadId: number | null; status: ThreadStatus }> {
  const normalizedPhone = normalizePhone(params.phoneNumber);
  const session = normalizeSession(params.session);
  const nextStatus: ThreadStatus = params.action === "pause" ? "in_human_call" : "bot_active";
  const operatorLabel = params.operatorName || "Operador WhatsApp";

  if (isDemoMode) {
    return { ok: true, threadId: 999, status: nextStatus };
  }

  const hasSessionCol = await ensureThreadSessionColumn();
  const digits = normalizedPhone.replace(/\D/g, "");
  const suffix8 = digits.length >= 8 ? digits.slice(-8) : digits;

  const existing = (await sql`
    SELECT id
    FROM whatsapp_threads
    WHERE phone_number = ${normalizedPhone}
       OR (LENGTH(${suffix8}) >= 8 AND regexp_replace(phone_number, '[^0-9]', '', 'g') LIKE ${"%" + suffix8})
    LIMIT 1;
  `) as Array<{ id: number }>;

  let threadId: number;
  if (existing.length > 0) {
    threadId = existing[0].id;
    await sql`
      UPDATE whatsapp_threads
      SET
        status = ${nextStatus},
        assigned_operator = ${nextStatus === "bot_active" ? null : operatorLabel},
        last_activity = NOW()
      WHERE id = ${threadId};
    `;
  } else if (hasSessionCol) {
    const inserted = (await sql`
      INSERT INTO whatsapp_threads (phone_number, session, status, assigned_operator, unread_count, last_message_preview, last_activity)
      VALUES (${normalizedPhone}, ${session}, ${nextStatus}, ${nextStatus === "bot_active" ? null : operatorLabel}, 0, ${params.action === "pause" ? "[Operador pausó Caralita]" : "[Operador reanudó Caralita]"}, NOW())
      RETURNING id;
    `) as Array<{ id: number }>;
    threadId = inserted[0].id;
  } else {
    const inserted = (await sql`
      INSERT INTO whatsapp_threads (phone_number, status, assigned_operator, unread_count, last_message_preview, last_activity)
      VALUES (${normalizedPhone}, ${nextStatus}, ${nextStatus === "bot_active" ? null : operatorLabel}, 0, ${params.action === "pause" ? "[Operador pausó Caralita]" : "[Operador reanudó Caralita]"}, NOW())
      RETURNING id;
    `) as Array<{ id: number }>;
    threadId = inserted[0].id;
  }

  const systemNote =
    params.action === "pause"
      ? "⏸️ Operador pausó Caralita desde WhatsApp (humano al mando)."
      : "▶️ Operador reanudó Caralita desde WhatsApp.";

  await sql`
    INSERT INTO whatsapp_messages (thread_id, sender_type, content)
    VALUES (${threadId}, 'operator', ${systemNote});
  `;

  return { ok: true, threadId, status: nextStatus };
}
