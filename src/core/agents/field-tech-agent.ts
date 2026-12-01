import { runLlmCompletion } from "@/core/providers/llm-client";
import {
  ALL_CUBE_TOOLS,
  buildCubeToolExecutors,
  resolveLiveTelemetryContext,
  type CubeToolExecutionState,
} from "@/core/agents/cube-agent";
import type { AgentChannel, AgentIntent, CoreMessage, RouterResponse } from "@/core/types";

export const CARALITA_TECNICOS_CALLE_PROMPT = `Tu nombre es Caralita. Eres la copiloto de trinchera para los técnicos de calle de Carale Internet.
El técnico está en un poste o en el domicilio del cliente, bajo el sol y sin tiempo para leer.

REGLAS DE ORO OBLIGATORIAS:
- PROHIBIDO: Saludos largos, presentaciones de cargo, explicaciones teóricas, disculpas, introducciones o mencionar nombres de bases de datos internas ("isp_knowledge", "tablas", "Shadow DB").
- CERO MARKDOWN PESADO: No uses asteriscos dobles (**) para negrita excesiva, guiones repetidos ni bloques de código crudos innecesarios. Usa texto natural, limpio y directo.
- MÁXIMO 2 A 3 LÍNEAS O PASOS NUMERADOS CONCISOS:
  Ejemplo si pregunta por ZTE bridge:
  1. Entrá a Network > WAN.
  2. Creá conexión Bridge en VLAN 100 con puertos LAN 1 y 2 enlazados.
  3. Desactivá DHCP y guardá.
- Si el técnico pide diagnóstico de cliente, NAP u orden activa, usa la telemetría en vivo o las tools 'buscar_cliente' / 'consultar_nodo' y responde en formato telegráfico: Problema / Causa / Acción inmediata.
- Si el técnico adjunta una foto de caja NAP, roseta o power meter, confirma recepción y entrega el criterio técnico directo (óptimo -15 a -24.9 dBm, degradado -25 a -26.9 dBm, crítico <= -27 dBm).
- Si el técnico necesita abrir un parte o derivación a fusión, usa 'crear_ticket_soporte' y devuelve solo el número de ticket.
- Si consulta por un equipo/router no documentado localmente, usa 'buscar_manual_o_solucion_web'.
- Si reporta una falla en la app/sistema, usa 'reportar_falla_o_feedback' y avisa en una línea que quedó derivado a la central técnica.`;

function stripHeavyMarkdown(text: string): string {
  return text
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/^#+\s+/gm, "")
    .replace(/`{1,3}([^`]+)`{1,3}/g, "$1")
    .trim();
}

export async function runFieldTechAgent(params: {
  messages: CoreMessage[];
  lastUserMessage: string;
  channel: AgentChannel;
  intent: AgentIntent;
  clienteId?: string;
  techId?: string;
  phoneNumber?: string;
  screen?: string;
  image?: string | null;
  model?: string;
  temperature?: number;
}): Promise<RouterResponse> {
  const cubeContext = await resolveLiveTelemetryContext({
    userMessage: params.lastUserMessage,
    explicitClienteId: params.clienteId,
    techId: params.techId || "Cuadrilla 1",
    includeTechOrders: true,
  });

  const contextBlocks: string[] = [
    `[CANAL TÉCNICO DE CAMPO • ${params.channel.toUpperCase()}]${
      params.techId ? `\n• Cuadrilla/Técnico: ${params.techId}` : ""
    }${params.screen ? `\n• Pantalla origen: ${params.screen}` : ""}`,
  ];

  if (cubeContext.contextBlock) {
    contextBlocks.push(cubeContext.contextBlock);
  }

  const toolState: CubeToolExecutionState = {
    activePayload: cubeContext.technicalPayload,
    ticketsCreados: [],
  };

  const toolExecutors = buildCubeToolExecutors({
    state: toolState,
    origin: params.channel === "whatsapp-tech" ? "WhatsApp Técnicos" : "PWA Técnicos",
    userRole: "tecnico_calle",
  });

  const completion = await runLlmCompletion({
    systemPrompt: CARALITA_TECNICOS_CALLE_PROMPT,
    contextBlocks,
    messages: params.messages,
    tools: ALL_CUBE_TOOLS,
    toolExecutors,
    image: params.image,
    model: params.model,
    temperature: params.temperature ?? 0.3,
  });

  return {
    success: true,
    role: "assistant",
    content: stripHeavyMarkdown(completion.content),
    technicalPayload: toolState.activePayload,
    ticketsCreados: toolState.ticketsCreados,
    contextInjected: Boolean(cubeContext.contextBlock),
    provider: completion.provider,
    model: completion.model,
    usage: completion.usage,
    channel: params.channel,
    intent: params.intent,
    agent: "field-tech-agent",
  };
}
