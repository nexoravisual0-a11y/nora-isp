"use client";

import React, { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import {
  X,
  QrCode,
  RefreshCw,
  CheckCircle2,
  WifiOff,
  ExternalLink,
  Smartphone,
  Wrench,
  Bot,
  Cpu,
  ShieldCheck,
  AlertTriangle,
} from "lucide-react";

interface AgentSessionInfo {
  status: string;
  connected: boolean;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  lastEventAt?: string | null;
  lastError?: string | null;
}

interface QrStatusPayload {
  bridgeOnline: boolean;
  bridgeUrl?: string;
  cartridge?: {
    source?: string;
    active?: boolean;
    killSwitch?: boolean;
    cartridge?: {
      ispName?: string;
      version?: string;
    };
  } | null;
  cubeDiscovery?: {
    mode?: string;
    adapter?: string;
    reason?: string;
  } | null;
  sessions: {
    public: AgentSessionInfo;
    tech: AgentSessionInfo;
  };
  error?: string;
}

interface WhatsAppAgentQrModalProps {
  isOpen: boolean;
  onClose: () => void;
  highlightSession?: "public" | "tech" | null;
}

export default function WhatsAppAgentQrModal({
  isOpen,
  onClose,
  highlightSession = null,
}: WhatsAppAgentQrModalProps) {
  const [statusData, setStatusData] = useState<QrStatusPayload | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const fetchQrStatus = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/bridge/qr-status", { cache: "no-store" });
      const data: QrStatusPayload = await res.json();
      setStatusData(data);
      setLastUpdated(new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    } catch {
      setStatusData({
        bridgeOnline: false,
        sessions: {
          public: { status: "offline", connected: false, qrDataUrl: null, phoneNumber: null },
          tech: { status: "offline", connected: false, qrDataUrl: null, phoneNumber: null },
        },
        error: "No se pudo consultar /api/bridge/qr-status.",
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    fetchQrStatus();
    const interval = setInterval(fetchQrStatus, 3000);
    return () => clearInterval(interval);
  }, [isOpen, fetchQrStatus]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const bridgeOnline = Boolean(statusData?.bridgeOnline);
  const pubSession = statusData?.sessions?.public;
  const techSession = statusData?.sessions?.tech;
  const ispName = statusData?.cartridge?.cartridge?.ispName || "CARALE Comunicaciones";
  const cartridgeActive = statusData?.cartridge?.active !== false && !statusData?.cartridge?.killSwitch;
  const cubeMode = statusData?.cubeDiscovery?.mode?.toUpperCase() || "MOCK";

  const renderSessionStage = (session: AgentSessionInfo | undefined, accent: "cyan" | "amber") => {
    if (!bridgeOnline) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-2.5 py-8 px-4">
          <div className="h-12 w-12 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-center text-slate-400">
            <WifiOff className="h-6 w-6" />
          </div>
          <p className="text-xs font-semibold text-slate-300">Esperando conexión del Edge Bridge</p>
          <p className="text-[11px] text-slate-500 max-w-[240px]">
            Iniciá el worker local en el LXC/PC para generar el código QR en vivo.
          </p>
        </div>
      );
    }

    if (session?.connected) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-3 py-6 px-4">
          <div className="h-16 w-16 rounded-full bg-emerald-500/15 border-2 border-emerald-400/70 flex items-center justify-center shadow-lg shadow-emerald-500/20">
            <CheckCircle2 className="h-8 w-8 text-emerald-400" />
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-extrabold tracking-wider uppercase">
            <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
            CONECTADA
          </span>
          <div className="font-mono text-lg font-extrabold text-white tracking-tight">
            {session.phoneNumber || "Número vinculado"}
          </div>
          <p className="text-[11px] text-slate-400">
            Sesión WhatsApp activa recibiendo y respondiendo mensajes en tiempo real.
          </p>
        </div>
      );
    }

    if (session?.qrDataUrl) {
      return (
        <div className="flex flex-col items-center justify-center text-center gap-3 py-3 px-4">
          <div
            className={`p-2.5 bg-white rounded-2xl shadow-2xl border-2 ${
              accent === "cyan"
                ? "border-cyan-400/60 shadow-cyan-500/20"
                : "border-amber-400/60 shadow-amber-500/20"
            }`}
          >
            <img
              src={session.qrDataUrl}
              alt="Código QR WhatsApp"
              className="w-[210px] h-[210px] rounded-lg block"
            />
          </div>
          <p className="text-[11px] text-slate-300 leading-relaxed max-w-[260px]">
            Abrí <strong>WhatsApp</strong> en el celular asignado → <em>Dispositivos vinculados</em> →{" "}
            <em>Vincular un dispositivo</em>.
          </p>
        </div>
      );
    }

    return (
      <div className="flex flex-col items-center justify-center text-center gap-2.5 py-10 px-4">
        <RefreshCw className="h-7 w-7 text-cyan-400 animate-spin" />
        <p className="text-xs font-semibold text-slate-300">
          Generando código QR ({session?.status || "iniciando"})...
        </p>
        {session?.lastError && (
          <p className="text-[11px] text-rose-400 max-w-[260px]">{session.lastError}</p>
        )}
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
        {/* Header NOC */}
        <div className="px-5 py-4 border-b border-slate-800/90 bg-slate-900/90 flex items-center justify-between gap-3 sticky top-0 z-10 backdrop-blur">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-2xl bg-gradient-to-tr from-cyan-500/20 to-blue-600/20 border border-cyan-500/35 flex items-center justify-center text-cyan-400 shrink-0">
              <QrCode className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
                <span>Vinculación WhatsApp QR — Agentes IA</span>
                <span
                  className={`inline-flex items-center gap-1.5 text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border uppercase ${
                    bridgeOnline
                      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                      : "bg-amber-500/15 text-amber-300 border-amber-500/40"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      bridgeOnline ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
                    }`}
                  />
                  {bridgeOnline ? "Edge Bridge Online" : "Edge Bridge Offline"}
                </span>
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Asigná un número de WhatsApp a Caralita (Público) y otro a Nora (Técnicos de Calle) sin salir del NOC.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={fetchQrStatus}
              className="p-2 rounded-xl border border-slate-800 bg-slate-900 text-slate-300 hover:text-white hover:border-cyan-500/40 transition"
              title="Actualizar códigos QR ahora"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin text-cyan-400" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              title="Cerrar modal"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Barra de telemetría del ensamble */}
        <div className="px-5 py-3 border-b border-slate-800/70 bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
              Cartucho: <strong className="text-white">{ispName}</strong>
              <span
                className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${
                  cartridgeActive ? "bg-emerald-500/15 text-emerald-300" : "bg-rose-500/20 text-rose-300"
                }`}
              >
                {cartridgeActive ? "ACTIVO" : "PAUSADO"}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-400">
              <Cpu className="h-3.5 w-3.5 text-cyan-400" />
              CUBE: <strong className="text-cyan-300">{cubeMode}</strong>
            </span>
          </div>
          <span className="text-slate-500">
            Polling cada 3s{lastUpdated ? ` · Última lectura: ${lastUpdated}` : ""}
          </span>
        </div>

        {/* Aviso claro si el Edge Bridge no está conectado en este entorno */}
        {statusData && !bridgeOnline && (
          <div className="mx-5 mt-5 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-200">
            <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-amber-100">
                El Edge Bridge local aún no está conectado en este entorno.
              </p>
              <p className="text-[11px] text-amber-200/80 leading-relaxed">
                No se pudo alcanzar el worker Dual-QR en{" "}
                <code className="px-1.5 py-0.5 rounded bg-slate-950/70 text-amber-300 font-mono">
                  {statusData.bridgeUrl || "http://localhost:3030"}
                </code>
                . Para vincular los celulares, asegurate de tener corriendo{" "}
                <code className="px-1.5 py-0.5 rounded bg-slate-950/70 text-cyan-300 font-mono">
                  edge-bridge/wa-qr-worker
                </code>{" "}
                en tu PC local o configurar <code className="font-mono">EDGE_BRIDGE_WA_URL</code> apuntando al LXC de
                Carale.
              </p>
            </div>
          </div>
        )}

        {/* Tarjetas lado a lado: Caralita Público + Nora Técnicos */}
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Tarjeta 1: Caralita — Atención al Público */}
          <section
            className={`rounded-2xl border bg-slate-900/80 p-5 flex flex-col justify-between gap-4 transition-all ${
              highlightSession === "public"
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
                  <h3 className="text-sm font-extrabold text-white">Caralita — Atención al Público</h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Reclamos FTTH, consultas por DNI, planes y cobranzas
                  </p>
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase shrink-0 border ${
                  pubSession?.connected
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                    : bridgeOnline && pubSession?.qrDataUrl
                    ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/40"
                    : "bg-slate-800 text-slate-400 border-slate-700"
                }`}
              >
                {pubSession?.connected ? "CONECTADA" : pubSession?.status || "offline"}
              </span>
            </div>

            <div className="rounded-2xl border border-dashed border-slate-700/90 bg-slate-950/75 min-h-[270px] flex items-center justify-center">
              {renderSessionStage(pubSession, "cyan")}
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[11px] text-cyan-400/90 flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5" />
                session: &quot;public&quot;
              </span>
              <Link
                href="/portal"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 font-semibold text-[11px] transition"
              >
                <span>Abrir /portal</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </section>

          {/* Tarjeta 2: Nora — Técnicos y Cuadrillas */}
          <section
            className={`rounded-2xl border bg-slate-900/80 p-5 flex flex-col justify-between gap-4 transition-all ${
              highlightSession === "tech"
                ? "border-amber-400/70 ring-1 ring-amber-400/40 shadow-lg shadow-amber-500/10"
                : "border-slate-800 hover:border-amber-500/40"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 shrink-0">
                  <Wrench className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-white">Nora — Técnicos y Cuadrillas</h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Órdenes activas, potencia óptica dBm, fotos y soporte N3
                  </p>
                </div>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase shrink-0 border ${
                  techSession?.connected
                    ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                    : bridgeOnline && techSession?.qrDataUrl
                    ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                    : "bg-slate-800 text-slate-400 border-slate-700"
                }`}
              >
                {techSession?.connected ? "CONECTADA" : techSession?.status || "offline"}
              </span>
            </div>

            <div className="rounded-2xl border border-dashed border-slate-700/90 bg-slate-950/75 min-h-[270px] flex items-center justify-center">
              {renderSessionStage(techSession, "amber")}
            </div>

            <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-2 text-xs">
              <span className="font-mono text-[11px] text-amber-400/90 flex items-center gap-1.5">
                <Smartphone className="h-3.5 w-3.5" />
                session: &quot;tech&quot;
              </span>
              <Link
                href="/tecnicos"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 font-semibold text-[11px] transition"
              >
                <span>Abrir /tecnicos</span>
                <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
