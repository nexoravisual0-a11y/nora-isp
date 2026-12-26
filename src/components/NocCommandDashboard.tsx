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
  Tag,
  LogOut,
  X,
  RefreshCw,
  ArrowUpRight,
  Navigation,
  Sparkles,
  Server,
  Gauge,
  UserCog,
  BookOpen,
  Share2,
  Mail,
} from "lucide-react";
import { CaraleLogo } from "@/components/ui/CaraleLogo";
import WhatsAppAgentQrModal from "@/components/WhatsAppAgentQrModal";
import WhatsAppInboxModal from "@/components/WhatsAppInboxModal";
import EmailInboxModal from "@/components/EmailInboxModal";
import AdminCommercialPlansModal from "@/components/AdminCommercialPlansModal";
import NocUsersModal, { type NocSessionUserClient } from "@/components/NocUsersModal";
import CaralitaTrainingModal from "@/components/CaralitaTrainingModal";
import CaraleIntegrationsModal from "@/components/CaraleIntegrationsModal";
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
  id: string;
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
  mapX: number;
  mapY: number;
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

  // Filtros Nodos & Fibra
  const [nodeSearch, setNodeSearch] = useState("");
  const [nodeFilter, setNodeFilter] = useState<"all" | "critical" | "online">("all");

  // Filtros Tickets ISPCube
  const [ticketSearch, setTicketSearch] = useState("");
  const [ticketFilter, setTicketFilter] = useState<"all" | "Alta" | "Abierto" | "En Proceso" | "Derivado">("all");
  const [ticketsState, setTicketsState] = useState<NocTicketItem[]>(initialData.tickets);
  const [selectedIspcubeTicket, setSelectedIspcubeTicket] = useState<NocTicketItem | null>(null);

  // Cuadrillas & Actividad
  const [selectedCrewId, setSelectedCrewId] = useState<string>(initialData.cuadrillas[0]?.id || "C1");
  const [activityFeed, setActivityFeed] = useState<NocActivityItem[]>(initialData.actividad);

  // Modales operativos y Copilot Nora
  const [showQrModal, setShowQrModal] = useState(false);
  const [qrHighlight, setQrHighlight] = useState<"public" | "tech" | null>(null);
  const [showInboxModal, setShowInboxModal] = useState(false);
  const [showEmailModal, setShowEmailModal] = useState(false);
  const [showPlansModal, setShowPlansModal] = useState(false);
  const [showUsersModal, setShowUsersModal] = useState(false);
  const [showTrainingModal, setShowTrainingModal] = useState(false);
  const [showIntegrationsModal, setShowIntegrationsModal] = useState(false);
  const [currentUser, setCurrentUser] = useState<NocSessionUserClient | null>(null);
  const [showCopilot, setShowCopilot] = useState(false);
  const [copilotPrompt, setCopilotPrompt] = useState<string | null>(null);
  const [showConfigMenu, setShowConfigMenu] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Estado vivo de canales WhatsApp (Caralita & Nora) y handoff
  const [unreadHandoff, setUnreadHandoff] = useState<number>(initialData.handoffPendientes);
  const [waBridge, setWaBridge] = useState<WhatsAppBridgeLiveState>({
    bridgeOnline: false,
    publicConnected: false,
    techConnected: false,
    publicPhone: null,
    techPhone: null,
  });

  const [actionToast, setActionToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setActionToast(msg);
    setTimeout(() => {
      setActionToast((prev) => (prev === msg ? null : prev));
    }, 4500);
  };

  // Consultar Copilot con un prompt pre-cargado (en panel fijo en lg+ o abriendo cajón en < lg)
  const triggerCopilotPrompt = (promptText: string) => {
    setCopilotPrompt(promptText);
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setShowCopilot(true);
    }
  };

  useEffect(() => {
    let active = true;

    fetch("/api/noc/auth", { credentials: "same-origin", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.user) {
          setCurrentUser(data.user as NocSessionUserClient);
        }
      })
      .catch(() => {});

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
          detail: "Todas las OLTs y cajas NAP dentro de rango.",
          time: "Ahora",
          address: "Planta Externa CARALE",
        },
      ];
    }

    return fromCriticalNodes;
  }, [initialData.nodos]);

  const handleDerivarOperador = (ticket: NocTicketItem) => {
    setTicketsState((prev) =>
      prev.map((item) => (item.id === ticket.id ? { ...item, estado: "Derivado" } : item))
    );
    const nowTime = new Date().toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });
    setActivityFeed((prev) => [
      {
        id: `handoff-${Date.now()}`,
        actor: "Operador",
        titulo: `Derivación en ${ticket.id}`,
        detalle: `Operador NOC tomó el caso de ${ticket.cliente}.`,
        hora: nowTime,
        referencia: ticket.id,
      },
      ...prev.slice(0, 11),
    ]);
    setUnreadHandoff((c) => Math.max(c, 1));
    showToast(`Ticket ${ticket.id} derivado a Operador NOC.`);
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

  const openTicketsLiveCount = ticketsState.filter((t) => t.estado !== "Cerrado").length;
  const highPriorityLiveCount = ticketsState.filter((t) => t.prioridad === "Alta" && t.estado !== "Cerrado").length;

  return (
    <div className="min-h-screen w-full bg-[#040a17] text-slate-100 flex flex-col font-sans relative overflow-x-clip">
      {/* Glow ambiental sutil */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute -top-40 left-1/4 h-[360px] w-[480px] rounded-full bg-sky-500/8 blur-[120px]" />
        <div className="absolute top-1/3 right-0 h-[320px] w-[400px] rounded-full bg-indigo-600/8 blur-[130px]" />
      </div>

      {/* ==================================================================== */}
      {/* 1. CABECERA COMPACTA DE COMANDO NOC                                   */}
      {/* ==================================================================== */}
      <header className="sticky top-0 z-40 border-b border-sky-900/60 bg-[#050e20]/95 backdrop-blur-xl shadow-lg shadow-black/40">
        <div className="max-w-[1720px] mx-auto px-3 sm:px-5 h-16 flex items-center justify-between gap-2.5 min-w-0">
          {/* Izquierda: Marca CARALE NOC */}
          <Link href="/noc" className="flex items-center gap-2.5 group shrink-0">
            <div className="rounded-xl overflow-hidden bg-[#001760] border border-sky-400/35 flex items-center justify-center shadow-inner group-hover:border-cyan-300/60 transition shrink-0">
              <CaraleLogo className="h-9 w-auto object-contain rounded-md" />
            </div>
            <div className="leading-tight hidden sm:block">
              <div className="flex items-center gap-1.5">
                <span className="font-brand font-black tracking-wider text-white text-sm">CARALE</span>
                <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                  NOC
                </span>
              </div>
              <span className="block text-[10px] text-sky-300/75 font-medium">
                ISPCube · {initialData.ispcubeBridge.label}
              </span>
            </div>
          </Link>

          {/* Centro: Navegación compacta */}
          <nav
            aria-label="Navegación NOC"
            className="hidden 2xl:flex items-center gap-1 bg-[#08152e]/90 border border-sky-900/60 rounded-2xl p-1 min-w-0"
          >
            <Link
              href="/noc"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-xs font-bold"
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              <span>Dashboard</span>
            </Link>
            <Link
              href="/clientes"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <Users className="h-3.5 w-3.5 text-sky-400" />
              <span>Abonados</span>
            </Link>
            <Link
              href="/tecnicos"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <Wrench className="h-3.5 w-3.5 text-amber-400" />
              <span>Cuadrillas</span>
            </Link>
            <button
              type="button"
              onClick={() => setShowInboxModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <MessageSquare className="h-3.5 w-3.5 text-emerald-400" />
              <span>Mesa de Entrada</span>
              {unreadHandoff > 0 && (
                <span className="inline-flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-rose-500 text-[9px] font-extrabold text-white">
                  {unreadHandoff}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setShowEmailModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
              title="Buzón oficial sac.carale@gmail.com (Pagos recibidos y Triaje Caralita)"
            >
              <Mail className="h-3.5 w-3.5 text-sky-400" />
              <span>Buzón / Correos</span>
            </button>
            <Link
              href="/tickets"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <Ticket className="h-3.5 w-3.5 text-sky-300" />
              <span>Tickets</span>
            </Link>
            <Link
              href="/nodos"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-slate-300 hover:text-white hover:bg-sky-900/40 text-xs font-semibold transition"
            >
              <Network className="h-3.5 w-3.5 text-rose-400" />
              <span>NAP</span>
            </Link>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowConfigMenu((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold transition ${
                  showConfigMenu ? "bg-sky-800/70 text-white" : "text-slate-300 hover:text-white hover:bg-sky-900/40"
                }`}
              >
                <Settings className="h-3.5 w-3.5 text-slate-400" />
                <span>Ajustes</span>
              </button>

              {showConfigMenu && (
                <div className="absolute right-0 mt-2 w-56 rounded-2xl border border-sky-800/80 bg-[#071329] p-2 shadow-2xl shadow-black/80 z-50 space-y-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowConfigMenu(false);
                      setShowUsersModal(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 hover:bg-sky-900/60 transition text-left"
                  >
                    <UserCog className="h-4 w-4 text-cyan-400" />
                    <span>Usuarios y Accesos</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowConfigMenu(false);
                      setShowTrainingModal(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 hover:bg-sky-900/60 transition text-left"
                  >
                    <BookOpen className="h-4 w-4 text-violet-400" />
                    <span>Entrenamiento Caralita</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowConfigMenu(false);
                      setShowIntegrationsModal(true);
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 hover:bg-sky-900/60 transition text-left"
                  >
                    <Share2 className="h-4 w-4 text-emerald-400" />
                    <span>Integraciones y Pagos</span>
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
                  <Link
                    href="/guia"
                    onClick={() => setShowConfigMenu(false)}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-200 hover:bg-sky-900/60 transition"
                  >
                    <ShieldCheck className="h-4 w-4 text-amber-400" />
                    <span>Guía Operativa</span>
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
                    <span>Cerrar Sesión</span>
                  </button>
                </div>
              )}
            </div>
          </nav>

          {/* Derecha: Estado compacto WhatsApp (Caralita & Nora) + Modal QR + Botón prominente Copilot Nora */}
          <div className="flex items-center gap-2 shrink-0 min-w-0">
            {/* Estado compacto de canales WhatsApp + acceso directo al Modal QR */}
            <button
              type="button"
              onClick={() => {
                setQrHighlight(null);
                setShowQrModal(true);
              }}
              className="inline-flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border border-sky-800/80 bg-[#08152e] hover:border-cyan-400/50 text-[11px] font-bold text-slate-200 transition"
              title="Abrir vinculación QR de canales WhatsApp (Caralita y Nora)"
            >
              <QrCode className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
              <span className="hidden md:inline-flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      waBridge.publicConnected
                        ? "bg-emerald-400"
                        : waBridge.bridgeOnline
                        ? "bg-cyan-400"
                        : "bg-amber-400"
                    }`}
                  />
                  <span>Caralita</span>
                </span>
                <span className="text-slate-600">·</span>
                <span className="inline-flex items-center gap-1">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      waBridge.techConnected
                        ? "bg-emerald-400"
                        : waBridge.bridgeOnline
                        ? "bg-cyan-400"
                        : "bg-amber-400"
                    }`}
                  />
                  <span>Nora</span>
                </span>
              </span>
              <span className="md:hidden">QR WA</span>
            </button>

            {/* Botón directo y siempre visible de Buzón / Correos SAC (sac.carale@gmail.com) */}
            <button
              type="button"
              onClick={() => setShowEmailModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-sky-400/45 bg-sky-500/15 hover:bg-sky-500/25 text-[11px] font-extrabold text-sky-100 transition whitespace-nowrap shadow-sm shadow-sky-500/10"
              title="Abrir Buzón / Correos SAC (sac.carale@gmail.com · Pagos recibidos y Triaje Caralita)"
            >
              <Mail className="h-3.5 w-3.5 text-sky-300 shrink-0" />
              <span className="hidden sm:inline">Buzón / Correos</span>
              <span className="sm:hidden">Correos</span>
            </button>

            {/* Botón directo y destacado de gestión de Usuarios del NOC */}
            <button
              type="button"
              onClick={() => setShowUsersModal(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-cyan-400/45 bg-cyan-500/15 hover:bg-cyan-500/25 text-[11px] font-extrabold text-cyan-100 transition whitespace-nowrap shadow-sm shadow-cyan-500/10"
              title={
                currentUser
                  ? `Usuarios y Sectores · Conectado como ${currentUser.fullName} (@${currentUser.username})`
                  : "Asignar y gestionar usuarios y sectores del NOC"
              }
            >
              <UserCog className="h-3.5 w-3.5 text-cyan-300 shrink-0" />
              <span>Usuarios</span>
            </button>

            {/* Botón prominente Copilot Nora (visible en todos los tamaños de pantalla) */}
            <button
              type="button"
              onClick={() => setShowCopilot(true)}
              className="inline-flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#5B21B6] via-[#2563EB] to-[#06B6D4] hover:from-[#7C3AED] hover:via-[#3B82F6] hover:to-[#22D3EE] text-white text-xs font-extrabold shadow-lg shadow-[#5B21B6]/30 transition whitespace-nowrap"
              title="Abrir panel Copilot Nora"
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>Copilot Nora</span>
            </button>

            <button
              type="button"
              onClick={handleManualRefresh}
              className="p-2 rounded-xl border border-sky-900/70 bg-[#08152e] hover:bg-sky-900/50 text-slate-300 hover:text-white transition"
              title="Actualizar telemetría"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? "animate-spin text-cyan-400" : ""}`} />
            </button>

            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="p-2 rounded-xl border border-rose-500/30 bg-rose-950/30 hover:bg-rose-900/40 text-rose-300 hover:text-white transition"
              title="Cerrar sesión"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Sub-barra de navegación compacta en pantallas < 2xl */}
        <div className="2xl:hidden border-t border-sky-900/50 bg-[#061126] px-3 sm:px-5 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
          <Link href="/noc" className="shrink-0 px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 text-[11px] font-bold">
            Dashboard
          </Link>
          <Link href="/clientes" className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold hover:text-white">
            Abonados
          </Link>
          <Link href="/tecnicos" className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold hover:text-white">
            Cuadrillas
          </Link>
          <button
            type="button"
            onClick={() => setShowInboxModal(true)}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold"
          >
            Mesa de Entrada {unreadHandoff > 0 ? `(${unreadHandoff})` : ""}
          </button>
          <Link href="/tickets" className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold hover:text-white">
            Tickets
          </Link>
          <Link href="/nodos" className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold hover:text-white">
            Nodos NAP
          </Link>
          <button
            type="button"
            onClick={() => setShowUsersModal(true)}
            className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyan-500/20 border border-cyan-400/45 text-cyan-100 text-[11px] font-bold hover:bg-cyan-500/30 transition"
          >
            <UserCog className="h-3 w-3 text-cyan-300" />
            <span>Usuarios y Sectores</span>
          </button>
          <button
            type="button"
            onClick={() => setShowTrainingModal(true)}
            className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-500/15 border border-violet-400/35 text-violet-200 text-[11px] font-bold hover:bg-violet-500/25 transition"
          >
            <BookOpen className="h-3 w-3 text-violet-300" />
            <span>Entrenamiento Caralita</span>
          </button>
          <button
            type="button"
            onClick={() => setShowIntegrationsModal(true)}
            className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[11px] font-bold hover:bg-emerald-500/25 transition"
          >
            <Share2 className="h-3 w-3 text-emerald-300" />
            <span>Integraciones y Pagos</span>
          </button>
          <button
            type="button"
            onClick={() => setShowPlansModal(true)}
            className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-900 text-slate-300 text-[11px] font-semibold hover:text-white"
          >
            Planes
          </button>
        </div>
      </header>

      {/* Toast operativo */}
      {actionToast && (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm rounded-2xl border border-emerald-400/40 bg-[#071929]/95 px-4 py-3 text-xs font-semibold text-emerald-200 shadow-2xl shadow-black/70 backdrop-blur-xl flex items-center gap-2.5">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{actionToast}</span>
          <button type="button" onClick={() => setActionToast(null)} className="ml-auto text-slate-400 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ==================================================================== */}
      {/* 2. CONTENIDO ADAPTATIVO CON PANEL LATERAL FIJO DE COPILOT NORA       */}
      {/* ==================================================================== */}
      <main className="relative z-10 flex-1 max-w-[1720px] w-full mx-auto px-3 sm:px-5 py-4 sm:py-5">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,1fr)_390px] gap-5 items-start">
          {/* ZONA OPERATIVA PRINCIPAL (izquierda, min-w-0 para evitar desbordes) */}
          <div className="min-w-0 space-y-5">
            {/* 5 KPIs compactos */}
            <section aria-label="Indicadores NOC" className="grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-5 gap-3">
              <div className="min-w-0 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-3.5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300/80 truncate">Abonados</span>
                  <Users className="h-4 w-4 text-cyan-400 shrink-0" />
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-1.5">
                  <span className="text-xl sm:text-2xl font-black text-white">
                    {initialData.kpis.abonadosActivos.toLocaleString("es-AR")}
                  </span>
                  <span className="text-[10px] font-bold text-emerald-400 whitespace-nowrap">
                    {initialData.kpis.abonadosMorosos} mora
                  </span>
                </div>
              </div>

              <div className="min-w-0 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-3.5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300/80 truncate">Tickets</span>
                  <Ticket className="h-4 w-4 text-blue-400 shrink-0" />
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-1.5">
                  <span className="text-xl sm:text-2xl font-black text-white">{openTicketsLiveCount}</span>
                  <span className="text-[10px] font-bold text-rose-300 whitespace-nowrap">
                    {highPriorityLiveCount} alta
                  </span>
                </div>
              </div>

              <div className="min-w-0 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-3.5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300/80 truncate">Cuadrillas</span>
                  <Wrench className="h-4 w-4 text-amber-400 shrink-0" />
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-1.5">
                  <span className="text-xl sm:text-2xl font-black text-white">
                    {initialData.kpis.cuadrillasEnCalle}
                    <span className="text-xs font-semibold text-slate-400">/{initialData.kpis.cuadrillasTotales}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400 whitespace-nowrap">
                    <Radio className="h-2.5 w-2.5 animate-pulse" />
                    GPS
                  </span>
                </div>
              </div>

              <div className="min-w-0 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-3.5 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300/80 truncate">Nodos NAP</span>
                  <Network className="h-4 w-4 text-rose-400 shrink-0" />
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-1.5">
                  <span className="text-xl sm:text-2xl font-black text-white">
                    {initialData.kpis.nodosOperativos}
                    <span className="text-xs font-semibold text-slate-400">/{initialData.kpis.nodosTotales}</span>
                  </span>
                  <span
                    className={`text-[10px] font-bold whitespace-nowrap ${
                      initialData.kpis.nodosCriticos > 0 ? "text-rose-400" : "text-emerald-400"
                    }`}
                  >
                    {initialData.kpis.nodosCriticos > 0 ? `${initialData.kpis.nodosCriticos} alerta` : "OK"}
                  </span>
                </div>
              </div>

              <div className="min-w-0 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-3.5 shadow-sm col-span-2 sm:col-span-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300/80 truncate">Enlace Core</span>
                  <Gauge className="h-4 w-4 text-sky-400 shrink-0" />
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-1.5">
                  <span className="text-xl sm:text-2xl font-black text-white">
                    {initialData.kpis.traficoActualGbps}
                    <span className="text-[11px] font-bold text-slate-400 ml-0.5">G</span>
                  </span>
                  <span className="text-[10px] font-bold text-cyan-300">{initialData.kpis.traficoPorcentaje}%</span>
                </div>
                <div className="mt-1.5 w-full h-1 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-blue-500"
                    style={{ width: `${initialData.kpis.traficoPorcentaje}%` }}
                  />
                </div>
              </div>
            </section>

            {/* BLOQUE PRINCIPAL: Mesa de Entrada & Tickets ISPCube */}
            <section className="min-w-0 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-4 sm:p-5 shadow-xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-sky-900/50">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-base sm:text-lg font-extrabold text-white tracking-tight">
                      Tickets & Mesa de Entrada
                    </h1>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/30 text-cyan-300 text-[10px] font-bold">
                      {filteredTickets.length} activos
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-500/30 text-sky-300 text-[10px] font-semibold">
                      <Server className="h-2.5 w-2.5" />
                      ISPCube
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowInboxModal(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-xs font-bold transition whitespace-nowrap"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    <span>Chats WA</span>
                    {unreadHandoff > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[10px] font-extrabold">
                        {unreadHandoff}
                      </span>
                    )}
                  </button>
                </div>
              </div>

              {/* Buscador + filtros breves */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 min-w-0">
                <div className="relative flex-1 min-w-0">
                  <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={ticketSearch}
                    onChange={(e) => setTicketSearch(e.target.value)}
                    placeholder="Buscar #TK, abonado, zona o cuadrilla..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl border border-sky-900/70 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                  />
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {(["all", "Alta", "Abierto", "En Proceso", "Derivado"] as const).map((statusKey) => (
                    <button
                      key={statusKey}
                      type="button"
                      onClick={() => setTicketFilter(statusKey)}
                      className={`shrink-0 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition ${
                        ticketFilter === statusKey
                          ? "bg-cyan-500/20 border-cyan-400/50 text-cyan-200"
                          : "bg-[#040a17] border-slate-800 text-slate-400 hover:text-white"
                      }`}
                    >
                      {statusKey === "all" ? "Todos" : statusKey}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lista de tickets */}
              <div className="space-y-3">
                {filteredTickets.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-[#040a17]/70 p-6 text-center text-xs text-slate-400">
                    Sin tickets para este filtro.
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
                        className={`min-w-0 rounded-2xl border p-3.5 sm:p-4 transition ${
                          isHigh
                            ? "border-rose-500/35 bg-gradient-to-r from-[#0a1730] to-[#111226]"
                            : isDerived
                            ? "border-emerald-500/40 bg-[#071a29]/90"
                            : "border-sky-900/60 bg-[#050e20]/90 hover:border-sky-700/70"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-black px-2 py-0.5 rounded-lg bg-sky-500/15 text-cyan-300 border border-sky-400/30">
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
                              {ticket.prioridad}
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
                              {isDerived ? "Derivado" : ticket.estado}
                            </span>
                            {typeof ticket.rxPower === "number" && (
                              <span
                                className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border ${
                                  ticket.rxPower <= -27
                                    ? "bg-rose-950/60 border-rose-500/40 text-rose-300"
                                    : "bg-slate-900 border-slate-700 text-cyan-300"
                                }`}
                              >
                                {ticket.rxPower.toFixed(1)} dBm
                              </span>
                            )}
                          </div>

                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Clock className="h-3 w-3" />
                            {ticket.creado}
                          </span>
                        </div>

                        <div className="mt-2.5 space-y-1">
                          <h3 className="text-sm font-bold text-white">{ticket.cliente}</h3>
                          <p className="text-xs text-slate-300 leading-relaxed">{ticket.asunto}</p>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[11px] text-slate-400">
                            <span className="inline-flex items-center gap-1 text-slate-300">
                              <MapPin className="h-3 w-3 text-cyan-400 shrink-0" />
                              <span>{ticket.direccion}</span>
                            </span>
                            <span className="inline-flex items-center gap-1 text-amber-200 font-semibold">
                              <Wrench className="h-3 w-3 text-amber-400 shrink-0" />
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

                        {/* Acciones directas claras */}
                        <div className="mt-3 pt-2.5 border-t border-sky-900/50 flex flex-wrap items-center gap-2">
                          <a
                            href={mapUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-sky-800/80 bg-[#081630] hover:border-cyan-400/60 text-slate-200 text-xs font-semibold transition"
                          >
                            <MapPin className="h-3.5 w-3.5 text-cyan-400" />
                            <span>Mapa</span>
                          </a>

                          <button
                            type="button"
                            onClick={() => setSelectedIspcubeTicket(ticket)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-blue-500/40 bg-blue-500/15 hover:bg-blue-500/25 text-blue-200 text-xs font-semibold transition"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-blue-300" />
                            <span>ISPCube</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              triggerCopilotPrompt(
                                `Analizá el ticket ${ticket.id} de ${ticket.cliente} (${ticket.asunto}) y sugerí la acción para ${ticket.cuadrilla}.`
                              )
                            }
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 text-xs font-semibold transition"
                          >
                            <Sparkles className="h-3.5 w-3.5 text-indigo-300" />
                            <span>Nora IA</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDerivarOperador(ticket)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition sm:ml-auto ${
                              isDerived
                                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                                : "border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300"
                            }`}
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            <span>{isDerived ? "Derivado" : "Derivar"}</span>
                          </button>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>

            {/* BLOQUE SECUNDARIO: Nodos & Fibra + Cuadrillas & Actividad */}
            <section className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
              {/* Nodos & Fibra */}
              <div className="min-w-0 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-4 shadow-xl space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Activity className="h-4 w-4 text-cyan-400" />
                    <span>Nodos & Fibra</span>
                  </h2>
                  <Link
                    href="/nodos"
                    className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-0.5"
                  >
                    <span>Ver todos</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="h-3.5 w-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={nodeSearch}
                      onChange={(e) => setNodeSearch(e.target.value)}
                      placeholder="Buscar OLT, NAP..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-sky-900/70 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {(["all", "critical", "online"] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setNodeFilter(k)}
                        className={`px-2 py-1.5 rounded-lg text-[10px] font-bold transition ${
                          nodeFilter === k
                            ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/40"
                            : "bg-[#040a17] text-slate-400 border border-slate-800 hover:text-white"
                        }`}
                      >
                        {k === "all" ? "Todos" : k === "critical" ? "Alertas" : "OK"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-2 max-h-[280px] overflow-y-auto pr-1">
                  {filteredNodes.map((nodo) => {
                    const isCritical = nodo.estado === "Critical";
                    const isWarning = nodo.estado === "Warning";
                    const occupancy = Math.round((nodo.puertosOcupados / Math.max(nodo.puertosTotales, 1)) * 100);
                    return (
                      <div
                        key={nodo.id}
                        className={`rounded-xl border p-2.5 transition ${
                          isCritical
                            ? "border-rose-500/45 bg-rose-950/25"
                            : isWarning
                            ? "border-amber-500/40 bg-amber-950/20"
                            : "border-sky-900/50 bg-[#050d1e]/90"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono text-xs font-extrabold text-white">{nodo.id}</span>
                            <p className="text-[11px] text-slate-400 truncate">{nodo.ubicacion}</p>
                          </div>
                          <div className="text-right shrink-0">
                            <span
                              className={`block font-mono text-[11px] font-bold ${
                                isCritical ? "text-rose-300" : isWarning ? "text-amber-300" : "text-cyan-300"
                              }`}
                            >
                              {nodo.potenciaSalidaDbm > 0 ? `+${nodo.potenciaSalidaDbm}` : nodo.potenciaSalidaDbm} dBm
                            </span>
                            <span className="text-[10px] text-slate-500 font-mono">
                              {nodo.puertosOcupados}/{nodo.puertosTotales}
                            </span>
                          </div>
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
                  })}
                </div>

                {/* Alertas rápidas */}
                <div className="pt-2 border-t border-sky-900/50 space-y-2">
                  {quickIncidents.map((inc) => (
                    <div
                      key={inc.id}
                      className="rounded-xl border border-rose-500/35 bg-rose-950/20 p-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-rose-200 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 text-rose-400 shrink-0" />
                          <span className="truncate">{inc.title}</span>
                        </span>
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">{inc.detail}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          triggerCopilotPrompt(`Diagnosticá la alerta ${inc.title} (${inc.detail}) y definí el despacho técnico.`)
                        }
                        className="shrink-0 px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-200 text-[10px] font-bold transition"
                      >
                        Diagnosticar
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Cuadrillas & Actividad */}
              <div className="min-w-0 rounded-2xl border border-sky-900/60 bg-[#071226]/95 p-4 shadow-xl space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                    <Navigation className="h-4 w-4 text-amber-400" />
                    <span>Cuadrillas & Handoff</span>
                  </h2>
                  <Link
                    href="/tecnicos"
                    className="text-[11px] font-bold text-amber-300 hover:text-amber-200 inline-flex items-center gap-0.5"
                  >
                    <span>App Técnicos</span>
                    <ArrowUpRight className="h-3 w-3" />
                  </Link>
                </div>

                {/* Lista compacta de cuadrillas */}
                <div className="space-y-2">
                  {initialData.cuadrillas.map((crew) => {
                    const isSelected = crew.id === selectedCrew?.id;
                    return (
                      <div
                        key={crew.id}
                        onClick={() => setSelectedCrewId(crew.id)}
                        className={`cursor-pointer rounded-xl border p-2.5 transition space-y-1.5 ${
                          isSelected
                            ? "border-cyan-400/50 bg-[#091a36]"
                            : "border-sky-900/50 bg-[#050d1e]/90 hover:border-sky-700/70"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-extrabold text-white truncate">{crew.nombre}</span>
                            <span className="text-[10px] text-slate-400 truncate">· {crew.tecnico}</span>
                          </div>
                          <span className="text-[10px] font-mono text-emerald-400 shrink-0">{crew.gpsPrecision}</span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-300 truncate">{crew.estado}</span>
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

                {/* Actividad reciente compacta */}
                <div className="pt-2 border-t border-sky-900/50 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-slate-300">Actividad reciente</span>
                    <button
                      type="button"
                      onClick={() => setShowInboxModal(true)}
                      className="font-bold text-emerald-300 hover:text-emerald-200"
                    >
                      Inbox
                    </button>
                  </div>
                  <div className="space-y-2 max-h-[210px] overflow-y-auto pr-1">
                    {activityFeed.slice(0, 5).map((item) => {
                      const badgeStyle =
                        item.actor === "Caralita"
                          ? "bg-cyan-500/15 text-cyan-300 border-cyan-400/35"
                          : item.actor === "Nora"
                          ? "bg-amber-500/15 text-amber-300 border-amber-400/35"
                          : "bg-emerald-500/15 text-emerald-300 border-emerald-400/35";
                      return (
                        <div
                          key={item.id}
                          className="rounded-xl border border-sky-900/50 bg-[#050d1e]/90 p-2.5 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded-full border ${badgeStyle}`}>
                              {item.actor}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500">{item.hora}</span>
                          </div>
                          <p className="text-xs font-bold text-slate-100 truncate">{item.titulo}</p>
                          <p className="text-[11px] text-slate-400 line-clamp-2">{item.detalle}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* PANEL LATERAL FIJO DE COPILOT NORA EN ESCRITORIO (lg+) */}
          <div className="hidden lg:block min-w-0">
            <NoraCopilot
              variant="panel"
              isOpen={true}
              onClose={() => {}}
              externalPrompt={copilotPrompt}
              onExternalPromptConsumed={() => setCopilotPrompt(null)}
            />
          </div>
        </div>
      </main>

      {/* ==================================================================== */}
      {/* MODAL FICHA ISPCUBE DEL TICKET                                        */}
      {/* ==================================================================== */}
      {selectedIspcubeTicket && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-3xl border border-sky-500/35 bg-[#071226] p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-sky-900/60 pb-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-black px-2.5 py-1 rounded-lg bg-sky-500/20 text-cyan-300 border border-sky-400/30">
                    {selectedIspcubeTicket.id}
                  </span>
                  <span className="text-xs font-bold text-emerald-300 inline-flex items-center gap-1">
                    <Cpu className="h-3 w-3" />
                    {selectedIspcubeTicket.synced ? "ISPCube Sync" : "Shadow Queue"}
                  </span>
                </div>
                <h3 className="text-base font-extrabold text-white mt-2">{selectedIspcubeTicket.cliente}</h3>
                <p className="text-xs text-slate-400">{selectedIspcubeTicket.direccion}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedIspcubeTicket(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 shrink-0"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-sky-900/60 bg-[#040a17] p-3">
                <span className="text-[10px] uppercase text-slate-500 font-bold block">ID Abonado</span>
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
                <span className="text-[10px] uppercase text-slate-500 font-bold block">Caja NAP / Óptica</span>
                <span className="font-mono font-bold text-white mt-1 block">
                  {selectedIspcubeTicket.cajaNap || "NAP-04"} ·{" "}
                  {typeof selectedIspcubeTicket.rxPower === "number"
                    ? `${selectedIspcubeTicket.rxPower.toFixed(1)} dBm`
                    : "Nominal"}
                </span>
              </div>
              <div className="rounded-xl border border-sky-900/60 bg-[#040a17] p-3">
                <span className="text-[10px] uppercase text-slate-500 font-bold block">Cuadrilla</span>
                <span className="font-semibold text-amber-300 mt-1 block">{selectedIspcubeTicket.cuadrilla}</span>
              </div>
            </div>

            <div className="rounded-xl border border-sky-900/60 bg-[#040a17] p-3.5 text-xs text-slate-300">
              <span className="text-[10px] uppercase text-slate-500 font-bold block mb-1">Detalle</span>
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
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 text-white text-xs font-bold transition"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Abrir ISPCube</span>
                </a>
              )}
              <Link
                href="/tickets"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-sky-700 bg-sky-950/60 hover:bg-sky-900/60 text-sky-200 text-xs font-bold transition"
              >
                <span>Ver Cola</span>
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

      {/* Modales operativos del NOC (WhatsAppAgentQrModal intacto) */}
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

      <EmailInboxModal isOpen={showEmailModal} onClose={() => setShowEmailModal(false)} />

      <AdminCommercialPlansModal isOpen={showPlansModal} onClose={() => setShowPlansModal(false)} />

      <NocUsersModal
        isOpen={showUsersModal}
        onClose={() => setShowUsersModal(false)}
        onNotify={showToast}
      />

      <CaralitaTrainingModal
        isOpen={showTrainingModal}
        onClose={() => setShowTrainingModal(false)}
        onNotify={showToast}
      />

      <CaraleIntegrationsModal
        isOpen={showIntegrationsModal}
        onClose={() => setShowIntegrationsModal(false)}
        onNotify={showToast}
      />

      {/* Cajón deslizante de Copilot Nora accesible desde la barra superior en cualquier pantalla */}
      <NoraCopilot
        variant="drawer"
        isOpen={showCopilot}
        onClose={() => setShowCopilot(false)}
        externalPrompt={copilotPrompt}
        onExternalPromptConsumed={() => setCopilotPrompt(null)}
      />
    </div>
  );
}
