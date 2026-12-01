export type AgentChannel =
  | "portal"
  | "noc"
  | "admin-copilot"
  | "tecnico_calle"
  | "whatsapp-public"
  | "whatsapp-tech";

export type AgentIntent =
  | "subscriber_support"
  | "subscriber_commercial"
  | "subscriber_billing"
  | "cube_lookup"
  | "field_tech_assist"
  | "noc_operations"
  | "admin_onboarding"
  | "human_handoff";

export type AgentName =
  | "subscriber-agent"
  | "cube-agent"
  | "field-tech-agent"
  | "noc-agent";

export interface CoreMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_call_id?: string;
  name?: string;
}

export interface TechnicalItem {
  label: string;
  valor: string;
  alerta?: boolean;
  critico?: boolean;
}

export interface TechnicalPayload {
  tipo: "cliente" | "nodo" | "ticket";
  titulo: string;
  subtitulo?: string;
  datos: TechnicalItem[];
}

export interface RouterRequest {
  messages: CoreMessage[];
  channel?: AgentChannel;
  /** Compatibilidad retroactiva con clientes existentes (/portal, /tecnicos, /nora, NoraCopilot) */
  source?: string;
  role?: string;
  clienteId?: string;
  techId?: string;
  phoneNumber?: string;
  screen?: string;
  image?: string | null;
  model?: string;
  temperature?: number;
}

export interface RouterResponse {
  success: boolean;
  role: "assistant";
  content: string;
  technicalPayload: TechnicalPayload | null;
  ticketsCreados: Array<Record<string, unknown>>;
  contextInjected: boolean;
  provider: string;
  model?: string;
  usage?: unknown;
  channel: AgentChannel;
  intent: AgentIntent;
  agent: AgentName;
  requiresHumanHandoff?: boolean;
  handoffReason?: string;
}
