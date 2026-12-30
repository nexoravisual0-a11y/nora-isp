import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as baileys from "@whiskeysockets/baileys";
import type { WASocket, WAMessage } from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";
import {
  discoverCubeEnvironment,
  hydrateRemoteCartridge,
  type CartridgeHydrationResult,
  type CubeDiscoveryResult,
} from "../../auto-discovery.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKER_ROOT = path.resolve(__dirname, "..");
const SESSIONS_ROOT = path.join(WORKER_ROOT, ".sessions");

/**
 * Carga liviana de .env sin dependencias adicionales:
 * Prioridad: variables ya exportadas > wa-qr-worker/.env > raíz .env.local
 */
function loadLocalEnvFiles(): void {
  const candidates = [
    path.join(WORKER_ROOT, ".env"),
    path.resolve(WORKER_ROOT, "../../.env.local"),
  ];

  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    try {
      const raw = fs.readFileSync(filePath, "utf-8");
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eqIdx = trimmed.indexOf("=");
        if (eqIdx <= 0) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (process.env[key] === undefined) {
          process.env[key] = val;
        }
      }
    } catch (err) {
      console.warn(`[WA-WORKER] No se pudo leer ${filePath}:`, err);
    }
  }
}

loadLocalEnvFiles();

const WORKER_PORT = Number(process.env.PORT || process.env.WA_WORKER_PORT || 3030);
const NORA_CORE_URL = (process.env.NORA_CORE_URL || "http://localhost:3000").replace(/\/+$/, "");
const NORA_CLOUD_URL = (process.env.NORA_CLOUD_URL || "https://www.carale.ar").replace(/\/+$/, "");
const TENANT_TOKEN = (process.env.TENANT_TOKEN || "carale-dev-token").trim();
const EDGE_BRIDGE_SECRET = (process.env.EDGE_BRIDGE_SECRET || "").trim();

// Modo seguro de pruebas anti-ban:
// - WA_AUTO_REPLY_ENABLED: kill switch duro de respuestas automáticas de Caralita (default "false" — solo "true"/"1"/"yes"/"on" habilita auto-reply)
// - WA_PUBLIC_TRIGGER_KEYWORD: palabra seña requerida en sesión pública (default "caralita"; usar "*" o "off" para desactivar en producción)
// - WA_MAX_REPLIES_PER_MIN: tope duro de respuestas salientes por minuto (default 6)
// - WA_TIMEZONE: zona horaria operativa (default "America/Argentina/Buenos_Aires")
const WA_AUTO_REPLY_ENABLED = /^(1|true|yes|on)$/i.test(
  (process.env.WA_AUTO_REPLY_ENABLED ?? "false").trim()
);
const WA_TIMEZONE = (process.env.WA_TIMEZONE || "America/Argentina/Buenos_Aires").trim();
const RAW_PUBLIC_TRIGGER = (process.env.WA_PUBLIC_TRIGGER_KEYWORD ?? "caralita").trim().toLowerCase();
const PUBLIC_TRIGGER_KEYWORD =
  RAW_PUBLIC_TRIGGER === "*" || RAW_PUBLIC_TRIGGER === "off" || RAW_PUBLIC_TRIGGER === "none"
    ? ""
    : RAW_PUBLIC_TRIGGER;
const MAX_REPLIES_PER_MIN = Math.max(1, Number(process.env.WA_MAX_REPLIES_PER_MIN || 6));
const DEBOUNCE_MS = Math.min(Math.max(Number(process.env.WA_DEBOUNCE_MS ?? 8000), 0), 30_000);
const SENDER_COOLDOWN_SEC = Math.min(
  Math.max(Number(process.env.WA_SENDER_COOLDOWN_SEC ?? 45), 0),
  600
);
const SENDER_COOLDOWN_MS = SENDER_COOLDOWN_SEC * 1000;
const FALLBACK_COOLDOWN_MS =
  Math.max(
    Number(process.env.WA_FALLBACK_COOLDOWN_SEC ?? Math.max(SENDER_COOLDOWN_SEC * 4, 180)),
    SENDER_COOLDOWN_SEC
  ) * 1000;
const MIN_HUMAN_DELAY_MS = 2500;
const MAX_HUMAN_DELAY_MS = 4500;
const MIN_GAP_BETWEEN_SENDS_MS = 3000;

const logger = pino({ level: process.env.LOG_LEVEL || "warn" });

// Guardas globales para evitar que errores transitorios de protocolo en Baileys (ej. bad-request en status@broadcast) tumben el worker
process.on("unhandledRejection", (reason) => {
  const msg = reason instanceof Error ? reason.message : String(reason);
  console.warn(`⚠️ [WA-WORKER] Promesa rechazada controlada (sin detener servicio): ${msg}`);
});

process.on("uncaughtException", (err) => {
  console.warn(`⚠️ [WA-WORKER] Excepción no fatal controlada (sin detener servicio): ${err.message}`);
});

// Mapeo de dígitos -> JID original exacto (soporta tanto @s.whatsapp.net como @lid de WhatsApp moderno)
const lastJidByPhone = new Map<string, string>();

// Debounce por remitente: agrupa mensajes consecutivos antes de consultar al Core en un solo turno
interface PendingSenderBatch {
  session: SessionKey;
  from: string;
  remoteJid: string;
  pushName: string | null;
  texts: string[];
  externalMessageId: string | null;
  messageTimestampIso: string;
  timer: ReturnType<typeof setTimeout>;
}
const pendingDebounceBySender = new Map<string, PendingSenderBatch>();

// Cooldown por remitente, estado botSuppressed y freno anti-repetición para saludos/fallbacks/intermitencias
interface SenderReplyState {
  at: number;
  isFallback: boolean;
  isGreeting: boolean;
  normalizedText: string;
  suppressed: boolean;
}
const lastReplyBySender = new Map<string, SenderReplyState>();

function getSenderKey(session: SessionKey, from: string): string {
  const digits = from.replace(/\D/g, "");
  return `${session}:${digits || from}`;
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

function isFallbackOrIntermittencyReply(text: string): boolean {
  return /(intermitencia|no pude procesar|no puedo completar|intenta(?:r)? nuevamente|derivamos|requiere asesor|en este momento no puedo|guardia t[eé]cnica|equipo de guardia)/i.test(
    text
  );
}

function isGreetingReply(text: string): boolean {
  const normalized = normalizeReplyForDedup(text);
  return (
    /^(hola|buen(?:os|as)?\s+(?:dias?|tardes?|noches?)|bienvenid[oa])\b/.test(normalized) ||
    /(soy caralita|te habla caralita|asistente (?:virtual|inteligente) de carale)/.test(normalized)
  );
}

function markSenderSuppressed(senderKey: string, suppressed: boolean): void {
  const prev = lastReplyBySender.get(senderKey);
  lastReplyBySender.set(senderKey, {
    at: prev?.at ?? 0,
    isFallback: prev?.isFallback ?? false,
    isGreeting: prev?.isGreeting ?? false,
    normalizedText: prev?.normalizedText ?? "",
    suppressed,
  });
}

function canReplyToSender(
  senderKey: string,
  candidateText: string,
  isFallback: boolean
): { allowed: boolean; reason?: string } {
  const prev = lastReplyBySender.get(senderKey);
  if (!prev) return { allowed: true };
  if (prev.suppressed) {
    return {
      allowed: false,
      reason: "hilo en Requiere Asesor (botSuppressed)",
    };
  }
  const normalizedCandidate = normalizeReplyForDedup(candidateText);
  const isGreeting = isGreetingReply(candidateText);
  if (normalizedCandidate && prev.normalizedText && normalizedCandidate === prev.normalizedText) {
    return {
      allowed: false,
      reason: "freno anti-repetición (mismo mensaje que el último turno)",
    };
  }
  if (isFallback && prev.isFallback) {
    return {
      allowed: false,
      reason: "freno anti-repetición (repite fallback/intermitencia del último turno)",
    };
  }
  if (isGreeting && prev.isGreeting) {
    return {
      allowed: false,
      reason: "freno anti-repetición (repite saludo del último turno)",
    };
  }
  const elapsed = Date.now() - prev.at;
  if (isFallback && prev.isFallback && elapsed < FALLBACK_COOLDOWN_MS) {
    return {
      allowed: false,
      reason: `freno anti-repetición de aviso (${Math.ceil((FALLBACK_COOLDOWN_MS - elapsed) / 1000)}s restantes)`,
    };
  }
  if (prev.at > 0 && SENDER_COOLDOWN_MS > 0 && elapsed < SENDER_COOLDOWN_MS) {
    return {
      allowed: false,
      reason: `cooldown por remitente (${Math.ceil((SENDER_COOLDOWN_MS - elapsed) / 1000)}s restantes)`,
    };
  }
  return { allowed: true };
}

function recordSenderReply(senderKey: string, text: string, isFallback: boolean): void {
  const prev = lastReplyBySender.get(senderKey);
  lastReplyBySender.set(senderKey, {
    at: Date.now(),
    isFallback,
    isGreeting: isGreetingReply(text),
    normalizedText: normalizeReplyForDedup(text),
    suppressed: prev?.suppressed ?? false,
  });
  if (lastReplyBySender.size > 1000) {
    const first = lastReplyBySender.keys().next().value;
    if (first) lastReplyBySender.delete(first);
  }
}

function formatSingleBubbleReply(raw: string): string {
  return raw
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function buildCleanEscalationMessage(): string {
  return [
    "Ya dejé tu consulta derivada a un asesor de CARALE Comunicaciones.",
    "Seguimos por este mismo WhatsApp (+54 9 11 3171-7941); si tenés tu número de cliente, dejámelo por acá.",
  ].join("\n");
}

function parseOperatorCommand(text: string): "pause" | "resume" | null {
  const clean = text.trim().toLowerCase();
  if (/^[/!#](pausar|pausa|humano|stop|silenciar)\b/.test(clean)) return "pause";
  if (/^[/!#](reanudar|bot|caralita|activar|resume)\b/.test(clean)) return "resume";
  return null;
}

// Control anti-ráfaga: registra timestamps de envíos recientes y serializa entregas salientes
const recentOutboundTimestamps: number[] = [];
let outboundQueue: Promise<void> = Promise.resolve();
let lastOutboundSentAt = 0;
const sessionOpenedAtMs: Record<SessionKey, number> = { public: 0, tech: 0 };

function normalizeForTrigger(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function matchesPublicTrigger(text: string): boolean {
  if (!PUBLIC_TRIGGER_KEYWORD) return true;
  const normalizedText = normalizeForTrigger(text);
  const normalizedKey = normalizeForTrigger(PUBLIC_TRIGGER_KEYWORD);
  return normalizedText.includes(normalizedKey);
}

function canSendUnderRateLimit(): boolean {
  const now = Date.now();
  while (recentOutboundTimestamps.length > 0 && now - recentOutboundTimestamps[0] > 60_000) {
    recentOutboundTimestamps.shift();
  }
  return recentOutboundTimestamps.length < MAX_REPLIES_PER_MIN;
}

function enqueueHumanizedSend(task: () => Promise<void>): Promise<void> {
  const run = async () => {
    if (!canSendUnderRateLimit()) {
      console.warn(
        `🛡️ [ANTI-BAN] Límite de ${MAX_REPLIES_PER_MIN} respuestas/min alcanzado. Envío omitido para proteger la línea.`
      );
      return;
    }
    const now = Date.now();
    const gapWait = Math.max(0, MIN_GAP_BETWEEN_SENDS_MS - (now - lastOutboundSentAt));
    const humanDelay =
      MIN_HUMAN_DELAY_MS + Math.floor(Math.random() * (MAX_HUMAN_DELAY_MS - MIN_HUMAN_DELAY_MS));
    await new Promise((r) => setTimeout(r, gapWait + humanDelay));

    if (!canSendUnderRateLimit()) return;
    await task();
    lastOutboundSentAt = Date.now();
    recentOutboundTimestamps.push(lastOutboundSentAt);
  };
  outboundQueue = outboundQueue.then(run, run);
  return outboundQueue;
}

// Deduplicación de IDs procesados y registro de IDs enviados por el bot (evita bucles en pruebas self-chat)
const processedMessageIds = new Set<string>();
const botSentMessageIds = new Set<string>();

function rememberBotSentId(id: string | null | undefined): void {
  if (!id) return;
  botSentMessageIds.add(id);
  if (botSentMessageIds.size > 500) {
    const first = botSentMessageIds.values().next().value;
    if (first) botSentMessageIds.delete(first);
  }
}

function markMessageProcessed(id: string | null | undefined): boolean {
  if (!id) return true;
  if (processedMessageIds.has(id)) return false;
  processedMessageIds.add(id);
  if (processedMessageIds.size > 500) {
    const first = processedMessageIds.values().next().value;
    if (first) processedMessageIds.delete(first);
  }
  return true;
}

let lastCloudPushOk: boolean | null = null;
let cloudPushInFlight = false;

export type SessionKey = "public" | "tech";

interface SessionRuntimeState {
  session: SessionKey;
  label: string;
  roleDescription: string;
  connected: boolean;
  status: "initializing" | "qr_ready" | "connected" | "reconnecting" | "logged_out" | "disabled";
  qrDataUrl: string | null;
  phoneNumber: string | null;
  lastEventAt: string;
  lastError: string | null;
  socket: WASocket | null;
  reconnectTimer: NodeJS.Timeout | null;
}

let cubeDiscovery: CubeDiscoveryResult | null = null;
let cartridgeState: CartridgeHydrationResult | null = null;

const sessions: Record<SessionKey, SessionRuntimeState> = {
  public: {
    session: "public",
    label: "Línea 1: Caralita Público",
    roleDescription: "Atención de abonados, reclamos FTTH, planes y cobranzas",
    connected: false,
    status: "initializing",
    qrDataUrl: null,
    phoneNumber: null,
    lastEventAt: new Date().toISOString(),
    lastError: null,
    socket: null,
    reconnectTimer: null,
  },
  tech: {
    session: "tech",
    label: "Línea 2: Nora Técnicos",
    roleDescription: "Cuadrillas en calle, órdenes activas, potencia dBm y soporte N3",
    connected: false,
    status: "initializing",
    qrDataUrl: null,
    phoneNumber: null,
    lastEventAt: new Date().toISOString(),
    lastError: null,
    socket: null,
    reconnectTimer: null,
  },
};

function resolveMakeWASocket(): typeof baileys.makeWASocket {
  const mod = baileys as unknown as {
    makeWASocket?: typeof baileys.makeWASocket;
    default?: typeof baileys.makeWASocket;
  };
  const fn = mod.makeWASocket || mod.default;
  if (typeof fn !== "function") {
    throw new Error("No se pudo resolver makeWASocket desde @whiskeysockets/baileys");
  }
  return fn;
}

function extractPhoneFromJid(jid: string | undefined | null): string | null {
  if (!jid) return null;
  const userPart = jid.split("@")[0]?.split(":")[0] || "";
  const digits = userPart.replace(/\D/g, "");
  return digits ? `+${digits}` : null;
}

function unwrapMessageContent(raw: WAMessage["message"]): WAMessage["message"] {
  let current = raw;
  for (let i = 0; i < 4 && current; i++) {
    if (current.ephemeralMessage?.message) {
      current = current.ephemeralMessage.message;
      continue;
    }
    if (current.viewOnceMessage?.message) {
      current = current.viewOnceMessage.message;
      continue;
    }
    if (current.viewOnceMessageV2?.message) {
      current = current.viewOnceMessageV2.message;
      continue;
    }
    if (current.viewOnceMessageV2Extension?.message) {
      current = current.viewOnceMessageV2Extension.message;
      continue;
    }
    if (current.documentWithCaptionMessage?.message) {
      current = current.documentWithCaptionMessage.message;
      continue;
    }
    if (current.deviceSentMessage?.message) {
      current = current.deviceSentMessage.message;
      continue;
    }
    if (current.editedMessage?.message) {
      current = current.editedMessage.message;
      continue;
    }
    break;
  }
  return current;
}

function extractMessageText(msg: WAMessage): string {
  const m = unwrapMessageContent(msg.message);
  if (!m) return "";
  if (m.conversation) return m.conversation.trim();
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text.trim();
  if (m.imageMessage?.caption) return m.imageMessage.caption.trim();
  if (m.videoMessage?.caption) return m.videoMessage.caption.trim();
  if (m.documentMessage?.caption) return m.documentMessage.caption.trim();
  if (m.buttonsResponseMessage?.selectedDisplayText) {
    return m.buttonsResponseMessage.selectedDisplayText.trim();
  }
  if (m.listResponseMessage?.title) return m.listResponseMessage.title.trim();
  // Adjuntos sin texto para que queden unificados en la Mesa de Entrada del NOC
  if (m.audioMessage) return m.audioMessage.ptt ? "[Nota de voz]" : "[Audio adjunto]";
  if (m.imageMessage) return "[Imagen adjunta]";
  if (m.videoMessage) return "[Video adjunto]";
  if (m.documentMessage) return `[Documento adjunto: ${m.documentMessage.fileName || "archivo"}]`;
  if (m.stickerMessage) return "[Sticker]";
  if (m.locationMessage || m.liveLocationMessage) return "[Ubicación compartida]";
  if (m.contactMessage || m.contactsArrayMessage) return "[Contacto compartido]";
  return "";
}

async function syncOperatorCommandToNoraCore(params: {
  session: SessionKey;
  phone: string;
  action: "pause" | "resume";
}): Promise<void> {
  const webhookPath = cartridgeState?.cartridge.webhookTarget || "/api/webhooks/whatsapp";
  const normalizedPath = webhookPath.startsWith("/") ? webhookPath : `/${webhookPath}`;
  const candidateBases = Array.from(new Set([NORA_CORE_URL, NORA_CLOUD_URL].filter(Boolean)));
  const payloadBody = JSON.stringify({
    source: "edge-bridge-qr",
    event: "operator_command",
    session: params.session,
    phone: params.phone,
    action: params.action,
    operatorName: "Operador WhatsApp",
    timezone: WA_TIMEZONE,
  });

  for (const baseUrl of candidateBases) {
    const targetUrl = `${baseUrl}${normalizedPath}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(EDGE_BRIDGE_SECRET ? { "x-bridge-secret": EDGE_BRIDGE_SECRET } : {}),
        },
        body: payloadBody,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (res.ok) return;
    } catch {
      clearTimeout(timeoutId);
    }
  }
}

async function syncOutboundToNoraCore(params: {
  session: SessionKey;
  to: string;
  text: string;
  externalMessageId: string | null;
  senderType: "bot" | "operator";
  sentAtIso?: string;
  autoPause?: boolean;
}): Promise<void> {
  const webhookPath = cartridgeState?.cartridge.webhookTarget || "/api/webhooks/whatsapp";
  const normalizedPath = webhookPath.startsWith("/") ? webhookPath : `/${webhookPath}`;
  const candidateBases = Array.from(new Set([NORA_CORE_URL, NORA_CLOUD_URL].filter(Boolean)));
  const payloadBody = JSON.stringify({
    source: "edge-bridge-qr",
    direction: "outbound",
    session: params.session,
    to: params.to,
    text: params.text,
    senderType: params.senderType,
    externalMessageId: params.externalMessageId,
    sentAt: params.sentAtIso || new Date().toISOString(),
    autoPause: params.autoPause !== false,
    timezone: WA_TIMEZONE,
  });

  for (const baseUrl of candidateBases) {
    const targetUrl = `${baseUrl}${normalizedPath}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(EDGE_BRIDGE_SECRET ? { "x-bridge-secret": EDGE_BRIDGE_SECRET } : {}),
        },
        body: payloadBody,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      if (res.ok) return;
    } catch {
      clearTimeout(timeoutId);
    }
  }
}

async function forwardInboundToNoraCore(params: {
  session: SessionKey;
  from: string;
  remoteJid: string;
  pushName: string | null;
  text: string;
  externalMessageId: string | null;
  messageTimestampIso?: string;
  recordOnly?: boolean;
}): Promise<void> {
  if (cartridgeState?.killSwitch || cartridgeState?.active === false) {
    console.warn(`[WA-WORKER:${params.session}] Kill-switch activo; mensaje de ${params.from} ignorado.`);
    return;
  }

  const senderKey = getSenderKey(params.session, params.from);
  const webhookPath = cartridgeState?.cartridge.webhookTarget || "/api/webhooks/whatsapp";
  const normalizedPath = webhookPath.startsWith("/") ? webhookPath : `/${webhookPath}`;
  const candidateBases = Array.from(new Set([NORA_CORE_URL, NORA_CLOUD_URL].filter(Boolean)));

  const payloadBody = JSON.stringify({
    source: "edge-bridge-qr",
    session: params.session,
    from: params.from,
    remoteJid: params.remoteJid,
    pushName: params.pushName,
    text: params.text,
    externalMessageId: params.externalMessageId,
    timestamp: params.messageTimestampIso || new Date().toISOString(),
    recordOnly: Boolean(params.recordOnly),
    timezone: WA_TIMEZONE,
  });

  for (const baseUrl of candidateBases) {
    const targetUrl = `${baseUrl}${normalizedPath}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 18000);
    try {
      const res = await fetch(targetUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(EDGE_BRIDGE_SECRET ? { "x-bridge-secret": EDGE_BRIDGE_SECRET } : {}),
        },
        body: payloadBody,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        const errTxt = await res.text().catch(() => "");
        console.error(
          `[WA-WORKER:${params.session}] Error reenviando a ${targetUrl} (HTTP ${res.status}): ${errTxt.slice(0, 200)}`
        );
        continue;
      }

      const data = (await res.json().catch(() => ({}))) as {
        result?: {
          botSuppressed?: boolean;
          threadStatus?: string;
          replyText?: string;
          outbound?: { delivered?: boolean };
        };
      };

      console.log(
        `[WA-WORKER:${params.session}] Mensaje de ${params.from} procesado por ${targetUrl} OK.${params.recordOnly ? " (recordOnly)" : ""}`
      );

      if (params.recordOnly) return;

      // Si Nora Core generó una respuesta válida y aún no fue entregada por callback (ej. Core en Vercel o timeout local),
      // enviarla inmediatamente desde el socket Baileys al JID exacto (soporta @lid y @s.whatsapp.net).
      const replyText = data?.result?.replyText?.trim();
      const alreadyDelivered = Boolean(data?.result?.outbound?.delivered);
      const botSuppressed = Boolean(data?.result?.botSuppressed);

      markSenderSuppressed(senderKey, botSuppressed);

      if (botSuppressed) {
        console.warn(
          `🔇 [WA-WORKER:${params.session}] Bot silenciado por Mesa de Entrada (requires_human) para ${params.from}. Reactivá la IA en /noc -> Mesa de Entrada.`
        );
        return;
      }

      if (!WA_AUTO_REPLY_ENABLED) {
        if (replyText) {
          console.warn(
            `🛑 [WA-WORKER:${params.session}] Kill switch WA_AUTO_REPLY_ENABLED=false activo; respuesta automática bloqueada para ${params.from}.`
          );
        }
        return;
      }

      if (replyText && !alreadyDelivered) {
        const singleBubbleText = formatSingleBubbleReply(replyText);
        const isFallback = isFallbackOrIntermittencyReply(singleBubbleText);
        const gate = canReplyToSender(senderKey, singleBubbleText, isFallback);

        if (!gate.allowed) {
          console.log(
            `⏳ [WA-WORKER:${params.session}] Respuesta omitida para ${params.from} por ${gate.reason}.`
          );
          return;
        }

        const targetSession = sessions[params.session];
        if (targetSession.connected && targetSession.socket) {
          await enqueueHumanizedSend(async () => {
            if (!WA_AUTO_REPLY_ENABLED || !targetSession.connected || !targetSession.socket) return;
            try {
              const sent = await targetSession.socket.sendMessage(params.remoteJid, {
                text: singleBubbleText,
              });
              const sentId = sent?.key?.id || null;
              rememberBotSentId(sentId);
              recordSenderReply(senderKey, singleBubbleText, isFallback);
              void syncOutboundToNoraCore({
                session: params.session,
                to: params.from,
                text: singleBubbleText,
                externalMessageId: sentId,
                senderType: "bot",
                sentAtIso: new Date().toISOString(),
              });
              console.log(
                `📤 [WA-WORKER:${params.session}] Respuesta consolidada entregada a ${params.remoteJid} (ID: ${sentId || "ok"})`
              );
            } catch (sendErr) {
              console.error(
                `[WA-WORKER:${params.session}] Error entregando respuesta directa a ${params.remoteJid}:`,
                sendErr instanceof Error ? sendErr.message : String(sendErr)
              );
            }
          });
        }
      }
      return;
    } catch (err) {
      clearTimeout(timeoutId);
      console.error(
        `[WA-WORKER:${params.session}] No se pudo contactar al servicio de atención:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  // Derivación limpia ante falla total del Core: respetando kill switch duro y freno anti-repetición
  if (params.recordOnly) return;
  if (!WA_AUTO_REPLY_ENABLED) {
    console.warn(
      `🛑 [WA-WORKER:${params.session}] Kill switch WA_AUTO_REPLY_ENABLED=false activo; derivación automática omitida para ${params.from}.`
    );
    return;
  }

  if (params.session === "public") {
    const escalationText = buildCleanEscalationMessage();
    const gate = canReplyToSender(senderKey, escalationText, true);
    if (!gate.allowed) {
      console.log(
        `⏳ [WA-WORKER:public] Aviso de derivación omitido para ${params.from} por ${gate.reason}.`
      );
      return;
    }
    const targetSession = sessions[params.session];
    if (targetSession.connected && targetSession.socket) {
      await enqueueHumanizedSend(async () => {
        if (!WA_AUTO_REPLY_ENABLED || !targetSession.connected || !targetSession.socket) return;
        try {
          const sent = await targetSession.socket.sendMessage(params.remoteJid, {
            text: escalationText,
          });
          const sentId = sent?.key?.id || null;
          rememberBotSentId(sentId);
          recordSenderReply(senderKey, escalationText, true);
          void syncOutboundToNoraCore({
            session: params.session,
            to: params.from,
            text: escalationText,
            externalMessageId: sentId,
            senderType: "bot",
            sentAtIso: new Date().toISOString(),
          });
          console.log(
            `📤 [WA-WORKER:public] Derivación única entregada a ${params.remoteJid} (ID: ${sentId || "ok"})`
          );
        } catch (sendErr) {
          console.error(
            `[WA-WORKER:public] Error entregando derivación a ${params.remoteJid}:`,
            sendErr instanceof Error ? sendErr.message : String(sendErr)
          );
        }
      });
    }
  }
}

/**
 * Inicia y mantiene viva una sesión de Baileys con credenciales persistentes en .sessions/<sessionKey>
 */
async function startBaileysSession(sessionKey: SessionKey): Promise<void> {
  const state = sessions[sessionKey];

  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }

  const sessionDir = path.join(SESSIONS_ROOT, sessionKey);
  fs.mkdirSync(sessionDir, { recursive: true });

  try {
    const { state: authState, saveCreds } = await baileys.useMultiFileAuthState(sessionDir);
    const { version } = await baileys.fetchLatestBaileysVersion().catch(() => ({
      version: [2, 3000, 1020608496] as [number, number, number],
    }));

    const makeWASocket = resolveMakeWASocket();
    const sock = makeWASocket({
      version,
      auth: authState,
      logger,
      printQRInTerminal: false,
      browser: baileys.Browsers.ubuntu(
        sessionKey === "public" ? "Caralita-Publico" : "Nora-Tecnicos"
      ),
      markOnlineOnConnect: false,
      syncFullHistory: false,
      shouldIgnoreJid: (jid: string) =>
        !jid || jid === "status@broadcast" || jid.endsWith("@broadcast") || jid.endsWith("@newsletter"),
    });

    state.socket = sock;
    state.status = "initializing";
    state.lastError = null;
    state.lastEventAt = new Date().toISOString();

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;
      state.lastEventAt = new Date().toISOString();

      if (qr) {
        try {
          state.qrDataUrl = await QRCode.toDataURL(qr, {
            width: 300,
            margin: 2,
            color: { dark: "#0f172a", light: "#ffffff" },
          });
          state.connected = false;
          state.status = "qr_ready";
          state.phoneNumber = null;
          console.log(
            `📱 [WA-WORKER:${sessionKey}] QR listo para vincular en http://localhost:${WORKER_PORT}/qr`
          );
          void pushQrStatusToCloud(`qr:${sessionKey}`);
        } catch (qrErr) {
          state.lastError = qrErr instanceof Error ? qrErr.message : String(qrErr);
        }
      }

      if (connection === "open") {
        state.connected = true;
        state.status = "connected";
        state.qrDataUrl = null;
        state.lastError = null;
        state.phoneNumber = extractPhoneFromJid(sock.user?.id);
        sessionOpenedAtMs[sessionKey] = Date.now();
        console.log(
          `✅ [WA-WORKER:${sessionKey}] CONECTADA — Número vinculado: ${state.phoneNumber || "desconocido"}`
        );
        void pushQrStatusToCloud(`open:${sessionKey}`);
      }

      if (connection === "close") {
        state.connected = false;
        state.socket = null;
        const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
          ?.statusCode;
        const isLoggedOut = statusCode === baileys.DisconnectReason.loggedOut;

        if (isLoggedOut) {
          state.status = "logged_out";
          state.qrDataUrl = null;
          state.phoneNumber = null;
          state.lastError = "Sesión cerrada desde el teléfono. Limpiando credenciales para generar nuevo QR...";
          console.warn(
            `⚠️ [WA-WORKER:${sessionKey}] LoggedOut detectado. Limpiando ${sessionDir} y regenerando QR...`
          );
          try {
            fs.rmSync(sessionDir, { recursive: true, force: true });
          } catch {
            // ignorar error de borrado
          }
          void pushQrStatusToCloud(`logged_out:${sessionKey}`);
          state.reconnectTimer = setTimeout(() => {
            startBaileysSession(sessionKey).catch(console.error);
          }, 3000);
        } else {
          state.status = "reconnecting";
          state.lastError = `Desconexión temporal (code=${statusCode ?? "unknown"}). Reintentando...`;
          console.warn(
            `🔄 [WA-WORKER:${sessionKey}] Desconexión (code=${statusCode ?? "unknown"}). Reconectando en 4s...`
          );
          void pushQrStatusToCloud(`close:${sessionKey}`);
          state.reconnectTimer = setTimeout(() => {
            startBaileysSession(sessionKey).catch(console.error);
          }, 4000);
        }
      }
    });

    // Registro unificado de llamadas de WhatsApp en Mesa de Entrada del NOC (recordOnly)
    sock.ev.on("call", async (calls) => {
      for (const call of calls) {
        const callJid = call.from || call.chatId || "";
        if (!callJid || callJid.endsWith("@g.us")) continue;
        const callerPhone = extractPhoneFromJid(callJid);
        if (!callerPhone) continue;
        const statusLabel =
          call.status === "offer"
            ? "entrante"
            : call.status === "timeout"
            ? "perdida"
            : call.status === "reject"
            ? "rechazada"
            : call.status || "evento";
        const callKey = `call:${call.id || callJid}:${statusLabel}`;
        if (!markMessageProcessed(callKey)) continue;

        console.log(`📞 [WA-WORKER:${sessionKey}] Llamada (${statusLabel}) de ${callerPhone} registrada en NOC.`);
        void forwardInboundToNoraCore({
          session: sessionKey,
          from: callerPhone,
          remoteJid: callJid,
          pushName: null,
          text: `[Llamada de WhatsApp ${statusLabel} — seguimiento exclusivamente por WhatsApp]`,
          externalMessageId: call.id ? `call-${call.id}-${statusLabel}` : null,
          messageTimestampIso: call.date ? new Date(call.date).toISOString() : new Date().toISOString(),
          recordOnly: true,
        });
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      // Anti-ban: SOLO mensajes nuevos en vivo (nunca procesar cola histórica/offline type=append al reconectar)
      if (type !== "notify") return;

      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);
      const ownPhoneDigits = (state.phoneNumber || extractPhoneFromJid(sock.user?.id) || "").replace(/\D/g, "");
      const ownLidDigits = extractPhoneFromJid(
        (sock.user as { lid?: string } | undefined)?.lid
      )?.replace(/\D/g, "");

      for (const msg of messages) {
        const remoteJid = msg.key.remoteJid || "";
        const externalMessageId = msg.key.id || null;
        if (!remoteJid) continue;
        if (remoteJid === "status@broadcast" || remoteJid.endsWith("@broadcast") || remoteJid.endsWith("@newsletter")) {
          continue;
        }
        // Nunca procesar mensajes que acabamos de enviar nosotros como bot
        if (externalMessageId && botSentMessageIds.has(externalMessageId)) continue;

        if (remoteJid.endsWith("@g.us")) {
          const groupText = extractMessageText(msg);
          if (sessionKey === "public" && groupText && matchesPublicTrigger(groupText)) {
            console.log(
              `🛡️ [WA-WORKER:public] Mensaje con seña ignorado porque llegó en un GRUPO (${remoteJid}): "${groupText.slice(0, 45)}"`
            );
          }
          continue;
        }

        // Intervención humana desde WhatsApp Web / teléfono: comandos /pausar y /reanudar + auto-pausa + sync al NOC
        if (msg.key.fromMe) {
          const remoteDigits = (extractPhoneFromJid(remoteJid) || "").replace(/\D/g, "");
          const isSelfChat =
            Boolean(remoteDigits) &&
            (remoteDigits === ownPhoneDigits || (Boolean(ownLidDigits) && remoteDigits === ownLidDigits));
          if (!isSelfChat) {
            const operatorText = extractMessageText(msg);
            const targetPhone = extractPhoneFromJid(remoteJid);
            if (!operatorText || !targetPhone) continue;
            if (!markMessageProcessed(externalMessageId)) continue;

            const senderKey = getSenderKey(sessionKey, targetPhone);
            const cmd = parseOperatorCommand(operatorText);
            if (cmd) {
              markSenderSuppressed(senderKey, cmd === "pause");
              console.log(
                `🎛️ [WA-WORKER:${sessionKey}] Comando de operador "${cmd}" desde WhatsApp para ${targetPhone}.`
              );
              void syncOperatorCommandToNoraCore({
                session: sessionKey,
                phone: targetPhone,
                action: cmd,
              });
              continue;
            }

            // Auto-pausa al detectar intervención humana real y registro unificado en el NOC
            markSenderSuppressed(senderKey, true);
            const rawOpTs = msg.messageTimestamp as unknown;
            const opTsSec =
              typeof rawOpTs === "number"
                ? rawOpTs
                : typeof rawOpTs === "object" && rawOpTs !== null && "toNumber" in rawOpTs && typeof (rawOpTs as { toNumber: () => number }).toNumber === "function"
                ? (rawOpTs as { toNumber: () => number }).toNumber()
                : Number(rawOpTs || nowSec);
            console.log(
              `🧑‍💻 [WA-WORKER:${sessionKey}] Intervención humana detectada para ${targetPhone} — auto-pausa activa y sincronizado al NOC.`
            );
            void syncOutboundToNoraCore({
              session: sessionKey,
              to: targetPhone,
              text: operatorText,
              externalMessageId,
              senderType: "operator",
              sentAtIso: new Date(opTsSec * 1000).toISOString(),
              autoPause: true,
            });
            continue;
          }
        }

        // Anti-ráfaga al reconectar: descartar mensajes emitidos antes de abrir la sesión o con >120s de antigüedad
        const rawTs = msg.messageTimestamp as unknown;
        const msgTs =
          typeof rawTs === "number"
            ? rawTs
            : typeof rawTs === "object" && rawTs !== null && "toNumber" in rawTs && typeof (rawTs as { toNumber: () => number }).toNumber === "function"
            ? (rawTs as { toNumber: () => number }).toNumber()
            : Number(rawTs || nowSec);
        const ageSec = nowSec - msgTs;
        const openedAtSec = Math.floor((sessionOpenedAtMs[sessionKey] || 0) / 1000);
        if (ageSec > 120 || (openedAtSec > 0 && msgTs < openedAtSec - 5)) {
          console.log(
            `⏱️ [WA-WORKER:${sessionKey}] Mensaje descartado por antigüedad (age=${ageSec}s) de ${remoteJid}`
          );
          continue;
        }

        const text = extractMessageText(msg);
        if (!text) continue;

        if (!markMessageProcessed(externalMessageId)) continue;

        // Soportar tanto @s.whatsapp.net como @lid (preferir remoteJidAlt/senderPn @s.whatsapp.net para evitar rechazo smax-invalid 479)
        const keyExt = msg.key as typeof msg.key & { remoteJidAlt?: string; senderPn?: string };
        const altPnJid =
          remoteJid.endsWith("@lid") && (keyExt.remoteJidAlt || keyExt.senderPn)
            ? String(keyExt.remoteJidAlt || keyExt.senderPn)
            : null;
        const replyJid =
          altPnJid && altPnJid.includes("@s.whatsapp.net") ? altPnJid : remoteJid;
        const from = extractPhoneFromJid(replyJid) || extractPhoneFromJid(remoteJid);
        if (!from) continue;

        // Registrar JID preferido para respuestas salientes
        const fromDigits = from.replace(/\D/g, "");
        if (fromDigits) {
          lastJidByPhone.set(fromDigits, replyJid);
        }
        const lidDigits = extractPhoneFromJid(remoteJid)?.replace(/\D/g, "");
        if (lidDigits) {
          lastJidByPhone.set(lidDigits, replyJid);
        }

        const pushName = msg.pushName || null;
        const messageTimestampIso = new Date(msgTs * 1000).toISOString();

        // Filtro por palabra seña en sesión pública: registra SIEMPRE en el NOC (recordOnly) para no perder mensajes respecto a WhatsApp Web
        if (sessionKey === "public" && !matchesPublicTrigger(text)) {
          console.log(
            `📝 [WA-WORKER:public] Registrado en NOC (sin seña "${PUBLIC_TRIGGER_KEYWORD}") de ${from}: "${text.slice(0, 45)}"`
          );
          void forwardInboundToNoraCore({
            session: sessionKey,
            from,
            remoteJid: replyJid,
            pushName,
            text,
            externalMessageId,
            messageTimestampIso,
            recordOnly: true,
          });
          continue;
        }

        console.log(
          `💬 [WA-WORKER:${sessionKey}] Entrante de ${from} [in=${remoteJid} -> reply=${replyJid}] (${pushName || "Sin nombre"}): "${text.slice(0, 80)}"`
        );

        const dispatchTurn = async (turn: {
          from: string;
          remoteJid: string;
          pushName: string | null;
          text: string;
          externalMessageId: string | null;
          messageTimestampIso: string;
        }) => {
          if (WA_AUTO_REPLY_ENABLED) {
            sock.sendPresenceUpdate("composing", turn.remoteJid).catch(() => {});
          }
          await forwardInboundToNoraCore({
            session: sessionKey,
            from: turn.from,
            remoteJid: turn.remoteJid,
            pushName: turn.pushName,
            text: turn.text,
            externalMessageId: turn.externalMessageId,
            messageTimestampIso: turn.messageTimestampIso,
          });
          if (WA_AUTO_REPLY_ENABLED) {
            sock.sendPresenceUpdate("paused", turn.remoteJid).catch(() => {});
          }
        };

        if (DEBOUNCE_MS <= 0) {
          await dispatchTurn({
            from,
            remoteJid: replyJid,
            pushName,
            text,
            externalMessageId,
            messageTimestampIso,
          });
          continue;
        }

        const senderKey = getSenderKey(sessionKey, from);
        const existingBatch = pendingDebounceBySender.get(senderKey);
        if (existingBatch) {
          clearTimeout(existingBatch.timer);
          if (existingBatch.texts[existingBatch.texts.length - 1] !== text) {
            existingBatch.texts.push(text);
          }
          existingBatch.remoteJid = replyJid;
          existingBatch.pushName = pushName || existingBatch.pushName;
          existingBatch.externalMessageId = externalMessageId || existingBatch.externalMessageId;
          existingBatch.messageTimestampIso = messageTimestampIso;
          existingBatch.timer = setTimeout(() => {
            pendingDebounceBySender.delete(senderKey);
            const consolidatedText = existingBatch.texts.join("\n").trim();
            void dispatchTurn({
              from: existingBatch.from,
              remoteJid: existingBatch.remoteJid,
              pushName: existingBatch.pushName,
              text: consolidatedText,
              externalMessageId: existingBatch.externalMessageId,
              messageTimestampIso: existingBatch.messageTimestampIso,
            });
          }, DEBOUNCE_MS);
        } else {
          const batch: PendingSenderBatch = {
            session: sessionKey,
            from,
            remoteJid: replyJid,
            pushName,
            texts: [text],
            externalMessageId,
            messageTimestampIso,
            timer: setTimeout(() => {
              pendingDebounceBySender.delete(senderKey);
              const consolidatedText = batch.texts.join("\n").trim();
              void dispatchTurn({
                from: batch.from,
                remoteJid: batch.remoteJid,
                pushName: batch.pushName,
                text: consolidatedText,
                externalMessageId: batch.externalMessageId,
                messageTimestampIso: batch.messageTimestampIso,
              });
            }, DEBOUNCE_MS),
          };
          pendingDebounceBySender.set(senderKey, batch);
        }
      }
    });
  } catch (err) {
    state.connected = false;
    state.status = "reconnecting";
    state.lastError = err instanceof Error ? err.message : String(err);
    console.error(`[WA-WORKER:${sessionKey}] Error iniciando sesión:`, state.lastError);
    state.reconnectTimer = setTimeout(() => {
      startBaileysSession(sessionKey).catch(console.error);
    }, 6000);
  }
}

function serializeStatus() {
  const serializeSession = (s: SessionRuntimeState) => ({
    session: s.session,
    label: s.label,
    roleDescription: s.roleDescription,
    connected: s.connected,
    status: s.status,
    qrDataUrl: s.qrDataUrl,
    phoneNumber: s.phoneNumber,
    lastEventAt: s.lastEventAt,
    lastError: s.lastError,
  });

  return {
    ok: true,
    service: "nora-edge-bridge-wa-qr-worker",
    workerPort: WORKER_PORT,
    coreUrl: NORA_CORE_URL,
    autoReplyEnabled: WA_AUTO_REPLY_ENABLED,
    timezone: WA_TIMEZONE,
    cubeDiscovery,
    cartridge: cartridgeState,
    sessions: {
      public: serializeSession(sessions.public),
      tech: serializeSession(sessions.tech),
    },
  };
}

function renderQrDashboardHtml(): string {
  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Nora Edge Bridge • Emparejamiento Dual QR</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #020617;
      --panel: #0f172a;
      --panel-2: #111827;
      --border: #1e293b;
      --cyan: #06b6d4;
      --cyan-soft: rgba(6, 182, 212, 0.14);
      --emerald: #10b981;
      --emerald-soft: rgba(16, 185, 129, 0.14);
      --amber: #f59e0b;
      --rose: #f43f5e;
      --text: #f8fafc;
      --muted: #94a3b8;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: radial-gradient(circle at 20% 0%, rgba(6,182,212,0.12), transparent 45%), var(--bg);
      color: var(--text);
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      min-height: 100vh;
      padding: 28px 20px 48px;
    }
    .container { max-width: 1120px; margin: 0 auto; }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--border);
      margin-bottom: 24px;
    }
    .brand h1 {
      font-size: 22px;
      font-weight: 800;
      letter-spacing: -0.02em;
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 999px;
      background: var(--cyan);
      box-shadow: 0 0 12px var(--cyan);
    }
    .brand p { color: var(--muted); font-size: 13px; margin-top: 4px; }
    .assembly-bar {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
      gap: 12px;
      margin-bottom: 26px;
    }
    .stat-card {
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 14px 16px;
    }
    .stat-label {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.14em;
      color: var(--muted);
      font-weight: 700;
    }
    .stat-val {
      font-size: 15px;
      font-weight: 700;
      margin-top: 6px;
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .stat-sub { font-size: 11px; color: var(--muted); margin-top: 4px; font-family: ui-monospace, monospace; }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }
    .badge-cyan { background: var(--cyan-soft); color: #67e8f9; border: 1px solid rgba(6,182,212,0.35); }
    .badge-green { background: var(--emerald-soft); color: #34d399; border: 1px solid rgba(16,185,129,0.4); }
    .badge-amber { background: rgba(245,158,11,0.14); color: #fbbf24; border: 1px solid rgba(245,158,11,0.35); }
    .badge-rose { background: rgba(244,63,94,0.14); color: #fb7185; border: 1px solid rgba(244,63,94,0.35); }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(340px, 1fr));
      gap: 20px;
    }
    .card {
      background: linear-gradient(180deg, rgba(15,23,42,0.95), rgba(2,6,23,0.95));
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 22px;
      display: flex;
      flex-direction: column;
      gap: 16px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.45);
    }
    .card-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .card-title { font-size: 17px; font-weight: 800; color: #fff; }
    .card-desc { font-size: 12px; color: var(--muted); margin-top: 4px; }
    .session-pill { font-family: ui-monospace, monospace; font-size: 11px; color: #38bdf8; }
    .qr-stage {
      min-height: 290px;
      border-radius: 16px;
      border: 1px dashed #334155;
      background: rgba(2, 6, 23, 0.75);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 20px;
      text-align: center;
      gap: 12px;
    }
    .qr-stage img {
      width: 240px;
      height: 240px;
      border-radius: 14px;
      background: #fff;
      padding: 8px;
      box-shadow: 0 0 30px rgba(6, 182, 212, 0.2);
    }
    .connected-box {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 10px;
    }
    .connected-icon {
      width: 64px;
      height: 64px;
      border-radius: 999px;
      background: var(--emerald-soft);
      border: 2px solid var(--emerald);
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 28px;
      color: var(--emerald);
    }
    .phone-num {
      font-family: ui-monospace, monospace;
      font-size: 20px;
      font-weight: 800;
      color: #ecfdf5;
    }
    .footer-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 11px;
      color: var(--muted);
      border-top: 1px solid var(--border);
      padding-top: 12px;
      font-family: ui-monospace, monospace;
    }
    .error-msg { font-size: 11px; color: #fda4af; max-width: 300px; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div class="brand">
        <h1><span class="dot"></span> NORA EDGE BRIDGE · NOC QR PANEL</h1>
        <p>Ensamble automático no invasivo · Doble Canal WhatsApp QR + Auto-Discovery CUBE</p>
      </div>
      <div id="sync-indicator" class="badge badge-cyan">Sincronizando estado...</div>
    </header>

    <section class="assembly-bar">
      <div class="stat-card">
        <div class="stat-label">Cartucho Remoto (Tenant)</div>
        <div class="stat-val" id="cartridge-name">—</div>
        <div class="stat-sub" id="cartridge-source">Cargando...</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Estado / Kill-Switch</div>
        <div class="stat-val" id="cartridge-active">—</div>
        <div class="stat-sub" id="core-url">Core: —</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Auto-Discovery CUBE</div>
        <div class="stat-val" id="cube-mode">—</div>
        <div class="stat-sub" id="cube-reason">Escaneando entorno...</div>
      </div>
    </section>

    <main class="grid">
      <article class="card" id="card-public">
        <div class="card-head">
          <div>
            <div class="card-title">Línea 1: Caralita Público</div>
            <div class="card-desc">Atención de abonados, reclamos FTTH, planes y cobranzas</div>
          </div>
          <span id="badge-public" class="badge badge-amber">Iniciando</span>
        </div>
        <div class="qr-stage" id="stage-public">
          <div style="color:#94a3b8;font-size:13px;">Generando código QR de WhatsApp...</div>
        </div>
        <div class="footer-meta">
          <span class="session-pill">session: "public"</span>
          <span id="time-public">—</span>
        </div>
      </article>

      <article class="card" id="card-tech">
        <div class="card-head">
          <div>
            <div class="card-title">Línea 2: Nora Técnicos</div>
            <div class="card-desc">Cuadrillas en calle, órdenes activas, potencia dBm y soporte N3</div>
          </div>
          <span id="badge-tech" class="badge badge-amber">Iniciando</span>
        </div>
        <div class="qr-stage" id="stage-tech">
          <div style="color:#94a3b8;font-size:13px;">Generando código QR de WhatsApp...</div>
        </div>
        <div class="footer-meta">
          <span class="session-pill">session: "tech"</span>
          <span id="time-tech">—</span>
        </div>
      </article>
    </main>
  </div>

  <script>
    function renderSession(key, s) {
      const badge = document.getElementById("badge-" + key);
      const stage = document.getElementById("stage-" + key);
      const timeEl = document.getElementById("time-" + key);

      if (timeEl && s.lastEventAt) {
        timeEl.textContent = "Evento: " + new Date(s.lastEventAt).toLocaleTimeString("es-AR", {
          timeZone: "America/Argentina/Buenos_Aires",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        });
      }

      if (s.connected) {
        badge.className = "badge badge-green";
        badge.textContent = "CONECTADA";
        stage.innerHTML =
          '<div class="connected-box">' +
            '<div class="connected-icon">✓</div>' +
            '<div class="badge badge-green">SESIÓN ACTIVA</div>' +
            '<div class="phone-num">' + (s.phoneNumber || "Número vinculado") + '</div>' +
            '<div style="font-size:12px;color:#94a3b8;">Escuchando mensajes entrantes en tiempo real</div>' +
          '</div>';
        return;
      }

      if (s.qrDataUrl) {
        badge.className = "badge badge-cyan";
        badge.textContent = "ESCANEAR QR";
        stage.innerHTML =
          '<img src="' + s.qrDataUrl + '" alt="QR ' + key + '" />' +
          '<div style="font-size:12px;color:#cbd5e1;">Abrí WhatsApp → Dispositivos vinculados → Vincular dispositivo</div>';
        return;
      }

      badge.className = s.status === "logged_out" ? "badge badge-rose" : "badge badge-amber";
      badge.textContent = (s.status || "iniciando").toUpperCase();
      stage.innerHTML =
        '<div style="color:#94a3b8;font-size:13px;">Preparando socket Baileys (' + s.status + ')...</div>' +
        (s.lastError ? '<div class="error-msg">' + s.lastError + '</div>' : "");
    }

    async function refreshStatus() {
      const syncEl = document.getElementById("sync-indicator");
      try {
        const res = await fetch("/status", { cache: "no-store" });
        const data = await res.json();

        syncEl.className = "badge badge-green";
        syncEl.textContent = "LIVE • :" + data.workerPort;

        const cart = data.cartridge;
        if (cart) {
          document.getElementById("cartridge-name").textContent = cart.cartridge?.ispName || "CARALE";
          document.getElementById("cartridge-source").textContent =
            "Origen: " + cart.source + " • v" + (cart.cartridge?.version || "1.0");
          document.getElementById("cartridge-active").innerHTML = cart.killSwitch || !cart.active
            ? '<span class="badge badge-rose">KILL-SWITCH ACTIVO</span>'
            : '<span class="badge badge-green">ACTIVO</span>';
          document.getElementById("core-url").textContent = "Core: " + cart.coreUrl;
        }

        const cube = data.cubeDiscovery;
        if (cube) {
          document.getElementById("cube-mode").innerHTML = cube.mode === "live"
            ? '<span class="badge badge-green">LIVE (' + cube.adapter + ')</span>'
            : '<span class="badge badge-amber">MOCK (' + cube.adapter + ')</span>';
          document.getElementById("cube-reason").textContent = cube.targetUrl || cube.reason;
        }

        if (data.sessions?.public) renderSession("public", data.sessions.public);
        if (data.sessions?.tech) renderSession("tech", data.sessions.tech);
      } catch (e) {
        syncEl.className = "badge badge-rose";
        syncEl.textContent = "WORKER OFFLINE";
      }
    }

    refreshStatus();
    setInterval(refreshStatus, 3000);
  </script>
</body>
</html>`;
}

async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk.toString();
      if (raw.length > 1024 * 1024) {
        reject(new Error("Payload excede límite de 1MB"));
      }
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("JSON inválido en el cuerpo de la solicitud"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, statusCode: number, payload: unknown): void {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(payload));
}

function createWorkerHttpServer(): http.Server {
  return http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = urlObj.pathname;

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, x-bridge-secret, x-tenant-token",
      });
      res.end();
      return;
    }

    if (req.method === "GET" && (pathname === "/" || pathname === "/qr")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderQrDashboardHtml());
      return;
    }

    if (req.method === "GET" && pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        service: "nora-edge-bridge-wa-qr-worker",
        uptimeSeconds: Math.floor(process.uptime()),
        sessions: {
          public: {
            status: sessions.public.status,
            connected: sessions.public.connected,
          },
          tech: {
            status: sessions.tech.status,
            connected: sessions.tech.connected,
          },
        },
        timestamp: new Date().toISOString(),
      });
    }

    if (req.method === "GET" && pathname === "/status") {
      sendJson(res, 200, serializeStatus());
      return;
    }

    if (req.method === "POST" && pathname === "/api/whatsapp/send") {
      const incomingSecret = String(req.headers["x-bridge-secret"] || "").trim();
      if (EDGE_BRIDGE_SECRET && incomingSecret !== EDGE_BRIDGE_SECRET) {
        sendJson(res, 401, { ok: false, error: "x-bridge-secret inválido o ausente." });
        return;
      }

      if (cartridgeState?.killSwitch || cartridgeState?.active === false) {
        sendJson(res, 403, { ok: false, error: "Bridge deshabilitado por kill-switch del tenant." });
        return;
      }

      try {
        const body = await readJsonBody(req);
        const sessionKey: SessionKey = body.session === "tech" ? "tech" : "public";
        const toRaw = String(body.to || "").trim();
        const text = String(body.text || "").trim();

        if (!toRaw || !text) {
          sendJson(res, 400, { ok: false, error: "Los campos 'to' y 'text' son obligatorios." });
          return;
        }

        const targetSession = sessions[sessionKey];
        if (!targetSession.connected || !targetSession.socket) {
          sendJson(res, 503, {
            ok: false,
            error: `La sesión WhatsApp "${sessionKey}" (${targetSession.label}) no está conectada.`,
            status: targetSession.status,
          });
          return;
        }

        const cleanDigits = toRaw.replace(/\D/g, "");
        if (!toRaw.includes("@") && cleanDigits.length < 8) {
          sendJson(res, 400, { ok: false, error: `Número destino inválido: "${toRaw}"` });
          return;
        }

        const jid = toRaw.includes("@")
          ? toRaw
          : lastJidByPhone.get(cleanDigits) || `${cleanDigits}@s.whatsapp.net`;
        const sent = await targetSession.socket.sendMessage(jid, { text });
        const sentId = sent?.key?.id || null;
        rememberBotSentId(sentId);

        const normalizedTo = `+${cleanDigits || toRaw.replace(/\D/g, "")}`;
        const senderType: "bot" | "operator" = body.senderType === "bot" ? "bot" : "operator";
        if (body.skipNocSync !== true) {
          void syncOutboundToNoraCore({
            session: sessionKey,
            to: normalizedTo,
            text,
            externalMessageId: sentId,
            senderType,
            sentAtIso: new Date().toISOString(),
          });
        }

        console.log(`📤 [WA-WORKER:${sessionKey}] Enviado a ${jid} (ID: ${sentId})`);
        sendJson(res, 200, {
          ok: true,
          session: sessionKey,
          to: normalizedTo,
          messageId: sentId,
        });
      } catch (err) {
        console.error("[WA-WORKER SEND ERROR]:", err);
        sendJson(res, 500, {
          ok: false,
          error: err instanceof Error ? err.message : "Error interno enviando mensaje WhatsApp",
        });
      }
      return;
    }

    sendJson(res, 404, { ok: false, error: `Ruta no encontrada: ${pathname}` });
  });
}

async function pushQrStatusToCloud(trigger = "interval"): Promise<void> {
  if (cloudPushInFlight && trigger === "interval") return;
  cloudPushInFlight = true;

  const bodyPayload = JSON.stringify({
    cartridge: cartridgeState,
    cubeDiscovery,
    sessions: {
      public: {
        status: sessions.public.status,
        connected: sessions.public.connected,
        qrDataUrl: sessions.public.qrDataUrl,
        phoneNumber: sessions.public.phoneNumber,
        lastEventAt: sessions.public.lastEventAt,
      },
      tech: {
        status: sessions.tech.status,
        connected: sessions.tech.connected,
        qrDataUrl: sessions.tech.qrDataUrl,
        phoneNumber: sessions.tech.phoneNumber,
        lastEventAt: sessions.tech.lastEventAt,
      },
    },
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(EDGE_BRIDGE_SECRET ? { "x-bridge-secret": EDGE_BRIDGE_SECRET } : {}),
  };

  const targets = Array.from(new Set([NORA_CLOUD_URL, NORA_CORE_URL].filter(Boolean)));

  try {
    await Promise.all(
      targets.map(async (baseUrl) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4000);
        try {
          const res = await fetch(`${baseUrl}/api/bridge/qr-status`, {
            method: "POST",
            headers,
            body: bodyPayload,
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (baseUrl === NORA_CLOUD_URL) {
            if (res.ok && lastCloudPushOk !== true) {
              console.log(`☁️ [CLOUD SYNC] Estado QR sincronizado con ${NORA_CLOUD_URL} OK.`);
              lastCloudPushOk = true;
            } else if (!res.ok && lastCloudPushOk !== false) {
              console.warn(`⚠️ [CLOUD SYNC] ${NORA_CLOUD_URL} respondió HTTP ${res.status}.`);
              lastCloudPushOk = false;
            }
          }
        } catch (err) {
          clearTimeout(timer);
          if (baseUrl === NORA_CLOUD_URL && lastCloudPushOk !== false) {
            console.warn(
              `⚠️ [CLOUD SYNC] No se pudo empujar estado QR a ${NORA_CLOUD_URL}: ${
                err instanceof Error ? err.message : String(err)
              }`
            );
            lastCloudPushOk = false;
          }
        }
      })
    );
  } finally {
    cloudPushInFlight = false;
  }
}

async function bootstrap(): Promise<void> {
  console.log("==================================================================");
  console.log("🚀 NORA EDGE BRIDGE — DUAL WHATSAPP QR WORKER");
  console.log("==================================================================");

  // 1. Auto-Descubrimiento no invasivo de ISPCube
  cubeDiscovery = await discoverCubeEnvironment();
  console.log(
    `🔍 [AUTO-DISCOVERY CUBE] Modo: ${cubeDiscovery.mode.toUpperCase()} (${cubeDiscovery.adapter})`
  );
  console.log(`   ↳ Detalle: ${cubeDiscovery.reason}`);
  if (cubeDiscovery.lanSubnetsDetected.length > 0) {
    console.log(`   ↳ Subredes LAN detectadas: ${cubeDiscovery.lanSubnetsDetected.join(", ")}`);
  }

  // 2. Hidratación de Cartucho Remoto desde Nora Core
  cartridgeState = await hydrateRemoteCartridge(TENANT_TOKEN, NORA_CORE_URL);
  console.log(
    `📦 [CARTRIDGE] Tenant: ${cartridgeState.cartridge.ispName} | Origen: ${cartridgeState.source} | Activo: ${
      cartridgeState.active ? "SÍ" : "NO (KILL-SWITCH)"
    }`
  );
  if (cartridgeState.error) {
    console.warn(`   ↳ Aviso: ${cartridgeState.error}`);
  }

  // 3. Levantar servidor HTTP en :3030 (/qr, /status, /api/whatsapp/send)
  const server = createWorkerHttpServer();
  server.listen(WORKER_PORT, "0.0.0.0", () => {
    console.log(`🌐 [HTTP SERVER] Panel QR activo en: http://localhost:${WORKER_PORT}/qr`);
    console.log(`📊 [HTTP SERVER] Estado JSON en:     http://localhost:${WORKER_PORT}/status`);
    console.log(
      `📤 [HTTP SERVER] Outbound API en:    POST http://localhost:${WORKER_PORT}/api/whatsapp/send`
    );
    console.log(`☁️ [CLOUD SYNC]  Destino nube:       ${NORA_CLOUD_URL}/api/bridge/qr-status`);
    console.log(
      `🛡️ [ANTI-BAN]    Seña pública:       ${
        PUBLIC_TRIGGER_KEYWORD ? `"${PUBLIC_TRIGGER_KEYWORD}" (solo responde si la nombran)` : "DESACTIVADA (responde todo)"
      } | Tope: ${MAX_REPLIES_PER_MIN} msg/min | Auto-Reply: ${
        WA_AUTO_REPLY_ENABLED ? "ACTIVO" : "BLOQUEADO (WA_AUTO_REPLY_ENABLED=false)"
      } | TZ: ${WA_TIMEZONE}`
    );
    console.log("==================================================================");
  });

  // 4. Iniciar las 2 sesiones independientes de Baileys (si el cartucho no tiene kill-switch)
  if (cartridgeState.killSwitch || !cartridgeState.active) {
    console.error("🛑 [KILL-SWITCH] Cartucho desactivado o token rechazado. Sesiones QR en pausa.");
    sessions.public.status = "disabled";
    sessions.tech.status = "disabled";
    return;
  }

  await Promise.all([startBaileysSession("public"), startBaileysSession("tech")]);

  // 5. Sincronización periódica cada 3s hacia la nube (Vercel) y Core local
  void pushQrStatusToCloud("bootstrap");
  setInterval(() => {
    void pushQrStatusToCloud("interval");
  }, 3000);
}

bootstrap().catch((err) => {
  console.error("❌ [WA-WORKER FATAL]:", err);
  process.exit(1);
});
