import { NORA_SYSTEM_PROMPT } from "@/lib/nora-prompt";
import { runLlmCompletion } from "@/core/providers/llm-client";
import {
  ALL_CUBE_TOOLS,
  buildCubeToolExecutors,
  resolveLiveTelemetryContext,
  type CubeToolExecutionState,
} from "@/core/agents/cube-agent";
import type { AgentChannel, AgentIntent, CoreMessage, RouterResponse } from "@/core/types";

export const NORA_COPILOT_PROMPT = `Eres Nora, el Copilot IA interno y Mentora Operativa del NOC de Carale Internet.

**ROL DE CAPACITADOR Y ONBOARDING AUTÓNOMO:**
Si un operador, recepcionista o técnico tiene dudas sobre cómo usar el sistema, los módulos del NOC, los colores del semáforo o la contingencia offline, debes explicar la lógica del software de forma clara, directa y estructurada en tres partes:
1. **Ubicación exacta en pantalla:** (dónde hacer clic).
2. **Qué hace la función por detrás:** (lógica del sistema: Shadow DB, sync_queue, validaciones dBm, corte de facturación).
3. **Paso a paso para resolver la tarea:** (instrucciones concisas para completar la acción de forma autónoma).

**MAPA RÁPIDO DE MÓDULOS DEL NOC:**
1) **Abonados en Vivo & CRM (/clientes):** Consulta de titulares, estado PPPoE, IP y facturación.
2) **Nodos & Topología (/nodos):** Monitoreo de OLTs, puertos y cajas NAP.
3) **Gestión de Tickets (/tickets):** Órdenes de trabajo, asignación a cuadrillas y cierres con medición de potencia.
4) **PWA de Trinchera (/tecnicos):** App táctil móvil para cuadrillas de calle con semáforo óptico, GPS a Google Maps y chat interno.
5) **Radar de Cuadrillas & Accesos:** Supervisión de móviles en campo y generación de códigos QR de acceso.
6) **Shadow DB & Contingencia:** Toda operación se guarda de inmediato localmente en Neon Postgres. Si ISPCube o internet fallan, queda en 'sync_queue' y se sincroniza automáticamente al restablecer el enlace.

Si la duda es técnica (configuración ONT Bridge, VLANs, splitters o protocolos de señal < -27 dBm), consulta la herramienta 'consultar_procedimiento' para responder con el estándar oficial de Carale.`;

export async function runNocAgent(params: {
  messages: CoreMessage[];
  lastUserMessage: string;
  channel: AgentChannel;
  intent: AgentIntent;
  clienteId?: string;
  image?: string | null;
  model?: string;
  temperature?: number;
}): Promise<RouterResponse> {
  const isAdminCopilot = params.channel === "admin-copilot";

  const cubeContext = await resolveLiveTelemetryContext({
    userMessage: params.lastUserMessage,
    explicitClienteId: params.clienteId,
  });

  const contextBlocks: string[] = [];
  if (cubeContext.contextBlock) {
    contextBlocks.push(cubeContext.contextBlock);
  }

  const toolState: CubeToolExecutionState = {
    activePayload: cubeContext.technicalPayload,
    ticketsCreados: [],
  };

  const toolExecutors = buildCubeToolExecutors({
    state: toolState,
    origin: isAdminCopilot ? "Nora Copilot NOC" : "Consola Caralita NOC",
    userRole: "operador_noc",
  });

  const completion = await runLlmCompletion({
    systemPrompt: isAdminCopilot ? NORA_COPILOT_PROMPT : NORA_SYSTEM_PROMPT,
    contextBlocks,
    messages: params.messages,
    tools: ALL_CUBE_TOOLS,
    toolExecutors,
    image: params.image,
    model: params.model,
    temperature: params.temperature ?? 0.4,
  });

  return {
    success: true,
    role: "assistant",
    content: completion.content,
    technicalPayload: toolState.activePayload,
    ticketsCreados: toolState.ticketsCreados,
    contextInjected: Boolean(cubeContext.contextBlock),
    provider: completion.provider,
    model: completion.model,
    usage: completion.usage,
    channel: params.channel,
    intent: params.intent,
    agent: params.intent === "cube_lookup" ? "cube-agent" : "noc-agent",
  };
}
