import { CARALITA_PUBLIC_PROMPT } from "@/lib/caralita-public-prompt";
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

export function detectHumanHandoffRequest(text: string): { triggered: boolean; reason?: string } {
  const match = text.match(HUMAN_HANDOFF_REGEX);
  if (!match) return { triggered: false };
  return {
    triggered: true,
    reason: `Solicitud de atención humana o incidente físico detectado ("${match[0]}")`,
  };
}

const AUTHORITATIVE_COMMERCIAL_POLICY = [
  "[CATÁLOGO COMERCIAL Y POLÍTICA DE COBERTURA • CARALE COMUNICACIONES]",
  "• Contexto geográfico interno (USO RESTRINGIDO): CARALE Comunicaciones opera en Lanús y Avellaneda, Provincia de Buenos Aires. NO mencionar ubicaciones, partidos, ciudades ni barrios de forma espontánea en saludos o respuestas generales. SOLO si el usuario pregunta explícitamente dónde está ubicada la empresa o si tienen cobertura/servicio en una zona, responder de forma breve y neutra que operan en Lanús y Avellaneda (Provincia de Buenos Aires) y pedir calle y altura exacta para verificar factibilidad, SIN enumerar otros barrios ni localidades.",
  "• Planes Hogar: Fibra Hogar Esencial 100 Mbps y Fibra Hogar Plus 300 Mbps (tope máximo ofrecido: hasta 300 Mbps).",
  "• Planes Comercios y Empresas: Plan Comercial 300 Mbps (Comercios & Oficinas) y Plan Mayorista (Plan a Medida, a consultar con asesor comercial sin prometer velocidades superiores a 300 Mbps).",
  "• Rendimiento real y tests de velocidad: Aclarar cordialmente que en celulares de gama media/entrada o con varios dispositivos conectados en simultáneo (TV, consolas, notebooks, celulares) las mediciones Wi-Fi pueden rondar valores menores (ej. ~150 Mbps) por límites del equipo cliente o del Wi-Fi.",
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

    // Filtrar cualquier mención heredada >300 Mbps para mantener el tope comercial estricto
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
  const handoffCheck = detectHumanHandoffRequest(params.lastUserMessage);

  const needsCommercialOrSpeedPolicy =
    params.intent === "subscriber_commercial" ||
    /(mbps|megas|velocidad|speedtest|test\s+de\s+velocidad|wifi|wi-fi|lento|lenta|cobertura|lan[uú]s|avellaneda|zona|barrio)/i.test(
      params.lastUserMessage
    );

  // 1. Consultar contexto en vivo al Agente CUBE + catálogo/política comercial cuando aplica
  const [cubeContext, commercialContext] = await Promise.all([
    resolveLiveTelemetryContext({
      userMessage: params.lastUserMessage,
      explicitClienteId: params.clienteId,
      phoneNumber: params.phoneNumber,
    }),
    needsCommercialOrSpeedPolicy ? loadCommercialPlansContext() : Promise.resolve(AUTHORITATIVE_COMMERCIAL_POLICY),
  ]);

  const contextBlocks: string[] = [];
  if (params.channel === "whatsapp-public") {
    contextBlocks.push(
      `[CANAL OMNICANAL • WHATSAPP ABONADOS]${
        params.phoneNumber ? `\n• Teléfono remitente: ${params.phoneNumber}` : ""
      }\n• Responde de forma concisa y amable apta para lectura rápida en WhatsApp (sin Markdown pesado).`
    );
  }
  if (cubeContext.contextBlock) {
    contextBlocks.push(cubeContext.contextBlock);
  }
  if (commercialContext) {
    contextBlocks.push(commercialContext);
  }
  if (handoffCheck.triggered) {
    contextBlocks.push(
      `[ALERTA DE DERIVACIÓN HUMANA]: El abonado solicitó hablar con un operador o reportó una emergencia física (${handoffCheck.reason}). Confirma que su caso fue derivado de inmediato a un operador humano del NOC / guardia técnica para seguimiento directo.`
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
    content = (completion.content || "").trim();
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
        "Ya mismo derivo tu mensaje a una persona de nuestro equipo para que te atienda de forma directa. Si querés, también podés escribirnos por WhatsApp para seguirlo al instante.";
    } else if (/^(hola|buen\s*d[ií]a|buenas|hey|saludos|que\s*tal|c[oó]mo\s*est[aá]s)/i.test(params.lastUserMessage.trim())) {
      content =
        "¡Hola! Soy Caralita, de CARALE Comunicaciones. ¿Cómo estás? Contame en qué te puedo ayudar hoy.";
    } else {
      content =
        "Recibí tu mensaje. En este instante tuve una pequeña demora técnica para procesarlo, ¿me contás un poquito más o me repetís tu consulta? También podés escribirnos directo por WhatsApp y te respondemos enseguida.";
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
