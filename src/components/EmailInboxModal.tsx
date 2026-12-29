"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Mail,
  X,
  RefreshCw,
  Send,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Inbox,
  PenSquare,
  Loader2,
  Reply,
  Clock,
  Receipt,
  Download,
  Copy,
  ExternalLink,
  Archive,
  Ban,
  Search,
  ShieldAlert,
} from "lucide-react";

interface EmailItem {
  uid: number;
  messageId: string | null;
  subject: string;
  from: string;
  fromName: string;
  fromEmail: string;
  to: string;
  date: string;
  seen: boolean;
  snippet: string;
  text: string;
  html: string | null;
  folder: string;
}

interface PaymentRecord {
  id: number;
  message_id: string;
  from_email: string;
  subject: string;
  received_at: string;
  amount_hint: string | null;
  attachment_names: string[];
  gmail_thread_url: string;
  status: "pendiente_compromiso" | "en_revision_ispcube" | "conciliado" | "observado_duplicado";
  commitment_due_at: string;
  admin_whatsapp_target: string;
  notes: string;
  updated_by: string | null;
  updated_at: string;
  retry_count: number;
}

interface PaymentKpis {
  pendiente_compromiso: number;
  vencen_menos_12h: number;
  en_revision_ispcube: number;
  conciliados_hoy: number;
  duplicados: number;
}

interface TriageItem {
  id: number;
  from_email: string;
  subject: string;
  received_at: string;
  flow_type: "rebote_saldo_deudor" | "respuesta_sin_comprobante" | "comprobante_pago" | "otro";
  proposed_action: string;
  proposed_reply: string | null;
  bounced_recipient: string | null;
  bounce_reason: "buzon_lleno" | "direccion_invalida" | "rechazo_servidor" | "otro" | null;
  gmail_label: string | null;
  admin_wa_status?: "sent" | "failed" | "pending" | null;
  admin_wa_sent_at?: string | null;
  admin_wa_error?: string | null;
  status: string;
}

const FLOW_LABELS: Record<TriageItem["flow_type"], string> = {
  comprobante_pago: "Comprobantes de pago",
  rebote_saldo_deudor: "Correos rebotados",
  respuesta_sin_comprobante: "Sin comprobante",
  otro: "Consultas / Otros",
};

const TECHNICAL_ERROR_REGEX =
  /(postgres|neon|supabase|prisma|drizzle|sql|relation\s+"|column\s+"|syntax error|unexpected token|econnrefused|etimedout|imapflow|socket|stack)/i;

function sanitizeOperatorError(raw: string | undefined, fallback: string): string {
  const msg = (raw || "").trim();
  if (!msg || TECHNICAL_ERROR_REGEX.test(msg)) {
    return fallback;
  }
  return msg;
}

async function parseSafeJsonResponse<T = Record<string, unknown>>(
  res: Response,
  fallbackError: string
): Promise<T> {
  const contentType = (res.headers.get("content-type") || "").toLowerCase();
  const isJson = contentType.includes("application/json");

  if (!isJson) {
    await res.text().catch(() => "");
    if (res.status === 504 || res.status === 502 || res.status === 503 || res.status === 408) {
      throw new Error(
        "La sincronización demoró demasiado y se detuvo por seguridad; reintentá en unos segundos."
      );
    }
    throw new Error(fallbackError);
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new Error(fallbackError);
  }

  const record = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  if (!res.ok) {
    if (res.status === 504 || res.status === 502 || res.status === 503 || res.status === 408) {
      throw new Error(
        "La sincronización demoró demasiado y se detuvo por seguridad; reintentá en unos segundos."
      );
    }
    const rawErr = typeof record.error === "string" ? record.error : undefined;
    throw new Error(sanitizeOperatorError(rawErr, fallbackError));
  }

  return record as T;
}

interface EmailInboxModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function EmailInboxModal({ isOpen, onClose }: EmailInboxModalProps) {
  const [activeTab, setActiveTab] = useState<"payments" | "bounces" | "inbox" | "triage">("payments");
  const [emails, setEmails] = useState<EmailItem[]>([]);
  const [selectedEmail, setSelectedEmail] = useState<EmailItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unseenCount, setUnseenCount] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  const [accountEmail, setAccountEmail] = useState("sac.carale@gmail.com");
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(false);
  const [togglingAutoReply, setTogglingAutoReply] = useState(false);
  const [showConfirmLiveModal, setShowConfirmLiveModal] = useState(false);
  const [moveInGmailEnabled, setMoveInGmailEnabled] = useState(false);
  const [togglingMoveGmail, setTogglingMoveGmail] = useState(false);
  const [notifyPerInteraction, setNotifyPerInteraction] = useState(false);
  const [togglingNotify, setTogglingNotify] = useState(false);
  const [adminWaMirrorEnabled, setAdminWaMirrorEnabled] = useState(false);
  const [adminWaMirrorScope, setAdminWaMirrorScope] = useState<"important_only" | "all_replied">(
    "important_only"
  );
  const [updatingAdminWaMirror, setUpdatingAdminWaMirror] = useState(false);
  const [sendingAdminWaId, setSendingAdminWaId] = useState<number | null>(null);
  const [autoRepliesToday, setAutoRepliesToday] = useState(0);
  const [maxAutoRepliesPerDay, setMaxAutoRepliesPerDay] = useState(50);
  const [updatingMaxReplies, setUpdatingMaxReplies] = useState(false);
  const [businessHoursOnly, setBusinessHoursOnly] = useState(true);
  const [businessHourStart, setBusinessHourStart] = useState(10);
  const [businessHourEnd, setBusinessHourEnd] = useState(18);
  const [withinBusinessHours, setWithinBusinessHours] = useState(true);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [syncWindowFrom, setSyncWindowFrom] = useState<string | null>(null);
  const [renderNow] = useState<number>(() => Date.now());

  // Pagos recibidos state
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [kpis, setKpis] = useState<PaymentKpis>({
    pendiente_compromiso: 0,
    vencen_menos_12h: 0,
    en_revision_ispcube: 0,
    conciliados_hoy: 0,
    duplicados: 0,
  });
  const [triageItems, setTriageItems] = useState<TriageItem[]>([]);
  const [triageCategoryFilter, setTriageCategoryFilter] = useState<
    "all" | "comprobante_pago" | "rebote_saldo_deudor" | "respuesta_sin_comprobante" | "otro"
  >("all");
  const [triageSearch, setTriageSearch] = useState<string>("");
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<string>("all");
  const [paymentSearch, setPaymentSearch] = useState<string>("");
  const [paymentDays, setPaymentDays] = useState<number>(7);
  const [updatingPaymentId, setUpdatingPaymentId] = useState<number | null>(null);

  // Compose / Reply state
  const [mode, setMode] = useState<"read" | "compose">("read");
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 4500);
  };

  const loadPayments = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        status: paymentStatusFilter,
        q: paymentSearch,
        days: String(paymentDays),
        includeTriage: "true",
      });
      const res = await fetch(`/api/email/payments?${params.toString()}`, { cache: "no-store" });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        items?: PaymentRecord[];
        kpis?: PaymentKpis;
        triage?: TriageItem[];
      }>(res, "No pudimos cargar los pagos recibidos.");
      if (data?.ok) {
        setPayments(Array.isArray(data.items) ? data.items : []);
        if (data.kpis) setKpis(data.kpis);
        if (Array.isArray(data.triage)) setTriageItems(data.triage);
      }
    } catch {
      // Silencioso si falla en background
    }
  }, [paymentStatusFilter, paymentSearch, paymentDays]);

  const loadInbox = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [statusRes, inboxRes] = await Promise.all([
        fetch("/api/email/status", { cache: "no-store" }),
        fetch("/api/email/inbox?limit=25", { cache: "no-store" }),
      ]);

      if (statusRes.ok && (statusRes.headers.get("content-type") || "").toLowerCase().includes("application/json")) {
        const sData = await statusRes.json().catch(() => null);
        if (sData?.config?.user) setAccountEmail(sData.config.user);
        if (typeof sData?.config?.auto_reply_enabled === "boolean") {
          setAutoReplyEnabled(sData.config.auto_reply_enabled);
        }
        if (typeof sData?.config?.move_classified_in_gmail === "boolean") {
          setMoveInGmailEnabled(sData.config.move_classified_in_gmail);
        }
        if (typeof sData?.config?.notify_per_interaction === "boolean") {
          setNotifyPerInteraction(sData.config.notify_per_interaction);
        }
        if (typeof sData?.config?.admin_wa_mirror_enabled === "boolean") {
          setAdminWaMirrorEnabled(sData.config.admin_wa_mirror_enabled);
        }
        if (
          sData?.config?.admin_wa_mirror_scope === "important_only" ||
          sData?.config?.admin_wa_mirror_scope === "all_replied"
        ) {
          setAdminWaMirrorScope(sData.config.admin_wa_mirror_scope);
        }
        if (typeof sData?.config?.auto_replies_today === "number") {
          setAutoRepliesToday(sData.config.auto_replies_today);
        }
        if (typeof sData?.config?.max_auto_replies_per_day === "number") {
          setMaxAutoRepliesPerDay(sData.config.max_auto_replies_per_day);
        }
        if (typeof sData?.config?.business_hours_only === "boolean") {
          setBusinessHoursOnly(sData.config.business_hours_only);
        }
        if (typeof sData?.config?.business_hour_start === "number") {
          setBusinessHourStart(sData.config.business_hour_start);
        }
        if (typeof sData?.config?.business_hour_end === "number") {
          setBusinessHourEnd(sData.config.business_hour_end);
        }
        if (typeof sData?.config?.within_business_hours === "boolean") {
          setWithinBusinessHours(sData.config.within_business_hours);
        }
        if (typeof sData?.config?.last_sync_at === "string") {
          setLastSyncAt(sData.config.last_sync_at);
        }
        if (typeof sData?.config?.sync_window_from === "string") {
          setSyncWindowFrom(sData.config.sync_window_from);
        }
      }

      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        error?: string;
        emails?: EmailItem[];
        unseen?: number;
        total?: number;
      }>(inboxRes, "No pudimos conectar con la casilla de correo. Reintentá en unos segundos.");
      if (!data?.ok) {
        throw new Error(
          sanitizeOperatorError(data?.error, "No pudimos conectar con la casilla de correo.")
        );
      }

      const fetchedEmails = Array.isArray(data.emails) ? data.emails : [];
      setEmails(fetchedEmails);
      setUnseenCount(Number(data.unseen || 0));
      setTotalCount(Number(data.total || 0));
      if (fetchedEmails.length > 0) {
        setSelectedEmail((prev) => {
          if (!prev) return fetchedEmails[0];
          const found = fetchedEmails.find((e: EmailItem) => e.uid === prev.uid);
          return found || fetchedEmails[0];
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error cargando correos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    queueMicrotask(() => {
      void loadPayments();
      void loadInbox();
    });
  }, [isOpen, loadPayments, loadInbox]);

  const handleManualSync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await fetch("/api/email/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxEmails: 10, days: 3 }),
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        partial?: boolean;
        locked?: boolean;
        paused?: boolean;
        processed?: number;
        duplicates?: number;
        remaining?: number;
        message?: string;
        error?: string;
      }>(
        res,
        "La sincronización demoró demasiado y se detuvo por seguridad; reintentá en unos segundos."
      );
      if (!data?.ok) {
        throw new Error(
          sanitizeOperatorError(data?.error, "No pudimos sincronizar la casilla. Reintentá en unos segundos.")
        );
      }
      if (data.locked) {
        showToast("Ya hay una sincronización en curso (protección anti-solapamiento activa).");
      } else if (data.paused) {
        showToast("La sincronización automática está pausada.");
      } else if (data.partial) {
        showToast(
          data.message ||
            `Sincronización parcial: ${data.processed ?? 0} procesados antes del límite de seguridad. Reintentá en unos segundos.`
        );
      } else {
        showToast(
          `Sincronización OK: ${data.processed ?? 0} procesados, ${data.duplicates ?? 0} duplicados, ${data.remaining ?? 0} pendientes en ventana.`
        );
      }
      await Promise.all([loadPayments(), loadInbox()]);
    } catch (err) {
      setError(
        sanitizeOperatorError(
          err instanceof Error ? err.message : undefined,
          "La sincronización demoró demasiado y se detuvo por seguridad; reintentá en unos segundos."
        )
      );
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleNotifyPerInteraction = async () => {
    setTogglingNotify(true);
    setError(null);
    try {
      const nextValue = !notifyPerInteraction;
      const res = await fetch("/api/email/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notify_per_interaction: nextValue }),
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        error?: string;
        settings?: { notify_per_interaction?: boolean };
      }>(res, "No pudimos actualizar el modo de aviso a Admin.");
      if (!data?.ok) {
        throw new Error(
          sanitizeOperatorError(data?.error, "No pudimos actualizar el modo de aviso a Admin.")
        );
      }
      const saved = Boolean(data.settings?.notify_per_interaction);
      setNotifyPerInteraction(saved);
      showToast(
        saved
          ? "Aviso a Admin (+54 9 11 6689-6008) configurado POR INTERACCIÓN."
          : "Aviso a Admin configurado en modo CONSOLIDADO por corrida."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error actualizando configuración.");
    } finally {
      setTogglingNotify(false);
    }
  };

  const handleToggleAdminWaMirror = async () => {
    setUpdatingAdminWaMirror(true);
    setError(null);
    try {
      const nextValue = !adminWaMirrorEnabled;
      const res = await fetch("/api/email/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ admin_wa_mirror_enabled: nextValue }),
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        error?: string;
        settings?: {
          admin_wa_mirror_enabled?: boolean;
          admin_wa_mirror_scope?: "important_only" | "all_replied";
        };
      }>(res, "No pudimos actualizar el reenvío al WhatsApp de Administración.");
      if (!data?.ok) {
        throw new Error(
          sanitizeOperatorError(
            data?.error,
            "No pudimos actualizar el reenvío al WhatsApp de Administración."
          )
        );
      }
      const saved = Boolean(data.settings?.admin_wa_mirror_enabled);
      setAdminWaMirrorEnabled(saved);
      showToast(
        saved
          ? "Registro automático al WhatsApp de Administración (+54 9 11 6689-6008) ACTIVADO."
          : "Registro automático al WhatsApp de Administración DESACTIVADO."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error actualizando configuración.");
    } finally {
      setUpdatingAdminWaMirror(false);
    }
  };

  const handleChangeAdminWaMirrorScope = async (
    nextScope: "important_only" | "all_replied"
  ) => {
    setUpdatingAdminWaMirror(true);
    setError(null);
    try {
      const res = await fetch("/api/email/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ admin_wa_mirror_scope: nextScope }),
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        error?: string;
        settings?: { admin_wa_mirror_scope?: "important_only" | "all_replied" };
      }>(res, "No pudimos actualizar el alcance de los avisos por WhatsApp.");
      if (!data?.ok) {
        throw new Error(
          sanitizeOperatorError(
            data?.error,
            "No pudimos actualizar el alcance de los avisos por WhatsApp."
          )
        );
      }
      const savedScope =
        data.settings?.admin_wa_mirror_scope === "all_replied"
          ? "all_replied"
          : "important_only";
      setAdminWaMirrorScope(savedScope);
      showToast(
        savedScope === "all_replied"
          ? "Alcance actualizado: se enviarán todos los correos respondidos."
          : "Alcance actualizado: solo urgentes, sin comprobante o derivados."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error actualizando alcance.");
    } finally {
      setUpdatingAdminWaMirror(false);
    }
  };

  const handleCopyTriageInteractionForAdmin = (t: TriageItem) => {
    const msg = [
      `📩 Interacción de correo sac.carale@gmail.com`,
      `• Flujo: ${t.flow_type.replace(/_/g, " ")}`,
      `• Remitente: ${t.from_email}`,
      `• Asunto: ${t.subject}`,
      `• Fecha: ${new Date(t.received_at).toLocaleString("es-AR")}`,
      `• Propuesta Caralita: ${t.proposed_action}`,
    ].join("\n");
    navigator.clipboard?.writeText(msg);
    showToast("Detalle de interacción copiado para WhatsApp Admin (+54 9 11 6689-6008).");
  };

  const handleSendTriageToAdminWhatsApp = async (t: TriageItem) => {
    setSendingAdminWaId(t.id);
    setError(null);
    try {
      const res = await fetch(`/api/email/triage/${t.id}/notify-admin`, {
        method: "POST",
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        delivered?: boolean;
        alreadySent?: boolean;
        admin_wa_status?: "sent" | "failed" | "pending";
        admin_wa_error?: string | null;
        error?: string;
      }>(res, "No pudimos enviar el aviso al WhatsApp de Administración.");

      const nextStatus = data.admin_wa_status || (data.delivered ? "sent" : "failed");
      const nextError = data.admin_wa_error || (data.delivered ? null : data.error || null);

      setTriageItems((prev) =>
        prev.map((item) =>
          item.id === t.id
            ? {
                ...item,
                admin_wa_status: nextStatus,
                admin_wa_sent_at:
                  nextStatus === "sent" ? new Date().toISOString() : item.admin_wa_sent_at,
                admin_wa_error: nextError,
              }
            : item
        )
      );

      if (data.alreadySent) {
        showToast("Este registro ya había sido enviado al WhatsApp de Administración.");
      } else if (data.delivered) {
        showToast("Aviso enviado correctamente al WhatsApp de Administración (+54 9 11 6689-6008).");
      } else {
        showToast(
          nextError ||
            "No se pudo enviar por WhatsApp (sin sesión activa). Quedó marcado como fallido."
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "No pudimos enviar el aviso al WhatsApp de Administración."
      );
    } finally {
      setSendingAdminWaId(null);
    }
  };

  const handleToggleMoveInGmail = async () => {
    setTogglingMoveGmail(true);
    setError(null);
    try {
      const nextValue = !moveInGmailEnabled;
      const res = await fetch("/api/email/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ move_classified_in_gmail: nextValue }),
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        error?: string;
        settings?: { move_classified_in_gmail?: boolean };
      }>(res, "No pudimos actualizar el etiquetado en Gmail.");
      if (!data?.ok) {
        throw new Error(
          sanitizeOperatorError(data?.error, "No pudimos actualizar el etiquetado en Gmail.")
        );
      }
      const saved = Boolean(data.settings?.move_classified_in_gmail);
      setMoveInGmailEnabled(saved);
      showToast(
        saved
          ? "Ordenar en carpetas de Gmail ACTIVADO (etiquetas CARALE/*)."
          : "Ordenar en carpetas de Gmail DESACTIVADO (modo solo lectura)."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error actualizando configuración.");
    } finally {
      setTogglingMoveGmail(false);
    }
  };

  const handleCopyConsolidatedAdminSummary = () => {
    const bouncesCount = triageItems.filter((t) => t.flow_type === "rebote_saldo_deudor").length;
    const noReceiptCount = triageItems.filter((t) => t.flow_type === "respuesta_sin_comprobante").length;
    const pendingInInbox = payments.filter((p) => p.status === "pendiente_compromiso").length;
    const fecha = new Date().toLocaleString("es-AR");

    const summary = [
      `📊 Resumen consolidado sac.carale@gmail.com (${fecha})`,
      `Destino: Carale Admin (+54 9 11 6689-6008)`,
      ``,
      `• Comprobantes en INBOX pendientes de imputación: ${pendingInInbox} (total ventana: ${payments.length})`,
      `• Rebotes enviados a "No entregados": ${bouncesCount}`,
      `• Respuestas sin comprobante (requieren revisión humana): ${noReceiptCount}`,
      `• Auto-respuesta Caralita: ${autoReplyEnabled ? "ON" : "OFF (solo propone)"}`,
      `• Movimiento en Gmail: ${moveInGmailEnabled ? "ON (INBOX limpio)" : "OFF (modo validación)"}`,
    ].join("\n");

    navigator.clipboard?.writeText(summary);
    showToast("Resumen consolidado copiado para WhatsApp Admin (+54 9 11 6689-6008).");
  };

  const executeToggleAutoReply = async (nextValue: boolean) => {
    setShowConfirmLiveModal(false);
    setTogglingAutoReply(true);
    setError(null);
    try {
      const res = await fetch("/api/email/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auto_reply_enabled: nextValue }),
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        error?: string;
        settings?: { auto_reply_enabled?: boolean };
      }>(res, "No pudimos actualizar el modo de auto-respuesta.");
      if (!data?.ok) {
        throw new Error(
          sanitizeOperatorError(data?.error, "No pudimos actualizar el modo de auto-respuesta.")
        );
      }
      const saved = Boolean(data.settings?.auto_reply_enabled);
      setAutoReplyEnabled(saved);
      showToast(
        saved
          ? "Modo EN VIVO activado: Respuestas automáticas de Caralita encendidas."
          : "MODO PRUEBA (solo lectura) activado: Caralita solo clasifica sin responder automáticamente."
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error actualizando configuración.");
    } finally {
      setTogglingAutoReply(false);
    }
  };

  const handleUpdateMaxReplies = async (nextMax: number) => {
    setUpdatingMaxReplies(true);
    setError(null);
    try {
      const res = await fetch("/api/email/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ max_auto_replies_per_day: nextMax }),
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        error?: string;
        settings?: { max_auto_replies_per_day?: number };
      }>(res, "No pudimos actualizar el tope diario.");
      if (!data?.ok) {
        throw new Error(sanitizeOperatorError(data?.error, "No pudimos actualizar el tope diario."));
      }
      const saved = Number(data.settings?.max_auto_replies_per_day ?? nextMax);
      setMaxAutoRepliesPerDay(saved);
      showToast(`Tope diario de respuestas automáticas actualizado a ${saved} por día.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error actualizando el tope diario.");
    } finally {
      setUpdatingMaxReplies(false);
    }
  };

  const handleToggleAutoReply = () => {
    const nextValue = !autoReplyEnabled;
    if (nextValue) {
      setShowConfirmLiveModal(true);
      return;
    }
    void executeToggleAutoReply(false);
  };

  const handleUpdatePayment = async (
    id: number,
    patch: {
      status?: PaymentRecord["status"];
      notes?: string;
      extendCommitment48h?: boolean;
    },
    successMsg: string
  ) => {
    setUpdatingPaymentId(id);
    setError(null);
    try {
      const res = await fetch(`/api/email/payments/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await parseSafeJsonResponse<{ ok?: boolean; error?: string }>(
        res,
        "No pudimos actualizar el pago."
      );
      if (!data?.ok) {
        throw new Error(sanitizeOperatorError(data?.error, "No pudimos actualizar el pago."));
      }
      showToast(successMsg);
      await loadPayments();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error actualizando registro.");
    } finally {
      setUpdatingPaymentId(null);
    }
  };

  const handleCopyAdminAlert = (p: PaymentRecord) => {
    const text = `Hola Carale Admin (+54 9 11 6689-6008), ingresó comprobante de pago #${p.id}:\n• Remitente: ${p.from_email}\n• Asunto: ${p.subject}\n• Monto estimado: ${p.amount_hint || "A verificar en adjunto"}\n• Adjuntos: ${p.attachment_names.join(", ") || "Ver hilo"}\n• Compromiso 48hs vence: ${new Date(p.commitment_due_at).toLocaleString("es-AR")}\n• Link Gmail: ${p.gmail_thread_url}`;
    navigator.clipboard?.writeText(text);
    showToast("Resumen copiado al portapapeles para enviar a Carale Admin (+54 9 11 6689-6008).");
  };

  const handleExportCsv = () => {
    const params = new URLSearchParams({
      format: "csv",
      status: paymentStatusFilter,
      q: paymentSearch,
      days: String(paymentDays),
    });
    window.open(`/api/email/payments/export?${params.toString()}`, "_blank");
  };

  const handleStartCompose = () => {
    setActiveTab("inbox");
    setMode("compose");
    setTo("");
    setSubject("");
    setBody("");
  };

  const handleStartReply = (email: EmailItem) => {
    setSelectedEmail(email);
    setActiveTab("inbox");
    setMode("compose");
    setTo(email.fromEmail || email.from);
    setSubject(email.subject.toLowerCase().startsWith("re:") ? email.subject : `Re: ${email.subject}`);
    setBody("");
  };

  const handleDraftWithCaralita = async () => {
    if (!selectedEmail) return;
    setDrafting(true);
    setError(null);
    try {
      const res = await fetch("/api/email/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          from: selectedEmail.from,
          subject: selectedEmail.subject,
          body: selectedEmail.text || selectedEmail.snippet,
        }),
      });
      const data = await parseSafeJsonResponse<{
        ok?: boolean;
        error?: string;
        draft?: { subject: string; body: string };
      }>(res, "No pudimos generar el borrador con Caralita IA.");
      if (!data?.ok || !data.draft) {
        throw new Error(
          sanitizeOperatorError(data?.error, "No pudimos generar el borrador con Caralita IA.")
        );
      }
      setMode("compose");
      setTo(selectedEmail.fromEmail || selectedEmail.from);
      setSubject(data.draft.subject);
      setBody(data.draft.body);
      showToast("Borrador generado por Caralita IA listo para revisar y enviar.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error generando borrador.");
    } finally {
      setDrafting(false);
    }
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!to.trim() || !subject.trim() || !body.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/email/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: to.trim(),
          subject: subject.trim(),
          text: body.trim(),
          inReplyTo: selectedEmail?.messageId || undefined,
          references: selectedEmail?.messageId || undefined,
        }),
      });
      const data = await parseSafeJsonResponse<{ ok?: boolean; error?: string }>(
        res,
        "Error al enviar el correo."
      );
      if (!data?.ok) {
        throw new Error(sanitizeOperatorError(data?.error, "Error al enviar el correo."));
      }
      showToast(`Correo enviado correctamente a ${to.trim()}`);
      setMode("read");
      setBody("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error enviando correo.");
    } finally {
      setSending(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-2 sm:p-5">
      <div className="relative w-full max-w-7xl h-[90vh] rounded-2xl border border-sky-500/30 bg-slate-950 text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800 bg-slate-900/90">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-400">
              <Mail className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2 flex-wrap">
                Correo Oficial & Pagos Recibidos — Caralita / Nora
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                  {accountEmail}
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Conexión de correo activa · INBOX (últimos 3 días): {totalCount} mensajes ({unseenCount} sin leer) · Auto-respuestas hoy:{" "}
                <strong className="text-sky-300">
                  {autoRepliesToday} / {maxAutoRepliesPerDay}
                </strong>
                {lastSyncAt && (
                  <>
                    {" "}
                    · Último sync:{" "}
                    <strong className="text-emerald-300">
                      {new Date(lastSyncAt).toLocaleString("es-AR")}
                    </strong>
                  </>
                )}
              </p>
              <p className="text-[11px] text-sky-300/90 mt-0.5 font-medium">
                Solo correos no leídos desde{" "}
                <strong>
                  {new Date(
                    syncWindowFrom || renderNow - 3 * 24 * 60 * 60 * 1000
                  ).toLocaleDateString("es-AR", {
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                  })}
                </strong>{" "}
                (últimos 3 días) · No interviene historial anterior
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Badge de estado de lanzamiento en vivo */}
            {(() => {
              const isPausedAfterHours = autoReplyEnabled && businessHoursOnly && !withinBusinessHours;
              const startLabel = `${String(businessHourStart).padStart(2, "0")}:00`;
              const endLabel = `${String(businessHourEnd).padStart(2, "0")}:00`;
              return (
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-extrabold uppercase tracking-wide ${
                    !autoReplyEnabled
                      ? "bg-amber-500/15 border-amber-400/50 text-amber-200"
                      : isPausedAfterHours
                      ? "bg-sky-500/15 border-sky-400/50 text-sky-200"
                      : "bg-emerald-500/20 border-emerald-400/60 text-emerald-200"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      !autoReplyEnabled
                        ? "bg-amber-400"
                        : isPausedAfterHours
                        ? "bg-sky-400"
                        : "bg-emerald-400 animate-pulse"
                    }`}
                  />
                  {!autoReplyEnabled
                    ? "MODO PRUEBA (solo lectura)"
                    : isPausedAfterHours
                    ? `PAUSADO · Fuera de horario (próximo inicio ${startLabel} hs)`
                    : `EN VIVO (${startLabel} a ${endLabel} hs)`}
                </span>
              );
            })()}

            <button
              type="button"
              onClick={handleToggleAutoReply}
              disabled={togglingAutoReply}
              aria-pressed={autoReplyEnabled}
              title="Cuando está desactivado, Caralita solo clasifica y propone acciones sin responder automáticamente."
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                autoReplyEnabled
                  ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-100 hover:bg-emerald-500/30 shadow-sm shadow-emerald-500/15"
                  : "bg-slate-800/90 border-slate-600 text-slate-100 hover:bg-slate-700 hover:border-slate-500"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  autoReplyEnabled ? "bg-emerald-400" : "bg-slate-400"
                }`}
              />
              {autoReplyEnabled ? "Respuestas automáticas: ON" : "Respuestas automáticas: OFF"}
            </button>

            <button
              type="button"
              onClick={handleToggleMoveInGmail}
              disabled={togglingMoveGmail}
              aria-pressed={moveInGmailEnabled}
              title="Cuando está desactivado, Caralita solo clasifica los correos automáticamente sin mover ni etiquetar mensajes en Gmail."
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                moveInGmailEnabled
                  ? "bg-sky-500/20 border-sky-400/60 text-sky-100 hover:bg-sky-500/30 shadow-sm shadow-sky-500/15"
                  : "bg-slate-800/90 border-slate-600 text-slate-200 hover:bg-slate-700 hover:border-slate-500"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  moveInGmailEnabled ? "bg-sky-400" : "bg-slate-400"
                }`}
              />
              {moveInGmailEnabled
                ? "Ordenar en carpetas de Gmail: ON"
                : "Ordenar en carpetas de Gmail: OFF"}
            </button>

            <button
              type="button"
              onClick={handleToggleNotifyPerInteraction}
              disabled={togglingNotify}
              aria-pressed={notifyPerInteraction}
              title="Alterna entre aviso consolidado por corrida (OFF) o por cada interacción (ON) hacia +54 9 11 6689-6008."
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                notifyPerInteraction
                  ? "bg-violet-500/20 border-violet-400/60 text-violet-100 hover:bg-violet-500/30 shadow-sm shadow-violet-500/15"
                  : "bg-slate-800/90 border-slate-600 text-slate-200 hover:bg-slate-700 hover:border-slate-500"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  notifyPerInteraction ? "bg-violet-400" : "bg-slate-400"
                }`}
              />
              {notifyPerInteraction ? "Aviso Admin: Por interacción" : "Aviso Admin: Consolidado"}
            </button>

            <button
              type="button"
              onClick={handleManualSync}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
              {syncing ? "Sincronizando..." : "Sincronizar"}
            </button>

            <button
              type="button"
              onClick={handleStartCompose}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition"
            >
              <PenSquare className="w-3.5 h-3.5" />
              Nuevo correo
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              aria-label="Cerrar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Banner de estado de lanzamiento en vivo */}
        {(() => {
          const isPausedAfterHours = autoReplyEnabled && businessHoursOnly && !withinBusinessHours;
          const startLabel = `${String(businessHourStart).padStart(2, "0")}:00`;
          const endLabel = `${String(businessHourEnd).padStart(2, "0")}:00`;
          return (
            <div
              className={`px-5 py-2 border-b flex items-center justify-between gap-3 flex-wrap text-xs ${
                !autoReplyEnabled
                  ? "bg-amber-950/50 border-amber-500/35 text-amber-100"
                  : isPausedAfterHours
                  ? "bg-sky-950/50 border-sky-500/35 text-sky-100"
                  : "bg-emerald-950/60 border-emerald-500/35 text-emerald-100"
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider border ${
                    !autoReplyEnabled
                      ? "bg-amber-500/25 border-amber-400/60 text-amber-200"
                      : isPausedAfterHours
                      ? "bg-sky-500/25 border-sky-400/60 text-sky-200"
                      : "bg-emerald-500/25 border-emerald-400/60 text-emerald-200"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      !autoReplyEnabled
                        ? "bg-amber-400"
                        : isPausedAfterHours
                        ? "bg-sky-400"
                        : "bg-emerald-400 animate-pulse"
                    }`}
                  />
                  {!autoReplyEnabled
                    ? "MODO PRUEBA (solo lectura)"
                    : isPausedAfterHours
                    ? `PAUSADO · Fuera de horario (próximo inicio ${startLabel} hs)`
                    : `EN VIVO (${startLabel} a ${endLabel} hs)`}
                </span>
                <span className="text-slate-200">
                  {!autoReplyEnabled
                    ? "Caralita clasifica los correos automáticamente sin responder ni mover mensajes en Gmail."
                    : isPausedAfterHours
                    ? "Los correos recibidos fuera de horario se guardan como Pendiente Administración sin enviar respuestas automáticas."
                    : "Caralita responde automáticamente sin comprobante y urgencias dentro del horario laboral."}
                </span>
              </div>
              <span className="inline-flex items-center gap-2 text-[11px] text-slate-300">
                <label htmlFor="noc-max-auto-replies" className="text-slate-300 font-medium">
                  Tope diario:
                </label>
                <select
                  id="noc-max-auto-replies"
                  value={maxAutoRepliesPerDay}
                  disabled={updatingMaxReplies}
                  onChange={(e) => void handleUpdateMaxReplies(Number(e.target.value))}
                  className="px-2 py-0.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-bold text-white focus:outline-none focus:border-sky-400 cursor-pointer disabled:opacity-50"
                >
                  {[10, 25, 50, 75, 100].map((v) => (
                    <option key={v} value={v}>
                      {v}/día
                    </option>
                  ))}
                </select>
                <span>
                  · Carpetas Gmail: <strong>{moveInGmailEnabled ? "ON" : "OFF"}</strong>
                </span>
              </span>
            </div>
          );
        })()}

        {/* Control de registro opcional en WhatsApp de Administración */}
        {(() => {
          const failedAdminWaCount = triageItems.filter(
            (t) => t.admin_wa_status === "failed" || t.admin_wa_status === "pending"
          ).length;
          return (
            <div className="px-5 py-2 border-b border-slate-800 bg-slate-900/80 flex items-center justify-between gap-3 flex-wrap text-xs">
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={handleToggleAdminWaMirror}
                  disabled={updatingAdminWaMirror}
                  aria-pressed={adminWaMirrorEnabled}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
                    adminWaMirrorEnabled
                      ? "bg-emerald-500/20 border-emerald-400/60 text-emerald-100 hover:bg-emerald-500/30"
                      : "bg-slate-800/90 border-slate-700 text-slate-200 hover:bg-slate-700"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      adminWaMirrorEnabled ? "bg-emerald-400" : "bg-slate-400"
                    }`}
                  />
                  <span>
                    Enviar registro de respuestas de correo al WhatsApp de Administración:{" "}
                    {adminWaMirrorEnabled ? "ON" : "OFF"}
                  </span>
                </button>

                <div className="inline-flex items-center gap-2">
                  <label htmlFor="noc-admin-wa-scope" className="text-slate-400 font-medium">
                    Alcance:
                  </label>
                  <select
                    id="noc-admin-wa-scope"
                    value={adminWaMirrorScope}
                    disabled={updatingAdminWaMirror}
                    onChange={(e) =>
                      void handleChangeAdminWaMirrorScope(
                        e.target.value === "all_replied" ? "all_replied" : "important_only"
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-xs font-semibold text-white focus:outline-none focus:border-sky-400 cursor-pointer disabled:opacity-50"
                  >
                    <option value="important_only">
                      Solo urgentes, sin comprobante o derivados
                    </option>
                    <option value="all_replied">Todos los respondidos</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span>Destino: +54 9 11 6689-6008</span>
                {failedAdminWaCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("triage")}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-200 font-bold hover:bg-amber-500/30 transition cursor-pointer"
                  >
                    <AlertTriangle className="w-3 h-3" />
                    {failedAdminWaCount}{" "}
                    {failedAdminWaCount === 1
                      ? "aviso WhatsApp pendiente/fallido"
                      : "avisos WhatsApp pendientes/fallidos"}
                  </button>
                )}
              </div>
            </div>
          );
        })()}

        {/* Banner de tope diario alcanzado */}
        {autoRepliesToday >= maxAutoRepliesPerDay && (
          <div className="px-5 py-2 border-b border-rose-500/40 bg-rose-950/60 text-rose-100 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0" />
            <span>
              <strong>
                Tope diario alcanzado ({autoRepliesToday}/{maxAutoRepliesPerDay}).
              </strong>{" "}
              Respuestas automáticas pausadas hasta mañana — revisar pendientes en Administración.
            </span>
          </div>
        )}

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Secciones del buzón de correos"
          className="flex items-center gap-2 px-5 py-2.5 border-b border-slate-800 bg-slate-900/70 flex-wrap"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "payments"}
            aria-pressed={activeTab === "payments"}
            onClick={() => setActiveTab("payments")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
              activeTab === "payments"
                ? "bg-sky-500/25 text-white border-sky-400/60 shadow-sm shadow-sky-500/20"
                : "bg-slate-900/60 text-slate-300 border-slate-700/80 hover:text-white hover:bg-slate-800 hover:border-slate-600"
            }`}
          >
            <Receipt className="w-3.5 h-3.5 text-sky-300" />
            <span>Pagos recibidos</span>
            <span className="px-1.5 py-0.5 rounded-md bg-slate-950/70 text-[10px] font-extrabold text-sky-200">
              {payments.length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "bounces"}
            aria-pressed={activeTab === "bounces"}
            onClick={() => setActiveTab("bounces")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
              activeTab === "bounces"
                ? "bg-rose-500/25 text-white border-rose-400/60 shadow-sm shadow-rose-500/20"
                : "bg-slate-900/60 text-slate-300 border-slate-700/80 hover:text-white hover:bg-slate-800 hover:border-slate-600"
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 text-rose-300" />
            <span>Correos rebotados</span>
            <span className="px-1.5 py-0.5 rounded-md bg-slate-950/70 text-[10px] font-extrabold text-rose-200">
              {triageItems.filter((t) => t.flow_type === "rebote_saldo_deudor").length}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "triage"}
            aria-pressed={activeTab === "triage"}
            onClick={() => setActiveTab("triage")}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition cursor-pointer ${
              activeTab === "triage"
                ? "bg-amber-500/25 text-white border-amber-400/60 shadow-sm shadow-amber-500/20"
                : "bg-slate-900/60 text-slate-300 border-slate-700/80 hover:text-white hover:bg-slate-800 hover:border-slate-600"
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5 text-amber-300" />
            <span>Por revisar (Clasificados)</span>
            <span className="px-1.5 py-0.5 rounded-md bg-slate-950/70 text-[10px] font-extrabold text-amber-200">
              {triageItems.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("inbox")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              activeTab === "inbox"
                ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/40"
                : "text-slate-400 hover:text-white hover:bg-slate-800"
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            Bandeja de entrada ({emails.length})
          </button>
        </div>

        {/* Alerts */}
        {toast && (
          <div className="px-5 py-2 bg-emerald-950/70 border-b border-emerald-500/30 text-emerald-200 text-xs flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{toast}</span>
          </div>
        )}
        {error && (
          <div className="px-5 py-2 bg-rose-950/70 border-b border-rose-500/30 text-rose-200 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {/* TAB 1: PAGOS RECIBIDOS */}
        {activeTab === "payments" && (
          <div className="flex-1 flex flex-col overflow-hidden p-4 sm:p-5 gap-4">
            {/* KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3">
                <div className="text-[11px] font-semibold text-amber-300">Pendientes de compromiso</div>
                <div className="text-2xl font-black text-white mt-0.5 flex items-baseline gap-2">
                  {kpis.pendiente_compromiso}
                  {kpis.vencen_menos_12h > 0 && (
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-500/25 text-rose-200 border border-rose-400/40">
                      {kpis.vencen_menos_12h} vence &lt;12h
                    </span>
                  )}
                </div>
              </div>
              <div className="rounded-xl border border-sky-500/30 bg-sky-950/20 p-3">
                <div className="text-[11px] font-semibold text-sky-300">En revisión ISPCube</div>
                <div className="text-2xl font-black text-white mt-0.5">{kpis.en_revision_ispcube}</div>
              </div>
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3">
                <div className="text-[11px] font-semibold text-emerald-300">Conciliados hoy</div>
                <div className="text-2xl font-black text-white mt-0.5">{kpis.conciliados_hoy}</div>
              </div>
              <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-3">
                <div className="text-[11px] font-semibold text-rose-300">Observados / Duplicados</div>
                <div className="text-2xl font-black text-white mt-0.5">{kpis.duplicados}</div>
              </div>
            </div>

            {/* Filtros + Exportar CSV */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={paymentSearch}
                    onChange={(e) => setPaymentSearch(e.target.value)}
                    placeholder="Buscar remitente, asunto o nota..."
                    className="pl-8 pr-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white focus:outline-none focus:border-sky-400 w-60"
                  />
                </div>
                <select
                  value={paymentStatusFilter}
                  onChange={(e) => setPaymentStatusFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                >
                  <option value="all">Todos los estados</option>
                  <option value="pendiente_compromiso">Pendiente compromiso</option>
                  <option value="en_revision_ispcube">En revisión ISPCube</option>
                  <option value="conciliado">Conciliado</option>
                  <option value="observado_duplicado">Observado / Duplicado</option>
                </select>
                <select
                  value={paymentDays}
                  onChange={(e) => setPaymentDays(Number(e.target.value))}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                >
                  <option value={7}>Últimos 7 días</option>
                  <option value={14}>Últimos 14 días</option>
                  <option value={30}>Últimos 30 días</option>
                </select>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleCopyConsolidatedAdminSummary}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600/90 hover:bg-sky-500 text-white text-xs font-bold transition"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Resumen para WhatsApp Admin (+54 9 11 6689-6008)
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  Exportar CSV
                </button>
              </div>
            </div>

            {/* Tabla de Pagos */}
            <div className="flex-1 overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/40">
              {payments.length === 0 ? (
                <div className="p-10 text-center text-slate-400 text-xs">
                  No hay comprobantes registrados en esta ventana. Presioná <strong>Sincronizar</strong> para ingestar los últimos correos.
                </div>
              ) : (
                <div className="divide-y divide-slate-800">
                  {payments.map((p) => {
                    const dueMs = new Date(p.commitment_due_at).getTime();
                    const urgent =
                      p.status === "pendiente_compromiso" && dueMs - renderNow <= 12 * 3600 * 1000;
                    return (
                      <div key={p.id} className="p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-slate-800/40">
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-black text-white">#{p.id}</span>
                            <span className="text-xs font-bold text-sky-300 truncate">{p.from_email}</span>
                            {p.amount_hint && (
                              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">
                                {p.amount_hint}
                              </span>
                            )}
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                                p.status === "conciliado"
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                                  : p.status === "observado_duplicado"
                                  ? "bg-rose-500/15 text-rose-300 border-rose-400/30"
                                  : p.status === "en_revision_ispcube"
                                  ? "bg-sky-500/15 text-sky-300 border-sky-400/30"
                                  : "bg-amber-500/15 text-amber-200 border-amber-400/30"
                              }`}
                            >
                              {p.status.replace(/_/g, " ")}
                            </span>
                            {urgent && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-600 text-white">
                                Vence &lt;12h
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-200 font-semibold truncate">{p.subject}</div>
                          <div className="text-[11px] text-slate-400 flex flex-wrap gap-3">
                            <span>Recibido: {new Date(p.received_at).toLocaleString("es-AR")}</span>
                            <span>Compromiso 48h: {new Date(p.commitment_due_at).toLocaleString("es-AR")}</span>
                            {p.attachment_names.length > 0 && (
                              <span>Adjuntos: {p.attachment_names.join(", ")}</span>
                            )}
                          </div>
                          {p.notes && <div className="text-[11px] text-slate-400 italic">{p.notes}</div>}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={updatingPaymentId === p.id}
                            onClick={() =>
                              handleUpdatePayment(
                                p.id,
                                { status: "en_revision_ispcube", extendCommitment48h: true },
                                `Compromiso 48 hs registrado para #${p.id}.`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-[11px] font-semibold"
                          >
                            <Clock className="w-3 h-3" />
                            Compromiso 48 hs
                          </button>

                          <button
                            type="button"
                            onClick={() => handleCopyAdminAlert(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/30 text-sky-200 text-[11px] font-semibold"
                          >
                            <Copy className="w-3 h-3" />
                            Copiar aviso Admin
                          </button>

                          <button
                            type="button"
                            disabled={updatingPaymentId === p.id}
                            onClick={() =>
                              handleUpdatePayment(
                                p.id,
                                { status: "conciliado" },
                                `Pago #${p.id} marcado como conciliado.`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/30 text-emerald-200 text-[11px] font-semibold"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Conciliado
                          </button>

                          <button
                            type="button"
                            disabled={updatingPaymentId === p.id}
                            onClick={() =>
                              handleUpdatePayment(
                                p.id,
                                { status: "observado_duplicado" },
                                `Pago #${p.id} marcado como observado/duplicado.`
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/30 text-rose-200 text-[11px] font-semibold"
                          >
                            <Ban className="w-3 h-3" />
                            Duplicado
                          </button>

                          {p.gmail_thread_url && (
                            <a
                              href={p.gmail_thread_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Abrir hilo en Gmail para archivar manualmente"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold"
                            >
                              <Archive className="w-3 h-3" />
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 1B: NO ENTREGADOS (REBOTES) */}
        {activeTab === "bounces" && (
          <div className="flex-1 overflow-y-auto p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-400">
                Buzón <strong>No entregados</strong> (etiqueta <code className="text-rose-300">CARALE/No-Entregados</code>): correos rebotados por Mailer-Daemon con destinatario afectado y motivo detectado.
              </div>
              <button
                type="button"
                onClick={handleCopyConsolidatedAdminSummary}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600/90 hover:bg-sky-500 text-white text-xs font-bold transition"
              >
                <Copy className="w-3.5 h-3.5" />
                Resumen para WhatsApp Admin (+54 9 11 6689-6008)
              </button>
            </div>
            {triageItems.filter((t) => t.flow_type === "rebote_saldo_deudor").length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-xs border border-slate-800 rounded-xl">
                No se detectaron rebotes en los últimos 7 días. Presioná <strong>Sincronizar</strong> para actualizar.
              </div>
            ) : (
              triageItems
                .filter((t) => t.flow_type === "rebote_saldo_deudor")
                .map((b) => (
                  <div
                    key={b.id}
                    className="p-4 rounded-xl border border-rose-500/25 bg-rose-950/15 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-200 border border-rose-400/40">
                          {b.bounce_reason ? b.bounce_reason.replace(/_/g, " ") : "rebote"}
                        </span>
                        <span className="text-xs font-bold text-white">
                          Destinatario afectado: {b.bounced_recipient || "No detectado en cuerpo"}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {new Date(b.received_at).toLocaleString("es-AR")}
                      </span>
                    </div>
                    <div className="text-xs text-slate-200 font-semibold">Asunto: {b.subject}</div>
                    <div className="text-xs text-sky-300 font-medium">
                      Acción sugerida: {b.proposed_action}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Estado: <strong className="text-amber-300 uppercase">{b.status}</strong> · Etiqueta:{" "}
                      <code className="text-slate-300">{b.gmail_label || "CARALE/No-Entregados"}</code>
                    </div>
                    <div className="pt-1.5 flex items-center gap-2 flex-wrap">
                      {b.admin_wa_status === "sent" ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold">
                          <CheckCircle2 className="w-3 h-3" />
                          Enviado a WhatsApp Admin
                        </span>
                      ) : b.admin_wa_status === "failed" ? (
                        <span
                          title={
                            b.admin_wa_error ||
                            "No se pudo enviar el aviso por WhatsApp (revisar sesión)."
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[11px] font-semibold"
                        >
                          <AlertTriangle className="w-3 h-3" />
                          Fallido
                          {b.admin_wa_error ? ` · ${b.admin_wa_error}` : ""}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700 text-slate-300 text-[11px] font-semibold">
                          <Clock className="w-3 h-3" />
                          Pendiente
                        </span>
                      )}

                      {b.admin_wa_status !== "sent" && (
                        <button
                          type="button"
                          disabled={sendingAdminWaId === b.id}
                          onClick={() => void handleSendTriageToAdminWhatsApp(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[11px] font-semibold transition cursor-pointer disabled:opacity-50"
                        >
                          {sendingAdminWaId === b.id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Send className="w-3 h-3" />
                          )}
                          {sendingAdminWaId === b.id
                            ? "Enviando..."
                            : b.admin_wa_status === "failed"
                            ? "Reintentar envío"
                            : "Enviar ahora"}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleCopyTriageInteractionForAdmin(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-semibold transition cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                        Copiar
                      </button>
                    </div>
                  </div>
                ))
            )}
          </div>
        )}

        {/* TAB 2: TRIAJE CARALITA (3 FLUJOS) */}
        {activeTab === "triage" && (() => {
          const countComprobantes = triageItems.filter((t) => t.flow_type === "comprobante_pago").length;
          const countRebotes = triageItems.filter((t) => t.flow_type === "rebote_saldo_deudor").length;
          const countSinComprobante = triageItems.filter((t) => t.flow_type === "respuesta_sin_comprobante").length;
          const countOtros = triageItems.filter((t) => t.flow_type === "otro").length;
          const normalizedQuery = triageSearch.trim().toLowerCase();
          const filteredTriage = triageItems.filter((t) => {
            if (triageCategoryFilter !== "all" && t.flow_type !== triageCategoryFilter) return false;
            if (!normalizedQuery) return true;
            return (
              t.from_email.toLowerCase().includes(normalizedQuery) ||
              t.subject.toLowerCase().includes(normalizedQuery) ||
              t.proposed_action.toLowerCase().includes(normalizedQuery)
            );
          });

          return (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-sm font-bold text-white">Por revisar (Clasificados)</h3>
                <p className="text-xs text-slate-400">
                  Correos clasificados automáticamente pendientes de control
                </p>
              </div>
            </div>

            {/* Contadores rápidos por categoría */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <button
                type="button"
                aria-pressed={triageCategoryFilter === "all"}
                onClick={() => setTriageCategoryFilter("all")}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  triageCategoryFilter === "all"
                    ? "bg-sky-500/20 border-sky-400/60 shadow-sm shadow-sky-500/15"
                    : "bg-slate-900/60 border-slate-800 hover:border-slate-600"
                }`}
              >
                <div className="text-[10px] uppercase tracking-wider text-slate-300 font-bold">Total</div>
                <div className="text-xl font-extrabold text-white mt-0.5">{triageItems.length}</div>
              </button>
              <button
                type="button"
                aria-pressed={triageCategoryFilter === "comprobante_pago"}
                onClick={() => setTriageCategoryFilter("comprobante_pago")}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  triageCategoryFilter === "comprobante_pago"
                    ? "bg-emerald-500/20 border-emerald-400/60 shadow-sm shadow-emerald-500/15"
                    : "bg-slate-900/60 border-slate-800 hover:border-slate-600"
                }`}
              >
                <div className="text-[10px] uppercase tracking-wider text-emerald-300 font-bold">Comprobantes de pago</div>
                <div className="text-xl font-extrabold text-emerald-200 mt-0.5">{countComprobantes}</div>
              </button>
              <button
                type="button"
                aria-pressed={triageCategoryFilter === "rebote_saldo_deudor"}
                onClick={() => setTriageCategoryFilter("rebote_saldo_deudor")}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  triageCategoryFilter === "rebote_saldo_deudor"
                    ? "bg-rose-500/20 border-rose-400/60 shadow-sm shadow-rose-500/15"
                    : "bg-slate-900/60 border-slate-800 hover:border-slate-600"
                }`}
              >
                <div className="text-[10px] uppercase tracking-wider text-rose-300 font-bold">Correos rebotados</div>
                <div className="text-xl font-extrabold text-rose-200 mt-0.5">{countRebotes}</div>
              </button>
              <button
                type="button"
                aria-pressed={triageCategoryFilter === "respuesta_sin_comprobante"}
                onClick={() => setTriageCategoryFilter("respuesta_sin_comprobante")}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  triageCategoryFilter === "respuesta_sin_comprobante"
                    ? "bg-amber-500/20 border-amber-400/60 shadow-sm shadow-amber-500/15"
                    : "bg-slate-900/60 border-slate-800 hover:border-slate-600"
                }`}
              >
                <div className="text-[10px] uppercase tracking-wider text-amber-300 font-bold">Sin comprobante</div>
                <div className="text-xl font-extrabold text-amber-200 mt-0.5">{countSinComprobante}</div>
              </button>
              <button
                type="button"
                aria-pressed={triageCategoryFilter === "otro"}
                onClick={() => setTriageCategoryFilter("otro")}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  triageCategoryFilter === "otro"
                    ? "bg-slate-700/50 border-slate-400/60 shadow-sm"
                    : "bg-slate-900/60 border-slate-800 hover:border-slate-600"
                }`}
              >
                <div className="text-[10px] uppercase tracking-wider text-slate-300 font-bold">Consultas / Otros</div>
                <div className="text-xl font-extrabold text-slate-200 mt-0.5">{countOtros}</div>
              </button>
            </div>

            {/* Buscador */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={triageSearch}
                onChange={(e) => setTriageSearch(e.target.value)}
                placeholder="Buscar por remitente, asunto o acción propuesta..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500/60"
              />
            </div>

            {filteredTriage.length === 0 ? (
              <div className="p-8 text-center text-slate-500 text-xs border border-slate-800 rounded-xl">
                {triageItems.length === 0 ? (
                  <>Todavía no hay correos clasificados. Presioná <strong>Sincronizar</strong>.</>
                ) : (
                  <>No hay correos que coincidan con el filtro seleccionado.</>
                )}
              </div>
            ) : (
              filteredTriage.map((t) => (
                <div key={t.id} className="p-4 rounded-xl border border-slate-800 bg-slate-900/50 space-y-1.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                          t.flow_type === "rebote_saldo_deudor"
                            ? "bg-rose-500/15 text-rose-300 border-rose-400/30"
                            : t.flow_type === "respuesta_sin_comprobante"
                            ? "bg-amber-500/15 text-amber-200 border-amber-400/30"
                            : t.flow_type === "comprobante_pago"
                            ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                            : "bg-slate-700/40 text-slate-300 border-slate-600"
                        }`}
                      >
                        {FLOW_LABELS[t.flow_type]}
                      </span>
                      <span className="text-xs font-bold text-white">{t.subject}</span>
                    </div>
                    <span className="text-[11px] text-slate-500">
                      {new Date(t.received_at).toLocaleString("es-AR")}
                    </span>
                  </div>
                  <div className="text-xs text-slate-300">De: {t.from_email}</div>
                  <div className="text-xs text-sky-300 font-medium">Propuesta: {t.proposed_action}</div>
                  <div className="pt-1 flex items-center gap-2 flex-wrap">
                    {t.admin_wa_status === "sent" ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[11px] font-semibold">
                        <CheckCircle2 className="w-3 h-3" />
                        Enviado a WhatsApp Admin
                      </span>
                    ) : t.admin_wa_status === "failed" ? (
                      <span
                        title={
                          t.admin_wa_error ||
                          "No se pudo enviar el aviso por WhatsApp (pendiente de revisión)."
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[11px] font-semibold"
                      >
                        <AlertTriangle className="w-3 h-3" />
                        Fallido
                        {t.admin_wa_error ? ` · ${t.admin_wa_error}` : ""}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/80 border border-slate-700 text-slate-300 text-[11px] font-semibold">
                        <Clock className="w-3 h-3" />
                        Pendiente
                      </span>
                    )}

                    {t.admin_wa_status !== "sent" && (
                      <button
                        type="button"
                        disabled={sendingAdminWaId === t.id}
                        onClick={() => void handleSendTriageToAdminWhatsApp(t)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600/90 hover:bg-emerald-500 text-white text-[11px] font-semibold transition cursor-pointer disabled:opacity-50"
                      >
                        {sendingAdminWaId === t.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Send className="w-3 h-3" />
                        )}
                        {sendingAdminWaId === t.id
                          ? "Enviando..."
                          : t.admin_wa_status === "failed"
                          ? "Reintentar envío"
                          : "Enviar ahora"}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopyTriageInteractionForAdmin(t)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-semibold transition cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      Copiar
                    </button>
                  </div>
                  {t.proposed_reply && (
                    <div className="mt-2 p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300 whitespace-pre-wrap">
                      {t.proposed_reply}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
          );
        })()}

        {/* TAB 3: BANDEJA IMAP */}
        {activeTab === "inbox" && (
          <div className="flex-1 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
            <div className="md:col-span-4 border-r border-slate-800 overflow-y-auto bg-slate-900/40">
              {loading && emails.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
                  <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                  Conectando con {accountEmail}...
                </div>
              ) : emails.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
                  <Inbox className="w-7 h-7 text-slate-600" />
                  No hay correos en la bandeja de entrada.
                </div>
              ) : (
                <div className="divide-y divide-slate-800/80">
                  {emails.map((item) => {
                    const isSelected = selectedEmail?.uid === item.uid && mode === "read";
                    return (
                      <button
                        key={item.uid}
                        type="button"
                        onClick={() => {
                          setSelectedEmail(item);
                          setMode("read");
                        }}
                        className={`w-full text-left p-3.5 transition hover:bg-slate-800/60 ${
                          isSelected ? "bg-sky-950/50 border-l-2 border-l-sky-400" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span
                            className={`text-xs truncate ${
                              item.seen ? "text-slate-300 font-medium" : "text-white font-bold"
                            }`}
                          >
                            {!item.seen && (
                              <span className="inline-block w-2 h-2 rounded-full bg-sky-400 mr-1.5" />
                            )}
                            {item.fromName}
                          </span>
                          <span className="text-[10px] text-slate-500 shrink-0">
                            {new Date(item.date).toLocaleDateString("es-AR", {
                              day: "2-digit",
                              month: "short",
                            })}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-200 truncate mb-1">
                          {item.subject}
                        </div>
                        <p className="text-[11px] text-slate-400 line-clamp-2">
                          {item.snippet || "(Sin vista previa)"}
                        </p>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="md:col-span-8 flex flex-col overflow-hidden bg-slate-950">
              {mode === "compose" ? (
                <form onSubmit={handleSendEmail} className="flex-1 flex flex-col p-5 gap-3 overflow-y-auto">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Send className="w-4 h-4 text-sky-400" />
                      Enviar correo desde {accountEmail}
                    </h3>
                    {selectedEmail && (
                      <button
                        type="button"
                        onClick={() => setMode("read")}
                        className="text-xs text-slate-400 hover:text-white"
                      >
                        Volver al mensaje
                      </button>
                    )}
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">Para</label>
                    <input
                      type="email"
                      required
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                      placeholder="cliente@ejemplo.com"
                      className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-400"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">Asunto</label>
                    <input
                      type="text"
                      required
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Asunto del correo"
                      className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-400"
                    />
                  </div>

                  <div className="flex-1 flex flex-col">
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">Mensaje</label>
                    <textarea
                      required
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      placeholder="Escribí tu respuesta o generá un borrador con Caralita IA..."
                      className="flex-1 min-h-[220px] w-full rounded-xl bg-slate-900 border border-slate-700 p-3 text-sm text-white focus:outline-none focus:border-sky-400 resize-none"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-2">
                    <span className="text-[11px] text-slate-500">
                      Se incluye firma oficial de CARALE Comunicaciones automáticamente.
                    </span>
                    <button
                      type="submit"
                      disabled={sending}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition disabled:opacity-50"
                    >
                      {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      {sending ? "Enviando..." : "Enviar correo"}
                    </button>
                  </div>
                </form>
              ) : selectedEmail ? (
                <div className="flex-1 flex flex-col overflow-hidden">
                  <div className="p-5 border-b border-slate-800 bg-slate-900/40">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-bold text-white mb-1">{selectedEmail.subject}</h3>
                        <div className="text-xs text-slate-300">
                          <span className="text-slate-500">De:</span> {selectedEmail.from}
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1 mt-1">
                          <Clock className="w-3 h-3" />
                          {new Date(selectedEmail.date).toLocaleString("es-AR")}
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleDraftWithCaralita}
                          disabled={drafting}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600/90 hover:bg-indigo-500 text-white text-xs font-semibold transition disabled:opacity-50"
                        >
                          {drafting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          Redactar con Caralita IA
                        </button>
                        <button
                          type="button"
                          onClick={() => handleStartReply(selectedEmail)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition"
                        >
                          <Reply className="w-3.5 h-3.5" />
                          Responder
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-5">
                    <div className="whitespace-pre-wrap text-sm text-slate-200 leading-relaxed font-sans">
                      {selectedEmail.text || selectedEmail.snippet || "(Sin contenido de texto)"}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-500 text-sm gap-2">
                  <Mail className="w-8 h-8 text-slate-700" />
                  Seleccioná un correo para leerlo o redactar una respuesta.
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Modal de confirmación antes de pasar a EN VIVO */}
      {showConfirmLiveModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-live-title"
          className="fixed inset-0 z-[130] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl border border-amber-500/40 bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-300 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 id="confirm-live-title" className="text-sm font-bold text-white">
                  ¿Activar respuestas automáticas (EN VIVO)?
                </h3>
                <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                  Al confirmar, Caralita dejará el <strong>MODO PRUEBA (solo lectura)</strong> y enviará respuestas automáticas desde <strong>{accountEmail}</strong> a los clientes que escriban sin comprobante (hasta el tope diario de {maxAutoRepliesPerDay} correos).
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowConfirmLiveModal(false)}
                className="px-3.5 py-2 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition cursor-pointer"
              >
                Cancelar (seguir en modo prueba)
              </button>
              <button
                type="button"
                onClick={() => void executeToggleAutoReply(true)}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition cursor-pointer"
              >
                Sí, activar EN VIVO
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
