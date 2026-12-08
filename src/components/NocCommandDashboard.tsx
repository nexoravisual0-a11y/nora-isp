"use client";

import React, { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Users,
  Wrench,
  MessageSquare,
  Ticket,
  Network,
  Settings,
  Search,
  MapPin,
  ExternalLink,
  UserCheck,
  Radio,
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Wifi,
  ShieldCheck,
  QrCode,
  Bot,
  Tag,
  LogOut,
  X,
  RefreshCw,
  ArrowUpRight,
  Navigation,
  Sparkles,
  Server,
  Gauge,
} from "lucide-react";
import { CaraleLogo } from "@/components/ui/CaraleLogo";
import WhatsAppAgentQrModal from "@/components/WhatsAppAgentQrModal";
import WhatsAppInboxModal from "@/components/WhatsAppInboxModal";
import AdminCommercialPlansModal from "@/components/AdminCommercialPlansModal";
import NoraCopilot from "@/components/NoraCopilot";

export interface NocNodeItem {
  id: string;
  nombre: string;
  tipo: string;
  ubicacion: string;
  estado: "Online" | "Warning" | "Critical";
  potenciaSalidaDbm: number;
  puertosOcupados: number;
  puertosTotales: number;
  atenuacionPromedio: string;
}

export interface NocTicketItem {
  id: string; // Formato #TK-...
  rawId: string;
  cliente: string;
  clienteId?: string;
  direccion: string;
  asunto: string;
  prioridad: "Alta" | "Media" | "Baja";
  estado: "Abierto" | "En Proceso" | "Cerrado" | "Derivado";
  cuadrilla: string;
  creado: string;
  rxPower?: number | null;
  cajaNap?: string;
  ipPppoe?: string;
  plan?: string;
  synced: boolean;
}

export interface NocCrewItem {
  id: string;
  nombre: string;
  tecnico: string;
  estado: string;
  tone: "amber" | "cyan" | "emerald";
  ubicacion: string;
  gpsPrecision: string;
  ticketAsignado: string;
  mapX: number; // % para el radar táctico
  mapY: number; // % para el radar táctico
}

export interface NocActivityItem {
  id: string;
  actor: "Caralita" | "Operador" | "Nora";
  titulo: string;
  detalle: string;
  hora: string;
  referencia?: string;
}

export interface NocDashboardInitialData {
  kpis: {
    abonadosActivos: number;
    abonadosMorosos: number;
    ticketsAbiertos: number;
    ticketsAltaPrioridad: number;
    cuadrillasEnCalle: number;
    cuadrillasTotales: number;
    nodosOperativos: number;
    nodosTotales: number;
    nodosCriticos: number;
    traficoActualGbps: number;
    traficoCapacidadGbps: number;
    traficoPorcentaje: number;
  };
  ispcubeBridge: {
    mode: string;
    configuredUrl: string | null;
    online: boolean;
    label: string;
  };
  nodos: NocNodeItem[];
  tickets: NocTicketItem[];
  cuadrillas: NocCrewItem[];
  actividad: NocActivityItem[];
  handoffPendientes: number;
}

interface WhatsAppBridgeLiveState {
  bridgeOnline: boolean;
  publicConnected: boolean;
  techConnected: boolean;
  publicPhone: string | null;
  techPhone: string | null;
}

export default function NocCommandDashboard({ initialData }: { initialData: NocDashboardInitialData }) {
  const router = useRouter();

  // Filtros columna izquierda (Nodos & Fibra)
  const [nodeSearch, setNodeSearch] = useState("");
  const [nodeFilter, setNodeFilter] = useState<"all" | "critical" | "online">("all");

  // Filtros columna central (Tickets ISPCube)
  const [ticketSearch, setTicketSearch] = useState("");
  const [ticketFilter, setTicketFilter] = useState<"all" | "Alta" | "Abierto" | "En Proceso" | "Derivado">("all");
  const [ticketsState, setTicketsState] = useState<NocTicketItem[]>(initialData.tickets);
  const [selectedIspcubeTicket, setSelectedIspcubeTicket] = useState<NocTicketItem | null>(null);

  // Columna derecha (Cuadrillas & Actividad)
  const [selectedCrewId, setSelectedCrewId] = useState<string>(initialData.cuadrillas[0]?.id || "C1");
  const [activityFeed, setActivityFeed] = useState<NocActivityItem[]>(initialData.actividad);

  // Modales operativos y menú Configuración
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrHighlight, setQrHighlight] = useState<"public" | "tech" | null>(null);
  const [showInboxModal, setShowInboxModal] = useState(false);
  const [showPlansModal, setShowPlansModal] = useState(false);
  const [showCopilot, setShowCopilot] = useState(false);
  const [showConfigMenu, setShowConfigMenu] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Estado vivo de WhatsApp API y handoff
  const [unreadHandoff, setUnreadHandoff] = useState<number>(initialData.handoffPendientes);
  const [waBridge, setWaBridge] = useState<WhatsAppBridgeLiveState>({
    bridgeOnline: false,
    publicConnected: false,
    techConnected: false,
    publicPhone: null,
    techPhone: null,
  });

  // Banner toast de confirmación rápida
  const [actionToast, setActionToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setActionToast(msg);
    setTimeout(() => {
      setActionToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  // Sincronización viva del estado WhatsApp API y Handoffs pendientes
  useEffect(() => {
    let active = true;

    async function pollLiveStatus() {
      try {
        const [qrRes, handoffRes] = await Promise.all([
          fetch("/api/bridge/qr-status", { cache: "no-store" }),
          fetch("/api/whatsapp/threads?status=requires_human", { cache: "no-store" }),
        ]);

        if (active && qrRes.ok) {
          const qrData = await qrRes.json();
          setWaBridge({
            bridgeOnline: Boolean(qrData?.bridgeOnline),
            publicConnected: Boolean(qrData?.sessions?.public?.connected),
            techConnected: Boolean(qrData?.sessions?.tech?.connected),
            publicPhone: qrData?.sessions?.public?.phoneNumber || null,
            techPhone: qrData?.sessions?.tech?.phoneNumber || null,
          });
        }

        if (active && handoffRes.ok) {
          const hData = await handoffRes.json();
          if (hData?.success && Array.isArray(hData.threads)) {
            setUnreadHandoff(hData.threads.length);
          }
        }
      } catch {
        // Silencioso en polling en segundo plano
      }
    }

    pollLiveStatus();
    const timer = setInterval(pollLiveStatus, 12000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  const filteredNodes = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase();
    return initialData.nodos.filter((n) => {
      if (nodeFilter === "critical" && n.estado === "Online") return false;
      if (nodeFilter === "online" && n.estado !== "Online") return false;
      if (!q) return true;
      return (
        n.id.toLowerCase().includes(q) ||
        n.nombre.toLowerCase().includes(q) ||
        n.ubicacion.toLowerCase().includes(q) ||
        n.tipo.toLowerCase().includes(q)
      );
    });
  }, [initialData.nodos, nodeSearch, nodeFilter]);

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return ticketsState.filter((t) => {
      if (ticketFilter === "Alta" && t.prioridad !== "Alta") return false;
      if (ticketFilter === "Abierto" && t.estado !== "Abierto") return false;
      if (ticketFilter === "En Proceso" && t.estado !== "En Proceso") return false;
      if (ticketFilter === "Derivado" && t.estado !== "Derivado") return false;
      if (!q) return true;
      return (
        t.id.toLowerCase().includes(q) ||
        t.cliente.toLowerCase().includes(q) ||
        t.asunto.toLowerCase().includes(q) ||
        t.direccion.toLowerCase().includes(q) ||
        t.cuadrilla.toLowerCase().includes(q)
      );
    });
  }, [ticketsState, ticketSearch, ticketFilter]);

  const selectedCrew = useMemo(
    () => initialData.cuadrillas.find((c) => c.id === selectedCrewId) || initialData.cuadrillas[0],
    [initialData.cuadrillas, selectedCrewId]
  );

  // Feed rápido de incidencias de fibra derivado de nodos críticos + eventos clave
  const quickIncidents = useMemo(() => {
    const fromCriticalNodes = initialData.nodos
      .filter((n) => n.estado !== "Online")
      .map((n) => ({
        id: `INC-${n.id}`,
        nodeId: n.id,
        severity: n.estado === "Critical" ? ("critical" as const) : ("warning" as const),
        title: `${n.id} · ${n.potenciaSalidaDbm} dBm`,
        detail: `${n.ubicacion} — ${n.atenuacionPromedio}`,
        time: "Activa",
        address: n.ubicacion,
      }));

    if (fromCriticalNodes.length === 0) {
      return [
        {
          id: "INC-OK",
          nodeId: "CORE",
          severity: "ok" as const,
          title: "Red óptica nominal",
          detail: "Todas las OLTs y cajas NAP dentro del presupuesto óptico.",
          time: "Ahora",
          address: "Ituzaingó, Corrientes",
        },
      ];
    }

    return [
      ...fromCriticalNodes,
      {
        id: "INC-BGP",
        nodeId: "CCR2216",
        severity: "info" as const,
        title: "Uplink BGP principal estable",
        detail: `Consumo ${initialData.kpis.traficoActualGbps} Gbps / ${initialData.kpis.traficoCapacidadGbps} Gbps · CGNAT 91%`,
        time: "Hace 4 min",
        address: "DataCenter Central CARALE",
      },
    ];
  }, [initialData.nodos, initialData.kpis.traficoActualGbps, initialData.kpis.traficoCapacidadGbps]);

  const handleDerivarOperador = (ticket: NocTicketItem) => {
    setTicketsState((prev) =>
      prev.map((item) => (item.id === ticket.id ? { ...item, estado: "Derivado" } : item))
    );
    const nowTime = new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
    setActivityFeed((prev) => [
      {
        id: `handoff-${Date.now()}`,
        actor: "Operador",
        titulo: `Derivación humana en ${ticket.id}`,
        detalle: `Operador NOC tomó el caso de ${ticket.cliente} (${ticket.cuadrilla}).`,
        hora: nowTime,
        referencia: ticket.id,
      },
      ...prev.slice(0, 11),
    ]);
    setUnreadHandoff((c) => Math.max(c, 1));
    showToast(`Ticket ${ticket.id} derivado a Operador NOC y registrado en la Mesa de Entrada.`);
  };

  const handleManualRefresh = () => {
    setIsRefreshing(true);
    router.refresh();
    setTimeout(() => setIsRefreshing(false), 700);
  };

  const handleLogout = async () => {
    setIsLoggingOut(true);
    try {
      await fetch("/api/noc/auth", { method: "DELETE", credentials: "same-origin", cache: "no-store" });
      window.location.replace("/noc");
    } catch {
      setIsLoggingOut(false);
    }
  };

  const waSessionsActive = Number(waBridge.publicConnected) + Number(waBridge.techConnected);
  const waStatusLabel =
    waSessionsActive === 2
      ? "WhatsApp API · 2/2 Activas"
      : waSessionsActive === 1
      ? "WhatsApp API · 1/2 Activa"
      : waBridge.bridgeOnline
      ? "WhatsApp API · Listo QR"
      : "WhatsApp API · En espera";

  const openTicketsLiveCount = ticketsState.filter((t) => t.estado !== "Cerrado").length;
  const highPriorityLiveCount = ticketsState.filter((t) => t.prioridad === "Alta" && t.estado !== "Cerrado").length;

  return (
    <div className="min-h-screen w-full bg-[#040a17] text-slate-100 flex flex-col font-sans relative overflow-x-hidden">
      {/* Glow ambiental sutil de consola NOC */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute -top-40 left-1/4 h-[380px] w-[520px] rounded-full bg-sky-500/8 blur-[120px]" />
        <div className="absolute top-1/3 right-0 h-[340px] w-[420px] rounded-full bg-blue-600/8 blur-[130px]" />
      </div>

      {/* ==================================================================== */}
      {/* 1. BARRA SUPERIOR HORIZONTAL DE COMANDO NOC (SIN SIDEBAR IZQUIERDA)   */}
      {/* ==================================================================== */}
      <header className="sticky top-0 z-40 border-b border-sky-900/60 bg-[#050e20]/95 backdrop-blur-xl shadow-lg shadow-black/40">
        <div className="max-w-[1680px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          {/* Izquierda: Logo CARALE */}
          <div className="flex items-center gap-3 shrink-0">
            <Link href="/noc" className="flex items-center gap-2.5 group">
              <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-sky-500/20 to-blue-600/20 border border-sky-400/35 flex items-center justify-center shadow-inner group-hover:border-cyan-300/60 transition">
                <CaraleLogo className="h-6 w-6 text-white" />
              </div>
              <div className="leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="font-black tracking-wider text-white text-sm">CARALE</span>
                  <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                    NOC
                  </span>
                </div>
                <span className="block text-[10px] text-sky-300/75 font-medium tracking-wide">
                  ISPCube Command Center
                </span>
              </div>
            </Link>
          </div>

          {/* Centro: Navegación Horizontal Superior */}
          <nav
            aria-label="Navegación principal del NOC"
            className="hidden xl:flex items-center gap-1 bg-[#08152e]/90 border border-sky-900/60 rounded-2xl p-1"
          >
            <Link
              href="/noc"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-cyan-500/20 to-blue-600/25 border border-cyan-400/40 text-cyan-200 text-xs font-bold shadow-sm"
            >
              <LayoutDashboard className="h-3.5 w-3.5 text-cyan-300" />
              <span>Dashboard</span>
            </Link>
            <Link
              href="/clientes"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <Users className="h-3.5 w-3.5 text-sky-400" />
              <span>Abonados</span>
            </Link>
            <Link
              href="/tecnicos"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <Wrench className="h-3.5 w-3.5 text-amber-400" />
              <span>Cuadrillas</span>
            </Link>
            <button
              type="button"
              onClick={() => setShowInboxModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition relative"
            >
              <MessageSquare className="h-3.5 w-3.5 text-emerald-400" />
              <span>Mesa de Entrada</span>
              {unreadHandoff > 0 && (
                <span className="ml-0.5 inline-flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-rose-500 text-[9px] font-extrabold text-white">
                  {unreadHandoff}
                </span>
              )}
            </button>
            <Link
              href="/tickets"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <Ticket className="h-3.5 w-3.5 text-sky-300" />
              <span>Tickets (ISPCube)</span>
            </Link>
            <Link
              href="/nodos"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <Network className="h-3.5 w-3.5 text-rose-400" />
              <span>Nodos NAP</span>
            </Link>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowConfigMenu((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                  showConfigMenu
                    ? "bg-sky-800/70 text-white"
                    : "text-slate-300 hover:text-white hover:bg-sky-900/40"
                }`}
              >
                <Settings className="h-3.5 w-3.5 text-slate-400" />
                <span>Configuración</span>
              </button>

              {showConfigMenu && (
                <div className="absolute right-0 mt-2 w-60 rounded-2xl border border-sky-800/80 bg-[#071329] p-2 shadow-2xl shadow-black/80 z-50 space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowConfigMenu(false);
                      setQrHighlight(null);
                      setShowQrModal(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 hover:bg-sky-900/60 transition text-left"
                  >
                    <QrCode className="h-4 w-4 text-cyan-400" />
                    <span>Vincular WhatsApp QR (Dual)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowConfigMenu(false);
                      setShowPlansModal(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 hover:bg-sky-900/60 transition text-left"
                  >
                    <Tag className="h-4 w-4 text-sky-400" />
                    <span>Planes Comerciales</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowConfigMenu(false);
                      setShowCopilot(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 hover:bg-sky-900/60 transition text-left"
                  >
                    <Bot className="h-4 w-4 text-emerald-400" />
                    <span>Nora Copilot N3</span>
                  </button>
                  <Link
                    href="/guia"
                    onClick={() => setShowConfigMenu(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 hover:bg-sky-900/60 transition"
                  >
                    <ShieldCheck className="h-4 w-4 text-amber-400" />
                    <span>Guía Operativa & UAT</span>
                  </Link>
                  <div className="border-t border-slate-800 my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      setShowConfigMenu(false);
                      void handleLogout();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-rose-300 hover:bg-rose-950/50 transition text-left"
                  >
                    <LogOut className="h-4 w-4 text-rose-400" />
                    <span>Cerrar Sesión NOC</span>
                  </button>
                </div>
              )}
            </div>
          </nav>

          {/* Derecha: Indicadores en vivo WhatsApp API & ISPCube Bridge + Acciones */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Indicador WhatsApp API */}
            <button
              type="button"
              onClick={() => {
                setQrHighlight(null);
                setShowQrModal(true);
              }}
              className={`inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border text-[11px] font-bold transition ${
                waSessionsActive > 0
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                  : waBridge.bridgeOnline
                  ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20"
                  : "border-amber-500/35 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
              }`}
              title="Estado en vivo de WhatsApp API — Clic para vincular QR de Caralita y Nora"
            >
              <span className="relative flex h-2 w-2 shrink-0">
                <span
                  className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                    waSessionsActive > 0 ? "bg-emerald-400" : waBridge.bridgeOnline ? "bg-cyan-400" : "bg-amber-400"
                  }`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    waSessionsActive > 0 ? "bg-emerald-400" : waBridge.bridgeOnline ? "bg-cyan-400" : "bg-amber-400"
                  }`}
                />
              </span>
              <span className="hidden md:inline">{waStatusLabel}</span>
              <span className="md:hidden">WA API</span>
            </button>

            {/* Indicador ISPCube Bridge */}
            <div
              className={`inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border text-[11px] font-bold ${
                initialData.ispcubeBridge.online
                  ? "border-sky-400/40 bg-sky-500/10 text-sky-200"
                  : "border-amber-500/35 bg-amber-500/10 text-amber-200"
              }`}
              title={`Adaptador ISPCube en modo ${initialData.ispcubeBridge.mode}`}
            >
              <Server className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
              <span className="hidden sm:inline">ISPCube Bridge · {initialData.ispcubeBridge.label}</span>
              <span className="sm:hidden">ISPCube</span>
            </div>

            {/* Botón Copilot */}
            <button
              type="button"
              onClick={() => setShowCopilot(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-cyan-500/35 bg-cyan-950/50 hover:bg-cyan-900/60 text-cyan-200 text-xs font-bold transition"
              title="Abrir Nora Copilot N3"
            >
              <Bot className="h-3.5 w-3.5 text-cyan-300" />
              <span className="hidden 2xl:inline">Copilot</span>
            </button>

            {/* Botón Refrescar */}
            <button
              type="button"
              onClick={handleManualRefresh}
              className="p-2 rounded-xl border border-sky-900/70 bg-[#08152e] hover:bg-sky-900/50 text-slate-300 hover:text-white transition"
              title="Actualizar telemetría"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin text-cyan-400" : ""}`} />
            </button>

            {/* Botón Cerrar Sesión */}
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="p-2 rounded-xl border border-rose-500/30 bg-rose-950/30 hover:bg-rose-900/40 text-rose-300 hover:text-white transition"
              title="Cerrar sesión operativa"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Barra de navegación compacta en pantallas < xl */}
        <div className="xl:hidden border-t border-sky-900/50 bg-[#061126] px-4 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
          <Link href="/noc" className="shrink-0 px-3 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[11px] font-bold">
            Dashboard
          </Link>
          <Link href="/clientes" className="shrink-0 px-3 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold">
            Abonados
          </Link>
          <Link href="/tecnicos" className="shrink-0 px-3 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold">
            Cuadrillas
          </Link>
          <button
            type="button"
            onClick={() => setShowInboxModal(true)}
            className="shrink-0 px-3 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold"
          >
            Mesa de Entrada {unreadHandoff > 0 ? `(${unreadHandoff})` : ""}
          </button>
          <Link href="/tickets" className="shrink-0 px-3 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold">
            Tickets (ISPCube)
          </Link>
          <Link href="/nodos" className="shrink-0 px-3 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold">
            Nodos NAP
          </Link>
          <button
            type="button"
            onClick={() => {
              setQrHighlight(null);
              setShowQrModal(true);
            }}
            className="shrink-0 px-3 py-1 rounded-lg bg-slate-900 text-cyan-300 text-[11px] font-semibold"
          >
            Configuración / QR
          </button>
        </div>
      </header>

      {/* Toast operativo de confirmación */}
      {actionToast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-md rounded-2xl border border-emerald-400/40 bg-[#071929]/95 px-4 py-3 text-xs font-semibold text-emerald-200 shadow-2xl shadow-black/70 backdrop-blur-xl flex items-center gap-2.5">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{actionToast}</span>
          <button
            type="button"
            onClick={() => setActionToast(null)}
            className="ml-auto text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ==================================================================== */}
      {/* CONTENIDO PRINCIPAL DEL NOC                                           */}
      {/* ==================================================================== */}
      <main className="relative z-10 flex-1 max-w-[1680px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5">
        {/* 2. FILA DE 5 TARJETAS KPI COMPACTAS */}
        <section aria-label="Indicadores clave del NOC" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          {/* KPI 1: Abonados Activos */}
          <div className="rounded-2xl border border-sky-900/60 bg-gradient-to-b from-[#081630]/95 to-[#061023]/95 p-4 shadow-md">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/80">
                Abonados Activos
              </span>
              <div className="h-8 w-8 rounded-xl bg-cyan-500/10 border border-cyan-400/25 text-cyan-300 flex items-center justify-center">
                <Users className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-black tracking-tight text-white">
                {initialData.kpis.abonadosActivos.toLocaleString("es-AR")}
              </span>
              <span className="text-[11px] font-bold text-emerald-400">
                {initialData.kpis.abonadosMorosos} morosos
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400 truncate">Padrón sincronizado ISPCube</p>
          </div>

          {/* KPI 2: Tickets ISPCube Abiertos */}
          <div className="rounded-2xl border border-sky-900/60 bg-gradient-to-b from-[#081630]/95 to-[#061023]/95 p-4 shadow-md">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/80">
                Tickets ISPCube Abiertos
              </span>
              <div className="h-8 w-8 rounded-xl bg-blue-500/15 border border-blue-400/25 text-blue-300 flex items-center justify-center">
                <Ticket className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-black tracking-tight text-white">{openTicketsLiveCount}</span>
              <span className="text-[11px] font-bold text-rose-300">
                {highPriorityLiveCount} prioridad alta
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400 truncate">Cola en tiempo real + Shadow DB</p>
          </div>

          {/* KPI 3: Cuadrillas en Calle */}
          <div className="rounded-2xl border border-sky-900/60 bg-gradient-to-b from-[#081630]/95 to-[#061023]/95 p-4 shadow-md">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/80">
                Cuadrillas en Calle
              </span>
              <div className="h-8 w-8 rounded-xl bg-amber-500/15 border border-amber-400/25 text-amber-300 flex items-center justify-center">
                <Wrench className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-black tracking-tight text-white">
                {initialData.kpis.cuadrillasEnCalle}
                <span className="text-sm font-semibold text-slate-400">/{initialData.kpis.cuadrillasTotales}</span>
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-400">
                <Radio className="h-3 w-3 animate-pulse" />
                GPS Live
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400 truncate">Despacho activo vía Nora Técnicos</p>
          </div>

          {/* KPI 4: Nodos & NAP Operativos */}
          <div className="rounded-2xl border border-sky-900/60 bg-gradient-to-b from-[#081630]/95 to-[#061023]/95 p-4 shadow-md">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/80">
                Nodos & NAP Operativos
              </span>
              <div
                className={`h-8 w-8 rounded-xl border flex items-center justify-center ${
                  initialData.kpis.nodosCriticos > 0
                    ? "bg-rose-500/15 border-rose-400/30 text-rose-300"
                    : "bg-emerald-500/15 border-emerald-400/30 text-emerald-300"
                }`}
              >
                <Network className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-black tracking-tight text-white">
                {initialData.kpis.nodosOperativos}
                <span className="text-sm font-semibold text-slate-400">/{initialData.kpis.nodosTotales}</span>
              </span>
              <span
                className={`text-[11px] font-bold ${
                  initialData.kpis.nodosCriticos > 0 ? "text-rose-400" : "text-emerald-400"
                }`}
              >
                {initialData.kpis.nodosCriticos > 0
                  ? `${initialData.kpis.nodosCriticos} crítico`
                  : "100% estable"}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-slate-400 truncate">OLTs Huawei/FiberHome y cajas NAP</p>
          </div>

          {/* KPI 5: Tráfico Core / Enlace */}
          <div className="rounded-2xl border border-sky-900/60 bg-gradient-to-b from-[#081630]/95 to-[#061023]/95 p-4 shadow-md">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-300/80">
                Tráfico Core / Enlace
              </span>
              <div className="h-8 w-8 rounded-xl bg-sky-500/15 border border-sky-400/25 text-sky-300 flex items-center justify-center">
                <Gauge className="h-4 w-4" />
              </div>
            </div>
            <div className="mt-2.5 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-black tracking-tight text-white">
                {initialData.kpis.traficoActualGbps}
                <span className="text-xs font-bold text-slate-400 ml-1">Gbps</span>
              </span>
              <span className="text-[11px] font-bold text-cyan-300">{initialData.kpis.traficoPorcentaje}%</span>
            </div>
            <div className="mt-2 w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-blue-500"
                style={{ width: `${initialData.kpis.traficoPorcentaje}%` }}
              />
            </div>
          </div>
        </section>

        {/* ==================================================================== */}
        {/* 3. GRILLA OPERATIVA DE 3 COLUMNAS                                     */}
        {/* ==================================================================== */}
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* ------------------------------------------------------------------ */}
          {/* COLUMNA IZQUIERDA: Monitoreo de Nodos & Fibra (ISPCube)             */}
          {/* ------------------------------------------------------------------ */}
          <div className="xl:col-span-3 space-y-4">
            <div className="rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-4 shadow-xl space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Activity className="h-4 w-4 text-cyan-400" />
                    <span>Monitoreo de Nodos & Fibra</span>
                  </h2>
                  <p className="text-[11px] text-sky-300/70 mt-0.5">Telemetría óptica ISPCube · OLT / NAP</p>
                </div>
                <Link
                  href="/nodos"
                  className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-0.5"
                >
                  <span>Todos</span>
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>

              {/* Buscador de nodos */}
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={nodeSearch}
                  onChange={(e) => setNodeSearch(e.target.value)}
                  placeholder="Buscar OLT, NAP-04, barrio..."
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-sky-900/70 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                />
              </div>

              {/* Filtros rápidos de estado */}
              <div className="flex items-center gap-1.5">
                {[
                  { key: "all" as const, label: "Todos" },
                  { key: "critical" as const, label: "Alertas" },
                  { key: "online" as const, label: "Online" },
                ].map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setNodeFilter(f.key)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                      nodeFilter === f.key
                        ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40"
                        : "bg-[#040a17] text-slate-400 border border-slate-800 hover:text-slate-200"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {/* Lista de nodos */}
              <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                {filteredNodes.length === 0 ? (
                  <div className="rounded-xl border border-slate-800 bg-[#040a17]/70 p-4 text-center text-xs text-slate-400">
                    Sin nodos para el filtro actual.
                  </div>
                ) : (
                  filteredNodes.map((nodo) => {
                    const isCritical = nodo.estado === "Critical";
                    const isWarning = nodo.estado === "Warning";
                    const occupancy = Math.round((nodo.puertosOcupados / Math.max(nodo.puertosTotales, 1)) * 100);
                    return (
                      <div
                        key={nodo.id}
                        className={`rounded-xl border p-3 transition ${
                          isCritical
                            ? "border-rose-500/45 bg-rose-950/25"
                            : isWarning
                            ? "border-amber-500/40 bg-amber-950/20"
                            : "border-sky-900/50 bg-[#050d1e]/90 hover:border-sky-700/70"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono text-xs font-extrabold text-white">{nodo.id}</span>
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300">
                                {nodo.tipo}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-300 truncate mt-0.5">{nodo.ubicacion}</p>
                          </div>
                          <span
                            className={`shrink-0 text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              isCritical
                                ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                                : isWarning
                                ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                                : "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                            }`}
                          >
                            {nodo.estado}
                          </span>
                        </div>

                        <div className="mt-2.5 flex items-center justify-between text-[11px]">
                          <span className="text-slate-400">
                            Óptica:{" "}
                            <strong
                              className={`font-mono ${
                                isCritical ? "text-rose-300" : isWarning ? "text-amber-300" : "text-cyan-300"
                              }`}
                            >
                              {nodo.potenciaSalidaDbm > 0 ? `+${nodo.potenciaSalidaDbm}` : nodo.potenciaSalidaDbm} dBm
                            </strong>
                          </span>
                          <span className="font-mono text-slate-400">
                            {nodo.puertosOcupados}/{nodo.puertosTotales} pts
                          </span>
                        </div>
                        <div className="mt-1.5 w-full h-1 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isCritical ? "bg-rose-500" : occupancy > 85 ? "bg-amber-400" : "bg-cyan-400"
                            }`}
                            style={{ width: `${Math.min(100, occupancy)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Feed Rápido de Incidencias */}
            <div className="rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-4 shadow-xl space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                  <span>Feed Rápido de Incidencias</span>
                </h3>
                <span className="text-[10px] font-mono text-slate-400">Live</span>
              </div>

              <div className="space-y-2.5">
                {quickIncidents.map((inc) => (
                  <div
                    key={inc.id}
                    className={`rounded-xl border p-3 text-xs space-y-1.5 ${
                      inc.severity === "critical"
                        ? "border-rose-500/40 bg-rose-950/25"
                        : inc.severity === "warning"
                        ? "border-amber-500/35 bg-amber-950/20"
                        : "border-sky-900/50 bg-[#050d1e]/90"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-white">{inc.title}</span>
                      <span className="text-[10px] font-mono text-slate-400">{inc.time}</span>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">{inc.detail}</p>
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowCopilot(true)}
                        className="text-[10px] font-bold text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1"
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>Diagnosticar IA</span>
                      </button>
                      <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(inc.address)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[10px] font-bold text-slate-400 hover:text-white inline-flex items-center gap-1"
                      >
                        <MapPin className="h-3 w-3" />
                        <span>Mapa</span>
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* ------------------------------------------------------------------ */}
          {/* COLUMNA CENTRAL: Mesa de Entrada & Tickets en Tiempo Real - ISPCube */}
          {/* ------------------------------------------------------------------ */}
          <div className="xl:col-span-6 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-4 sm:p-5 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-sky-900/50">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                    Mesa de Entrada & Tickets en Tiempo Real - ISPCube
                  </h1>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 text-[10px] font-bold">
                    <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 animate-pulse" />
                    {filteredTickets.length} en vista
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Gestión unificada de reclamos FTTH, códigos ISPCube, despacho a cuadrillas y derivación a operadores.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowInboxModal(true)}
                className="shrink-0 inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-500/20 to-cyan-500/20 hover:from-emerald-500/30 hover:to-cyan-500/30 border border-emerald-400/40 text-emerald-200 text-xs font-bold transition"
              >
                <MessageSquare className="h-3.5 w-3.5 text-emerald-300" />
                <span>Abrir Chats WhatsApp</span>
                {unreadHandoff > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold">
                    {unreadHandoff}
                  </span>
                )}
              </button>
            </div>

            {/* Buscador + Filtros de Tickets */}
            <div className="flex flex-col md:flex-row items-stretch md:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={ticketSearch}
                  onChange={(e) => setTicketSearch(e.target.value)}
                  placeholder="Filtrar por #TK-..., abonado, dirección o cuadrilla..."
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-sky-900/70 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(["all", "Alta", "Abierto", "En Proceso", "Derivado"] as const).map((statusKey) => (
                  <button
                    key={statusKey}
                    type="button"
                    onClick={() => setTicketFilter(statusKey)}
                    className={`shrink-0 px-2.5 py-2 rounded-xl text-[11px] font-bold border transition ${
                      ticketFilter === statusKey
                        ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-200"
                        : "bg-[#040a17] border-slate-800 text-slate-400 hover:text-white"
                    }`}
                  >
                    {statusKey === "all" ? "Todos" : statusKey === "Alta" ? "Prioridad Alta" : statusKey}
                  </button>
                ))}
              </div>
            </div>

            {/* Listado de Tickets ISPCube */}
            <div className="space-y-3">
              {filteredTickets.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-[#040a17]/70 p-8 text-center text-xs text-slate-400">
                  No se encontraron tickets para el filtro seleccionado.
                </div>
              ) : (
                filteredTickets.map((ticket) => {
                  const isHigh = ticket.prioridad === "Alta";
                  const isMedium = ticket.prioridad === "Media";
                  const isDerived = ticket.estado === "Derivado";
                  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                    ticket.direccion
                  )}`;

                  return (
                    <article
                      key={ticket.id}
                      className={`rounded-2xl border p-4 transition-all ${
                        isHigh
                          ? "border-rose-500/35 bg-gradient-to-r from-[#0a1730] to-[#111226] hover:border-rose-400/60"
                          : isDerived
                          ? "border-emerald-500/40 bg-[#071a29]/90"
                          : "border-sky-900/60 bg-[#050e20]/90 hover:border-sky-700/70"
                      }`}
                    >
                      {/* Cabecera del Ticket */}
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono text-xs font-black px-2.5 py-1 rounded-lg bg-sky-500/15 text-cyan-300 border border-sky-400/30">
                            {ticket.id}
                          </span>
                          <span
                            className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border ${
                              isHigh
                                ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                                : isMedium
                                ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                                : "bg-sky-500/15 text-sky-300 border-sky-500/30"
                            }`}
                          >
                            Prioridad {ticket.prioridad}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                              isDerived
                                ? "bg-emerald-500/20 text-emerald-300 border-emerald-400/40"
                                : ticket.estado === "En Proceso"
                                ? "bg-cyan-500/15 text-cyan-300 border-cyan-400/30"
                                : "bg-slate-800 text-slate-200 border-slate-700"
                            }`}
                          >
                            {ticket.estado === "Derivado" ? "Derivado a Operador" : ticket.estado}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 text-[11px] text-slate-400">
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-sky-300/90">
                            <Cpu className="h-3 w-3 text-cyan-400" />
                            {ticket.synced ? "ISPCube Sync" : "Shadow Queue"}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {ticket.creado}
                          </span>
                        </div>
                      </div>

                      {/* Cuerpo: Abonado + Asunto + Telemetría */}
                      <div className="mt-3 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-white">{ticket.cliente}</h3>
                          {typeof ticket.rxPower === "number" && (
                            <span
                              className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded border ${
                                ticket.rxPower <= -27
                                  ? "bg-rose-950/60 border-rose-500/40 text-rose-300"
                                  : "bg-slate-900 border-slate-700 text-cyan-300"
                              }`}
                            >
                              Rx {ticket.rxPower.toFixed(1)} dBm
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed">{ticket.asunto}</p>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-[11px] text-slate-400">
                          <span className="inline-flex items-center gap-1.5 text-slate-300">
                            <MapPin className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                            <span>{ticket.direccion}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5 text-amber-200 font-semibold">
                            <Wrench className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                            <span>{ticket.cuadrilla}</span>
                          </span>
                          {ticket.cajaNap && (
                            <span className="inline-flex items-center gap-1 font-mono text-sky-300">
                              <Wifi className="h-3 w-3" />
                              {ticket.cajaNap}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Acciones Directas Solicitadas */}
                      <div className="mt-3.5 pt-3 border-t border-sky-900/50 flex flex-wrap items-center gap-2">
                        <a
                          href={mapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-800/80 bg-[#081630] hover:border-cyan-400/60 hover:text-cyan-200 text-slate-200 text-xs font-semibold transition"
                        >
                          <MapPin className="h-3.5 w-3.5 text-cyan-400" />
                          <span>Ver en Mapa</span>
                        </a>

                        <button
                          type="button"
                          onClick={() => setSelectedIspcubeTicket(ticket)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-blue-500/40 bg-blue-500/15 hover:bg-blue-500/25 text-blue-200 text-xs font-semibold transition"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-blue-300" />
                          <span>Abrir en ISPCube</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDerivarOperador(ticket)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ml-auto ${
                            isDerived
                              ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                              : "border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300"
                          }`}
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>{isDerived ? "Derivado ✓" : "Derivar a Operador"}</span>
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </div>

          {/* ------------------------------------------------------------------ */}
          {/* COLUMNA DERECHA: Despacho de Cuadrillas & Handoff Operador          */}
          {/* ------------------------------------------------------------------ */}
          <div className="xl:col-span-3 space-y-4">
            {/* Despacho y Vista de Ubicación de Cuadrillas */}
            <div className="rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-4 shadow-xl space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Navigation className="h-4 w-4 text-amber-400" />
                    <span>Despacho de Cuadrillas</span>
                  </h2>
                  <p className="text-[11px] text-sky-300/70 mt-0.5">Ubicación GPS en planta externa</p>
                </div>
                <Link
                  href="/tecnicos"
                  className="text-[11px] font-bold text-amber-300 hover:text-amber-200 inline-flex items-center gap-1"
                >
                  <span>PWA</span>
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>

              {/* Radar Táctico Visual de Ubicación de Cuadrillas */}
              <div className="relative h-40 rounded-xl border border-sky-800/70 bg-[#040c1b] overflow-hidden">
                {/* Grilla geográfica sutil */}
                <div
                  className="absolute inset-0 opacity-25"
                  style={{
                    backgroundImage:
                      "linear-gradient(to right, rgba(56,189,248,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.22) 1px, transparent 1px)",
                    backgroundSize: "28px 28px",
                  }}
                />
                {/* Anillos de radar */}
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="h-28 w-28 rounded-full border border-cyan-500/20" />
                  <div className="absolute h-52 w-52 rounded-full border border-sky-500/10" />
                </div>

                {/* Marcador NAP-04 Alerta */}
                <div
                  className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center pointer-events-none"
                  style={{ left: "58%", top: "42%" }}
                >
                  <span className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-rose-500 ring-2 ring-rose-950" />
                  </span>
                  <span className="mt-1 px-1.5 py-0.5 rounded bg-rose-950/90 border border-rose-500/40 text-[9px] font-mono font-bold text-rose-200">
                    NAP-04
                  </span>
                </div>

                {/* Pines Interactivos de Cuadrillas */}
                {initialData.cuadrillas.map((crew) => {
                  const active = crew.id === selectedCrew?.id;
                  return (
                    <button
                      key={crew.id}
                      type="button"
                      onClick={() => setSelectedCrewId(crew.id)}
                      className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center group"
                      style={{ left: `${crew.mapX}%`, top: `${crew.mapY}%` }}
                      title={`${crew.nombre} (${crew.tecnico}) — ${crew.ubicacion}`}
                    >
                      <span
                        className={`h-3.5 w-3.5 rounded-full ring-2 transition ${
                          active
                            ? "bg-cyan-400 ring-white scale-110 shadow-lg shadow-cyan-400/60"
                            : "bg-amber-400 ring-slate-950 group-hover:scale-110"
                        }`}
                      />
                      <span
                        className={`mt-1 px-1.5 py-0.5 rounded text-[9px] font-bold border whitespace-nowrap ${
                          active
                            ? "bg-cyan-950/95 border-cyan-400/70 text-cyan-200"
                            : "bg-slate-950/90 border-slate-700 text-slate-300"
                        }`}
                      >
                        {crew.nombre}
                      </span>
                    </button>
                  );
                })}

                <div className="absolute bottom-2 left-2.5 right-2.5 flex items-center justify-between text-[10px] font-mono text-sky-300/80 pointer-events-none">
                  <span>SECTOR ITUZAINGÓ / CENTRO</span>
                  <span>GPS ACTIVO</span>
                </div>
              </div>

              {/* Lista de Cuadrillas */}
              <div className="space-y-2">
                {initialData.cuadrillas.map((crew) => {
                  const isSelected = crew.id === selectedCrew?.id;
                  return (
                    <div
                      key={crew.id}
                      onClick={() => setSelectedCrewId(crew.id)}
                      className={`cursor-pointer rounded-xl border p-3 transition space-y-2 ${
                        isSelected
                          ? "border-cyan-400/50 bg-[#091a36]"
                          : "border-sky-900/50 bg-[#050d1e]/90 hover:border-sky-700/70"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs font-extrabold text-white">{crew.nombre}</span>
                            <span
                              className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full border ${
                                crew.tone === "amber"
                                  ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                                  : crew.tone === "cyan"
                                  ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/35"
                                  : "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                              }`}
                            >
                              {crew.estado}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-300 mt-0.5">{crew.tecnico}</p>
                        </div>
                        <span className="text-[10px] font-mono text-emerald-400 shrink-0">{crew.gpsPrecision}</span>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] pt-1.5 border-t border-sky-900/40">
                        <span className="text-slate-400 truncate flex items-center gap-1">
                          <MapPin className="h-3 w-3 text-cyan-400 shrink-0" />
                          <span className="truncate">{crew.ubicacion}</span>
                        </span>
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(crew.ubicacion)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="shrink-0 text-[10px] font-bold text-cyan-300 hover:text-white inline-flex items-center gap-0.5"
                        >
                          <span>Mapa</span>
                          <ExternalLink className="h-2.5 w-2.5" />
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Actividad Reciente: Caralita · Operadores · Nora */}
            <div className="rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-4 shadow-xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-white">Handoff & Actividad Reciente</h3>
                  <p className="text-[11px] text-sky-300/70">Caralita · Operadores NOC · Nora</p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowInboxModal(true)}
                  className="text-[11px] font-bold text-emerald-300 hover:text-emerald-200"
                >
                  Ver inbox
                </button>
              </div>

              <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                {activityFeed.map((item) => {
                  const badgeStyle =
                    item.actor === "Caralita"
                      ? "bg-cyan-500/15 text-cyan-300 border-cyan-400/35"
                      : item.actor === "Nora"
                      ? "bg-amber-500/15 text-amber-300 border-amber-400/35"
                      : "bg-emerald-500/15 text-emerald-300 border-emerald-400/35";
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-sky-900/50 bg-[#050d1e]/90 p-3 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${badgeStyle}`}>
                          {item.actor}
                        </span>
                        <span className="text-[10px] font-mono text-slate-500">{item.hora}</span>
                      </div>
                      <p className="text-xs font-bold text-slate-100">{item.titulo}</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">{item.detalle}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* ==================================================================== */}
      {/* MODAL FICHA ISPCUBE DEL TICKET ("Abrir en ISPCube")                   */}
      {/* ==================================================================== */}
      {selectedIspcubeTicket && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-3xl border border-sky-500/35 bg-[#071226] p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-sky-900/60 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-black px-2.5 py-1 rounded-lg bg-sky-500/20 text-cyan-300 border border-sky-400/30">
                    {selectedIspcubeTicket.id}
                  </span>
                  <span className="text-xs font-bold text-emerald-300">
                    {selectedIspcubeTicket.synced ? "Sincronizado con ISPCube" : "En cola Shadow Sync"}
                  </span>
                </div>
                <h3 className="text-base font-extrabold text-white mt-2">{selectedIspcubeTicket.cliente}</h3>
                <p className="text-xs text-slate-400">{selectedIspcubeTicket.direccion}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIspcubeTicket(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-sky-900/60 bg-[#040a17] p-3">
                <span className="text-[10px] uppercase text-slate-500 font-bold block">ID Abonado ISPCube</span>
                <span className="font-mono font-bold text-white mt-1 block">
                  {selectedIspcubeTicket.clienteId || "CLI-SYNC"}
                </span>
              </div>
              <div className="rounded-xl border border-sky-900/60 bg-[#040a17] p-3">
                <span className="text-[10px] uppercase text-slate-500 font-bold block">Plan & PPPoE</span>
                <span className="font-semibold text-cyan-300 mt-1 block truncate">
                  {selectedIspcubeTicket.plan || "Fibra FTTH"} · {selectedIspcubeTicket.ipPppoe || "100.64.x.x"}
                </span>
              </div>
              <div className="rounded-xl border border-sky-900/60 bg-[#040a17] p-3">
                <span className="text-[10px] uppercase text-slate-500 font-bold block">Caja NAP / Potencia</span>
                <span className="font-mono font-bold text-white mt-1 block">
                  {selectedIspcubeTicket.cajaNap || "NAP-04"} ·{" "}
                  {typeof selectedIspcubeTicket.rxPower === "number"
                    ? `${selectedIspcubeTicket.rxPower.toFixed(1)} dBm`
                    : "Nominal"}
                </span>
              </div>
              <div className="rounded-xl border border-sky-900/60 bg-[#040a17] p-3">
                <span className="text-[10px] uppercase text-slate-500 font-bold block">Cuadrilla Asignada</span>
                <span className="font-semibold text-amber-300 mt-1 block">{selectedIspcubeTicket.cuadrilla}</span>
              </div>
            </div>

            <div className="rounded-xl border border-sky-900/60 bg-[#040a17] p-3.5 text-xs text-slate-300">
              <span className="text-[10px] uppercase text-slate-500 font-bold block mb-1">Detalle del Reclamo</span>
              {selectedIspcubeTicket.asunto}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              {initialData.ispcubeBridge.configuredUrl && (
                <a
                  href={`${initialData.ispcubeBridge.configuredUrl.replace(/\/+$/, "")}/tickets/${encodeURIComponent(
                    selectedIspcubeTicket.rawId
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-bold transition"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Abrir Portal ISPCube Externo</span>
                </a>
              )}
              <Link
                href="/tickets"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-sky-700 bg-sky-950/60 hover:bg-sky-900/60 text-sky-200 text-xs font-bold transition"
              >
                <span>Ver Cola Completa</span>
              </Link>
              <button
                type="button"
                onClick={() => setSelectedIspcubeTicket(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modales integrados del ecosistema NOC */}
      <WhatsAppAgentQrModal
        isOpen={showQrModal}
        onClose={() => setShowQrModal(false)}
        highlightSession={qrHighlight}
      />

      <WhatsAppInboxModal
        isOpen={showInboxModal}
        onClose={() => {
          setShowInboxModal(false);
          fetch("/api/whatsapp/threads?status=requires_human")
            .then((r) => r.json())
            .then((d) => {
              if (d?.success && Array.isArray(d.threads)) setUnreadHandoff(d.threads.length);
            })
            .catch(() => {});
        }}
      />

      <AdminCommercialPlansModal isOpen={showPlansModal} onClose={() => setShowPlansModal(false)} />

      <NoraCopilot isOpen={showCopilot} onClose={() => setShowCopilot(false)} />
    </div>
  );
}
