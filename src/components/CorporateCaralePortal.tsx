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
  Search,
  Headphones,
  Landmark,
  ExternalLink,
  Copy,
  Check,
  Globe,
  Mail,
} from "lucide-react";
import FiberShaderCanvas from "@/components/FiberShaderCanvas";
import { CaraleBrand } from "@/components/ui/CaraleLogo";
import LocalQrSvg from "@/components/ui/LocalQrSvg";
import type { PublicIntegrationsSnapshot } from "@/lib/carale-integrations-store";
import { cleanMessageText } from "@/lib/utils";

interface CommercialPlanCard {
  id: string;
  segment: "hogar" | "comercios";
  categoryLabel: string;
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
    categoryLabel: "Plan Hogar",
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
    categoryLabel: "Plan Hogar",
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
];

const DEFAULT_BUSINESS_PLANS: CommercialPlanCard[] = [
  {
    id: "comercio-pro",
    segment: "comercios",
    categoryLabel: "Plan Comercial",
    title: "Comercios & Oficinas",
    speedLabel: "300 Mbps",
    badge: "Ideal locales",
    description:
      "Conectividad pensada para posnets, facturación electrónica, cámaras, sistemas de gestión y atención al público sin interrupciones.",
    features: [
      "Estabilidad continua durante toda la jornada comercial",
      "Atención preferencial ante cualquier consulta",
      "Facturación clara y asesoramiento comercial directo",
    ],
    ctaText: "Cotizar para mi comercio",
    prompt: "Hola Caralita, quiero cotizar el plan comercial de 300 Mbps para mi comercio u oficina.",
  },
  {
    id: "plan-mayorista",
    segment: "comercios",
    categoryLabel: "Plan Mayorista",
    title: "Plan a Medida",
    speedLabel: "Consultar Servicio",
    badge: "Atención prioritaria",
    description:
      "Soluciones diseñadas para empresas, estudios profesionales, instituciones y predios productivos que necesitan máxima continuidad.",
    features: [
      "Acompañamiento comercial y técnico dedicado",
      "Alta disponibilidad garantizada por contrato",
      "Evaluación personalizada según la ubicación de tu empresa",
    ],
    ctaText: "Consultar Servicio",
    prompt: "Hola Caralita, quiero consultar por el Plan Mayorista a medida para mi empresa o proyecto.",
  },
];

const FEASIBILITY_HIGHLIGHTS = [
  {
    name: "Domicilios particulares",
    status: "Verificación exacta",
    detail: "Consultá llegada de fibra con calle y altura para planes de 100 y 300 Mbps",
  },
  {
    name: "Edificios y consorcios",
    status: "Factibilidad técnica",
    detail: "Evaluamos disponibilidad y condiciones de instalación en tu edificio",
  },
  {
    name: "Comercios y oficinas",
    status: "Plan Comercial",
    detail: "Conectividad confiable de 300 Mbps para locales, estudios y oficinas",
  },
  {
    name: "Empresas y proyectos",
    status: "Plan a Medida",
    detail: "Relevamiento personalizado según la dirección y necesidad de tu empresa",
  },
  {
    name: "Instalación coordinada",
    status: "Turnos claros",
    detail: "Confirmada la factibilidad en tu domicilio, coordinamos tu turno sin vueltas",
  },
  {
    name: "Consulta al instante",
    status: "Con Caralita",
    detail: "Ingresá calle y altura para recibir orientación inmediata por chat o WhatsApp",
  },
];

const SERVICE_NOTICES = [
  {
    title: "Estado general del servicio",
    badge: "Operativo",
    tone: "emerald" as const,
    text: "La red de CARALE Comunicaciones funciona con normalidad. Si notás algún inconveniente en tu domicilio, podés verificarlo al instante con Caralita.",
  },
  {
    title: "Mejoras continuas en la red",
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

const OFFICIAL_CARALE_WHATSAPP = "5491131717941";
const OFFICIAL_CARALE_ADMIN_WHATSAPP = "5491166896008";
const ADMIN_CARALE_WHATSAPP =
  (process.env.NEXT_PUBLIC_CARALE_ADMIN_WHATSAPP || "").replace(/\D/g, "") ||
  OFFICIAL_CARALE_ADMIN_WHATSAPP;

function formatWhatsappDisplay(digits: string): string {
  const clean = digits.replace(/\D/g, "");
  // Formato AMBA (+54 9 11 XXXX-XXXX)
  if (clean.startsWith("54911") && clean.length === 13) {
    return `+54 9 11 ${clean.slice(5, 9)}-${clean.slice(9)}`;
  }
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
  const [whatsappDigits, setWhatsappDigits] = useState<string>(OFFICIAL_CARALE_WHATSAPP);
  const [publicIntegrations, setPublicIntegrations] = useState<PublicIntegrationsSnapshot>({
    socialLinks: [],
    payments: {
      bankTransfer: null,
      mercadoPago: null,
    },
  });
  const [copiedPaymentKey, setCopiedPaymentKey] = useState<string | null>(null);

  // Estado del Chat de Caralita (agente `public`)
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [heroQuickInput, setHeroQuickInput] = useState("");
  const [messages, setMessages] = useState<PortalChatMessage[]>([
    {
      role: "assistant",
      content:
        "¡Hola! Soy Caralita, de CARALE Comunicaciones. ¿Cómo estás? Contame en qué te puedo ayudar hoy y lo vemos juntos.",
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
        const cleanLinked = typeof linkedPhone === "string" ? linkedPhone.replace(/\D/g, "") : "";
        if (cleanLinked.length >= 10) {
          setWhatsappDigits(cleanLinked);
        }
      } catch {
        // Mantener número institucional por defecto
      }
    }
    loadPublicWhatsappNumber();
  }, []);

  // Cargar canales sociales y métodos de pago públicos habilitados desde el NOC (solo lectura, sin secretos)
  useEffect(() => {
    async function loadPublicIntegrations() {
      try {
        const res = await fetch("/api/public/integrations", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (data?.ok) {
          setPublicIntegrations({
            socialLinks: Array.isArray(data.socialLinks) ? data.socialLinks : [],
            payments: {
              bankTransfer: data.payments?.bankTransfer || null,
              mercadoPago: data.payments?.mercadoPago || null,
            },
          });
        }
      } catch {
        // Silencioso: si no hay integraciones configuradas, no renderiza bloques vacíos
      }
    }
    loadPublicIntegrations();
  }, []);

  const copyPaymentValue = (key: string, value: string) => {
    navigator.clipboard.writeText(value).then(() => {
      setCopiedPaymentKey(key);
      setTimeout(() => {
        setCopiedPaymentKey((prev) => (prev === key ? null : prev));
      }, 2000);
    });
  };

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

  const whatsappDirectUrl = `https://wa.me/${whatsappDigits}`;
  const whatsappUrl = whatsappDirectUrl;
  const adminWhatsappUrl = `https://wa.me/${ADMIN_CARALE_WHATSAPP}`;
  const whatsappQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(
    whatsappDirectUrl
  )}`;
  const adminWhatsappQrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(
    adminWhatsappUrl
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
          content:
            (typeof data.content === "string" && data.content.trim()) ||
            "¡Gracias por escribirme! Contame un poquito más sobre lo que necesitás así te ayudo ahora mismo.",
          ticketNotice,
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content:
            "Perdoná la demora, tuve un microcorte recién para responderte. ¿Me repetís tu consulta o preferís que sigamos directo por WhatsApp? Te atiendo enseguida.",
        },
      ]);
      setChatError(null);
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmitChat = (e: React.FormEvent) => {
    e.preventDefault();
    void sendMessageText();
  };

  const handleHeroQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = heroQuickInput.trim();
    if (!text) {
      setIsChatOpen(true);
      return;
    }
    setHeroQuickInput("");
    openChatWithPrompt(text, true);
  };

  const handleCoverageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = coverageQuery.trim();
    const prompt = q
      ? `Hola Caralita, quiero consultar factibilidad técnica de fibra óptica en ${q}.`
      : "Hola Caralita, quiero consultar factibilidad técnica de fibra óptica en mi dirección.";
    openChatWithPrompt(prompt, true);
    setCoverageQuery("");
  };

  const activePlans = planTab === "hogar" ? DEFAULT_HOME_PLANS : DEFAULT_BUSINESS_PLANS;

  return (
    <div className="min-h-screen bg-[#040915] text-slate-100 font-sans selection:bg-cyan-500/40 selection:text-white relative overflow-x-clip">
      {/* Fondo dinámico sutil azul profundo de telecomunicaciones (respeta prefers-reduced-motion) */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div className="absolute inset-0 opacity-55">
          <FiberShaderCanvas />
        </div>
        <div className="absolute inset-0 bg-gradient-to-b from-[#040915]/75 via-[#061126]/80 to-[#040915]" />
        <div className="absolute -top-32 left-1/4 h-[460px] w-[460px] rounded-full bg-[#5B21B6]/14 blur-[135px] motion-reduce:animate-none" />
        <div className="absolute top-1/2 -right-32 h-[420px] w-[420px] rounded-full bg-[#2563EB]/12 blur-[130px]" />
      </div>

      {/* 1. Header Editorial Siempre Visible con Identidad Oficial CARALE INTERNET */}
      <header className="sticky top-0 z-50 w-full border-b border-slate-800/85 bg-[#040915]/95 backdrop-blur-xl shadow-lg shadow-black/30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 min-h-[76px] py-2.5 flex items-center justify-between gap-4">
          <Link href="/" aria-label="CARALE Internet Inicio" className="shrink-0">
            <CaraleBrand size="lg" />
          </Link>

          <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-5 lg:gap-7 text-sm font-semibold text-slate-200">
            <button type="button" onClick={() => scrollToSection("planes")} className="hover:text-cyan-300 transition">
              Planes
            </button>
            <button type="button" onClick={() => scrollToSection("cobertura")} className="hover:text-cyan-300 transition">
              Cobertura
            </button>
            <button type="button" onClick={() => scrollToSection("pagos")} className="hover:text-cyan-300 transition">
              Pagos y Autogestión
            </button>
            <button type="button" onClick={() => scrollToSection("avisos")} className="hover:text-cyan-300 transition">
              Avisos
            </button>
            <button type="button" onClick={() => scrollToSection("whatsapp")} className="hover:text-cyan-300 transition">
              WhatsApp
            </button>
          </nav>

          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setIsChatOpen(true)}
              className="font-display inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#5B21B6] via-[#2563EB] to-[#06B6D4] hover:from-[#7C3AED] hover:via-[#3B82F6] hover:to-[#22D3EE] text-white text-xs sm:text-sm font-bold shadow-lg shadow-[#5B21B6]/30 transition whitespace-nowrap"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              <span>Hablar con Caralita</span>
            </button>
          </div>
        </div>

        {/* Navegación rápida visible en móviles (< md) */}
        <nav
          aria-label="Accesos rápidos"
          className="md:hidden border-t border-slate-800/70 bg-[#050c1b]/95 px-4 py-2 flex items-center gap-4 overflow-x-auto no-scrollbar text-xs font-semibold text-slate-300"
        >
          <button type="button" onClick={() => scrollToSection("planes")} className="shrink-0 hover:text-cyan-300 transition">
            Planes
          </button>
          <button type="button" onClick={() => scrollToSection("cobertura")} className="shrink-0 hover:text-cyan-300 transition">
            Cobertura
          </button>
          <button type="button" onClick={() => scrollToSection("pagos")} className="shrink-0 hover:text-cyan-300 transition">
            Pagos y Autogestión
          </button>
          <button type="button" onClick={() => scrollToSection("avisos")} className="shrink-0 hover:text-cyan-300 transition">
            Avisos
          </button>
          <button type="button" onClick={() => scrollToSection("whatsapp")} className="shrink-0 hover:text-cyan-300 transition">
            WhatsApp
          </button>
        </nav>
      </header>

      {/* 2. Hero Editorial de Alto Contraste con Logo CARALE y Caralita */}
      <section className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-10 lg:pt-8 lg:pb-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-center">
          {/* Columna Editorial Izquierda */}
          <div className="lg:col-span-7 space-y-4 sm:space-y-5">
            <div className="inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-cyan-500/10 border border-cyan-400/25 text-cyan-300 text-xs font-semibold">
              <span className="h-2 w-2 rounded-full bg-cyan-400 animate-pulse motion-reduce:animate-none" />
              <span>Fibra óptica directa al domicilio · Atención todos los días</span>
            </div>

            <h1 className="font-display text-4xl sm:text-5xl lg:text-[54px] font-black tracking-tight text-white leading-[1.06]">
              Internet de fibra óptica pensado para tu{" "}
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#A78BFA] via-[#38BDF8] to-[#06B6D4]">
                hogar, tu comercio y tu empresa.
              </span>
            </h1>

            <p className="text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
              En <strong className="text-white">CARALE Comunicaciones</strong> combinamos velocidad estable,
              instalación prolija y respuesta inmediata. Consultá cobertura, revisá tus pagos o iniciá un reclamo en
              segundos junto a Caralita o por WhatsApp.
            </p>

            <div className="flex flex-wrap items-center gap-3.5 pt-1">
              <button
                type="button"
                onClick={() => scrollToSection("planes")}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-white text-slate-950 hover:bg-cyan-50 text-sm font-extrabold shadow-xl shadow-white/10 transition"
              >
                <span>Ver Planes de Internet</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => scrollToSection("cobertura")}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-2xl border border-slate-700 bg-slate-900/75 hover:border-cyan-400/60 hover:bg-slate-900 text-white text-sm font-bold backdrop-blur transition"
              >
                <MapPin className="h-4 w-4 text-cyan-400" />
                <span>Consultar Cobertura</span>
              </button>
            </div>

            {/* 3 Pilares Simples de Confianza */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-800/80">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 shrink-0">
                  <Wifi className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-extrabold text-white tracking-tight">Conexión estable</p>
                  <p className="text-xs text-slate-400 mt-0.5">Ideal para streaming, clases y trabajo remoto.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-300 shrink-0">
                  <Headphones className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-extrabold text-white tracking-tight">Atención local real</p>
                  <p className="text-xs text-slate-400 mt-0.5">Asistencia inmediata y guardia técnica en tu ciudad.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 shrink-0">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-extrabold text-white tracking-tight">Sin vueltas</p>
                  <p className="text-xs text-slate-400 mt-0.5">Pagos simples, avisos claros y reclamos con número.</p>
                </div>
              </div>
            </div>
          </div>

          {/* Columna Derecha: Tarjeta Protagonista de Caralita */}
          <div className="lg:col-span-5">
            <div className="relative rounded-3xl border border-violet-400/25 bg-slate-900/85 backdrop-blur-2xl p-5 sm:p-6 shadow-2xl shadow-[#1E1B4B]/45 overflow-hidden">
              <div className="absolute -top-20 -right-20 h-44 w-44 rounded-full bg-[#7C3AED]/15 blur-3xl pointer-events-none" />

              <div className="flex items-center gap-4">
                <div className="relative shrink-0">
                  <img
                    src="/caralita-avatar.jpg?v=2"
                    alt="Caralita, asesora virtual de CARALE Comunicaciones"
                    className="h-20 w-20 rounded-2xl object-cover object-[50%_20%] ring-2 ring-cyan-400/70 shadow-lg shadow-cyan-500/25"
                  />
                  <span className="absolute -bottom-1 -right-1 flex h-4 w-4">
                    <span className="animate-ping motion-reduce:animate-none absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex rounded-full h-4 w-4 bg-emerald-500 ring-2 ring-slate-900" />
                  </span>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white">Caralita</h2>
                    <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      En línea
                    </span>
                  </div>
                  <p className="text-xs text-cyan-300 font-semibold mt-0.5">
                    Asesora de Atención · CARALE Comunicaciones
                  </p>
                  <p className="text-xs text-slate-300 mt-1.5 leading-relaxed">
                    Estoy conectada para responderte al instante con trato cercano y sin vueltas. Escribime libremente lo que necesites.
                  </p>
                </div>
              </div>

              {/* Conversación directa en vivo (mantiene presencia completa de la tarjeta sin botones prearmados) */}
              <div className="mt-5 rounded-2xl border border-slate-800/90 bg-slate-950/75 p-4 space-y-3.5">
                <div className="flex items-start gap-2.5">
                  <div className="h-7 w-7 rounded-full overflow-hidden ring-1 ring-cyan-400/50 shrink-0 mt-0.5">
                    <img
                      src="/caralita-avatar.jpg?v=2"
                      alt="Caralita"
                      className="h-full w-full object-cover object-[50%_20%]"
                    />
                  </div>
                  <div className="rounded-2xl rounded-tl-sm border border-slate-800 bg-slate-900/90 px-3.5 py-2.5 text-xs text-slate-200 leading-relaxed">
                    ¡Hola! Soy Caralita. ¿Cómo estás? Escribime acá tu consulta y charlamos como si estuviéramos en línea ahora mismo.
                  </div>
                </div>

                <form onSubmit={handleHeroQuickSubmit} className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={heroQuickInput}
                    onChange={(e) => setHeroQuickInput(e.target.value)}
                    placeholder="Escribile tu consulta a Caralita..."
                    className="flex-1 min-w-0 rounded-xl border border-slate-700/90 bg-slate-900/90 px-3.5 py-2.5 text-xs text-white placeholder-slate-400 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400/50 transition"
                  />
                  <button
                    type="submit"
                    className="p-2.5 rounded-xl bg-gradient-to-r from-[#5B21B6] via-[#2563EB] to-[#06B6D4] hover:opacity-95 text-white shadow-md shadow-[#5B21B6]/25 transition shrink-0"
                    title="Enviar consulta a Caralita"
                    aria-label="Enviar consulta a Caralita"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>

                <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span>Respuesta inmediata las 24 hs · Atención directa con Caralita</span>
                </p>
              </div>

              <div className="mt-4 pt-4 border-t border-slate-800/80 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setIsChatOpen(true)}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gradient-to-r from-[#5B21B6] via-[#2563EB] to-[#06B6D4] hover:from-[#7C3AED] hover:via-[#3B82F6] hover:to-[#22D3EE] text-white text-xs font-extrabold shadow-lg shadow-[#5B21B6]/30 transition"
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
      <section id="planes" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-11 sm:py-12 border-t border-slate-800/60">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-8">
          <div>
            <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-cyan-300">
              Planes de Internet
            </span>
            <h2 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-black text-white tracking-tight leading-[1.1] mt-2">
              Elegí la velocidad ideal para tu día a día
            </h2>
            <p className="text-sm sm:text-base text-slate-300 mt-2 max-w-2xl">
              Fibra óptica pensada para hogares, comercios y empresas locales, con soporte cercano y sin letra chica.
            </p>
          </div>

          {/* Selector Hogar / Comercios */}
          <div className="inline-flex p-1.5 rounded-2xl bg-slate-900/90 border border-slate-800 self-start">
            <button
              type="button"
              onClick={() => setPlanTab("hogar")}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${planTab === "hogar"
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
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-bold transition ${planTab === "comercios"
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
          className={`grid grid-cols-1 gap-6 ${activePlans.length === 2 ? "md:grid-cols-2 max-w-5xl mx-auto" : "md:grid-cols-3"
            }`}
        >
          {activePlans.map((plan) => {
            const isHighlighted = Boolean(plan.badge);
            return (
              <article
                key={plan.id}
                className={`rounded-3xl p-6 sm:p-7 flex flex-col justify-between transition-all ${isHighlighted
                  ? "border border-cyan-400/50 bg-gradient-to-b from-slate-900/95 to-slate-950 shadow-2xl shadow-cyan-950/50"
                  : "border border-slate-800 bg-slate-900/70 hover:border-slate-700"
                  }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-4">
                    <span className="text-xs font-bold uppercase tracking-wider text-cyan-300">
                      {plan.categoryLabel}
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
                  <h3 className="text-xl font-extrabold text-cyan-50 tracking-tight mt-1.5">{plan.title}</h3>
                  <p className="text-sm text-slate-300 mt-3 leading-relaxed">{plan.description}</p>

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
                  className={`mt-8 w-full py-3 px-4 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition ${isHighlighted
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

      {/* 4. Factibilidad Técnica por Domicilio */}
      <section id="cobertura" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-11 sm:py-12 border-t border-slate-800/60">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-4">
            <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-cyan-300">
              Factibilidad Técnica
            </span>
            <h2 className="font-display text-3xl sm:text-4xl font-black text-white tracking-tight leading-[1.1]">
              Consultá factibilidad técnica en tu domicilio
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Ingresá tu calle y altura exacta y Caralita verifica la llegada de nuestra fibra óptica para coordinar tu
              instalación.
            </p>

            <form onSubmit={handleCoverageSubmit} className="pt-2 space-y-3">
              <div className="relative">
                <Search className="h-4 w-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={coverageQuery}
                  onChange={(e) => setCoverageQuery(e.target.value)}
                  placeholder="Ingresá tu calle y altura exacta..."
                  className="w-full pl-11 pr-4 py-3.5 rounded-2xl border border-slate-700 bg-slate-900/90 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 transition"
                />
              </div>
              <button
                type="submit"
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-extrabold transition"
              >
                <MapPin className="h-4 w-4" />
                <span>Verificar llegada de fibra</span>
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {FEASIBILITY_HIGHLIGHTS.map((item) => (
              <div
                key={item.name}
                className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 flex flex-col justify-between gap-2 hover:border-cyan-500/40 transition"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-extrabold text-white tracking-tight">{item.name}</h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    {item.status}
                  </span>
                </div>
                <p className="text-xs text-slate-300">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 5. Pagos y Autogestión + Avisos de Servicio */}
      <section id="pagos" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-11 sm:py-12 border-t border-slate-800/60">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Medios de Pago y Autogestión */}
          <div className="lg:col-span-7 space-y-5">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-cyan-300">
                Pagos y Autogestión
              </span>
              <h2 className="font-display text-3xl sm:text-4xl font-black text-white tracking-tight leading-[1.1] mt-2">
                Gestioná tu cuenta sin hacer filas
              </h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-2.5">
                <div className="h-10 w-10 rounded-xl bg-cyan-500/10 border border-cyan-500/25 text-cyan-300 flex items-center justify-center">
                  <CreditCard className="h-5 w-5" />
                </div>
                <h3 className="text-base font-extrabold text-white tracking-tight">Medios de pago simples</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  Aboná tu factura por transferencia bancaria, billeteras virtuales o tarjeta desde tu celular.
                </p>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-2.5">
                <div className="h-10 w-10 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 flex items-center justify-center">
                  <FileCheck2 className="h-5 w-5" />
                </div>
                <h3 className="text-base font-extrabold text-white tracking-tight">Enviá tu comprobante</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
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

              <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-2.5 sm:col-span-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="h-10 w-10 rounded-xl bg-blue-500/10 border border-blue-500/25 text-blue-300 flex items-center justify-center shrink-0">
                      <Clock className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-base font-extrabold text-white tracking-tight">
                        ¿Necesitás consultar tu estado de cuenta o gestiones administrativas?
                      </h3>
                      <p className="text-xs text-slate-300 mt-1">
                        Indicando tu número de cliente (si lo tenés disponible) y un teléfono de contacto, Caralita te deriva con Carale Admin.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      openChatWithPrompt(
                        "Hola Caralita, tengo una consulta administrativa sobre mi cuenta.",
                        true
                      )
                    }
                    className="shrink-0 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-cyan-500 hover:text-slate-950 text-white text-xs font-bold transition"
                  >
                    Consultar estado de cuenta
                  </button>
                </div>
              </div>
            </div>

            {/* Bloques Condicionales de Métodos de Pago (SOLO visibles si están Activos y con datos en el NOC) */}
            {(publicIntegrations.payments.bankTransfer || publicIntegrations.payments.mercadoPago) && (
              <div className="flex flex-wrap gap-4 pt-1">
                {publicIntegrations.payments.bankTransfer && (
                  <div className="flex-1 min-w-[260px] rounded-2xl border border-emerald-500/35 bg-gradient-to-br from-slate-900/95 to-[#061823] p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Landmark className="h-4 w-4 text-emerald-400 shrink-0" />
                        <h3 className="text-sm font-extrabold text-white">Datos Oficiales para Transferencia</h3>
                      </div>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                        Habilitado
                      </span>
                    </div>

                    <div className="space-y-1.5 text-xs text-slate-300">
                      {publicIntegrations.payments.bankTransfer.bankName && (
                        <p>
                          <span className="text-slate-400">Entidad:</span>{" "}
                          <strong className="text-white">{publicIntegrations.payments.bankTransfer.bankName}</strong>
                        </p>
                      )}
                      {publicIntegrations.payments.bankTransfer.accountHolder && (
                        <p>
                          <span className="text-slate-400">Titular:</span>{" "}
                          <strong className="text-white">
                            {publicIntegrations.payments.bankTransfer.accountHolder}
                          </strong>
                          {publicIntegrations.payments.bankTransfer.cuit
                            ? ` · CUIT ${publicIntegrations.payments.bankTransfer.cuit}`
                            : ""}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-1">
                      {publicIntegrations.payments.bankTransfer.alias && (
                        <button
                          type="button"
                          onClick={() =>
                            copyPaymentValue("alias", publicIntegrations.payments.bankTransfer!.alias)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-500/35 bg-slate-950/80 hover:border-emerald-400 text-xs font-mono text-emerald-200 transition"
                          title="Copiar Alias"
                        >
                          <span>Alias: {publicIntegrations.payments.bankTransfer.alias}</span>
                          {copiedPaymentKey === "alias" ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 opacity-80" />
                          )}
                        </button>
                      )}

                      {publicIntegrations.payments.bankTransfer.cbuCvu && (
                        <button
                          type="button"
                          onClick={() =>
                            copyPaymentValue("cbu", publicIntegrations.payments.bankTransfer!.cbuCvu)
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-700 bg-slate-950/80 hover:border-cyan-400 text-xs font-mono text-slate-200 transition"
                          title="Copiar CBU / CVU"
                        >
                          <span>CBU/CVU: {publicIntegrations.payments.bankTransfer.cbuCvu}</span>
                          {copiedPaymentKey === "cbu" ? (
                            <Check className="h-3.5 w-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="h-3.5 w-3.5 opacity-80" />
                          )}
                        </button>
                      )}
                    </div>

                    {publicIntegrations.payments.bankTransfer.notes && (
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        {publicIntegrations.payments.bankTransfer.notes}
                      </p>
                    )}
                  </div>
                )}

                {publicIntegrations.payments.mercadoPago && (
                  <div className="flex-1 min-w-[260px] rounded-2xl border border-sky-500/35 bg-gradient-to-br from-slate-900/95 to-[#07162c] p-5 flex flex-col justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <CreditCard className="h-4 w-4 text-sky-400 shrink-0" />
                          <h3 className="text-sm font-extrabold text-white">Pago Online · Mercado Pago</h3>
                        </div>
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-400/30">
                          Activo
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {publicIntegrations.payments.mercadoPago.instructions ||
                          "Aboná de forma segura con tarjeta o dinero en cuenta de Mercado Pago."}
                      </p>
                    </div>

                    {publicIntegrations.payments.mercadoPago.paymentLink ? (
                      <a
                        href={publicIntegrations.payments.mercadoPago.paymentLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-extrabold transition self-start"
                      >
                        <span>Ir al Link de Pago</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          openChatWithPrompt(
                            "Hola Caralita, quiero abonar mi servicio por Mercado Pago.",
                            true
                          )
                        }
                        className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-xs font-bold transition self-start"
                      >
                        <span>Solicitar link a Caralita</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Avisos de Servicio */}
          <div id="avisos" className="lg:col-span-5 space-y-4">
            <div>
              <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-cyan-300">
                Avisos de Servicio
              </span>
              <h2 className="text-2xl sm:text-3xl font-black text-white tracking-tight mt-2 flex items-center gap-2.5">
                <Bell className="h-6 w-6 text-cyan-400" />
                <span>Novedades para clientes</span>
              </h2>
            </div>

            <div className="space-y-3">
              {SERVICE_NOTICES.map((notice) => (
                <div
                  key={notice.title}
                  className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[15px] font-extrabold text-white tracking-tight">{notice.title}</h3>
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${notice.tone === "emerald"
                        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                        : notice.tone === "cyan"
                          ? "bg-cyan-500/15 text-cyan-300 border-cyan-500/30"
                          : "bg-blue-500/15 text-blue-300 border-blue-500/30"
                        }`}
                    >
                      {notice.badge}
                    </span>
                  </div>
                  <p className="text-xs text-slate-300 leading-relaxed">{notice.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 6. Canales Oficiales de WhatsApp: Atención al Cliente (Caralita) + Carale Admin */}
      <section id="whatsapp" className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-11 sm:py-12 border-t border-slate-800/60">
        <div className="mb-8 space-y-2">
          <span className="text-xs font-extrabold uppercase tracking-[0.22em] text-emerald-300">
            Canales Oficiales de WhatsApp
          </span>
          <h2 className="font-display text-3xl sm:text-4xl font-black text-white tracking-tight leading-[1.1]">
            Reclamos y consultas directo desde tu WhatsApp
          </h2>
          <p className="text-sm sm:text-base text-slate-300 max-w-2xl">
            Elegí el canal que necesitás para comunicarte al instante con nuestro equipo de atención o administración.
          </p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 items-stretch">
          {/* Tarjeta 1: Servicio de Atención al Cliente (Caralita) + QR */}
          <div className="rounded-3xl border border-emerald-500/35 bg-gradient-to-br from-slate-900/95 via-[#071824] to-slate-950 p-6 sm:p-7 shadow-2xl flex flex-col justify-between gap-6 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center h-full">
              <div className="sm:col-span-7 space-y-4 min-w-0">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs font-bold">
                  <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>Servicio de Atención al Cliente</span>
                </div>

                <div>
                  <h3 className="font-display text-2xl font-black text-white tracking-tight">
                    Servicio de Atención al Cliente
                  </h3>
                  <p className="text-sm font-bold text-cyan-300 mt-1">
                    Asistencia con Caralita · Soporte y reclamos
                  </p>
                </div>

                <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                  Escaneá el QR o escribinos por WhatsApp para consultar planes, verificar factibilidad en tu dirección
                  o iniciar un reclamo con seguimiento inmediato.
                </p>

                <div className="rounded-2xl border border-emerald-500/25 bg-slate-950/70 px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      WhatsApp Oficial
                    </span>
                    <span className="block text-base font-black tracking-tight text-white whitespace-nowrap">
                      {formatWhatsappDisplay(whatsappDigits)}
                    </span>
                  </div>
                  <span className="shrink-0 text-[10px] font-extrabold uppercase px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    En línea
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <a
                    href={whatsappDirectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-extrabold shadow-lg shadow-emerald-500/20 transition whitespace-nowrap"
                  >
                    <MessageCircle className="h-4 w-4 shrink-0" />
                    <span>Escribir por WhatsApp</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => setIsChatOpen(true)}
                    className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-2xl border border-slate-700 bg-slate-900/80 hover:border-cyan-400/50 text-white text-xs sm:text-sm font-bold transition whitespace-nowrap"
                  >
                    <Sparkles className="h-4 w-4 text-cyan-400 shrink-0" />
                    <span>Chatear en la web</span>
                  </button>
                </div>
              </div>

              {/* QR Escaneable directo a https://wa.me/5491131717941 */}
              <div className="sm:col-span-5 flex flex-col items-center justify-center">
                <div className="rounded-3xl border border-emerald-400/30 bg-slate-950/85 p-4 text-center space-y-2.5 shadow-xl w-full max-w-[210px]">
                  <div className="bg-white p-2 rounded-2xl inline-block">
                    <img
                      src={whatsappQrUrl}
                      alt="Código QR para escribir al Servicio de Atención al Cliente de CARALE Comunicaciones"
                      width={168}
                      height={168}
                      className="w-[168px] h-[168px] rounded-xl block"
                    />
                  </div>
                  <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-emerald-300">
                    <QrCode className="h-3.5 w-3.5 shrink-0" />
                    <span>Escaneá para abrir WhatsApp</span>
                  </div>
                  <p className="text-[11px] font-bold text-slate-200 whitespace-nowrap">
                    {formatWhatsappDisplay(whatsappDigits)}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Tarjeta 2: Carale Admin (Administración y Altas) + QR */}
          <div className="rounded-3xl border border-cyan-500/35 bg-gradient-to-br from-slate-900/95 via-[#081529] to-slate-950 p-6 sm:p-7 shadow-2xl flex flex-col justify-between gap-6 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center h-full">
              <div className="sm:col-span-7 space-y-4 min-w-0">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-xs font-bold">
                  <Building2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Administración y Altas</span>
                </div>

                <div>
                  <h3 className="font-display text-2xl font-black text-white tracking-tight">
                    Carale Admin
                  </h3>
                  <p className="text-sm font-semibold text-cyan-300 mt-1">
                    Gestión administrativa, facturación y consultas comerciales
                  </p>
                </div>

                <ul className="space-y-1.5">
                  {[
                    "Altas nuevas y coordinación administrativa",
                    "Facturación, medios de pago y comprobantes",
                    "Consultas comerciales para comercios y empresas",
                  ].map((item) => (
                    <li key={item} className="flex items-start gap-2 text-xs text-slate-200">
                      <CheckCircle2 className="h-3.5 w-3.5 text-cyan-400 shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>

                <div className="rounded-2xl border border-cyan-500/25 bg-slate-950/70 px-4 py-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      WhatsApp Administración
                    </span>
                    <span className="block text-base font-black tracking-tight text-white whitespace-nowrap">
                      {formatWhatsappDisplay(ADMIN_CARALE_WHATSAPP)}
                    </span>
                  </div>
                  <span className="shrink-0 text-[10px] font-extrabold uppercase px-2.5 py-1 rounded-full bg-blue-500/15 text-blue-300 border border-blue-400/30">
                    Directo
                  </span>
                </div>

                <div className="pt-1">
                  <a
                    href={adminWhatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-gradient-to-r from-[#5B21B6] via-[#2563EB] to-[#06B6D4] hover:from-[#7C3AED] hover:via-[#3B82F6] hover:to-[#22D3EE] text-white text-xs sm:text-sm font-extrabold shadow-lg shadow-[#5B21B6]/30 transition whitespace-nowrap"
                  >
                    <PhoneCall className="h-4 w-4 shrink-0" />
                    <span>Contactar a Carale Admin</span>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </a>
                </div>
              </div>

              {/* QR Escaneable directo a https://wa.me/5491166896008 */}
              <div className="sm:col-span-5 flex flex-col items-center justify-center">
                <div className="rounded-3xl border border-cyan-400/30 bg-slate-950/85 p-4 text-center space-y-2.5 shadow-xl w-full max-w-[210px]">
                  <div className="bg-white p-2 rounded-2xl inline-block">
                    <img
                      src={adminWhatsappQrUrl}
                      alt="Código QR para escribir a Carale Admin por WhatsApp"
                      width={168}
                      height={168}
                      className="w-[168px] h-[168px] rounded-xl block"
                    />
                  </div>
                  <div className="flex items-center justify-center gap-1.5 text-[11px] font-bold text-cyan-300">
                    <QrCode className="h-3.5 w-3.5 shrink-0" />
                    <span>Escaneá para abrir WhatsApp</span>
                  </div>
                  <p className="text-[11px] font-bold text-slate-200 whitespace-nowrap">
                    {formatWhatsappDisplay(ADMIN_CARALE_WHATSAPP)}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
        {/* Canal Oficial de Correo Electrónico (sac.carale@gmail.com) */}
        <div className="mt-6 rounded-3xl border border-sky-500/30 bg-gradient-to-r from-slate-900/95 via-[#08192b] to-slate-950 p-6 sm:p-7 shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400 shrink-0">
              <Mail className="h-6 w-6" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                Correo Oficial de Atención al Cliente
              </span>
              <h3 className="font-display text-xl font-black text-white mt-0.5">
                sac.carale@gmail.com
              </h3>
              <p className="text-sm text-slate-300 mt-1 max-w-2xl">
                También podés enviarnos consultas comerciales, pedidos de soporte o comprobantes por correo electrónico. Nuestro equipo y Caralita revisan tu mensaje y te responden a la brevedad.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <a
              href="mailto:sac.carale@gmail.com?subject=Consulta%20desde%20carale.ar"
              className="inline-flex items-center gap-2 px-5 py-3 rounded-2xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-sm transition shadow-lg shadow-sky-500/20"
            >
              <Mail className="h-4 w-4" />
              <span>Escribir a sac.carale@gmail.com</span>
            </a>
          </div>
        </div>
      </section>
      <footer className="relative z-10 border-t border-slate-800/80 bg-[#030712] pt-10 pb-28 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto space-y-8">
          {/* Fila Principal Institucional de CARALE */}
          <div className="flex flex-col md:flex-row items-center justify-between gap-6">
            <Link href="/" aria-label="CARALE Internet Inicio" className="shrink-0">
              <CaraleBrand size="sm" />
            </Link>

            <div className="flex flex-wrap items-center justify-center gap-5 text-xs text-slate-400">
              <button type="button" onClick={() => scrollToSection("planes")} className="hover:text-white transition">
                Planes
              </button>
              <button type="button" onClick={() => scrollToSection("cobertura")} className="hover:text-white transition">
                Cobertura
              </button>
              <button type="button" onClick={() => scrollToSection("pagos")} className="hover:text-white transition">
                Pagos
              </button>
              <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="hover:text-emerald-300 transition">
                WhatsApp Atención
              </a>
              <a href={adminWhatsappUrl} target="_blank" rel="noopener noreferrer" className="hover:text-cyan-300 transition">
                Carale Admin
              </a>
              <a href="mailto:sac.carale@gmail.com" className="hover:text-sky-300 transition">
                sac.carale@gmail.com
              </a>
            </div>

            <div className="text-xs text-slate-500 text-center md:text-right">
              © {new Date().getFullYear()} CARALE Comunicaciones
            </div>
          </div>

          {/* Redes Sociales Oficiales (SOLO se renderiza si hay canales marcados como Activos con URL en el NOC) */}
          {publicIntegrations.socialLinks.length > 0 && (
            <div className="pt-5 border-t border-slate-800/60 flex flex-wrap items-center justify-center md:justify-start gap-2.5">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mr-1">
                Canales Oficiales:
              </span>
              {publicIntegrations.socialLinks.map((social) => (
                <a
                  key={social.id}
                  href={social.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-800 bg-slate-900/85 hover:border-cyan-400/50 hover:text-cyan-200 text-xs font-semibold text-slate-300 transition"
                >
                  <Globe className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                  <span>{social.label}</span>
                  <ExternalLink className="h-3 w-3 opacity-70 shrink-0" />
                </a>
              ))}
            </div>
          )}

          {/* Franja Inferior de Autoría, Copyright y QR Minimalista en SVG Local (NexoraStore) */}
          <div className="pt-6 border-t border-slate-800/75 flex flex-col lg:flex-row items-center justify-between gap-6">
            <div className="text-center lg:text-left space-y-1.5 max-w-xl">
              <p className="text-xs font-bold text-slate-300 tracking-wide">
                Desarrollado por{" "}
                <a
                  href="https://nexora-store-app.vercel.app/?mode=standalone#ecosistema"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-cyan-300 hover:text-cyan-200 transition"
                >
                  Nexora One
                </a>{" "}
                · Ingeniería de Software &amp; IA Aplicada
              </p>
              <p className="text-[11px] text-slate-400">
                Contacto comercial desarrollador:{" "}
                <a
                  href="mailto:nexoraone@nexativanews.com.ar"
                  className="font-mono text-cyan-300/90 hover:text-cyan-200 underline underline-offset-2 transition"
                >
                  nexoraone@nexativanews.com.ar
                </a>
              </p>
              <p className="text-[11px] text-slate-500">
                © {new Date().getFullYear()} Nexora One. Autoría tecnológica y derechos reservados sobre la plataforma Nora ISP.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center">
              <a
                href="https://nexora-store-app.vercel.app/?mode=standalone#ecosistema"
                target="_blank"
                rel="noopener noreferrer"
                className="group flex items-center gap-3 rounded-2xl border border-slate-800/90 bg-slate-900/70 hover:border-violet-400/45 px-3.5 py-2.5 transition"
                title="Escanear o abrir NexoraStore"
              >
                <div className="rounded-lg bg-white p-1 shrink-0 shadow-sm">
                  <LocalQrSvg
                    value="https://nexora-store-app.vercel.app/?mode=standalone#ecosistema"
                    size={56}
                    title="Código QR local hacia NexoraStore"
                  />
                </div>
                <div className="text-left leading-tight">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-violet-300 block">
                    Ecosistema
                  </span>
                  <span className="text-xs font-extrabold text-white group-hover:text-violet-200 flex items-center gap-1">
                    NexoraStore
                    <ExternalLink className="h-3 w-3 opacity-70" />
                  </span>
                  <span className="text-[10px] text-slate-400 block mt-0.5">Apps &amp; Soluciones</span>
                </div>
              </a>
            </div>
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
                src="/caralita-avatar.jpg?v=2"
                alt="Caralita"
                className="h-11 w-11 rounded-full object-cover object-[50%_20%] ring-2 ring-cyan-400"
              />
              <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-emerald-400 ring-2 ring-slate-900" />
            </div>
            <div className="text-left">
              <span className="block text-xs font-extrabold text-white">Hablá con Caralita</span>
              <span className="block text-[10px] text-cyan-300">En línea · Escribime tu consulta</span>
            </div>
          </button>
        ) : (
          <div className="w-[calc(100vw-2rem)] sm:w-[400px] h-[590px] max-h-[82vh] rounded-3xl border border-slate-700/90 bg-slate-950/95 shadow-2xl shadow-black/80 backdrop-blur-2xl flex flex-col overflow-hidden">
            {/* Encabezado Chat Caralita */}
            <div className="px-4 py-3.5 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative shrink-0">
                  <img
                    src="/caralita-avatar.jpg?v=2"
                    alt="Caralita"
                    className="h-10 w-10 rounded-full object-cover object-[50%_20%] ring-2 ring-cyan-400"
                  />
                  <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-slate-900" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-extrabold text-white truncate">Caralita · CARALE</h3>
                  <p className="text-[11px] text-emerald-300 truncate">En línea · Contame qué necesitás</p>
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

            {/* Mensajes */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {messages.map((msg, idx) => {
                const isUser = msg.role === "user";
                return (
                  <div key={idx} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
                    <div
                      className={`max-w-[86%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${isUser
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
                placeholder="Escribí tu mensaje para Caralita..."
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
