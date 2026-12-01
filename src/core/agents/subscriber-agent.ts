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

async function loadCommercialPlansContext(): Promise<string | null> {
  if (isDemoMode) {
    return [
      "[CATÁLOGO COMERCIAL VIGENTE • CARALE INTERNET]",
      "• Residencial: Fibra Simétrica 100, 300, 600 Mbps y 1 Gbps con ONU WiFi 6.",
      "• Empresas B2B: Enlaces Dedicados 1:1 con SLA garantizado 99.8%, IP Fija y BGP.",
      "• Mayorista: Puertos 10G/100G, transporte DWDM e interconexión CABASE / IXP.",
    ].join("\n");
  }

  try {
    const rows = (await sql`
      SELECT category, title, badge, description, features
      FROM isp_commercial_plans
      WHERE is_active = true
      ORDER BY display_order ASC, id ASC
      LIMIT 6;
    `) as Record<string, unknown>[];

    if (rows.length === 0) return null;

    const lines = ["[CATÁLOGO COMERCIAL VIGENTE • CARALE INTERNET]"];
    for (const p of rows) {
      const feats = Array.isArray(p.features) ? p.features.join(" | ") : "";
      lines.push(
        `• [${String(p.category).toUpperCase()}] ${p.title}${p.badge ? ` (${p.badge})` : ""}: ${p.description}${
          feats ? ` — Incluye: ${feats}` : ""
        }`
      );
    }
    return lines.join("\n");
  } catch (err) {
    console.warn("[SUBSCRIBER_AGENT] Error cargando planes comerciales:", err);
    return null;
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

  // 1. Consultar contexto en vivo al Agente CUBE + catálogo si la intención es comercial
  const [cubeContext, commercialContext] = await Promise.all([
    resolveLiveTelemetryContext({
      userMessage: params.lastUserMessage,
      explicitClienteId: params.clienteId,
      phoneNumber: params.phoneNumber,
    }),
    params.intent === "subscriber_commercial" ? loadCommercialPlansContext() : Promise.resolve(null),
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

  const completion = await runLlmCompletion({
    systemPrompt: CARALITA_PUBLIC_PROMPT,
    contextBlocks,
    messages: params.messages,
    tools: [TOOL_BUSCAR_CLIENTE, TOOL_CONSULTAR_NODO, TOOL_CREAR_TICKET, TOOL_CONSULTAR_PROCEDIMIENTO],
    toolExecutors,
    image: params.image,
    model: params.model,
    temperature: params.temperature ?? 0.35,
  });

  return {
    success: true,
    role: "assistant",
    content: completion.content,
    technicalPayload: toolState.activePayload,
    ticketsCreados: toolState.ticketsCreados,
    contextInjected: contextBlocks.length > 0,
    provider: completion.provider,
    model: completion.model,
    usage: completion.usage,
    channel: params.channel,
    intent: handoffCheck.triggered ? "human_handoff" : params.intent,
    agent: "subscriber-agent",
    requiresHumanHandoff: handoffCheck.triggered,
    handoffReason: handoffCheck.reason,
  };
}
