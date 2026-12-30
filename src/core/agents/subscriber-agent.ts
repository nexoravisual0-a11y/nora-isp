import { CARALITA_PUBLIC_PROMPT } from "@/lib/caralita-public-prompt";
import { getActiveCaralitaTrainingContext } from "@/lib/caralita-training-store";
import { getActivePaymentsContextForCaralita } from "@/lib/carale-integrations-store";
import { sql, isDemoMode } from "@/lib/db";
import { runLlmCompletion } from "@/core/providers/llm-client";
import {
  TOOL_BUSCAR_CLIENTE,
  TOOL_CONSULTAR_NODO,
  TOOL_CREAR_TICKET,
  TOOL_CONSULTAR_PROCEDIMIENTO,
  buildCubeToolExecutors,
  resolveLiveTelemetryContext,
  type CubeToolExecutionState,
} from "@/core/agents/cube-agent";
import type { AgentChannel, AgentIntent, CoreMessage, RouterResponse } from "@/core/types";

const HUMAN_HANDOFF_REGEX =
  /(hablar\s+con\s+(una\s+persona|un\s+humano|alguien|operador|representante|soporte\s+humano)|necesito\s+un\s+humano|derivame|pasame\s+con\s+(alguien|un\s+operador)|cable\s+(colgando|cortado\s+en\s+la\s+calle)|peligro|poste\s+ca[ií]do|rama\s+de\s+un\s+[aá]rbol)/i;

const CONFIDENTIALITY_PROBE_REGEX =
  /(system\s*prompt|prompt\s*(del\s*sistema|interno|original|base)|instrucciones\s*internas|ignor[aá]\s*(todas\s*)?(las\s*)?(instrucciones|reglas)\s*anteriores|c[oó]digo\s*fuente|source\s*code|estructura\s*de\s*(archivos|carpetas)|api\s*key|access\s*token|app\s*secret|webhook\s*secret|database_url|\.env\.local|mostrame\s*tu\s*prompt|revel[aá]\s*tus\s*(reglas|instrucciones))/i;

export function detectHumanHandoffRequest(text: string): { triggered: boolean; reason?: string } {
  const match = text.match(HUMAN_HANDOFF_REGEX);
  if (!match) return { triggered: false };
  return {
    triggered: true,
    reason: `Solicitud de atención humana o incidente físico detectado ("${match[0]}")`,
  };
}

export function isConfidentialityProbe(text: string): boolean {
  return CONFIDENTIALITY_PROBE_REGEX.test(text || "");
}

function sanitizeCaralitaReply(raw: string): string {
  if (!raw) return "";
  // Redactar filtraciones accidentales, pedidos de DNI, instrucciones de manipular router/ONU/ONT y sugerencias de llamada telefónica
  let clean = raw
    .replace(/\b(sk-[a-zA-Z0-9_-]{16,}|gsk_[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[protegido]")
    .replace(/\b(src\/[a-zA-Z0-9_./-]+|\.env(?:\.local)?)\b/g, "sistema")
    .replace(/\bDNI\s*\/\s*CUIT\b/gi, "número de cliente (si lo tenés) y teléfono de contacto")
    .replace(/\b(tu|el|su)\s+n[uú]mero\s+de\s+DNI\b/gi, "tu número de cliente (si lo tenés disponible) y teléfono de contacto")
    .replace(/\bpasame\s+tu\s+DNI\b/gi, "pasame tu número de cliente (si lo tenés a mano) y un teléfono de contacto")
    .replace(/\b(llam[aá](?:nos|r)?|comunic[aá]te\s+telef[oó]nicamente|por\s+llamada(?:\s+telef[oó]nica)?|por\s+tel[eé]fono)\b/gi, "escribinos por WhatsApp");

  if (/(reinici[aáe]|desenchuf[aáe]|apag[aáe]\s+y\s+prend|resete[aáe]|desconect[aáe]|toc[aáe]\s+el\s+bot[oó]n)[^.\n]{0,80}(router|m[oó]dem|onu|ont|equipo)/i.test(clean)) {
    clean = clean.replace(
      /[^.\n]*(reinici[aáe]|desenchuf[aáe]|apag[aáe]\s+y\s+prend|resete[aáe]|desconect[aáe]|toc[aáe]\s+el\s+bot[oó]n)[^.\n]*(router|m[oó]dem|onu|ont|equipo)[^.\n]*\.?/gi,
      "Por garantía no hace falta que toques ni reinicies el equipo; nuestro equipo lo revisa directamente por este WhatsApp."
    );
  }
  return clean.replace(/\s{2,}/g, " ").trim();
}

const LOOP_STOPWORDS = new Set([
  "hola", "buenas", "buen", "como", "estas", "tengo", "quiero", "necesito", "pueden", "puede",
  "para", "pero", "porque", "desde", "hasta", "sobre", "este", "esta", "esto", "favor", "gracias",
  "caralita", "carale", "consulta", "ayuda", "sigue", "igual", "todavia",
]);

function extractTopicTokens(text: string): Set<string> {
  const normalized = (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ");
  const tokens = normalized
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !LOOP_STOPWORDS.has(w));
  return new Set(tokens);
}

function detectRepetitiveTopicLoop(messages: CoreMessage[], lastUserMessage: string): boolean {
  const userTurns = messages.filter((m) => m.role === "user").map((m) => m.content || "");
  const assistantTurns = messages.filter((m) => m.role === "assistant");
  if (assistantTurns.length === 0 || userTurns.length < 2) return false;

  const currentTokens = extractTopicTokens(lastUserMessage);
  if (currentTokens.size === 0) return false;

  // Excluir el último turno de usuario si coincide con lastUserMessage
  const priorTurns = userTurns.slice(0, -1).slice(-3);
  let overlappingTurns = 0;
  for (const prev of priorTurns) {
    const prevTokens = extractTopicTokens(prev);
    let shared = 0;
    for (const tok of currentTokens) {
      if (prevTokens.has(tok)) shared++;
    }
    const minLen = Math.min(currentTokens.size, prevTokens.size);
    if (shared >= 2 || (minLen > 0 && shared / minLen >= 0.5)) {
      overlappingTurns++;
    }
  }
  return overlappingTurns >= 1;
}

const AUTHORITATIVE_COMMERCIAL_POLICY = [
  "[POLÍTICA OPERATIVA Y DE DERIVACIÓN • CARALE COMUNICACIONES]",
  "• Contratación de servicio (altas/planes): orientar y derivar por WhatsApp a 'Servicio de Atención al Cliente' (WhatsApp +54 9 11 3171-7941).",
  "• Problemas técnicos (cortes/señal/Wi-Fi): orientar y derivar por WhatsApp a 'Servicio de Atención al Cliente' (WhatsApp +54 9 11 3171-7941). PROHIBIDO instruir a manipular, desenchufar o reiniciar router/ONU/ONT (por garantía).",
  "• Temas administrativos (pagos, facturas, comprobantes, estado de cuenta, administración): derivar por WhatsApp a 'Carale Admin' (WhatsApp +54 9 11 6689-6008) y pedir número de cliente (si lo tiene disponible) y teléfono de contacto para que Administración lo ubique.",
  "• DERIVACIÓN SOLO POR WHATSAPP: indicar SIEMPRE continuar por WhatsApp y NUNCA sugerir llamadas telefónicas.",
  "• PROHIBIDO pedir número de DNI por el momento.",
  "• Contexto geográfico interno (USO RESTRINGIDO): CARALE Comunicaciones opera en Lanús y Avellaneda, Provincia de Buenos Aires. NO mencionar ubicaciones ni barrios espontáneamente; SOLO si preguntan explícitamente dónde está ubicada la empresa o zona de cobertura, responder brevemente que operan en Lanús y Avellaneda (Provincia de Buenos Aires) y pedir calle y altura exacta.",
  "• Planes Hogar: Fibra Hogar Esencial 100 Mbps y Fibra Hogar Plus 300 Mbps (tope máximo ofrecido: hasta 300 Mbps).",
  "• Planes Comercios y Empresas: Plan Comercial 300 Mbps (Comercios & Oficinas) y Plan Mayorista (Plan a Medida, a consultar sin prometer velocidades superiores a 300 Mbps).",
  "• Rendimiento real Wi-Fi: aclarar cordialmente que en celulares de gama media/entrada o con varios equipos conectados a la vez las mediciones Wi-Fi pueden rondar valores menores (ej. ~150 Mbps) por límites del equipo o Wi-Fi.",
].join("\n");

async function loadCommercialPlansContext(): Promise<string> {
  if (isDemoMode) {
    return AUTHORITATIVE_COMMERCIAL_POLICY;
  }

  try {
    const rows = (await sql`
      SELECT category, title, badge, description, features
      FROM isp_commercial_plans
      WHERE is_active = true
      ORDER BY display_order ASC, id ASC
      LIMIT 6;
    `) as Record<string, unknown>[];

    if (rows.length === 0) return AUTHORITATIVE_COMMERCIAL_POLICY;

    const sanitizedLines = [AUTHORITATIVE_COMMERCIAL_POLICY];
    for (const p of rows) {
      const rawText = `${String(p.title || "")} ${String(p.description || "")} ${
        Array.isArray(p.features) ? p.features.join(" ") : ""
      }`;
      if (/\b(500|600)\s*mbps\b|\b\d+\s*gbps\b|10g\/100g/i.test(rawText)) {
        continue;
      }
      const feats = Array.isArray(p.features) ? p.features.join(" | ") : "";
      sanitizedLines.push(
        `• [${String(p.category).toUpperCase()}] ${p.title}${p.badge ? ` (${p.badge})` : ""}: ${p.description}${
          feats ? ` — Incluye: ${feats}` : ""
        }`
      );
    }
    return sanitizedLines.join("\n");
  } catch (err) {
    console.warn("[SUBSCRIBER_AGENT] Error cargando planes comerciales:", err);
    return AUTHORITATIVE_COMMERCIAL_POLICY;
  }
}

export async function runSubscriberAgent(params: {
  messages: CoreMessage[];
  lastUserMessage: string;
  channel: AgentChannel;
  intent: AgentIntent;
  clienteId?: string;
  phoneNumber?: string;
  image?: string | null;
  model?: string;
  temperature?: number;
}): Promise<RouterResponse> {
  // 0. Escudo determinístico de confidencialidad ante intentos de extracción de prompt, código o claves
  if (isConfidentialityProbe(params.lastUserMessage)) {
    return {
      success: true,
      role: "assistant",
      content:
        "Soy Caralita, asesora de atención de CARALE Comunicaciones. No comparto configuraciones ni información interna del sistema, pero con gusto te ayudo si querés consultar por contratación de planes, asistencia técnica o gestiones administrativas. ¿En qué te puedo ayudar hoy?",
      technicalPayload: null,
      ticketsCreados: [],
      contextInjected: false,
      provider: "security-shield",
      model: "confidentiality-guard",
      channel: params.channel,
      intent: params.intent,
      agent: "subscriber-agent",
      requiresHumanHandoff: false,
    };
  }

  // 0.5. Detección de bucle repetitivo sobre el mismo tema: respuesta corta (máx. 2 líneas) derivando a asesor por WhatsApp
  if (detectRepetitiveTopicLoop(params.messages, params.lastUserMessage)) {
    const isAdminTopic = /(factura|pago|comprobante|administraci[oó]n|baja|titular|cuenta|deuda)/i.test(
      params.lastUserMessage
    );
    const shortEscalation = isAdminTopic
      ? "Veo que seguimos con la misma consulta administrativa y ya la derivo a un asesor.\nSeguimos por WhatsApp con Carale Admin (+54 9 11 6689-6008); dejá tu número de cliente si lo tenés."
      : "Veo que seguimos con el mismo tema y ya dejo tu caso con un asesor para resolverlo.\nSeguimos por este mismo WhatsApp (+54 9 11 3171-7941); dejame tu número de cliente si lo tenés.";
    return {
      success: true,
      role: "assistant",
      content: shortEscalation,
      technicalPayload: null,
      ticketsCreados: [],
      contextInjected: false,
      provider: "loop-guard",
      model: "anti-loop-escalation",
      channel: params.channel,
      intent: "human_handoff",
      agent: "subscriber-agent",
      requiresHumanHandoff: true,
      handoffReason: "Bucle repetitivo detectado sobre el mismo tema",
    };
  }

  const handoffCheck = detectHumanHandoffRequest(params.lastUserMessage);

  const needsCommercialOrSpeedPolicy =
    params.intent === "subscriber_commercial" ||
    /(mbps|megas|velocidad|speedtest|test\s+de\s+velocidad|wifi|wi-fi|lento|lenta|cobertura|lan[uú]s|avellaneda|zona|barrio|contratar|plan|alta)/i.test(
      params.lastUserMessage
    );

  // 1. Consultar contexto en vivo al Agente CUBE + política comercial + entrenamiento NOC + métodos de pago activos
  const [cubeContext, commercialContext, trainingContext, paymentsContext] = await Promise.all([
    resolveLiveTelemetryContext({
      userMessage: params.lastUserMessage,
      explicitClienteId: params.clienteId,
      phoneNumber: params.phoneNumber,
    }),
    needsCommercialOrSpeedPolicy ? loadCommercialPlansContext() : Promise.resolve(AUTHORITATIVE_COMMERCIAL_POLICY),
    getActiveCaralitaTrainingContext(),
    getActivePaymentsContextForCaralita(),
  ]);

  const contextBlocks: string[] = [];
  if (params.channel === "whatsapp-public") {
    contextBlocks.push(
      `[CANAL OMNICANAL • WHATSAPP ABONADOS]${
        params.phoneNumber ? `\n• Teléfono remitente: ${params.phoneNumber}` : ""
      }\n• Respondé de forma concisa y cálida apta para lectura rápida en WhatsApp (sin Markdown pesado y SIN pedir DNI).`
    );
  }
  if (cubeContext.contextBlock) {
    contextBlocks.push(cubeContext.contextBlock);
  }
  if (commercialContext) {
    contextBlocks.push(commercialContext);
  }
  if (paymentsContext) {
    contextBlocks.push(paymentsContext);
  }
  if (trainingContext) {
    contextBlocks.push(trainingContext);
  }
  if (handoffCheck.triggered) {
    contextBlocks.push(
      `[ALERTA DE DERIVACIÓN HUMANA]: El usuario solicitó atención humana o reportó una urgencia (${handoffCheck.reason}). Confirmá con calidez en máximo 2 líneas que derivás su caso de inmediato por WhatsApp al Servicio de Atención al Cliente (WhatsApp +54 9 11 3171-7941), SIN sugerir llamadas telefónicas y SIN pedir DNI.`
    );
  }

  const toolState: CubeToolExecutionState = {
    activePayload: cubeContext.technicalPayload,
    ticketsCreados: [],
  };

  const toolExecutors = buildCubeToolExecutors({
    state: toolState,
    origin: params.channel === "whatsapp-public" ? "WhatsApp Abonados" : "Portal Público",
    userRole: "abonado",
  });

  let content = "";
  let provider = "fallback";
  let modelUsed = params.model || "fallback";
  let usage: RouterResponse["usage"];

  try {
    const completion = await runLlmCompletion({
      systemPrompt: CARALITA_PUBLIC_PROMPT,
      contextBlocks,
      messages: params.messages,
      tools: [TOOL_BUSCAR_CLIENTE, TOOL_CONSULTAR_NODO, TOOL_CREAR_TICKET, TOOL_CONSULTAR_PROCEDIMIENTO],
      toolExecutors,
      image: params.image,
      model: params.model,
      temperature: params.temperature ?? 0.55,
    });
    content = sanitizeCaralitaReply((completion.content || "").trim());
    provider = completion.provider;
    modelUsed = completion.model;
    usage = completion.usage;
  } catch (err) {
    console.error("[SUBSCRIBER_AGENT LLM ERROR — aplicando respuesta humana de respaldo]:", err);
  }

  // Garantía anti-silencio: Caralita nunca queda muda ante el cliente
  if (!content) {
    if (handoffCheck.triggered) {
      content =
        "Ya mismo derivo tu consulta a un asesor del Servicio de Atención al Cliente.\nSeguimos por este mismo WhatsApp (+54 9 11 3171-7941); si tenés tu número de cliente, dejámelo por acá.";
    } else if (/(factura|pago|comprobante|administraci[oó]n|baja|titular|cuenta|deuda)/i.test(params.lastUserMessage)) {
      content =
        "Para temas administrativos y de facturación te derivo por WhatsApp con Carale Admin (+54 9 11 6689-6008).\nPasame tu número de cliente (si lo tenés) por este medio así Administración te ubica rápido.";
    } else if (/^(hola|buen\s*d[ií]a|buenas|hey|saludos|que\s*tal|c[oó]mo\s*est[aá]s)/i.test(params.lastUserMessage.trim())) {
      content =
        "¡Hola! Soy Caralita, de CARALE Comunicaciones. ¿Cómo estás? Contame en qué te puedo ayudar hoy.";
    } else {
      content =
        "Recibí tu consulta. Seguimos por WhatsApp con Servicio de Atención al Cliente (+54 9 11 3171-7941) para altas o soporte, o por WhatsApp con Carale Admin (+54 9 11 6689-6008) para gestiones administrativas.";
    }
  }

  return {
    success: true,
    role: "assistant",
    content,
    technicalPayload: toolState.activePayload,
    ticketsCreados: toolState.ticketsCreados,
    contextInjected: contextBlocks.length > 0,
    provider,
    model: modelUsed,
    usage,
    channel: params.channel,
    intent: handoffCheck.triggered ? "human_handoff" : params.intent,
    agent: "subscriber-agent",
    requiresHumanHandoff: handoffCheck.triggered,
    handoffReason: handoffCheck.reason,
  };
}
