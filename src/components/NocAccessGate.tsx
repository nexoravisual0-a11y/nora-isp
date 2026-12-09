"use client";

import React, { useState } from "react";
import {
  ShieldCheck,
  KeyRound,
  Lock,
  Loader2,
  AlertCircle,
  ArrowRight,
  User,
  Eye,
  EyeOff,
} from "lucide-react";
import { CaraleLogo } from "@/components/ui/CaraleLogo";

export default function NocAccessGate() {
  const [mode, setMode] = useState<"user" | "master_key">("user");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [token, setToken] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canSubmit =
    mode === "user"
      ? username.trim().length > 0 && password.length > 0
      : token.trim().length > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || isSubmitting) return;

    setIsSubmitting(true);
    setError(null);
    try {
      const payload =
        mode === "user"
          ? { username: username.trim(), password }
          : { token: token.trim() };

      const res = await fetch("/api/noc/auth", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "Credenciales inválidas.");
        setIsSubmitting(false);
        return;
      }
      // Recarga completa para que el Server Component layout lea de inmediato la cookie HttpOnly
      window.location.replace("/noc");
    } catch {
      setError("No pudimos validar tus credenciales en este momento. Reintentá nuevamente.");
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#040a17] text-slate-100 flex items-center justify-center p-4 relative overflow-hidden">
      {/* Glow ambiental azul profundo NOC */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-36 left-1/2 -translate-x-1/2 h-[420px] w-[520px] rounded-full bg-sky-500/12 blur-[120px]" />
        <div className="absolute bottom-0 right-1/4 h-[300px] w-[360px] rounded-full bg-blue-600/10 blur-[110px]" />
      </div>

      <div className="relative z-10 w-full max-w-md rounded-3xl border border-sky-500/25 bg-[#071226]/95 p-7 sm:p-8 shadow-2xl shadow-black/70 backdrop-blur-xl">
        <div className="flex items-center justify-between gap-3 pb-6 border-b border-slate-800/90">
          <div className="flex items-center gap-3">
            <div className="rounded-xl overflow-hidden bg-[#001760] border border-sky-400/30 flex items-center justify-center shrink-0">
              <CaraleLogo className="h-10 w-auto object-contain rounded-md" />
            </div>
            <div>
              <h1 className="text-base font-extrabold tracking-wide text-white">CARALE NOC COMMAND</h1>
              <p className="text-[11px] font-medium text-sky-300/90">Consola Operativa ISPCube · Acceso Restringido</p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-400/30 text-amber-300 text-[10px] font-bold uppercase">
            <Lock className="h-3 w-3" />
            Protegido
          </span>
        </div>

        {/* Selector de modo de acceso */}
        <div className="mt-5 grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-800 bg-[#040a17] p-1">
          <button
            type="button"
            onClick={() => {
              setMode("user");
              setError(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition ${
              mode === "user"
                ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/35 shadow-sm"
                : "text-slate-400 hover:text-slate-200 border border-transparent"
            }`}
          >
            <User className="h-3.5 w-3.5" />
            <span>Usuario NOC</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("master_key");
              setError(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold transition ${
              mode === "master_key"
                ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/35 shadow-sm"
                : "text-slate-400 hover:text-slate-200 border border-transparent"
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>PIN / Llave Maestra</span>
          </button>
        </div>

        <div className="mt-5 space-y-1.5">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-cyan-400" />
            <span>
              {mode === "user" ? "Ingreso de Personal Autorizado" : "Ingreso Directivo / PIN Maestro"}
            </span>
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            {mode === "user"
              ? "Ingresá con el usuario y contraseña asignados a tu persona o sector."
              : "Ingresá con tu clave operativa para acceder al NOC y asignar usuarios a cada persona o sector."}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === "user" ? (
            <>
              <div className="space-y-1.5">
                <label htmlFor="noc-username" className="block text-xs font-semibold text-slate-300">
                  Usuario
                </label>
                <div className="relative">
                  <User className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="noc-username"
                    type="text"
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    autoFocus
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="ej. administracion, lucas.noc..."
                    className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-700/90 bg-[#040a17] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="noc-password" className="block text-xs font-semibold text-slate-300">
                  Contraseña
                </label>
                <div className="relative">
                  <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="noc-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Ingresá tu contraseña..."
                    className="w-full pl-10 pr-11 py-3 rounded-xl border border-slate-700/90 bg-[#040a17] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 p-1"
                    tabIndex={-1}
                    aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <label htmlFor="noc-token" className="block text-xs font-semibold text-slate-300">
                Clave / PIN de Dirección
              </label>
              <div className="relative">
                <KeyRound className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="noc-token"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="Ingresá tu PIN o llave operativa..."
                  className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-700/90 bg-[#040a17] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400 transition"
                />
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={!canSubmit || isSubmitting}
            className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20 transition"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Verificando credencial...</span>
              </>
            ) : (
              <>
                <span>Ingresar al Tablero NOC</span>
                <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>

        {mode === "user" && (
          <button
            type="button"
            onClick={() => {
              setMode("master_key");
              setError(null);
            }}
            className="mt-4 w-full text-center text-[11px] font-medium text-sky-300/80 hover:text-cyan-300 transition"
          >
            ¿Primer ingreso de Dirección? Ingresá con tu <span className="underline">PIN / Llave Maestra</span> para asignar usuarios
          </button>
        )}

        <div className="mt-5 pt-4 border-t border-slate-800/80 flex items-center justify-between text-[11px] text-slate-500">
          <span>Sesión cifrada HttpOnly (12 h)</span>
          <span className="font-mono text-slate-400">CARALE · Nora ISP</span>
        </div>
      </div>
    </div>
  );
}
