import Groq from "groq-sdk";
import { groq } from "@/lib/groq";
import type { CoreMessage } from "@/core/types";

export const DEFAULT_OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
export const DEFAULT_OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen2.5:latest";
export const DEFAULT_GROQ_PRIMARY_MODEL = "qwen/qwen3.8-27b";
export const DEFAULT_GROQ_FALLBACK_MODEL = "openai/gpt-oss-120b";

export type ToolExecutor = (args: Record<string, unknown>) => Promise<Record<string, unknown>>;

export interface LlmCompletionRequest {
  systemPrompt: string;
  contextBlocks?: string[];
  messages: CoreMessage[];
  tools?: Groq.Chat.ChatCompletionTool[];
  toolExecutors?: Record<string, ToolExecutor>;
  image?: string | null;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  /** Cuando true, fuerza uso directo de Groq (necesario si el flujo requiere tool calling estricto) */
  preferExternalWithTools?: boolean;
}

export interface LlmCompletionResult {
  content: string;
  provider: "ollama-local" | "groq-primary" | "groq-fallback";
  model: string;
  usage?: unknown;
  toolCallsExecuted: Array<{
    name: string;
    args: Record<string, unknown>;
    result: Record<string, unknown>;
  }>;
}

export class LlmClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "LlmClientError";
    this.status = status;
    this.code = code;
  }
}

interface OllamaMessage {
  role: "system" | "user" | "assistant";
  content: string;
  images?: string[];
}

function extractTextContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .filter((c: { type?: string }) => c?.type === "text")
      .map((c: { text?: string }) => c?.text || "")
      .join(" ");
  }
  return "";
}

/**
 * Llamada al motor local Ollama (Qwen / LLaMA / DeepSeek)
 */
async function callOllamaChat(params: {
  messages: OllamaMessage[];
  model?: string;
  temperature?: number;
  timeoutMs?: number;
}): Promise<{ content: string; model: string } | null> {
  const baseUrl = process.env.OLLAMA_BASE_URL || DEFAULT_OLLAMA_BASE_URL;
  const model = params.model || process.env.OLLAMA_MODEL || DEFAULT_OLLAMA_MODEL;
  const timeoutMs = params.timeoutMs ?? 12000;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: params.messages,
        stream: false,
        options: {
          temperature: params.temperature ?? 0.4,
        },
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.warn(`[LLM_CLIENT OLLAMA HTTP ${res.status}]: ${errBody.slice(0, 150)}`);
      return null;
    }

    const data = await res.json();
    const content = data.message?.content?.trim();
    if (!content) return null;

    return {
      content,
      model: data.model || model,
    };
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    const errMessage = err instanceof Error ? err.message : String(err);
    console.warn(
      `[LLM_CLIENT OLLAMA FALLBACK] Ollama inaccesible en ${baseUrl} (${errMessage}). Activando fallback hacia Groq...`
    );
    return null;
  }
}

/**
 * Ejecuta inferencia desacoplada con estrategia Local-First (Ollama) -> Groq (con tools y retry a gpt-oss-120b)
 */
export async function runLlmCompletion(req: LlmCompletionRequest): Promise<LlmCompletionResult> {
  const useExternalApi = process.env.USE_EXTERNAL_API === "true";
  const temperature = req.temperature ?? 0.4;
  const maxTokens = req.maxTokens ?? 800;
  const primaryGroqModel = req.model || DEFAULT_GROQ_PRIMARY_MODEL;

  const userHistory = req.messages.filter((m) => m.role !== "system");

  // =========================================================================
  // 1. ESTRATEGIA LOCAL-FIRST: Ollama (si no está forzada API externa)
  // =========================================================================
  if (!useExternalApi && !req.preferExternalWithTools) {
    const ollamaMessages: OllamaMessage[] = [{ role: "system", content: req.systemPrompt }];

    for (const block of req.contextBlocks || []) {
      if (block.trim()) {
        ollamaMessages.push({ role: "system", content: block });
      }
    }

    for (let i = 0; i < userHistory.length; i++) {
      const m = userHistory[i];
      const isLastUser = i === userHistory.length - 1 && m.role === "user";
      const oMsg: OllamaMessage = {
        role: m.role === "assistant" ? "assistant" : "user",
        content: extractTextContent(m.content),
      };

      if (isLastUser && req.image && typeof req.image === "string") {
        const cleanBase64 = req.image.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "").trim();
        if (cleanBase64) {
          oMsg.images = [cleanBase64];
        }
      }

      ollamaMessages.push(oMsg);
    }

    const ollamaRes = await callOllamaChat({
      messages: ollamaMessages,
      temperature,
      timeoutMs: 12000,
    });

    if (ollamaRes && ollamaRes.content) {
      return {
        content: ollamaRes.content,
        provider: "ollama-local",
        model: ollamaRes.model,
        toolCallsExecuted: [],
      };
    }
  }

  // =========================================================================
  // 2. FALLBACK / PRIMARY COMERCIAL: Groq (con Function Calling + Retry)
  // =========================================================================
  if (!process.env.GROQ_API_KEY) {
    throw new LlmClientError(
      "El motor local Ollama no está disponible en este entorno y GROQ_API_KEY no está configurada como respaldo. Configura OLLAMA_BASE_URL o agrega GROQ_API_KEY a tus variables de entorno.",
      503,
      "ALL_AI_ENGINES_UNAVAILABLE"
    );
  }

  const conversationMessages: Groq.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: req.systemPrompt },
    ...(req.contextBlocks || [])
      .filter((b) => b.trim().length > 0)
      .map((b) => ({ role: "system" as const, content: b })),
  ];

  const normalizedMessages: Groq.Chat.ChatCompletionMessageParam[] = userHistory.map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: extractTextContent(m.content),
  }));

  // Inyección contextual de imagen/adjunto para modelos de texto puro en Groq
  if (req.image && typeof req.image === "string" && req.image.trim().length > 0) {
    let attached = false;
    for (let i = normalizedMessages.length - 1; i >= 0; i--) {
      if (normalizedMessages[i].role === "user") {
        const originalText =
          typeof normalizedMessages[i].content === "string" ? normalizedMessages[i].content : "";
        normalizedMessages[i] = {
          role: "user",
          content: originalText
            ? `${originalText}\n\n[REGISTRO TÉCNICO / FOTO ADJUNTA]: Se adjuntó una imagen fotográfica de campo / comprobante procesada y comprimida en el cliente (max 1280px / 60% JPEG). Confirma la recepción del adjunto y procede con el análisis técnico o contable.`
            : "Se adjuntó una fotografía técnica de la instalación (red FTTH, caja NAP, splitter, potencia en power meter o comprobante) procesada y comprimida en el cliente. Confirma la recepción y asiste.",
        };
        attached = true;
        break;
      }
    }

    if (!attached) {
      normalizedMessages.push({
        role: "user",
        content:
          "Se adjuntó una fotografía técnica de la instalación (red FTTH, caja NAP, splitter, potencia en power meter o comprobante) procesada y comprimida en el cliente. Confirma la recepción y asiste.",
      });
    }
  }

  conversationMessages.push(...normalizedMessages);

  const hasTools = Boolean(req.tools && req.tools.length > 0);
  let activeModel = primaryGroqModel;
  let initialCompletion: Groq.Chat.ChatCompletion;

  try {
    try {
      initialCompletion = await groq.chat.completions.create({
        messages: conversationMessages,
        model: primaryGroqModel,
        temperature,
        max_tokens: maxTokens,
        ...(hasTools ? { tools: req.tools, tool_choice: "auto" as const } : {}),
      });
    } catch (apiErr) {
      console.warn(`[LLM_CLIENT GROQ RETRY CON ${DEFAULT_GROQ_FALLBACK_MODEL}]:`, apiErr);
      activeModel = DEFAULT_GROQ_FALLBACK_MODEL;
      initialCompletion = await groq.chat.completions.create({
        messages: conversationMessages,
        model: DEFAULT_GROQ_FALLBACK_MODEL,
        temperature,
        max_tokens: maxTokens,
      });
    }

    const initialMessage = initialCompletion.choices[0]?.message;
    const toolCalls = initialMessage?.tool_calls;

    let finalContent = initialMessage?.content || "";
    const toolCallsExecuted: LlmCompletionResult["toolCallsExecuted"] = [];

    if (toolCalls && toolCalls.length > 0 && req.toolExecutors) {
      conversationMessages.push(initialMessage as Groq.Chat.ChatCompletionMessageParam);

      for (const toolCall of toolCalls) {
        const fnName = toolCall.function.name;
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(toolCall.function.arguments || "{}");
        } catch (parseErr) {
          console.error(`[LLM_CLIENT] Error parseando argumentos de ${fnName}:`, parseErr);
        }

        const executor = req.toolExecutors[fnName];
        let toolResult: Record<string, unknown>;

        if (executor) {
          try {
            toolResult = await executor(parsedArgs);
          } catch (execErr) {
            console.error(`[LLM_CLIENT] Error ejecutando tool ${fnName}:`, execErr);
            toolResult = {
              error: true,
              mensaje: execErr instanceof Error ? execErr.message : `Error ejecutando ${fnName}`,
            };
          }
        } else {
          toolResult = {
            error: true,
            mensaje: `Herramienta "${fnName}" no registrada en el agente activo.`,
          };
        }

        toolCallsExecuted.push({
          name: fnName,
          args: parsedArgs,
          result: toolResult,
        });

        conversationMessages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: JSON.stringify(toolResult),
        });
      }

      // Segunda pasada para síntesis de respuesta final con resultados de tools
      let secondCompletion: Groq.Chat.ChatCompletion;
      try {
        secondCompletion = await groq.chat.completions.create({
          messages: conversationMessages,
          model: activeModel,
          temperature,
          max_tokens: maxTokens,
        });
      } catch (secondErr) {
        console.warn(`[LLM_CLIENT SECOND PASS RETRY CON ${DEFAULT_GROQ_FALLBACK_MODEL}]:`, secondErr);
        activeModel = DEFAULT_GROQ_FALLBACK_MODEL;
        secondCompletion = await groq.chat.completions.create({
          messages: conversationMessages,
          model: DEFAULT_GROQ_FALLBACK_MODEL,
          temperature,
          max_tokens: maxTokens,
        });
      }

      finalContent = secondCompletion.choices[0]?.message?.content || finalContent;
    }

    return {
      content: finalContent,
      provider: useExternalApi || req.preferExternalWithTools ? "groq-primary" : "groq-fallback",
      model: activeModel,
      usage: initialCompletion.usage,
      toolCallsExecuted,
    };
  } catch (error: unknown) {
    if (error instanceof LlmClientError) throw error;

    if (error instanceof RangeError) {
      throw new LlmClientError(error.message, 413, "CONTEXT_TOO_LARGE");
    }

    if (error instanceof Groq.APIError) {
      if (error.status === 401) {
        throw new LlmClientError(
          "El Motor de IA rechazó la clave de autenticación (401). Verifica la configuración en .env y reinicia el servidor.",
          401,
          "AI_UNAUTHORIZED"
        );
      }
      if (error.status === 429) {
        throw new LlmClientError(
          "Límite de uso del Motor de IA alcanzado (429). Espera unos segundos y vuelve a intentar.",
          429,
          "AI_RATE_LIMIT"
        );
      }
      throw new LlmClientError(
        `Error del Motor de IA (${error.status ?? "desconocido"}): ${error.message}`,
        error.status ?? 502,
        "AI_ERROR"
      );
    }

    throw new LlmClientError(
      `Fallo en el procesamiento de IA: ${error instanceof Error ? error.message : String(error)}`,
      500,
      "INTERNAL"
    );
  }
}
