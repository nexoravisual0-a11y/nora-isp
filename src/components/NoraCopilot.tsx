"use client";

import React, { useState, useRef, useEffect } from "react";
import { cleanMessageText } from "@/lib/utils";
import {
  Sparkles,
  X,
  Send,
  Bot,
  User,
  Radio,
  ShieldAlert,
  FileText,
  QrCode,
  AlertCircle,
  UserCog,
  BookOpen,
} from "lucide-react";

interface CopilotMessage {
  role: "user" | "assistant";
  content: string;
}

interface NoraCopilotProps {
  isOpen: boolean;
  onClose: () => void;
  /** "drawer" (default): cajón lateral superpuesto; "panel": panel lateral fijo integrado en /noc */
  variant?: "drawer" | "panel";
  /** Permite precargar una consulta desde una tarjeta de ticket o nodo del NOC */
  externalPrompt?: string | null;
  onExternalPromptConsumed?: () => void;
}

export default function NoraCopilot({
  isOpen,
  onClose,
  variant = "drawer",
  externalPrompt = null,
  onExternalPromptConsumed,
}: NoraCopilotProps) {
  const isPanel = variant === "panel";
  const [messages, setMessages] = useState<CopilotMessage[]>([
    {
      role: "assistant",
      content:
        "Hola, soy Nora, tu Copilot y guía del NOC de CARALE. Puedo ayudarte con diagnósticos FTTH, tickets de ISPCube o explicarte paso a paso cómo usar cualquier módulo del sistema (usuarios y sectores, Mesa de Entrada, QR de WhatsApp, cuadrillas o planes). ¿Qué necesitás hacer hoy?",
    },
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Precargar consulta externa (ej. clic en "Diagnosticar" desde un nodo o ticket)
  useEffect(() => {
    if (externalPrompt && (isPanel || isOpen)) {
      setInput(externalPrompt);
      setTimeout(() => inputRef.current?.focus(), 80);
      onExternalPromptConsumed?.();
    }
  }, [externalPrompt, isPanel, isOpen, onExternalPromptConsumed]);

  // Auto scroll al llegar nuevos mensajes
  useEffect(() => {
    if (isPanel || isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
      if (!isPanel) {
        setTimeout(() => inputRef.current?.focus(), 150);
      }
    }
  }, [isPanel, isOpen, messages, isLoading]);

  // Cerrar con Escape en modo drawer
  useEffect(() => {
    if (isPanel || !isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isPanel, isOpen, onClose]);

  const handleQuickQuestion = (pregunta: string) => {
    setInput(pregunta);
    inputRef.current?.focus();
  };

  const handleSendMessage = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isLoading) return;

    setErrorMsg(null);
    const userMsg: CopilotMessage = { role: "user", content: trimmed };
    const updatedMessages = [...messages, userMsg];

    setMessages(updatedMessages);
    setInput("");
    setIsLoading(true);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: updatedMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          source: "admin-copilot",
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data?.error || "Error al comunicarse con Nora Copilot.");
      }

      if (data.content) {
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: data.content },
        ]);
      } else {
        throw new Error("Respuesta vacía del Copilot.");
      }
    } catch (err) {
      console.error("[NORA_COPILOT_ERROR]:", err);
      const msg = err instanceof Error ? err.message : "Error de comunicación con el Copilot.";
      setErrorMsg(msg);
    } finally {
      setIsLoading(false);
    }
  };

  if (!isPanel && !isOpen) return null;

  const copilotBody = (
    <>
      {/* Header del Copilot */}
      <div className="px-4 py-3.5 border-b border-sky-900/70 bg-[#050d1e]/95 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="relative shrink-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-tr from-[#5B21B6] via-[#2563EB] to-[#06B6D4] text-white shadow-lg shadow-[#5B21B6]/30">
              <Sparkles className="h-4 w-4" />
            </div>
            <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-[#050d1e]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-sm text-white tracking-tight truncate">Copilot Nora</span>
              <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-950 text-indigo-200 border border-indigo-700/60 uppercase shrink-0">
                NOC AI
              </span>
            </div>
            <span className="block text-[10px] text-slate-400 font-medium truncate">
              Guía del sistema, FTTH & ISPCube
            </span>
          </div>
        </div>

        {!isPanel && (
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0"
            title="Cerrar Copilot Nora (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Accesos Rápidos de Operación */}
      <div className="p-3 bg-[#040a17]/80 border-b border-sky-900/50 shrink-0">
        <span className="block text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-2">
          Acciones rápidas
        </span>
        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <button
            type="button"
            onClick={() => handleQuickQuestion("Diagnosticá el estado de la caja NAP-04 y qué cuadrilla enviar.")}
            className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-sky-900/60 hover:border-cyan-500/50 text-left text-slate-200 transition flex items-center gap-1.5 min-w-0"
          >
            <Radio className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
            <span className="truncate font-semibold">Diagnóstico NAP</span>
          </button>
          <button
            type="button"
            onClick={() => handleQuickQuestion("Resumí los tickets de prioridad alta abiertos en ISPCube.")}
            className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-sky-900/60 hover:border-rose-500/50 text-left text-slate-200 transition flex items-center gap-1.5 min-w-0"
          >
            <ShieldAlert className="h-3.5 w-3.5 text-rose-400 shrink-0" />
            <span className="truncate font-semibold">Tickets Alta</span>
          </button>
          <button
            type="button"
            onClick={() => handleQuickQuestion("¿Qué órdenes activas tienen asignadas Cuadrilla 1 y Cuadrilla 2?")}
            className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-sky-900/60 hover:border-amber-500/50 text-left text-slate-200 transition flex items-center gap-1.5 min-w-0"
          >
            <FileText className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span className="truncate font-semibold">Cuadrillas Hoy</span>
          </button>
          <button
            type="button"
            onClick={() => handleQuickQuestion("¿Cómo vinculo los canales WhatsApp de Caralita y Nora por QR?")}
            className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-sky-900/60 hover:border-emerald-500/50 text-left text-slate-200 transition flex items-center gap-1.5 min-w-0"
          >
            <QrCode className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span className="truncate font-semibold">Guía QR WA</span>
          </button>
          <button
            type="button"
            onClick={() =>
              handleQuickQuestion("¿Cómo creo y asigno usuarios por persona o sector en el NOC y qué hace cada rol?")
            }
            className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-sky-900/60 hover:border-violet-500/50 text-left text-slate-200 transition flex items-center gap-1.5 min-w-0"
          >
            <UserCog className="h-3.5 w-3.5 text-violet-400 shrink-0" />
            <span className="truncate font-semibold">Crear Usuarios</span>
          </button>
          <button
            type="button"
            onClick={() =>
              handleQuickQuestion(
                "Explicame paso a paso cómo usar todos los módulos del NOC de CARALE (Mesa de Entrada, Tickets, Nodos y Cuadrillas)."
              )
            }
            className="p-2 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-sky-900/60 hover:border-sky-400/50 text-left text-slate-200 transition flex items-center gap-1.5 min-w-0"
          >
            <BookOpen className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            <span className="truncate font-semibold">Guía del NOC</span>
          </button>
        </div>
      </div>

      {/* Historial de Mensajes */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs min-h-0">
        {messages.map((m, idx) => {
          const isUser = m.role === "user";
          return (
            <div
              key={idx}
              className={`flex gap-2 max-w-[92%] ${isUser ? "ml-auto flex-row-reverse" : "mr-auto"}`}
            >
              <div
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold ${
                  isUser
                    ? "bg-gradient-to-tr from-cyan-600 to-blue-600 text-white"
                    : "bg-gradient-to-tr from-[#5B21B6] to-[#2563EB] text-white shadow-sm"
                }`}
              >
                {isUser ? <User className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
              </div>

              <div
                className={`rounded-2xl px-3 py-2.5 leading-relaxed shadow-sm break-words min-w-0 ${
                  isUser
                    ? "bg-gradient-to-r from-cyan-600 to-blue-600 text-white rounded-tr-none"
                    : "bg-[#0a1833] border border-sky-900/60 text-slate-200 rounded-tl-none whitespace-pre-wrap"
                }`}
              >
                {cleanMessageText(m.content)}
              </div>
            </div>
          );
        })}

        {isLoading && (
          <div className="flex gap-2 max-w-[88%] mr-auto items-center">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white animate-spin">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div className="rounded-2xl bg-[#0a1833] border border-sky-900/60 px-3 py-2 text-xs text-slate-300 rounded-tl-none flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 animate-pulse" />
              <span>Nora analizando estado del NOC...</span>
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input Bar */}
      <div className="p-3 bg-[#050d1e] border-t border-sky-900/60 shrink-0 space-y-2">
        <form onSubmit={handleSendMessage} className="flex items-center gap-2">
          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Escribí una orden o consulta para Nora..."
            className="flex-1 min-w-0 rounded-xl border border-sky-900/80 bg-[#040a17] px-3 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-400 focus:outline-none focus:ring-1 focus:ring-cyan-400 transition"
          />
          <button
            type="submit"
            disabled={!input.trim() || isLoading}
            className="p-2.5 rounded-xl bg-gradient-to-r from-[#5B21B6] via-[#2563EB] to-[#06B6D4] hover:opacity-90 disabled:opacity-40 text-white shadow-md shadow-[#5B21B6]/30 transition shrink-0"
            title="Enviar a Copilot Nora"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>

        <div className="text-center text-[10px] text-slate-500 truncate pt-1 border-t border-slate-900/80">
          Nexora One · WhatsApp{" "}
          <a
            href="https://wa.me/5491131717941"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-cyan-400 text-slate-400 font-mono"
          >
            +54 9 11 3171-7941
          </a>
        </div>
      </div>
    </>
  );

  // Modo Panel Lateral Fijo integrado en /noc (escritorio lg+)
  if (isPanel) {
    return (
      <aside
        aria-label="Panel lateral Copilot Nora"
        className="w-full min-w-0 rounded-2xl border border-indigo-500/30 bg-[#071226]/95 shadow-2xl shadow-black/40 backdrop-blur-xl flex flex-col h-[calc(100vh-100px)] max-h-[860px] sticky top-[80px] overflow-hidden"
      >
        {copilotBody}
      </aside>
    );
  }

  // Modo Cajón Deslizante (móvil, tablet o botón de barra superior)
  return (
    <div className="fixed inset-0 z-50 overflow-hidden select-none animate-in fade-in duration-200">
      <div
        onClick={onClose}
        className="absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity"
      />
      <div className="absolute inset-y-0 right-0 w-full sm:w-[430px] bg-[#071226]/98 border-l border-sky-900/70 shadow-2xl backdrop-blur-2xl flex flex-col z-10 animate-in slide-in-from-right duration-300">
        {copilotBody}
      </div>
    </div>
  );
}
