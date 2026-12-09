"use client";

import React, { useEffect, useState, useCallback, useRef } from "react";
import Link from "next/link";
import {
  X,
  QrCode,
  RefreshCw,
  CheckCircle2,
  ExternalLink,
  Bot,
  Wrench,
  Smartphone,
  AlertCircle,
} from "lucide-react";

interface AgentSessionInfo {
  status: string;
  connected: boolean;
  qrDataUrl: string | null;
  phoneNumber: string | null;
}

interface QrStatusPayload {
  bridgeOnline: boolean;
  sessions: {
    public: AgentSessionInfo;
    tech: AgentSessionInfo;
  };
}

interface WhatsAppAgentQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  highlightSession?: "public" | "tech" | null;
}

const BRIDGE_TIMEOUT_MS = 6000;

function normalizeSessionInfo(raw: Partial<AgentSessionInfo> | null | undefined): AgentSessionInfo {
  const connected = Boolean(raw?.connected || raw?.status === "connected");
  return {
    status: String(raw?.status || (connected ? "connected" : "initializing")),
    connected,
    qrDataUrl: typeof raw?.qrDataUrl === "string" ? raw.qrDataUrl : null,
    phoneNumber: typeof raw?.phoneNumber === "string" ? raw.phoneNumber : null,
  };
}

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      cache: "no-store",
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

export default function WhatsAppAgentQrModal({
  isOpen,
  onClose,
  highlightSession = null,
}: WhatsAppAgentQrModalProps) {
  const [statusData, setStatusData] = useState<QrStatusPayload | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchQrStatus = useCallback(async (isManualRetry = false) => {
    if (isManualRetry) {
      setBridgeError(null);
    }
    setIsRefreshing(true);

    const envBridgeUrl = (process.env.NEXT_PUBLIC_WHATSAPP_BRIDGE_URL || "").trim().replace(/\/+$/, "");
    const isLocalhost = typeof window !== "undefined" && window.location.hostname === "localhost";
    const directBridgeBase = envBridgeUrl || (isLocalhost ? "http://localhost:3030" : "");

    try {
      // 1. Si hay un puente explícito configurado (NEXT_PUBLIC_WHATSAPP_BRIDGE_URL), consultarlo con timeout de 6s
      if (envBridgeUrl) {
        try {
          const directRes = await fetchJsonWithTimeout(`${envBridgeUrl}/status`, BRIDGE_TIMEOUT_MS);
          if (directRes.ok) {
            const raw = await directRes.json();
            if (!isMountedRef.current) return;
            setStatusData({
              bridgeOnline: true,
              sessions: {
                public: normalizeSessionInfo(raw?.sessions?.public),
                tech: normalizeSessionInfo(raw?.sessions?.tech),
              },
            });
            setBridgeError(null);
            return;
          }
        } catch {
          // Continuar al endpoint interno /api/bridge/qr-status como respaldo
        }
      }

      // 2. Consultar el estado sincronizado en /api/bridge/qr-status con timeout de 6s
      const apiRes = await fetchJsonWithTimeout("/api/bridge/qr-status", BRIDGE_TIMEOUT_MS);
      if (apiRes.ok) {
        const apiData: QrStatusPayload = await apiRes.json();
        if (!isMountedRef.current) return;
        if (apiData?.bridgeOnline) {
          setStatusData({
            bridgeOnline: true,
            sessions: {
              public: normalizeSessionInfo(apiData?.sessions?.public),
              tech: normalizeSessionInfo(apiData?.sessions?.tech),
            },
          });
          setBridgeError(null);
          return;
        }
      }

      // 3. Fallback local únicamente cuando window.location.hostname === "localhost" (timeout 6s)
      if (!envBridgeUrl && directBridgeBase) {
        const localRes = await fetchJsonWithTimeout(`${directBridgeBase}/status`, BRIDGE_TIMEOUT_MS);
        if (localRes.ok) {
          const raw = await localRes.json();
          if (!isMountedRef.current) return;
          setStatusData({
            bridgeOnline: true,
            sessions: {
              public: normalizeSessionInfo(raw?.sessions?.public),
              tech: normalizeSessionInfo(raw?.sessions?.tech),
            },
          });
          setBridgeError(null);
          return;
        }
      }

      // 4. Sin puente disponible o sin respuesta activa: evitar bucle infinito en PREPARANDO
      if (!isMountedRef.current) return;
      setStatusData({
        bridgeOnline: false,
        sessions: {
          public: normalizeSessionInfo(null),
          tech: normalizeSessionInfo(null),
        },
      });
      setBridgeError(
        directBridgeBase
          ? "El puente de WhatsApp no respondió en 6 segundos. Verificá que el servicio esté encendido y reintentá."
          : "El puente de WhatsApp aún no está conectado en este entorno. Iniciá el servicio de vinculación o configurá NEXT_PUBLIC_WHATSAPP_BRIDGE_URL y reintentá."
      );
    } catch (err) {
      if (!isMountedRef.current) return;
      const isAbort = err instanceof Error && err.name === "AbortError";
      setStatusData({
        bridgeOnline: false,
        sessions: {
          public: normalizeSessionInfo(null),
          tech: normalizeSessionInfo(null),
        },
      });
      setBridgeError(
        isAbort
          ? "Tiempo de espera agotado (6 s) al consultar el puente de WhatsApp. Tocá Reintentar para volver a conectar."
          : "No pudimos comunicarnos con el puente de WhatsApp. Verificá que esté activo y tocá Reintentar."
      );
    } finally {
      if (isMountedRef.current) {
        setIsRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void fetchQrStatus(true);
  }, [isOpen, fetchQrStatus]);

  useEffect(() => {
    if (!isOpen || bridgeError) return;
    const interval = setInterval(() => {
      void fetchQrStatus(false);
    }, 3000);
    return () => clearInterval(interval);
  }, [isOpen, bridgeError, fetchQrStatus]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const pubSession = statusData?.sessions?.public;
  const techSession = statusData?.sessions?.tech;

  const renderCardBadge = (session: AgentSessionInfo | undefined) => {
    if (session?.connected) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
          Línea Activa
        </span>
      );
    }
    if (session?.qrDataUrl) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          Listo para vincular
        </span>
      );
    }
    if (bridgeError) {
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-300 border border-amber-500/40 shrink-0">
          Sin conexión
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-semibold uppercase tracking-wider bg-slate-800/90 text-slate-300 border border-slate-700 shrink-0">
        Preparando
      </span>
    );
  };

  const renderSessionStage = (session: AgentSessionInfo | undefined, accent: "cyan" | "emerald") => {
    if (session?.connected) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-3 py-8 px-4">
          <div className="h-16 w-16 rounded-full bg-emerald-500/15 border-2 border-emerald-400 flex items-center justify-center shadow-lg shadow-emerald-500/20">
            <CheckCircle2 className="h-9 w-9 text-emerald-400" />
          </div>
          <div className="text-sm font-extrabold text-emerald-300 tracking-wide uppercase">
            Línea Activa
          </div>
          <div className="font-mono text-xl font-extrabold text-white tracking-tight">
            {session.phoneNumber || "Número conectado"}
          </div>
          <p className="text-xs text-slate-400 max-w-[260px]">
            Tu línea de WhatsApp está vinculada y respondiendo mensajes automáticamente.
          </p>
        </div>
      );
    }

    if (session?.qrDataUrl) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-3.5 py-4 px-4">
          <div
            className={`p-3 bg-white rounded-2xl shadow-2xl border-2 ${accent === "cyan"
              ? "border-cyan-400/70 shadow-cyan-500/20"
              : "border-emerald-400/70 shadow-emerald-500/20"
              }`}
          >
            <img
              src={session.qrDataUrl}
              alt="Código QR para vincular WhatsApp"
              className="w-[228px] h-[228px] rounded-xl block"
            />
          </div>
          <p className="text-xs text-slate-300 leading-relaxed max-w-[270px]">
            Escaneá este código desde <strong>WhatsApp</strong> → <em>Dispositivos vinculados</em> para activar la línea.
          </p>
        </div>
      );
    }

    if (bridgeError) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-3.5 py-10 px-5">
          <div className="h-12 w-12 rounded-2xl bg-amber-500/15 border border-amber-400/35 flex items-center justify-center">
            <AlertCircle className="h-6 w-6 text-amber-300" />
          </div>
          <p className="text-xs font-bold text-amber-200">Puente WhatsApp no disponible</p>
          <p className="text-[11px] text-slate-400 max-w-[260px] leading-relaxed">
            {bridgeError}
          </p>
          <button
            type="button"
            onClick={() => void fetchQrStatus(true)}
            disabled={isRefreshing}
            className="mt-1 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 text-xs font-bold transition disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            <span>Reintentar</span>
          </button>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center justify-center text-center gap-3.5 py-12 px-4">
        <div className="h-12 w-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center">
          <RefreshCw className="h-6 w-6 text-cyan-400 animate-spin" />
        </div>
        <p className="text-xs font-semibold text-slate-200">Generando código QR seguro...</p>
        <p className="text-[11px] text-slate-400 max-w-[240px]">
          En unos instantes aparecerá el código listo para escanear con tu celular.
        </p>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 backdrop-blur-md p-3 sm:p-5 animate-in fade-in duration-150"
    >
      <div className="relative w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl border border-slate-800 bg-slate-950/95 shadow-2xl text-slate-100 flex flex-col">
        {/* Encabezado comercial limpio */}
        <div className="px-6 py-5 border-b border-slate-800/90 bg-slate-900/90 flex items-center justify-between gap-4 sticky top-0 z-10 backdrop-blur">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-2xl bg-gradient-to-tr from-cyan-500/20 to-emerald-500/20 border border-cyan-500/35 flex items-center justify-center text-cyan-400 shrink-0">
              <QrCode className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                Canales WhatsApp — Vinculación en 1 Paso
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Escaneá el código QR desde WhatsApp → Dispositivos vinculados para activar cada línea al instante.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void fetchQrStatus(true)}
              className="p-2 rounded-xl border border-slate-800 bg-slate-900 text-slate-300 hover:text-white hover:border-cyan-500/40 transition"
              title="Actualizar"
            >
              <RefreshCw className={`h-4 w-4 ${isRefreshing ? "animate-spin text-cyan-400" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              title="Cerrar"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Dos tarjetas comerciales lado a lado */}
        <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Tarjeta 1: Caralita · Atención al Público */}
          <section
            className={`rounded-2xl border bg-slate-900/80 p-5 flex flex-col justify-between gap-4 transition-all ${highlightSession === "public"
              ? "border-cyan-400/70 ring-1 ring-cyan-400/40 shadow-lg shadow-cyan-500/10"
              : "border-slate-800 hover:border-cyan-500/40"
              }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 shrink-0">
                  <Bot className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">Caralita · Atención al Público</h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Consultas de abonados, reclamos, planes y cobranzas
                  </p>
                </div>
              </div>
              {renderCardBadge(pubSession)}
            </div>

            <div className="rounded-2xl border border-dashed border-slate-700/80 bg-slate-950/75 min-h-[296px] flex items-center justify-center">
              {renderSessionStage(pubSession, "cyan")}
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs">
              <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-cyan-400" />
                Línea comercial y soporte clientes
              </span>
              <Link
                href="/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 font-semibold text-[11px] transition shrink-0"
              >
                <span>Ver Portal</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </section>

          {/* Tarjeta 2: Nora · Soporte y Cuadrillas */}
          <section
            className={`rounded-2xl border bg-slate-900/80 p-5 flex flex-col justify-between gap-4 transition-all ${highlightSession === "tech"
              ? "border-emerald-400/70 ring-1 ring-emerald-400/40 shadow-lg shadow-emerald-500/10"
              : "border-slate-800 hover:border-emerald-500/40"
              }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                  <Wrench className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">Nora · Soporte y Cuadrillas</h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Asistencia en calle, órdenes de trabajo y diagnósticos
                  </p>
                </div>
              </div>
              {renderCardBadge(techSession)}
            </div>

            <div className="rounded-2xl border border-dashed border-slate-700/80 bg-slate-950/75 min-h-[296px] flex items-center justify-center">
              {renderSessionStage(techSession, "emerald")}
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs">
              <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
                Línea exclusiva de técnicos
              </span>
              <Link
                href="/tecnicos"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 font-semibold text-[11px] transition shrink-0"
              >
                <span>App Técnicos</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
