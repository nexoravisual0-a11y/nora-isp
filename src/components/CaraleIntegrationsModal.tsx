"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  X,
  Share2,
  CreditCard,
  Copy,
  Check,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Save,
  Lock,
  Globe,
  Landmark,
} from "lucide-react";
import {
  type CaraleIntegrationsFullConfig,
  createDefaultIntegrationsConfig,
} from "@/lib/carale-integrations-store";

interface CaraleIntegrationsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

function StatusSwitch({
  enabled,
  disabled,
  onChange,
}: {
  enabled: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onChange(!enabled)}
      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-[11px] font-extrabold border transition disabled:opacity-50 ${
        enabled
          ? "bg-emerald-500/20 text-emerald-200 border-emerald-400/45"
          : "bg-slate-800/90 text-slate-400 border-slate-700"
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${enabled ? "bg-emerald-400" : "bg-slate-500"}`} />
      <span>{enabled ? "Activo" : "Inactivo"}</span>
    </button>
  );
}

function SecretField({
  label,
  value,
  disabled,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  placeholder?: string;
  onChange: (val: string) => void;
}) {
  const isMasked = value.startsWith("••••");
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-[11px] font-semibold text-slate-300">{label}</label>
        {isMasked && !disabled && (
          <button
            type="button"
            onClick={() => onChange("__CLEAR__")}
            className="text-[10px] text-rose-300 hover:text-rose-200 underline"
          >
            Limpiar secreto
          </button>
        )}
      </div>
      <div className="relative">
        <input
          type={isMasked ? "text" : "password"}
          disabled={disabled}
          value={value === "__CLEAR__" ? "" : value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder || "Secreto protegido en servidor"}
          className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 disabled:opacity-50"
        />
      </div>
      {isMasked && (
        <span className="block text-[10px] text-emerald-300/85">
          Guardado en servidor ({value}). Escribí encima solo si querés reemplazarlo.
        </span>
      )}
    </div>
  );
}

function CopyableWebhookBox({ label, url }: { label: string; url: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="rounded-xl border border-cyan-500/30 bg-[#040a17] p-2.5 flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0">
        <span className="block text-[10px] font-bold uppercase text-cyan-300">{label}</span>
        <code className="block text-[11px] text-slate-200 font-mono truncate">{url}</code>
      </div>
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-200 text-[11px] font-bold shrink-0"
      >
        {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
        <span>{copied ? "Copiado" : "Copiar"}</span>
      </button>
    </div>
  );
}

export default function CaraleIntegrationsModal({
  isOpen,
  onClose,
  onNotify,
}: CaraleIntegrationsModalProps) {
  const [sectionTab, setSectionTab] = useState<"social" | "payments">("social");
  const [config, setConfig] = useState<CaraleIntegrationsFullConfig>(createDefaultIntegrationsConfig);
  const [canEdit, setCanEdit] = useState(true);
  const [webhooks, setWebhooks] = useState({
    metaWhatsapp: "https://www.carale.ar/api/webhooks/whatsapp",
    mercadoPago: "https://www.carale.ar/api/webhooks/mercadopago",
  });
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const loadConfig = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/noc/integrations", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos cargar las integraciones.");
        return;
      }
      if (data.config) setConfig(data.config as CaraleIntegrationsFullConfig);
      if (typeof data.canEdit === "boolean") setCanEdit(data.canEdit);
      if (data.webhookUrls) setWebhooks(data.webhookUrls);
    } catch {
      setError("Error de red al consultar integraciones.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setSuccess(null);
      void loadConfig();
    }
  }, [isOpen, loadConfig]);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || isSaving) return;
    setIsSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const res = await fetch("/api/noc/integrations", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos guardar los cambios.");
        return;
      }
      setConfig(data.config as CaraleIntegrationsFullConfig);
      const msg = "Integraciones, redes y métodos de pago actualizados.";
      setSuccess(msg);
      onNotify?.(msg);
    } catch {
      setError("Error de red al guardar las integraciones.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Integraciones, Redes y Métodos de Pago"
    >
      <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-3xl border border-sky-500/30 bg-[#071226] text-slate-100 shadow-2xl shadow-black/80">
        {/* Cabecera */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-sky-900/70 bg-[#071226]/95 px-5 sm:px-6 py-4 backdrop-blur-xl">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
              <Share2 className="h-5 w-5 text-cyan-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                Integraciones, Redes y Métodos de Pago
              </h2>
              <p className="text-xs text-slate-400">
                Solo los canales y medios de pago marcados como <strong>Activos</strong> y con datos cargados se muestran en carale.ar y en Caralita.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0"
            aria-label="Cerrar panel de integraciones"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 sm:p-6 space-y-5">
          {!canEdit && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center gap-2">
              <Lock className="h-4 w-4 text-amber-400 shrink-0" />
              <span>Vista de solo lectura. Solo usuarios con rol Administrador pueden modificar integraciones y claves.</span>
            </div>
          )}

          {error && (
            <div className="rounded-2xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="rounded-2xl border border-emerald-500/35 bg-emerald-950/35 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>{success}</span>
            </div>
          )}

          {/* Pestañas */}
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-sky-900/70 bg-[#040a17] p-1">
            <button
              type="button"
              onClick={() => setSectionTab("social")}
              className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition ${
                sectionTab === "social"
                  ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/35"
                  : "text-slate-400 hover:text-white border border-transparent"
              }`}
            >
              <Globe className="h-4 w-4" />
              <span>Redes Sociales y APIs (Meta / X)</span>
            </button>
            <button
              type="button"
              onClick={() => setSectionTab("payments")}
              className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition ${
                sectionTab === "payments"
                  ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/35"
                  : "text-slate-400 hover:text-white border border-transparent"
              }`}
            >
              <CreditCard className="h-4 w-4" />
              <span>Métodos de Pago y Cobranzas</span>
            </button>
          </div>

          {isLoading ? (
            <div className="rounded-2xl border border-sky-900/60 bg-[#040a17]/70 p-10 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
              <span>Cargando configuración segura...</span>
            </div>
          ) : sectionTab === "social" ? (
            <div className="space-y-4">
              {/* 1. Meta WhatsApp Cloud API */}
              <div className="rounded-2xl border border-sky-800/70 bg-[#091731]/80 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-extrabold text-white">Meta · WhatsApp Cloud API Oficial</h3>
                    <p className="text-xs text-slate-400">Credenciales Graph API y enlace público opcional.</p>
                  </div>
                  <StatusSwitch
                    enabled={config.social.metaWhatsapp.enabled}
                    disabled={!canEdit}
                    onChange={(enabled) =>
                      setConfig((c) => ({
                        ...c,
                        social: { ...c.social, metaWhatsapp: { ...c.social.metaWhatsapp, enabled } },
                      }))
                    }
                  />
                </div>

                <CopyableWebhookBox label="Webhook URL oficial para Meta Developers" url={webhooks.metaWhatsapp} />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">App ID</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.social.metaWhatsapp.appId}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          social: {
                            ...c.social,
                            metaWhatsapp: { ...c.social.metaWhatsapp, appId: e.target.value },
                          },
                        }))
                      }
                      placeholder="Ej. 104928374619283"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white"
                    />
                  </div>

                  <SecretField
                    label="App Secret"
                    disabled={!canEdit}
                    value={config.social.metaWhatsapp.appSecret}
                    onChange={(appSecret) =>
                      setConfig((c) => ({
                        ...c,
                        social: { ...c.social, metaWhatsapp: { ...c.social.metaWhatsapp, appSecret } },
                      }))
                    }
                  />

                  <SecretField
                    label="Access Token Permanente"
                    disabled={!canEdit}
                    value={config.social.metaWhatsapp.accessToken}
                    onChange={(accessToken) =>
                      setConfig((c) => ({
                        ...c,
                        social: { ...c.social, metaWhatsapp: { ...c.social.metaWhatsapp, accessToken } },
                      }))
                    }
                  />

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">Phone Number ID</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.social.metaWhatsapp.phoneNumberId}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          social: {
                            ...c.social,
                            metaWhatsapp: { ...c.social.metaWhatsapp, phoneNumberId: e.target.value },
                          },
                        }))
                      }
                      placeholder="ID del número en Meta"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white"
                    />
                  </div>

                  <SecretField
                    label="Verify Token (Webhook)"
                    disabled={!canEdit}
                    value={config.social.metaWhatsapp.verifyToken}
                    onChange={(verifyToken) =>
                      setConfig((c) => ({
                        ...c,
                        social: { ...c.social, metaWhatsapp: { ...c.social.metaWhatsapp, verifyToken } },
                      }))
                    }
                  />

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">URL Pública Canal / wa.me</label>
                    <input
                      type="url"
                      disabled={!canEdit}
                      value={config.social.metaWhatsapp.publicUrl}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          social: {
                            ...c.social,
                            metaWhatsapp: { ...c.social.metaWhatsapp, publicUrl: e.target.value },
                          },
                        }))
                      }
                      placeholder="https://wa.me/5491131717941"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Facebook & Instagram */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {(["facebook", "instagram"] as const).map((net) => {
                  const item = config.social[net];
                  const title = net === "facebook" ? "Meta · Facebook Oficial" : "Meta · Instagram Oficial";
                  const urlPlaceholder =
                    net === "facebook" ? "https://facebook.com/caraleinternet" : "https://instagram.com/caraleinternet";
                  return (
                    <div key={net} className="rounded-2xl border border-sky-800/70 bg-[#091731]/80 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-extrabold text-white">{title}</h3>
                        <StatusSwitch
                          enabled={item.enabled}
                          disabled={!canEdit}
                          onChange={(enabled) =>
                            setConfig((c) => ({
                              ...c,
                              social: { ...c.social, [net]: { ...c.social[net], enabled } },
                            }))
                          }
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-semibold text-slate-300">
                          URL pública del perfil (visible en web si está Activo)
                        </label>
                        <input
                          type="url"
                          disabled={!canEdit}
                          value={item.publicUrl}
                          onChange={(e) =>
                            setConfig((c) => ({
                              ...c,
                              social: { ...c.social, [net]: { ...c.social[net], publicUrl: e.target.value } },
                            }))
                          }
                          placeholder={urlPlaceholder}
                          className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <div className="space-y-1">
                          <label className="block text-[11px] font-semibold text-slate-300">App ID</label>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={item.appId}
                            onChange={(e) =>
                              setConfig((c) => ({
                                ...c,
                                social: { ...c.social, [net]: { ...c.social[net], appId: e.target.value } },
                              }))
                            }
                            className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[11px] font-semibold text-slate-300">Page / Account ID</label>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={item.pageId}
                            onChange={(e) =>
                              setConfig((c) => ({
                                ...c,
                                social: { ...c.social, [net]: { ...c.social[net], pageId: e.target.value } },
                              }))
                            }
                            className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white"
                          />
                        </div>
                        <SecretField
                          label="App Secret"
                          disabled={!canEdit}
                          value={item.appSecret}
                          onChange={(appSecret) =>
                            setConfig((c) => ({
                              ...c,
                              social: { ...c.social, [net]: { ...c.social[net], appSecret } },
                            }))
                          }
                        />
                        <SecretField
                          label="Access Token"
                          disabled={!canEdit}
                          value={item.accessToken}
                          onChange={(accessToken) =>
                            setConfig((c) => ({
                              ...c,
                              social: { ...c.social, [net]: { ...c.social[net], accessToken } },
                            }))
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* 3. X (Twitter) + Canal Adicional */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-2xl border border-sky-800/70 bg-[#091731]/80 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-white">X (Twitter)</h3>
                    <StatusSwitch
                      enabled={config.social.x.enabled}
                      disabled={!canEdit}
                      onChange={(enabled) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, x: { ...c.social.x, enabled } },
                        }))
                      }
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">URL pública de perfil</label>
                    <input
                      type="url"
                      disabled={!canEdit}
                      value={config.social.x.publicUrl}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, x: { ...c.social.x, publicUrl: e.target.value } },
                        }))
                      }
                      placeholder="https://x.com/caraleinternet"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <SecretField
                      label="API Key"
                      disabled={!canEdit}
                      value={config.social.x.apiKey}
                      onChange={(apiKey) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, x: { ...c.social.x, apiKey } },
                        }))
                      }
                    />
                    <SecretField
                      label="API Secret"
                      disabled={!canEdit}
                      value={config.social.x.apiSecret}
                      onChange={(apiSecret) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, x: { ...c.social.x, apiSecret } },
                        }))
                      }
                    />
                    <SecretField
                      label="Bearer Token"
                      disabled={!canEdit}
                      value={config.social.x.bearerToken}
                      onChange={(bearerToken) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, x: { ...c.social.x, bearerToken } },
                        }))
                      }
                    />
                    <SecretField
                      label="Access Token"
                      disabled={!canEdit}
                      value={config.social.x.accessToken}
                      onChange={(accessToken) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, x: { ...c.social.x, accessToken } },
                        }))
                      }
                    />
                  </div>
                </div>

                <div className="rounded-2xl border border-sky-800/70 bg-[#091731]/80 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-white">Canal Adicional (YouTube / TikTok / Telegram)</h3>
                    <StatusSwitch
                      enabled={config.social.customChannel.enabled}
                      disabled={!canEdit}
                      onChange={(enabled) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, customChannel: { ...c.social.customChannel, enabled } },
                        }))
                      }
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-300">Nombre visible</label>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={config.social.customChannel.label}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            social: {
                              ...c.social,
                              customChannel: { ...c.social.customChannel, label: e.target.value },
                            },
                          }))
                        }
                        placeholder="Ej. YouTube / TikTok"
                        className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-slate-300">URL pública</label>
                      <input
                        type="url"
                        disabled={!canEdit}
                        value={config.social.customChannel.publicUrl}
                        onChange={(e) =>
                          setConfig((c) => ({
                            ...c,
                            social: {
                              ...c.social,
                              customChannel: { ...c.social.customChannel, publicUrl: e.target.value },
                            },
                          }))
                        }
                        placeholder="https://..."
                        className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                      />
                    </div>
                    <SecretField
                      label="API Key (opcional)"
                      disabled={!canEdit}
                      value={config.social.customChannel.apiKey}
                      onChange={(apiKey) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, customChannel: { ...c.social.customChannel, apiKey } },
                        }))
                      }
                    />
                    <SecretField
                      label="Access Token (opcional)"
                      disabled={!canEdit}
                      value={config.social.customChannel.accessToken}
                      onChange={(accessToken) =>
                        setConfig((c) => ({
                          ...c,
                          social: { ...c.social, customChannel: { ...c.social.customChannel, accessToken } },
                        }))
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* 1. Transferencia Bancaria */}
              <div className="rounded-2xl border border-emerald-500/30 bg-[#081b28]/85 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Landmark className="h-5 w-5 text-emerald-400" />
                    <div>
                      <h3 className="text-sm font-extrabold text-white">Transferencia Bancaria / CVU</h3>
                      <p className="text-xs text-slate-400">
                        Al activarlo con Alias o CBU/CVU, se muestra en carale.ar y Caralita lo informa en consultas de pago.
                      </p>
                    </div>
                  </div>
                  <StatusSwitch
                    enabled={config.payments.bankTransfer.enabled}
                    disabled={!canEdit}
                    onChange={(enabled) =>
                      setConfig((c) => ({
                        ...c,
                        payments: { ...c.payments, bankTransfer: { ...c.payments.bankTransfer, enabled } },
                      }))
                    }
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">Entidad / Banco</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.payments.bankTransfer.bankName}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            bankTransfer: { ...c.payments.bankTransfer, bankName: e.target.value },
                          },
                        }))
                      }
                      placeholder="Ej. Banco Provincia / Mercado Pago"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">Titular de la cuenta</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.payments.bankTransfer.accountHolder}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            bankTransfer: { ...c.payments.bankTransfer, accountHolder: e.target.value },
                          },
                        }))
                      }
                      placeholder="CARALE Comunicaciones"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">CUIT</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.payments.bankTransfer.cuit}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            bankTransfer: { ...c.payments.bankTransfer, cuit: e.target.value },
                          },
                        }))
                      }
                      placeholder="30-XXXXXXXX-X"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">Alias</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.payments.bankTransfer.alias}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            bankTransfer: { ...c.payments.bankTransfer, alias: e.target.value },
                          },
                        }))
                      }
                      placeholder="Ej. CARALE.INTERNET"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white"
                    />
                  </div>

                  <div className="space-y-1 sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-300">CBU / CVU</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.payments.bankTransfer.cbuCvu}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            bankTransfer: { ...c.payments.bankTransfer, cbuCvu: e.target.value },
                          },
                        }))
                      }
                      placeholder="22 dígitos"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white"
                    />
                  </div>

                  <div className="space-y-1 sm:col-span-3">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Nota para el abonado (ej. envío de comprobante a Carale Admin)
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.payments.bankTransfer.notes}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            bankTransfer: { ...c.payments.bankTransfer, notes: e.target.value },
                          },
                        }))
                      }
                      placeholder="Enviá el comprobante a Carale Admin indicando tu número de cliente y teléfono."
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                    />
                  </div>
                </div>
              </div>

              {/* 2. Pasarela API — Mercado Pago */}
              <div className="rounded-2xl border border-sky-700/60 bg-[#091731]/85 p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <CreditCard className="h-5 w-5 text-sky-400" />
                    <div>
                      <h3 className="text-sm font-extrabold text-white">Pasarela API · Mercado Pago</h3>
                      <p className="text-xs text-slate-400">
                        Credenciales protegidas en servidor y botón/link de cobro online condicional en el portal.
                      </p>
                    </div>
                  </div>
                  <StatusSwitch
                    enabled={config.payments.mercadoPago.enabled}
                    disabled={!canEdit}
                    onChange={(enabled) =>
                      setConfig((c) => ({
                        ...c,
                        payments: { ...c.payments, mercadoPago: { ...c.payments.mercadoPago, enabled } },
                      }))
                    }
                  />
                </div>

                <CopyableWebhookBox label="Webhook URL para notificaciones de pago" url={webhooks.mercadoPago} />

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">Public Key</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.payments.mercadoPago.publicKey}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            mercadoPago: { ...c.payments.mercadoPago, publicKey: e.target.value },
                          },
                        }))
                      }
                      placeholder="APP_USR-..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white"
                    />
                  </div>

                  <SecretField
                    label="Access Token"
                    disabled={!canEdit}
                    value={config.payments.mercadoPago.accessToken}
                    onChange={(accessToken) =>
                      setConfig((c) => ({
                        ...c,
                        payments: { ...c.payments, mercadoPago: { ...c.payments.mercadoPago, accessToken } },
                      }))
                    }
                  />

                  <SecretField
                    label="Webhook Secret"
                    disabled={!canEdit}
                    value={config.payments.mercadoPago.webhookSecret}
                    onChange={(webhookSecret) =>
                      setConfig((c) => ({
                        ...c,
                        payments: { ...c.payments, mercadoPago: { ...c.payments.mercadoPago, webhookSecret } },
                      }))
                    }
                  />

                  <div className="space-y-1 sm:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Link de Pago Oficial / Checkout URL (opcional)
                    </label>
                    <input
                      type="url"
                      disabled={!canEdit}
                      value={config.payments.mercadoPago.paymentLink}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            mercadoPago: { ...c.payments.mercadoPago, paymentLink: e.target.value },
                          },
                        }))
                      }
                      placeholder="https://mpago.la/..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">Texto breve en portal</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={config.payments.mercadoPago.instructions}
                      onChange={(e) =>
                        setConfig((c) => ({
                          ...c,
                          payments: {
                            ...c.payments,
                            mercadoPago: { ...c.payments.mercadoPago, instructions: e.target.value },
                          },
                        }))
                      }
                      placeholder="Pago inmediato con tarjeta o dinero en cuenta"
                      className="w-full px-3 py-2 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Barra inferior Guardar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-sky-900/60">
            <span className="text-[11px] text-slate-400">
              {config.updatedAt
                ? `Última actualización: ${new Date(config.updatedAt).toLocaleString("es-AR")}`
                : "Sin cambios guardados todavía · Los bloques inactivos no se muestran en la web pública"}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold transition"
              >
                Cerrar
              </button>
              {canEdit && (
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50 text-white text-xs font-extrabold shadow-lg shadow-cyan-500/20 transition"
                >
                  {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  <span>Guardar Configuración</span>
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
