import { runSubscriberAgent, detectHumanHandoffRequest } from "@/core/agents/subscriber-agent";
import { runFieldTechAgent } from "@/core/agents/field-tech-agent";
import { runNocAgent } from "@/core/agents/noc-agent";
import type { AgentChannel, AgentIntent, CoreMessage, RouterRequest, RouterResponse } from "@/core/types";

/**
 * Normaliza el canal de entrada preservando 100% de compatibilidad con los clientes actuales:
 * - /portal          -> source: "portal"         => "portal"
 * - /tecnicos        -> role: "tecnico_calle"    => "tecnico_calle"
 * - NoraCopilot      -> source: "admin-copilot"  => "admin-copilot"
 * - /nora            -> source: "noc" (default)  => "noc"
 * - WhatsApp Público -> channel: "whatsapp-public"
 * - WhatsApp Técnico -> channel: "whatsapp-tech"
 */
export function resolveChannel(req: RouterRequest): AgentChannel {
  if (req.channel) return req.channel;
  if (req.role === "tecnico_calle") return "tecnico_calle";
  if (req.source === "portal") return "portal";
  if (req.source === "admin-copilot") return "admin-copilot";
  if (req.source === "whatsapp-public" || req.source === "whatsapp") return "whatsapp-public";
  if (req.source === "whatsapp-tech") return "whatsapp-tech";
  return "noc";
}

function getLastUserText(messages: CoreMessage[]): string {
  const last = [...messages].reverse().find((m) => m.role === "user");
  if (!last) return "";
  if (typeof last.content === "string") return last.content;
  return "";
}

/**
 * Clasificador de intención determinístico liviano (sin latencia LLM extra ni SQL directo).
 * Determina el flujo/agente del Tren de Agentes al cual delegar.
 */
export function classifyIntent(channel: AgentChannel, text: string, hasImage: boolean): AgentIntent {
  const lower = text.toLowerCase();

  // 1. Canales de técnicos en calle
  if (channel === "tecnico_calle" || channel === "whatsapp-tech") {
    return "field_tech_assist";
  }

  // 2. Canales de atención al abonado (Portal y WhatsApp Público)
  if (channel === "portal" || channel === "whatsapp-public") {
    if (detectHumanHandoffRequest(text).triggered) {
      return "human_handoff";
    }
    if (
      /(contratar|plan|planes|precio|cobertura|b2b|empresa|mayorista|dedicado|sla|cotizar|fibra\s+en\s+mi\s+barrio|velocidad)/i.test(
        lower
      )
    ) {
      return "subscriber_commercial";
    }
    if (/(factura|pago|comprobante|moroso|deuda|promesa\s+de\s+pago|saldo|cbu|alias|reconexion|reconexi[oó]n)/i.test(lower)) {
      return "subscriber_billing";
    }
    if (hasImage && !/(corte|luz\s+roja|los|m[oó]dem|cable)/i.test(lower)) {
      return "subscriber_billing";
    }
    return "subscriber_support";
  }

  // 3. Copilot de onboarding/gestión interna
  if (channel === "admin-copilot") {
    if (/\b(CLI-\d+|NAP-\d+|OLT-\d+|TCK-\d+)\b/i.test(text) || /\b\d{7,13}\b/.test(text)) {
      return "cube_lookup";
    }
    return "admin_onboarding";
  }

  // 4. Consola técnica NOC
  if (
    /\b(CLI-\d+|NAP-\d+|OLT-\d+|TCK-\d+)\b/i.test(text) ||
    /\b\d{7,13}\b/.test(text) ||
    /(crear\s+ticket|abrir\s+ticket|medir\s+nap|estado\s+de\s+cliente|potencia\s+de)/i.test(lower)
  ) {
    return "cube_lookup";
  }

  return "noc_operations";
}

/**
 * Orquestador principal de Nora Core (Tren de Agentes).
 * No mezcla HTML/UI ni ejecuta SQL directo: clasifica canal + intención y delega al agente especialista.
 */
export async function routeAgentRequest(req: RouterRequest): Promise<RouterResponse> {
  const channel = resolveChannel(req);
  const lastUserMessage = getLastUserText(req.messages);
  const hasImage = Boolean(req.image && req.image.trim().length > 0);
  const intent = classifyIntent(channel, lastUserMessage, hasImage);

  // Delegación por agente especialista
  if (channel === "portal" || channel === "whatsapp-public") {
    return runSubscriberAgent({
      messages: req.messages,
      lastUserMessage,
      channel,
      intent,
      clienteId: req.clienteId,
      phoneNumber: req.phoneNumber,
      image: req.image,
      model: req.model,
      temperature: req.temperature,
    });
  }

  if (channel === "tecnico_calle" || channel === "whatsapp-tech") {
    return runFieldTechAgent({
      messages: req.messages,
      lastUserMessage,
      channel,
      intent,
      clienteId: req.clienteId,
      techId: req.techId,
      phoneNumber: req.phoneNumber,
      screen: req.screen,
      image: req.image,
      model: req.model,
      temperature: req.temperature,
    });
  }

  return runNocAgent({
    messages: req.messages,
    lastUserMessage,
    channel,
    intent,
    clienteId: req.clienteId,
    image: req.image,
    model: req.model,
    temperature: req.temperature,
  });
}
