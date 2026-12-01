import { NextRequest, NextResponse } from "next/server";
import { routeAgentRequest } from "@/core/orchestrator/router";
import { LlmClientError } from "@/core/providers/llm-client";

export { NORA_COPILOT_PROMPT } from "@/core/agents/noc-agent";
export { CARALITA_TECNICOS_CALLE_PROMPT } from "@/core/agents/field-tech-agent";
export type { TechnicalItem, TechnicalPayload } from "@/core/types";

export const dynamic = "force-dynamic";

/**
 * Adaptador HTTP delgado para el Orquestador Multi-Agente de Nora Core.
 * Mantiene compatibilidad 100% con /portal, /tecnicos, /nora y NoraCopilot.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      messages = [],
      channel,
      clienteId,
      techId,
      phoneNumber,
      screen,
      source = "noc",
      role,
      model,
      temperature,
      image,
    } = body;

    if (!Array.isArray(messages)) {
      return NextResponse.json(
        { error: "El campo 'messages' debe ser un array válido." },
        { status: 400 }
      );
    }

    const result = await routeAgentRequest({
      messages,
      channel,
      source,
      role,
      clienteId,
      techId,
      phoneNumber,
      screen,
      model,
      temperature,
      image,
    });

    return NextResponse.json(result);
  } catch (error: unknown) {
    console.error("[NORA CHAT ROUTE ERROR]:", error);

    if (error instanceof LlmClientError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status }
      );
    }

    const errorMessage = error instanceof Error ? error.message : "Error interno del servidor";
    return NextResponse.json(
      { error: `Fallo en el procesamiento de Caralita IA: ${errorMessage}`, code: "INTERNAL" },
      { status: 500 }
    );
  }
}
