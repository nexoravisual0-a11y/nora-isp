import nodemailer from "nodemailer";
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { getGroqClient } from "@/lib/groq";

export interface EmailConfigStatus {
  configured: boolean;
  provider: string;
  user: string;
  imapHost: string;
  imapPort: number;
  smtpHost: string;
  smtpPort: number;
  adminWhatsapp: string;
  auto_reply_enabled: boolean;
}

// Ajuste de seguridad: desactivado por defecto para que Caralita solo clasifique y proponga acciones
// sin responder ni archivar correos de forma automática hasta validar los 3 casos.
let emailAutomationConfig = {
  auto_reply_enabled: false,
};

export function getEmailAutomationConfig() {
  return { ...emailAutomationConfig };
}

export function setEmailAutomationConfig(partial: { auto_reply_enabled?: boolean }) {
  if (typeof partial.auto_reply_enabled === "boolean") {
    emailAutomationConfig.auto_reply_enabled = partial.auto_reply_enabled;
  }
  return { ...emailAutomationConfig };
}

export interface EmailMessageItem {
  uid: number;
  messageId: string | null;
  subject: string;
  from: string;
  fromName: string;
  fromEmail: string;
  to: string;
  date: string;
  seen: boolean;
  snippet: string;
  text: string;
  html: string | null;
  folder: string;
}

export interface SendEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string;
}

function getCredentials() {
  const provider = (process.env.EMAIL_PROVIDER || "imap_smtp").trim();
  const user = (process.env.GMAIL_USER || "sac.carale@gmail.com").trim();
  const rawPass = process.env.GMAIL_APP_PASSWORD || "";
  const pass = rawPass.replace(/\s+/g, "").trim();
  const adminWhatsapp = (
    process.env.CARALE_ADMIN_WHATSAPP ||
    process.env.NEXT_PUBLIC_CARALE_ADMIN_WHATSAPP ||
    "5491166896008"
  ).trim();

  const isPlaceholder =
    !pass ||
    pass.includes("PEGAR_AQUI") ||
    pass.length < 8;

  return {
    provider,
    user,
    pass,
    configured: Boolean(user && !isPlaceholder),
    imapHost: "imap.gmail.com",
    imapPort: 993,
    smtpHost: "smtp.gmail.com",
    smtpPort: 465,
    adminWhatsapp,
  };
}

export function getEmailConfigStatus(): EmailConfigStatus {
  const c = getCredentials();
  return {
    configured: c.configured,
    provider: c.provider,
    user: c.user,
    imapHost: c.imapHost,
    imapPort: c.imapPort,
    smtpHost: c.smtpHost,
    smtpPort: c.smtpPort,
    adminWhatsapp: c.adminWhatsapp,
    auto_reply_enabled: emailAutomationConfig.auto_reply_enabled,
  };
}

function createSmtpTransport() {
  const c = getCredentials();
  if (!c.configured) {
    throw new Error("El correo electrónico de CARALE no está configurado (falta GMAIL_APP_PASSWORD).");
  }

  return nodemailer.createTransport({
    host: c.smtpHost,
    port: c.smtpPort,
    secure: true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
    auth: {
      user: c.user,
      pass: c.pass,
    },
  });
}

function createImapClient() {
  const c = getCredentials();
  if (!c.configured) {
    throw new Error("El correo electrónico de CARALE no está configurado (falta GMAIL_APP_PASSWORD).");
  }

  return new ImapFlow({
    host: c.imapHost,
    port: c.imapPort,
    secure: true,
    connectionTimeout: 5_000,
    greetingTimeout: 5_000,
    socketTimeout: 7_000,
    auth: {
      user: c.user,
      pass: c.pass,
    },
    logger: false,
  });
}

export async function verifyEmailConnection(): Promise<{
  ok: boolean;
  smtpOk: boolean;
  imapOk: boolean;
  user: string;
  error?: string;
}> {
  const c = getCredentials();
  if (!c.configured) {
    return {
      ok: false,
      smtpOk: false,
      imapOk: false,
      user: c.user,
      error: "Falta configurar GMAIL_APP_PASSWORD en las variables de entorno del servidor.",
    };
  }

  let smtpOk = false;
  let imapOk = false;
  const errors: string[] = [];

  const transporter = createSmtpTransport();
  try {
    await transporter.verify();
    smtpOk = true;
  } catch (err) {
    errors.push(`SMTP: ${err instanceof Error ? err.message : "Error de conexión"}`);
  } finally {
    transporter.close();
  }

  const client = createImapClient();
  let imapConnected = false;
  try {
    await client.connect();
    imapConnected = true;
    imapOk = true;
  } catch (err) {
    errors.push(`IMAP: ${err instanceof Error ? err.message : "Error de conexión"}`);
  } finally {
    if (imapConnected) {
      await client.logout().catch(() => {
        client.close();
      });
    }
  }

  return {
    ok: smtpOk && imapOk,
    smtpOk,
    imapOk,
    user: c.user,
    error: errors.length > 0 ? errors.join(" | ") : undefined,
  };
}

export async function fetchInboxEmails(options?: {
  limit?: number;
  folder?: string;
  unseenOnly?: boolean;
  days?: number;
}): Promise<{
  emails: EmailMessageItem[];
  total: number;
  unseen: number;
  folder: string;
  partial?: boolean;
  windowDays: number;
}> {
  const limit = Math.min(Math.max(options?.limit ?? 20, 1), 50);
  // Política estricta: consultar ÚNICAMENTE INBOX (nunca [Gmail]/Todos ni carpetas históricas)
  const folder = "INBOX";
  const unseenOnly = Boolean(options?.unseenOnly);
  const windowDays = Math.min(Math.max(options?.days ?? 3, 1), 3);
  const sinceDate = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
  const INBOX_TIMEOUT_MS = 8_000;

  const client = createImapClient();
  let connected = false;
  let timedOut = false;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  const emails: EmailMessageItem[] = [];
  let total = 0;
  let unseen = 0;

  const closeImapCleanly = async () => {
    if (!connected) return;
    connected = false;
    try {
      await Promise.race([
        client.logout(),
        new Promise<void>((resolve) => setTimeout(resolve, 1_000)),
      ]);
    } catch {
      // Fallback
    }
    try {
      client.close();
    } catch {
      // Ignorar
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
    }, INBOX_TIMEOUT_MS);
  });

  const executeFetch = async (): Promise<"completed"> => {
    await client.connect();
    connected = true;
    if (timedOut) return "completed";

    const lock = await client.getMailboxLock(folder);
    try {
      // Conteos y UIDs estrictamente dentro de la ventana operativa de 3 días en INBOX
      const [allWindowSearch, unseenWindowSearch] = await Promise.all([
        client.search({ since: sinceDate }, { uid: true }),
        client.search({ seen: false, since: sinceDate }, { uid: true }),
      ]);

      const allWindowUids = Array.isArray(allWindowSearch) ? allWindowSearch : [];
      const unseenWindowUids = Array.isArray(unseenWindowSearch) ? unseenWindowSearch : [];
      total = allWindowUids.length;
      unseen = unseenWindowUids.length;

      const sourceUids = unseenOnly ? unseenWindowUids : allWindowUids;
      const targetUids = sourceUids.slice(-limit).reverse();
      if (targetUids.length === 0 || timedOut) {
        return "completed";
      }

      const uidSet = targetUids.join(",");

      for await (const msg of client.fetch(
        uidSet,
        { uid: true, flags: true, envelope: true, source: true },
        { uid: true }
      )) {
        if (timedOut) break;
        let text = "";
        let html: string | null = null;
        let subject = msg.envelope?.subject || "(Sin asunto)";
        let fromName = "";
        let fromEmail = "";
        let fromFull = "";
        let toFull = "";
        let messageId: string | null = msg.envelope?.messageId || null;
        let dateIso = msg.envelope?.date ? new Date(msg.envelope.date).toISOString() : new Date().toISOString();

        if (msg.source) {
          try {
            const parsed = await simpleParser(msg.source);
            subject = parsed.subject || subject;
            text = (parsed.text || "").trim();
            html = typeof parsed.html === "string" ? parsed.html : null;
            messageId = parsed.messageId || messageId;
            if (parsed.date) {
              dateIso = parsed.date.toISOString();
            }
            const firstFrom = parsed.from?.value?.[0];
            if (firstFrom) {
              fromName = firstFrom.name || "";
              fromEmail = firstFrom.address || "";
              fromFull = parsed.from?.text || `${fromName} <${fromEmail}>`.trim();
            }
            if (parsed.to) {
              toFull = Array.isArray(parsed.to)
                ? parsed.to.map((t) => t.text).join(", ")
                : parsed.to.text;
            }
          } catch {
            // Fallback to envelope metadata
          }
        }

        if (!fromEmail && msg.envelope?.from?.[0]) {
          const f = msg.envelope.from[0];
          fromName = f.name || "";
          fromEmail = f.address || "";
          fromFull = fromName ? `${fromName} <${fromEmail}>` : fromEmail;
        }

        const snippetSource = text || (html ? html.replace(/<[^>]+>/g, " ") : "");
        const snippet = snippetSource.replace(/\s+/g, " ").trim().slice(0, 180);

        emails.push({
          uid: msg.uid,
          messageId,
          subject,
          from: fromFull || fromEmail || "Desconocido",
          fromName: fromName || fromEmail || "Desconocido",
          fromEmail,
          to: toFull,
          date: dateIso,
          seen: Boolean(msg.flags?.has("\\Seen")),
          snippet,
          text: text.slice(0, 8000),
          html,
          folder,
        });
      }

      // Ordenar del más reciente al más antiguo
      emails.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      return "completed";
    } finally {
      try {
        lock.release();
      } catch {
        // Ignorar si ya se cerró por timeout
      }
    }
  };

  try {
    const outcome = await Promise.race([
      executeFetch().catch((err) => {
        if (timedOut) return "timeout" as const;
        throw err;
      }),
      timeoutPromise,
    ]);
    if (timeoutHandle) clearTimeout(timeoutHandle);
    await closeImapCleanly();
    return {
      emails,
      total,
      unseen,
      folder,
      partial: timedOut || outcome === "timeout" || undefined,
      windowDays,
    };
  } catch (err) {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    await closeImapCleanly();
    throw err;
  }
}

export async function sendEmail(input: SendEmailInput): Promise<{
  ok: boolean;
  messageId: string;
  accepted: string[];
}> {
  const c = getCredentials();
  const transporter = createSmtpTransport();

  const htmlBody =
    input.html ||
    `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; line-height: 1.6; max-width: 640px; margin: 0 auto;">
      <div style="white-space: pre-wrap; font-size: 15px;">${escapeHtml(input.text)}</div>
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0 16px;" />
      <div style="font-size: 12px; color: #64748b;">
        <strong style="color: #0f172a;">CARALE Comunicaciones</strong> · Servicio de Atención al Cliente<br />
        Correo oficial: <a href="mailto:${c.user}" style="color: #0284c7;">${c.user}</a> · Web: <a href="https://carale.ar" style="color: #0284c7;">carale.ar</a><br />
        WhatsApp Atención al Cliente: +54 9 11 3171-7941 · Administración: +54 9 11 6689-6008
      </div>
    </div>
    `.trim();

  try {
    const info = await transporter.sendMail({
      from: `"CARALE Comunicaciones — Atención al Cliente" <${c.user}>`,
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: htmlBody,
      replyTo: input.replyTo || c.user,
      inReplyTo: input.inReplyTo,
      references: input.references,
    });

    return {
      ok: true,
      messageId: info.messageId,
      accepted: (info.accepted || []).map(String),
    };
  } finally {
    transporter.close();
  }
}

export async function draftCaralitaEmailReply(params: {
  from: string;
  subject: string;
  body: string;
  operatorNotes?: string;
}): Promise<{ subject: string; body: string }> {
  const groq = getGroqClient();
  const replySubject = params.subject.toLowerCase().startsWith("re:")
    ? params.subject
    : `Re: ${params.subject}`;

  const systemPrompt = `Sos Caralita, asesora de atención al cliente de CARALE Comunicaciones (sac.carale@gmail.com).
Redactá una respuesta por correo electrónico clara, cálida, profesional y en español rioplatense ("Hola", "te cuento", "podés").

Reglas obligatorias:
- NUNCA pidas DNI bajo ninguna circunstancia. Si necesitás identificar al cliente, pedí número de cliente (si lo tiene disponible) y teléfono de contacto.
- Planes comerciales: máximo hasta 300 Mbps (Fibra Hogar 100 Mbps, Fibra Hogar 300 Mbps, Plan Comercial 300 Mbps, Plan Mayorista a medida).
- Si es un tema administrativo (facturación, pagos, comprobantes), indicá que también puede escribir a Carale Admin por WhatsApp al +54 9 11 6689-6008.
- Si es un tema técnico o de contratación, indicá que también puede escribir a Servicio de Atención al Cliente por WhatsApp al +54 9 11 3171-7941.
- No uses jerga técnica interna (OLT, PON, NAP, dBm, ISPCube, Shadow DB).
- Devolvé ÚNICAMENTE el cuerpo del correo listo para enviar (sin asunto ni encabezados técnicos).`;

  const userPrompt = `Correo recibido:
De: ${params.from}
Asunto: ${params.subject}
Mensaje:
${params.body.slice(0, 3000)}
${params.operatorNotes ? `\nIndicaciones del operador NOC:\n${params.operatorNotes}` : ""}

Redactá la respuesta de Caralita para enviar desde sac.carale@gmail.com:`;

  const completion = await groq.chat.completions.create({
    model: "llama-3.3-70b-versatile",
    temperature: 0.4,
    max_tokens: 600,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ],
  });

  const draft =
    completion.choices?.[0]?.message?.content?.trim() ||
    "Hola, gracias por comunicarte con CARALE Comunicaciones. Recibimos tu consulta y a la brevedad te estaremos respondiendo. Si tenés tu número de cliente y un teléfono de contacto, podés respondernos por este medio para agilizar la gestión.\n\nSaludos,\nCaralita — CARALE Comunicaciones";

  return {
    subject: replySubject,
    body: draft,
  };
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
