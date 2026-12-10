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
  // Redactar cualquier posible filtración accidental de tokens o rutas internas y evitar pedidos residuales de DNI
  return raw
    .replace(/\b(sk-[a-zA-Z0-9_-]{16,}|gsk_[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[protegido]")
    .replace(/\b(src\/[a-zA-Z0-9_./-]+|\.env(?:\.local)?)\b/g, "sistema")
    .replace(/\bDNI\s*\/\s*CUIT\b/gi, "número de cliente (si lo tenés) y teléfono de contacto")
    .replace(/\b(tu|el|su)\s+n[uú]mero\s+de\s+DNI\b/gi, "tu número de cliente (si lo tenés disponible) y teléfono de contacto")
    .replace(/\bpasame\s+tu\s+DNI\b/gi, "pasame tu número de cliente (si lo tenés a mano) y un teléfono de contacto");
}

const AUTHORITATIVE_COMMERCIAL_POLICY = [
  "[POLÍTICA OPERATIVA Y DE DERIVACIÓN • CARALE COMUNICACIONES]",
  "• Contratación de servicio (altas/planes): orientar y derivar a 'Servicio de Atención al Cliente' (+54 9 11 3171-7941).",
  "• Problemas técnicos (cortes/señal/Wi-Fi): orientar y derivar a 'Servicio de Atención al Cliente' (+54 9 11 3171-7941).",
  "• Temas administrativos (pagos, facturas, comprobantes, estado de cuenta, administración): derivar a 'Carale Admin' (+54 9 11 6689-6008) y pedir número de cliente (si lo tiene disponible) y teléfono de contacto para que Administración lo ubique.",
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
      `[ALERTA DE DERIVACIÓN HUMANA]: El usuario solicitó atención humana o reportó una urgencia (${handoffCheck.reason}). Confirmá con calidez que derivás su caso de inmediato al Servicio de Atención al Cliente (+54 9 11 3171-7941) / guardia de CARALE, solicitando número de cliente (si lo tiene disponible) y teléfono de contacto (SIN pedir DNI).`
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
        "Ya mismo derivo tu consulta a nuestro Servicio de Atención al Cliente (+54 9 11 3171-7941) para que te asistan de forma directa. Si tenés tu número de cliente a mano y un teléfono de contacto, dejámelos por acá así te ubican enseguida.";
    } else if (/(factura|pago|comprobante|administraci[oó]n|baja|titular|cuenta|deuda)/i.test(params.lastUserMessage)) {
      content =
        "Para temas administrativos y de facturación te derivo con Carale Admin (+54 9 11 6689-6008). Si querés, pasame tu número de cliente (si lo tenés disponible) y un teléfono de contacto para que Administración te ubique rápido.";
    } else if (/^(hola|buen\s*d[ií]a|buenas|hey|saludos|que\s*tal|c[oó]mo\s*est[aá]s)/i.test(params.lastUserMessage.trim())) {
      content =
        "¡Hola! Soy Caralita, de CARALE Comunicaciones. ¿Cómo estás? Contame en qué te puedo ayudar hoy.";
    } else {
      content =
        "Recibí tu consulta. Si es por contratación de servicio o soporte técnico, podés comunicarte directo con nuestro Servicio de Atención al Cliente (+54 9 11 3171-7941); y por temas administrativos con Carale Admin (+54 9 11 6689-6008) indicando tu número de cliente (si lo tenés) y teléfono de contacto.";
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
