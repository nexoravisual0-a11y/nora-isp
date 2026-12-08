"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import {
  Wifi,
  Building2,
  MapPin,
  CreditCard,
  Bell,
  MessageCircle,
  Send,
  Paperclip,
  X,
  CheckCircle2,
  ArrowRight,
  Sparkles,
  ShieldCheck,
  Clock,
  FileCheck2,
  QrCode,
  PhoneCall,
  Lock,
  Search,
  Headphones,
} from "lucide-react";
import FiberShaderCanvas from "@/components/FiberShaderCanvas";
import { CaraleBrand, CaraleLogo } from "@/components/ui/CaraleLogo";
import NexoraBadge from "@/components/ui/NexoraBadge";
import { cleanMessageText } from "@/lib/utils";

interface CommercialPlanCard {
  id: string;
  segment: "hogar" | "comercios";
  title: string;
  speedLabel: string;
  badge?: string | null;
  description: string;
  features: string[];
  ctaText: string;
  prompt: string;
}

interface ChatTicketNotice {
  ticketId: string;
  status: string;
}

interface PortalChatMessage {
  role: "user" | "assistant";
  content: string;
  attachmentName?: string | null;
  photoUrl?: string | null;
  ticketNotice?: ChatTicketNotice | null;
}

const DEFAULT_HOME_PLANS: CommercialPlanCard[] = [
  {
    id: "hogar-100",
    segment: "hogar",
    title: "Fibra Hogar Esencial",
    speedLabel: "100 Mbps",
    badge: null,
    description:
      "Ideal para navegar, estudiar, mirar series en alta definición y mantener todos los celulares de casa conectados.",
    features: [
      "Conexión de fibra óptica estable todo el día",
      "Equipo WiFi incluido en el domicilio",
      "Atención rápida por chat web y WhatsApp",
    ],
    ctaText: "Consultar este plan",
    prompt: "Hola Caralita, quiero consultar disponibilidad y precio del plan Fibra Hogar 100 Mbps.",
  },
  {
    id: "hogar-300",
    segment: "hogar",
    title: "Fibra Hogar Plus",
    speedLabel: "300 Mbps",
    badge: "Más elegido",
    description:
      "Pensado para familias conectadas, teletrabajo, videollamadas fluidas, streaming 4K y juegos en línea sin cortes.",
    features: [
      "Alta velocidad real de subida y bajada",
      "WiFi de doble banda para mejor alcance en el hogar",
      "Soporte cercano y seguimiento con Caralita",
    ],
    ctaText: "Quiero Fibra 300 Mbps",
    prompt: "Hola Caralita, me interesa contratar el plan Fibra Hogar 300 Mbps. ¿Cómo verifico cobertura?",
  },
  {
    id: "hogar-600",
    segment: "hogar",
    title: "Fibra Hogar Máxima",
    speedLabel: "600 Mbps",
    badge: "Alta performance",
    description:
      "Para hogares exigentes con múltiples televisores, consolas, cámaras de seguridad y trabajo remoto intensivo.",
    features: [
      "Capacidad sobrada para decenas de dispositivos",
      "Instalación prolija y asesoramiento personalizado",
      "Prioridad en gestiones y soporte técnico local",
    ],
    ctaText: "Consultar Fibra 600 Mbps",
    prompt: "Hola Caralita, quiero información sobre el plan Fibra Hogar 600 Mbps.",
  },
];

const DEFAULT_BUSINESS_PLANS: CommercialPlanCard[] = [
  {
    id: "comercio-pro",
    segment: "comercios",
    title: "Comercios & Oficinas",
    speedLabel: "300 a 600 Mbps",
    badge: "Ideal locales",
    description:
      "Conectividad pensada para posnets, facturación electrónica, cámaras, sistemas de gestión y atención al público sin interrupciones.",
    features: [
      "Estabilidad continua durante toda la jornada comercial",
      "Atención preferencial ante cualquier consulta",
      "Facturación clara y asesoramiento comercial directo",
    ],
    ctaText: "Cotizar para mi comercio",
    prompt: "Hola Caralita, quiero cotizar internet de fibra para mi comercio u oficina.",
  },
  {
    id: "empresa-dedicada",
    segment: "comercios",
    title: "Empresas & Proyectos a Medida",
    speedLabel: "Hasta 1 Gbps",
    badge: "Atención prioritaria",
    description:
      "Soluciones diseñadas para empresas, estudios profesionales, instituciones y predios productivos que necesitan máxima continuidad.",
    features: [
      "Acompañamiento comercial y técnico dedicado",
      "Alta disponibilidad garantizada por contrato",
      "Evaluación personalizada según la ubicación de tu empresa",
    ],
    ctaText: "Solicitar asesor comercial",
    prompt: "Hola Caralita, necesito una propuesta de internet para empresa con atención prioritaria.",
  },
];

const COVERAGE_ZONES = [
  { name: "Zona Centro", status: "Cobertura activa", detail: "Instalación rápida en domicilios y comercios" },
  { name: "Barrio Norte", status: "Cobertura activa", detail: "Fibra óptica disponible para planes Hogar" },
  { name: "Barrio Sur", status: "Cobertura activa", detail: "Servicio activo con soporte local inmediato" },
  { name: "Corredor Comercial", status: "Cobertura activa", detail: "Conectividad prioritaria para locales y oficinas" },
  { name: "Parque Industrial", status: "Cobertura activa", detail: "Soluciones a medida para industrias y empresas" },
  { name: "Zonas en Expansión", status: "Consultar calle", detail: "Verificá disponibilidad exacta con Caralita" },
];

const SERVICE_NOTICES = [
  {
    title: "Estado general del servicio",
    badge: "Operativo",
    tone: "emerald" as const,
    text: "La red de CARALE Comunicaciones funciona con normalidad en la mayoría de los barrios. Si notás algún inconveniente en tu domicilio, podés verificarlo al instante con Caralita.",
  },
  {
    title: "Mejoras continuas en barrios",
    badge: "Informativo",
    tone: "cyan" as const,
    text: "Realizamos tareas de mantenimiento preventivo en horarios de baja demanda para sostener la estabilidad del servicio sin afectar tu rutina.",
  },
  {
    title: "Reclamos con seguimiento inmediato",
    badge: "24/7",
    tone: "blue" as const,
    text: "Al iniciar un reclamo por el chat o WhatsApp recibís tu número de gestión y derivación directa a nuestro equipo técnico local.",
  },
];

const DEFAULT_WHATSAPP_NUMBER = "5493786414533";

function formatWhatsappDisplay(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  if (clean.startsWith("549") && clean.length >= 12) {
    const area = clean.slice(3, 7);
    const body = clean.slice(7);
    return `+54 9 ${area} ${body}`;
  }
  return `+${clean}`;
}

export default function CorporateCaralePortal() {
  const [planTab, setPlanTab] = useState<"hogar" | "comercios">("hogar");
  const [coverageQuery, setCoverageQuery] = useState("");
  const [whatsappDigits, setWhatsappDigits] = useState<string>(DEFAULT_WHATSAPP_NUMBER);

  // Estado del Chat de Caralita (agente `public`)
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [messages, setMessages] = useState<PortalChatMessage[]>([
    {
      role: "assistant",
      content:
        "¡Hola! Soy Caralita, la asistente de CARALE Comunicaciones. Te puedo ayudar a consultar cobertura en tu barrio, elegir un plan para tu hogar o comercio, revisar pagos o iniciar un reclamo. ¿En qué te ayudo hoy?",
    },
  ]);
  const [inputMessage, setInputMessage] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Si la línea pública de WhatsApp ya tiene un número vinculado, mostrar ese número para contacto directo
  useEffect(() => {
    async function loadPublicWhatsappNumber() {
      try {
        const res = await fetch("/api/bridge/qr-status", { cache: "no-store" });
        const data = await res.json();
        const linkedPhone = data?.sessions?.public?.phoneNumber;
        if (typeof linkedPhone === "string" && linkedPhone.replace(/\D/g, "").length >= 10) {
          setWhatsappDigits(linkedPhone.replace(/\D/g, ""));
        }
      } catch {
        // Mantener número institucional por defecto
      }
    }
    loadPublicWhatsappNumber();
  }, []);

  useEffect(() => {
    if (isChatOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isSending, isChatOpen]);

  useEffect(() => {
    if (!selectedFile) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  const whatsappUrl = `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
    "Hola Caralita, escribo desde la web de CARALE Comunicaciones."
  )}`;
  const whatsappQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(
    whatsappUrl
  )}`;

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: "smooth" });
  };

  const openChatWithPrompt = (promptText: string, autoSend = false) => {
    setIsChatOpen(true);
    if (autoSend) {
      void sendMessageText(promptText);
    } else {
      setInputMessage(promptText);
    }
  };

  const sendMessageText = async (overrideText?: string) => {
    const textToUse = (overrideText ?? inputMessage).trim();
    if ((!textToUse && !selectedFile) || isSending) return;

    setChatError(null);
    setIsSending(true);

    let base64Image: string | null = null;
    try {
      if (selectedFile && !overrideText) {
        base64Image = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = (err) => reject(err);
          reader.readAsDataURL(selectedFile);
        });
      }

      const finalUserText =
        textToUse ||
        (base64Image ? "Adjunto comprobante de pago o foto para revisión." : "");

      const userMsg: PortalChatMessage = {
        role: "user",
        content: finalUserText,
        attachmentName: !overrideText && selectedFile ? selectedFile.name : null,
        photoUrl: !overrideText ? photoPreview : null,
      };

      const nextHistory = [...messages, userMsg];
      setMessages(nextHistory);
      if (!overrideText) {
        setInputMessage("");
        setSelectedFile(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source: "portal",
          channel: "portal",
          messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
          image: base64Image,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || "No pudimos procesar tu consulta en este momento.");
      }

      const firstTicket = Array.isArray(data.ticketsCreados) && data.ticketsCreados.length > 0
        ? data.ticketsCreados[0]
        : null;

      const ticketNotice: ChatTicketNotice | null = firstTicket?.ticket_id
        ? {
            ticketId: String(firstTicket.ticket_id),
            status: "Recibido por guardia técnica",
          }
        : null;

      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: data.content || "Gracias por escribirnos. ¿En qué más te puedo ayudar?",
          ticketNotice,
        },
      ]);
    } catch (err) {
      setChatError(
        err instanceof Error
          ? err.message
          : "Hubo una demora momentánea. También podés escribirnos directo por WhatsApp."
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmitChat = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessageText();
  };

  const handleCoverageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = coverageQuery.trim();
    const prompt = q
      ? `Hola Caralita, quiero consultar si hay cobertura de internet en ${q}.`
      : "Hola Caralita, quiero consultar si tienen cobertura de fibra óptica en mi barrio.";
    openChatWithPrompt(prompt, true);
    setCoverageQuery("");
  };

  const activePlans = planTab === "hogar" ? DEFAULT_HOME_PLANS : DEFAULT_BUSINESS_PLANS;

  return (
    <div className="min-h-screen bg-[#040915] text-slate-100 font-sans selection:bg-cyan-500/40 selection:text-white relative overflow-x-hidden">
      {/* Fondo dinámico sutil azul profundo de telecomunicaciones (respeta prefers-reduced-motion) */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="absolute inset-0 opacity-55">
          <FiberShaderCanvas />
        </div>
        <div className="absolute inset-0 bg-gradient-to-b from-[#040915]/75 via-[#061126]/80 to-[#040915]" />
        <div className="absolute -top-32 left-1/4 h-[460px] w-[460px] rounded-full bg-cyan-500/10 blur-[130px] motion-reduce:animate-none" />
        <div className="absolute top-1/2 -right-32 h-[420px] w-[420px] rounded-full bg-blue-600/12 blur-[130px]" />
      </div>

      {/* 1. Header Editorial Limpio */}
      <header className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#040915]/85 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-20 flex items-center justify-between gap-4">
          <Link href="/" aria-label="CARALE Comunicaciones Inicio">
            <CaraleBrand />
          </Link>

          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium text-slate-300">
            <button onClick={() => scrollToSection("planes")} className="hover:text-white transition">
              Planes
            </button>
            <button onClick={() => scrollToSection("cobertura")} className="hover:text-white transition">
              Cobertura
            </button>
            <button onClick={() => scrollToSection("pagos")} className="hover:text-white transition">
              Pagos y Autogestión
            </button>
            <button onClick={() => scrollToSection("avisos")} className="hover:text-white transition">
              Avisos
            </button>
            <button onClick={() => scrollToSection("whatsapp")} className="hover:text-white transition">
              WhatsApp
            </button>
          </nav>

          <div className="flex items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setIsChatOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs sm:text-sm font-bold shadow-lg shadow-cyan-500/20 transition"
            >
              <Sparkles className="h-4 w-4" />
              <span>Hablar con Caralita</span>
            </button>

            <Link
              href="/noc"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-800/90 bg-slate-900/60 hover:bg-slate-800/80 text-[11px] font-medium text-slate-400 hover:text-slate-200 transition"
              title="Acceso interno para personal de CARALE"
            >
              <Lock className="h-3 w-3" />
              <span>Acceso Personal</span>
            </Link>
          </div>
        </div>
      </header>

      {/* 2. Hero Editorial de Alto Contraste con Logo CARALE y Caralita */}
      <section className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-16 lg:pb-24">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Columna Editorial Izquierda */}
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-cyan-500/10 border border-cyan-400/25 text-cyan-300 text-xs font-semibold">
              <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse motion-reduce:animate-none" />
              <span>Fibra óptica local · Atención cercana todos los días</span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-black tracking-tight text-white leading-[1.06]">
              Internet de fibra óptica pensado para tu{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-300 via-sky-300 to-blue-400">
                hogar y tu comercio.
              </span>
            </h1>

            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
              En <strong className="text-white">CARALE Comunicaciones</strong> combinamos velocidad estable,
              instalación prolija y respuesta inmediata. Consultá cobertura, revisá tus pagos o iniciá un reclamo en
              segundos junto a Caralita o por WhatsApp.
            </p>

            <div className="flex flex-wrap items-center gap-3.5 pt-2">
              <button
                type="button"
                onClick={() => scrollToSection("planes")}
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-white text-slate-950 hover:bg-cyan-50 text-sm font-extrabold shadow-xl shadow-white/10 transition"
              >
                <span>Ver Planes de Internet</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => scrollToSection("cobertura")}
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl border border-slate-700 bg-slate-900/75 hover:border-cyan-400/60 hover:bg-slate-900 text-white text-sm font-bold backdrop-blur transition"
              >
                <MapPin className="h-4 w-4 text-cyan-400" />
                <span>Consultar Cobertura</span>
              </button>
            </div>

            {/* 3 Pilares Simples de Confianza */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-6 border-t border-slate-800/80">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 shrink-0">
                  <Wifi className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-bold text-white">Conexión estable</p>
                  <p className="text-xs text-slate-400 mt-0.5">Ideal para streaming, clases y trabajo remoto.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-300 shrink-0">
                  <Headphones className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-bold text-white">Atención local real</p>
                  <p className="text-xs text-slate-400 mt-0.5">Asistencia inmediata y guardia técnica en tu ciudad.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 shrink-0">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-bold text-white">Sin vueltas</p>
                  <p className="text-xs text-slate-400 mt-0.5">Pagos simples, avisos claros y reclamos con número.</p>
                </div>
              </div>
            </div>
          </div>

          {/* Columna Derecha: Tarjeta Protagonista de Caralita */}
          <div className="lg:col-span-5">
            <div className="relative rounded-3xl border border-cyan-500/25 bg-slate-900/80 backdrop-blur-2xl p-6 sm:p-7 shadow-2xl shadow-cyan-950/50 overflow-hidden">
              <div className="absolute -top-20 -right-20 h-44 w-44 rounded-full bg-cyan-500/15 blur-3xl pointer-events-none" />

              <div className="flex items-center gap-4">
                <div className="relative shrink-0">
                  <img
                    src="/caralita-avatar.jpg"
                    alt="Caralita, asistente virtual de CARALE Comunicaciones"
                    className="h-20 w-20 rounded-2xl object-cover object-top ring-2 ring-cyan-400/70 shadow-lg shadow-cyan-500/25"
                  />
                  <span className="absolute -bottom-1 -right-1 flex h-4 w-4">
                    <span className="animate-ping motion-reduce:animate-none absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-4 w-4 bg-emerald-500 ring-2 ring-slate-900" />
                  </span>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg font-extrabold text-white">Caralita</h2>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      En línea
                    </span>
                  </div>
                  <p className="text-xs text-cyan-300 font-medium mt-0.5">
                    Guía y Asistente de CARALE Comunicaciones
                  </p>
                  <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                    Te respondo al instante sobre planes, cobertura, facturas o estado de tu conexión.
                  </p>
                </div>
              </div>

              {/* Accesos Rápidos de Caralita */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-6">
                <button
                  type="button"
                  onClick={() =>
                    openChatWithPrompt("Hola Caralita, quiero consultar cobertura de internet en mi domicilio.", true)
                  }
                  className="text-left p-3 rounded-2xl border border-slate-800 bg-slate-950/70 hover:border-cyan-400/60 hover:bg-slate-900 transition group"
                >
                  <span className="flex items-center gap-2 text-xs font-bold text-white group-hover:text-cyan-300">
                    <MapPin className="h-3.5 w-3.5 text-cyan-400" />
                    Consultar cobertura
                  </span>
                  <span className="block text-[11px] text-slate-400 mt-1">Verificá si llegamos a tu cuadra</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    openChatWithPrompt("Hola Caralita, quiero ver los planes de internet disponibles.", true)
                  }
                  className="text-left p-3 rounded-2xl border border-slate-800 bg-slate-950/70 hover:border-cyan-400/60 hover:bg-slate-900 transition group"
                >
                  <span className="flex items-center gap-2 text-xs font-bold text-white group-hover:text-cyan-300">
                    <Wifi className="h-3.5 w-3.5 text-cyan-400" />
                    Ver planes
                  </span>
                  <span className="block text-[11px] text-slate-400 mt-1">Opciones para hogar y comercios</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    openChatWithPrompt("Hola Caralita, necesito ayuda con pagos o facturación.", true)
                  }
                  className="text-left p-3 rounded-2xl border border-slate-800 bg-slate-950/70 hover:border-cyan-400/60 hover:bg-slate-900 transition group"
                >
                  <span className="flex items-center gap-2 text-xs font-bold text-white group-hover:text-cyan-300">
                    <CreditCard className="h-3.5 w-3.5 text-cyan-400" />
                    Pagos y facturación
                  </span>
                  <span className="block text-[11px] text-slate-400 mt-1">Medios de pago y comprobantes</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    openChatWithPrompt("Hola Caralita, necesito iniciar un reclamo por mi conexión de internet.", true)
                  }
                  className="text-left p-3 rounded-2xl border border-slate-800 bg-slate-950/70 hover:border-cyan-400/60 hover:bg-slate-900 transition group"
                >
                  <span className="flex items-center gap-2 text-xs font-bold text-white group-hover:text-cyan-300">
                    <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
                    Iniciar reclamo
                  </span>
                  <span className="block text-[11px] text-slate-400 mt-1">Revisión rápida con tu DNI</span>
                </button>
              </div>

              <div className="mt-5 pt-4 border-t border-slate-800/80 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setIsChatOpen(true)}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white text-xs font-extrabold shadow-lg shadow-cyan-500/20 transition"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>Abrir Chat con Caralita</span>
                </button>
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 text-xs font-bold transition"
                  title="Escribir por WhatsApp"
                >
                  <PhoneCall className="h-4 w-4" />
                  <span>WhatsApp</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 3. Bloque de Planes Comerciales (Hogar y Comercios) */}
      <section id="planes" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-800/60">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
          <div>
            <span className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">
              Planes de Internet
            </span>
            <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight mt-2">
              Elegí la velocidad ideal para tu día a día
            </h2>
            <p className="text-sm sm:text-base text-slate-400 mt-2 max-w-2xl">
              Fibra óptica pensada para hogares, comercios y empresas locales, con soporte cercano y sin letra chica.
            </p>
          </div>

          {/* Selector Hogar / Comercios */}
          <div className="inline-flex p-1.5 rounded-2xl bg-slate-900/90 border border-slate-800 self-start">
            <button
              type="button"
              onClick={() => setPlanTab("hogar")}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                planTab === "hogar"
                  ? "bg-white text-slate-950 shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Wifi className="h-4 w-4" />
              <span>Hogar</span>
            </button>
            <button
              type="button"
              onClick={() => setPlanTab("comercios")}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${
                planTab === "comercios"
                  ? "bg-white text-slate-950 shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              <Building2 className="h-4 w-4" />
              <span>Comercios y Empresas</span>
            </button>
          </div>
        </div>

        <div
          className={`grid grid-cols-1 gap-6 ${
            activePlans.length === 2 ? "md:grid-cols-2" : "md:grid-cols-3"
          }`}
        >
          {activePlans.map((plan) => {
            const isHighlighted = Boolean(plan.badge);
            return (
              <article
                key={plan.id}
                className={`rounded-3xl p-6 sm:p-7 flex flex-col justify-between transition-all ${
                  isHighlighted
                    ? "border border-cyan-400/50 bg-gradient-to-b from-slate-900/95 to-slate-950 shadow-2xl shadow-cyan-950/50"
                    : "border border-slate-800 bg-slate-900/70 hover:border-slate-700"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <span className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                      {plan.segment === "hogar" ? "Plan Hogar" : "Plan Comercial"}
                    </span>
                    {plan.badge && (
                      <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-400/30">
                        {plan.badge}
                      </span>
                    )}
                  </div>

                  <div className="text-3xl sm:text-4xl font-black text-white tracking-tight">
                    {plan.speedLabel}
                  </div>
                  <h3 className="text-lg font-bold text-slate-100 mt-1">{plan.title}</h3>
                  <p className="text-sm text-slate-400 mt-3 leading-relaxed">{plan.description}</p>

                  <ul className="mt-6 space-y-2.5">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2.5 text-sm text-slate-200">
                        <CheckCircle2 className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  onClick={() => openChatWithPrompt(plan.prompt, true)}
                  className={`mt-8 w-full py-3 px-4 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition ${
                    isHighlighted
                      ? "bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white shadow-lg shadow-cyan-500/20"
                      : "bg-slate-800 hover:bg-slate-700 text-white"
                  }`}
                >
                  <span>{plan.ctaText}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* 4. Zonas de Cobertura */}
      <section id="cobertura" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-800/60">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-4">
            <span className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">
              Zonas de Cobertura
            </span>
            <h2 className="text-3xl font-black text-white tracking-tight">
              Verificá si nuestra fibra llega a tu dirección
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              Seguimos ampliando nuestro tendido en distintos barrios. Ingresá tu barrio o calle y Caralita te confirma
              la disponibilidad para coordinar tu instalación.
            </p>

            <form onSubmit={handleCoverageSubmit} className="pt-2 space-y-3">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={coverageQuery}
                  onChange={(e) => setCoverageQuery(e.target.value)}
                  placeholder="Ej: Barrio Norte, Av. San Martín 800..."
                  className="w-full pl-11 pr-4 py-3.5 rounded-2xl border border-slate-700 bg-slate-900/90 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                />
              </div>
              <button
                type="submit"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-extrabold transition"
              >
                <MapPin className="h-4 w-4" />
                <span>Consultar mi dirección con Caralita</span>
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {COVERAGE_ZONES.map((zone) => (
              <div
                key={zone.name}
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 flex flex-col justify-between gap-2 hover:border-cyan-500/40 transition"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white">{zone.name}</h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    {zone.status}
                  </span>
                </div>
                <p className="text-xs text-slate-400">{zone.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. Pagos y Autogestión + Avisos de Servicio */}
      <section id="pagos" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-800/60">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Medios de Pago y Autogestión */}
          <div className="lg:col-span-7 space-y-5">
            <div>
              <span className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">
                Pagos y Autogestión
              </span>
              <h2 className="text-3xl font-black text-white tracking-tight mt-2">
                Gestioná tu cuenta sin hacer filas
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-2.5">
                <div className="h-10 w-10 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 flex items-center justify-center">
                  <CreditCard className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-white">Medios de pago simples</h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Aboná tu factura por transferencia bancaria, billeteras virtuales o tarjeta desde tu celular.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-2.5">
                <div className="h-10 w-10 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 flex items-center justify-center">
                  <FileCheck2 className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-bold text-white">Enviá tu comprobante</h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Adjuntá la foto o PDF del pago en el chat con Caralita o por WhatsApp para imputación rápida.
                </p>
                <button
                  type="button"
                  onClick={() => openChatWithPrompt("Hola Caralita, quiero enviar mi comprobante de pago.")}
                  className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300 hover:text-emerald-200 pt-1"
                >
                  <span>Enviar comprobante ahora</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-2.5 sm:col-span-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="h-10 w-10 rounded-xl bg-blue-500/10 border border-blue-500/25 text-blue-300 flex items-center justify-center shrink-0">
                      <Clock className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">¿Necesitás consultar tu estado o pedir reconexión?</h3>
                      <p className="text-xs text-slate-400 mt-1">
                        Con solo indicar tu DNI o teléfono, Caralita revisa tu cuenta y te orienta al instante.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      openChatWithPrompt("Hola Caralita, quiero consultar el estado de mi cuenta y mi conexión.", true)
                    }
                    className="shrink-0 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-cyan-500 hover:text-slate-950 text-white text-xs font-bold transition"
                  >
                    Consultar con mi DNI
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Avisos de Servicio */}
          <div id="avisos" className="lg:col-span-5 space-y-4">
            <div>
              <span className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">
                Avisos de Servicio
              </span>
              <h2 className="text-2xl font-black text-white tracking-tight mt-2 flex items-center gap-2">
                <Bell className="h-5 w-5 text-cyan-400" />
                <span>Novedades para clientes</span>
              </h2>
            </div>

            <div className="space-y-3">
              {SERVICE_NOTICES.map((notice) => (
                <div
                  key={notice.title}
                  className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-white">{notice.title}</h3>
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                        notice.tone === "emerald"
                          ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                          : notice.tone === "cyan"
                          ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                          : "bg-blue-500/15 text-blue-300 border-blue-500/30"
                      }`}
                    >
                      {notice.badge}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">{notice.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 6. Tarjeta Visible de WhatsApp + QR para Reclamos y Consultas */}
      <section id="whatsapp" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 border-t border-slate-800/60">
        <div className="rounded-3xl border border-emerald-500/30 bg-gradient-to-r from-slate-900/95 via-[#071824] to-slate-950 p-6 sm:p-10 shadow-2xl">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-8 space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs font-bold">
                <MessageCircle className="h-3.5 w-3.5" />
                <span>WhatsApp Oficial de Atención</span>
              </div>

              <h2 className="text-3xl sm:text-4xl font-black text-white tracking-tight">
                Reclamos y consultas directo desde tu WhatsApp
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                Escaneá el código QR con la cámara de tu celular o tocá el botón para conversar con{" "}
                <strong className="text-white">Caralita</strong>. Podés consultar planes, enviar comprobantes de pago o
                iniciar un reclamo con seguimiento inmediato.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-extrabold shadow-lg shadow-emerald-500/20 transition"
                >
                  <MessageCircle className="h-4 w-4" />
                  <span>Escribir por WhatsApp ({formatWhatsappDisplay(whatsappDigits)})</span>
                </a>

                <button
                  type="button"
                  onClick={() => setIsChatOpen(true)}
                  className="inline-flex items-center gap-2 px-5 py-3.5 rounded-2xl border border-slate-700 bg-slate-900/80 hover:border-cyan-400/50 text-white text-sm font-bold transition"
                >
                  <Sparkles className="h-4 w-4 text-cyan-400" />
                  <span>Chatear acá en la web</span>
                </button>
              </div>
            </div>

            {/* QR Escaneable a WhatsApp */}
            <div className="lg:col-span-4 flex flex-col items-center justify-center">
              <div className="rounded-3xl border border-emerald-400/30 bg-slate-950/80 p-5 text-center space-y-3 shadow-xl">
                <div className="bg-white p-2.5 rounded-2xl inline-block">
                  <img
                    src={whatsappQrUrl}
                    alt="Código QR para escribir por WhatsApp a CARALE Comunicaciones"
                    width={190}
                    height={190}
                    className="w-[190px] h-[190px] rounded-xl block"
                  />
                </div>
                <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-emerald-300">
                  <QrCode className="h-3.5 w-3.5" />
                  <span>Escaneá para abrir WhatsApp</span>
                </div>
                <p className="text-[11px] text-slate-400">Atención a clientes, pagos y soporte</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 7. Footer Corporativo con Enlace Discreto "Acceso Personal" */}
      <footer className="relative z-10 border-t border-slate-800/80 bg-[#030712] py-10 pb-24 sm:pb-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-3">
            <CaraleLogo className="h-7 w-7 text-white" />
            <div>
              <span className="block text-sm font-extrabold tracking-wider text-white">
                CARALE COMUNICACIONES
              </span>
              <span className="block text-[11px] text-slate-400">
                Internet de fibra óptica para hogares y comercios
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-5 text-xs text-slate-400">
            <button onClick={() => scrollToSection("planes")} className="hover:text-white transition">
              Planes
            </button>
            <button onClick={() => scrollToSection("cobertura")} className="hover:text-white transition">
              Cobertura
            </button>
            <button onClick={() => scrollToSection("pagos")} className="hover:text-white transition">
              Pagos
            </button>
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-300 transition">
              WhatsApp
            </a>
            <Link
              href="/noc"
              className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-200 transition border-l border-slate-800 pl-4"
            >
              <Lock className="h-3 w-3" />
              <span>Acceso Personal</span>
            </Link>
          </div>

          <div className="text-center md:text-right">
            <NexoraBadge />
          </div>
        </div>
      </footer>

      {/* 8. Widget Flotante y Drawer de Chat con Caralita */}
      <div className="fixed bottom-5 right-5 z-50">
        {!isChatOpen ? (
          <button
            type="button"
            onClick={() => setIsChatOpen(true)}
            className="group flex items-center gap-3 pl-2 pr-5 py-2 rounded-full bg-slate-900/95 border border-cyan-400/50 hover:border-cyan-300 shadow-2xl shadow-cyan-950/80 backdrop-blur-xl transition-all hover:scale-[1.02]"
            aria-label="Abrir chat con Caralita"
          >
            <div className="relative">
              <img
                src="/caralita-avatar.jpg"
                alt="Caralita"
                className="h-11 w-11 rounded-full object-cover object-top ring-2 ring-cyan-400"
              />
              <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-slate-900" />
            </div>
            <div className="text-left">
              <span className="block text-xs font-extrabold text-white">Consultá con Caralita</span>
              <span className="block text-[10px] text-cyan-300">Planes · Cobertura · Soporte</span>
            </div>
          </button>
        ) : (
          <div className="w-[calc(100vw-2rem)] sm:w-[400px] h-[590px] max-h-[82vh] rounded-3xl border border-slate-700/90 bg-slate-950/95 shadow-2xl shadow-black/80 backdrop-blur-2xl flex flex-col overflow-hidden">
            {/* Encabezado Chat Caralita */}
            <div className="px-4 py-3.5 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative shrink-0">
                  <img
                    src="/caralita-avatar.jpg"
                    alt="Caralita"
                    className="h-10 w-10 rounded-full object-cover object-top ring-2 ring-cyan-400"
                  />
                  <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-slate-900" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-white truncate">Caralita · CARALE</h3>
                  <p className="text-[11px] text-emerald-300 truncate">En línea para ayudarte</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1 transition"
                  title="Continuar por WhatsApp"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  <span>WhatsApp</span>
                </a>
                <button
                  type="button"
                  onClick={() => setIsChatOpen(false)}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
                  title="Cerrar chat"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Chips de Acceso Rápido */}
            <div className="px-3.5 py-2 border-b border-slate-800/80 bg-slate-950/90 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
              {[
                { label: "Cobertura", prompt: "Quiero consultar cobertura en mi barrio." },
                { label: "Planes", prompt: "¿Qué planes de internet tienen disponibles?" },
                { label: "Pagos", prompt: "Necesito información sobre medios de pago o enviar un comprobante." },
                { label: "Iniciar reclamo", prompt: "Necesito iniciar un reclamo porque tengo un problema con mi internet." },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => void sendMessageText(chip.prompt)}
                  disabled={isSending}
                  className="shrink-0 px-2.5 py-1 rounded-full border border-slate-800 bg-slate-900 hover:border-cyan-400/50 hover:text-cyan-200 text-[11px] font-semibold text-slate-300 transition disabled:opacity-50"
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {/* Mensajes */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {messages.map((msg, idx) => {
                const isUser = msg.role === "user";
                return (
                  <div key={idx} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                    <div
                      className={`max-w-[86%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        isUser
                          ? "bg-gradient-to-r from-cyan-600 to-blue-600 text-white rounded-br-sm"
                          : "bg-slate-900 border border-slate-800 text-slate-200 rounded-bl-sm"
                      }`}
                    >
                      {msg.photoUrl && (
                        <img
                          src={msg.photoUrl}
                          alt="Archivo adjunto"
                          className="mb-2 max-h-36 rounded-xl object-cover border border-white/20"
                        />
                      )}
                      {msg.attachmentName && !msg.photoUrl && (
                        <div className="mb-1.5 text-[10px] font-semibold opacity-90">
                          Adjunto: {msg.attachmentName}
                        </div>
                      )}
                      {isUser ? msg.content : cleanMessageText(msg.content)}
                    </div>

                    {/* Aviso amigable de número de reclamo (sin exponer datos técnicos internos) */}
                    {msg.ticketNotice && (
                      <div className="mt-2 max-w-[86%] rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200 flex items-center gap-2">
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                        <span>
                          Reclamo registrado: <strong className="text-white">{msg.ticketNotice.ticketId}</strong> ·{" "}
                          {msg.ticketNotice.status}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}

              {isSending && (
                <div className="flex items-center gap-2 text-xs text-cyan-300 px-2">
                  <span className="h-2 w-2 rounded-full bg-cyan-400 animate-bounce motion-reduce:animate-none" />
                  <span>Caralita está respondiendo...</span>
                </div>
              )}

              {chatError && (
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  {chatError}
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>

            {/* Preview de adjunto */}
            {selectedFile && (
              <div className="px-3.5 py-2 border-t border-slate-800 bg-slate-900/90 flex items-center justify-between text-xs">
                <span className="truncate text-cyan-300 font-medium">Adjunto: {selectedFile.name}</span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = "";
                  }}
                  className="text-slate-400 hover:text-white ml-2"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {/* Input del Chat */}
            <form onSubmit={handleSubmitChat} className="p-3 border-t border-slate-800 bg-slate-950 flex items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) setSelectedFile(file);
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="p-2.5 rounded-xl border border-slate-800 bg-slate-900 hover:border-cyan-500/50 text-slate-400 hover:text-cyan-300 transition"
                title="Adjuntar comprobante o foto"
              >
                <Paperclip className="h-4 w-4" />
              </button>
              <input
                type="text"
                value={inputMessage}
                onChange={(e) => setInputMessage(e.target.value)}
                placeholder="Escribí tu consulta o DNI..."
                className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={(!inputMessage.trim() && !selectedFile) || isSending}
                className="p-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-40 text-white transition"
                title="Enviar mensaje"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
