"use client";

import React, { useEffect, useState, useCallback } from "react";
import {
  X,
  UserPlus,
  Users,
  ShieldCheck,
  ShieldAlert,
  KeyRound,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Eye,
  EyeOff,
  RefreshCw,
  Power,
  Lock,
  Building2,
} from "lucide-react";

export type NocUserRole = "superadmin" | "admin" | "operador" | "tecnico";

export interface NocUserItem {
  id: number;
  username: string;
  fullName: string;
  role: NocUserRole;
  sector: string;
  active: boolean;
  protected: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NocSessionUserClient {
  id: number | null;
  username: string;
  fullName: string;
  role: NocUserRole;
  sector?: string;
  authType: "user" | "master_key";
}

interface NocUsersModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify?: (message: string) => void;
}

const SECTOR_PRESETS = [
  "Dirección / Gerencia",
  "NOC / Monitoreo",
  "Administración",
  "Atención al Cliente",
  "Cuadrillas / Calle",
  "Soporte Técnico",
  "Ventas / Altas",
];

const ROLE_LABELS: Record<NocUserRole, string> = {
  superadmin: "Super Admin",
  admin: "Administrador",
  operador: "Operador NOC",
  tecnico: "Técnico",
};

const ROLE_STYLES: Record<NocUserRole, string> = {
  superadmin: "bg-fuchsia-500/15 text-fuchsia-200 border-fuchsia-400/40",
  admin: "bg-violet-500/15 text-violet-200 border-violet-400/35",
  operador: "bg-cyan-500/15 text-cyan-200 border-cyan-400/35",
  tecnico: "bg-amber-500/15 text-amber-200 border-amber-400/35",
};

function formatLastLogin(iso: string | null): string {
  if (!iso) return "Sin ingresos aún";
  try {
    return new Date(iso).toLocaleString("es-AR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "Registrado";
  }
}

export default function NocUsersModal({ isOpen, onClose, onNotify }: NocUsersModalProps) {
  const [users, setUsers] = useState<NocUserItem[]>([]);
  const [currentUser, setCurrentUser] = useState<NocSessionUserClient | null>(null);
  const [demoPinEnabled, setDemoPinEnabled] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Formulario de creación
  const [fullName, setFullName] = useState("");
  const [sector, setSector] = useState("NOC / Monitoreo");
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<NocUserRole>("operador");
  const [password, setPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  // Acciones por fila
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const [resettingUserId, setResettingUserId] = useState<number | null>(null);
  const [resetPasswordValue, setResetPasswordValue] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const isSuperAdmin = currentUser?.role === "superadmin";
  const isAdmin = currentUser?.role === "admin" || isSuperAdmin;

  const flashSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setError(null);
    onNotify?.(msg);
    setTimeout(() => {
      setSuccessMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const loadUsers = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/noc/users", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos cargar los usuarios.");
        return;
      }
      setUsers(Array.isArray(data.users) ? data.users : []);
      setCurrentUser(data.currentUser || null);
      setDemoPinEnabled(Boolean(data.demoPinEnabled));
    } catch {
      setError("Error de conexión al consultar los usuarios del NOC.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setResettingUserId(null);
      setConfirmDeleteId(null);
      setSuccessMsg(null);
      void loadUsers();
    }
  }, [isOpen, loadUsers]);

  if (!isOpen) return null;

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || isCreating) return;
    setError(null);
    setSuccessMsg(null);
    setIsCreating(true);

    try {
      const res = await fetch("/api/noc/users", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim(),
          sector: sector.trim() || "Operaciones NOC",
          username: username.trim().toLowerCase(),
          role,
          password,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos crear el usuario.");
        return;
      }

      setUsers((prev) => [...prev, data.user as NocUserItem]);
      setFullName("");
      setUsername("");
      setRole("operador");
      setPassword("");
      flashSuccess(`Acceso @${data.user.username} (${data.user.sector}) creado correctamente.`);
    } catch {
      setError("Error de red al crear el usuario.");
    } finally {
      setIsCreating(false);
    }
  };

  const handleUpdateUser = async (
    userId: number,
    patch: { role?: NocUserRole; sector?: string; active?: boolean; password?: string },
    successLabel: string
  ) => {
    if (!isAdmin) return;
    setBusyUserId(userId);
    setError(null);
    try {
      const res = await fetch("/api/noc/users", {
        method: "PATCH",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: userId, ...patch }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos actualizar el usuario.");
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === userId ? (data.user as NocUserItem) : u)));
      if (patch.password) {
        setResettingUserId(null);
        setResetPasswordValue("");
      }
      flashSuccess(successLabel);
    } catch {
      setError("Error de red al actualizar el usuario.");
    } finally {
      setBusyUserId(null);
    }
  };

  const handleDeleteUser = async (userId: number, targetUsername: string) => {
    if (!isAdmin) return;
    setBusyUserId(userId);
    setError(null);
    try {
      const res = await fetch(`/api/noc/users?id=${encodeURIComponent(String(userId))}`, {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos eliminar el usuario.");
        return;
      }
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      setConfirmDeleteId(null);
      flashSuccess(`Usuario @${targetUsername} eliminado.`);
    } catch {
      setError("Error de red al eliminar el usuario.");
    } finally {
      setBusyUserId(null);
    }
  };

  const generateQuickPassword = () => {
    const words = ["Carale", "Fibra", "Noc", "Red", "Enlace"];
    const word = words[Math.floor(Math.random() * words.length)];
    const digits = String(Math.floor(1000 + Math.random() * 9000));
    setPassword(`${word}${digits}`);
    setShowNewPassword(true);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Gestión de Usuarios y Sectores del NOC"
    >
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl border border-sky-500/30 bg-[#071226] text-slate-100 shadow-2xl shadow-black/80">
        {/* Cabecera */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-sky-900/70 bg-[#071226]/95 px-5 sm:px-6 py-4 backdrop-blur-xl">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center shrink-0">
              <Users className="h-5 w-5 text-cyan-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                Usuarios y Sectores del NOC
              </h2>
              <p className="text-xs text-slate-400">
                Asigná accesos individuales por persona o por sector de CARALE con su contraseña y rol.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadUsers()}
              disabled={isLoading}
              className="p-2 rounded-xl border border-sky-900/70 bg-[#0a1933] hover:bg-sky-900/50 text-slate-300 hover:text-white transition"
              title="Actualizar lista"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin text-cyan-400" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              aria-label="Cerrar panel de usuarios"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Información de sesión actual y PIN temporal */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-2xl border border-sky-900/60 bg-[#040a17]/90 px-4 py-3 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <ShieldCheck className="h-4 w-4 text-cyan-400 shrink-0" />
              <span>
                Conectado como{" "}
                <strong className="text-white">{currentUser?.fullName || "Personal NOC"}</strong>{" "}
                <span className="font-mono text-cyan-300">@{currentUser?.username || "direccion.carale"}</span>
              </span>
            </div>
            {demoPinEnabled && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-400/30 text-amber-200 text-[11px] font-semibold">
                <Lock className="h-3 w-3 shrink-0" />
                PIN 1111 activo para Dirección (luego desactivable)
              </span>
            )}
          </div>

          {/* Alertas */}
          {error && (
            <div className="rounded-2xl border border-rose-500/35 bg-rose-950/40 px-4 py-3 text-xs text-rose-200 flex items-start gap-2.5">
              <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="rounded-2xl border border-emerald-500/35 bg-emerald-950/35 px-4 py-3 text-xs text-emerald-200 flex items-center gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Formulario para asignar nuevo usuario / sector (admin o superadmin) */}
          {isAdmin ? (
            <form
              onSubmit={handleCreateUser}
              className="rounded-2xl border border-sky-800/60 bg-[#091731]/80 p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <UserPlus className="h-4 w-4 text-cyan-400" />
                  <span>Asignar Acceso a Persona o Sector</span>
                </h3>
                <button
                  type="button"
                  onClick={generateQuickPassword}
                  className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200 underline underline-offset-2"
                >
                  Generar clave sugerida
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">Persona o Nombre</label>
                  <input
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ej. Lucas / Adm. Central"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">Sector / Área</label>
                  <input
                    type="text"
                    list="carale-sector-presets"
                    value={sector}
                    onChange={(e) => setSector(e.target.value)}
                    placeholder="Ej. Administración"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                  <datalist id="carale-sector-presets">
                    {SECTOR_PRESETS.map((preset) => (
                      <option key={preset} value={preset} />
                    ))}
                  </datalist>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">Usuario de ingreso</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s+/g, ""))}
                    placeholder="ej. administracion"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">Rol / Permiso</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as NocUserRole)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white focus:outline-none focus:border-cyan-400"
                  >
                    <option value="operador">Operador NOC</option>
                    <option value="admin">Administrador</option>
                    <option value="tecnico">Técnico</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="block text-[11px] font-semibold text-slate-300">Contraseña</label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? "text" : "password"}
                      required
                      minLength={4}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mín. 4 caracteres"
                      className="w-full pl-3 pr-9 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      tabIndex={-1}
                    >
                      {showNewPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-slate-400">
                  Podés crear una cuenta por persona (ej. <code className="text-cyan-300">lucas.noc</code>) o por sector
                  (ej. <code className="text-cyan-300">administracion</code>, <code className="text-cyan-300">cuadrilla1</code>).
                </p>
                <button
                  type="submit"
                  disabled={isCreating || !fullName.trim() || !username.trim() || password.length < 4}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50 text-white text-xs font-extrabold shadow-lg shadow-cyan-500/20 transition"
                >
                  {isCreating ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Creando...</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>Crear Acceso</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          ) : (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-950/25 px-4 py-3 text-xs text-amber-200 flex items-center gap-2.5">
              <Lock className="h-4 w-4 text-amber-400 shrink-0" />
              <span>
                Tu cuenta tiene rol <strong>{currentUser ? ROLE_LABELS[currentUser.role] : "Operador"}</strong>. Solo
                Dirección / Administradores pueden asignar o modificar accesos.
              </span>
            </div>
          )}

          {/* Lista de usuarios registrados */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Accesos Registrados ({users.length})</h3>
            </div>

            {isLoading && users.length === 0 ? (
              <div className="rounded-2xl border border-sky-900/60 bg-[#040a17]/70 p-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
                <span>Cargando usuarios del NOC...</span>
              </div>
            ) : (
              <div className="space-y-2.5">
                {users.map((u) => {
                  const isSelf = currentUser?.id !== null && currentUser?.id === u.id;
                  const isBusy = busyUserId === u.id;
                  const canEditRow = isAdmin && (!u.protected || isSuperAdmin);

                  return (
                    <div
                      key={u.id}
                      className={`rounded-2xl border p-3.5 sm:p-4 transition ${
                        u.protected
                          ? "border-fuchsia-500/35 bg-[#120b24]/70"
                          : u.active
                          ? "border-sky-900/70 bg-[#040a17]/85"
                          : "border-slate-800/80 bg-[#040a17]/45 opacity-75"
                      }`}
                    >
                      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                        {/* Datos del usuario */}
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-white">{u.fullName}</span>
                            <span className="font-mono text-xs text-cyan-300">@{u.username}</span>
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${ROLE_STYLES[u.role]}`}
                            >
                              {ROLE_LABELS[u.role]}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-800/90 text-slate-200 border border-slate-700">
                              <Building2 className="h-2.5 w-2.5 text-sky-400" />
                              {u.sector || "Operaciones NOC"}
                            </span>
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                                u.active
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                                  : "bg-rose-500/15 text-rose-300 border-rose-400/30"
                              }`}
                            >
                              {u.active ? "Activo" : "Suspendido"}
                            </span>
                            {isSelf && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-200 border border-sky-400/35">
                                Tu sesión
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400">
                            Último ingreso: <span className="text-slate-300">{formatLastLogin(u.lastLoginAt)}</span>
                          </p>
                        </div>

                        {/* Controles */}
                        {u.protected && !isSuperAdmin ? (
                          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-fuchsia-500/30 bg-fuchsia-950/30 text-[11px] font-semibold text-fuchsia-200 shrink-0">
                            <ShieldAlert className="h-3.5 w-3.5 text-fuchsia-300" />
                            <span>Soporte técnico protegido</span>
                          </div>
                        ) : canEditRow ? (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {!u.protected && (
                              <select
                                aria-label={`Rol de ${u.username}`}
                                value={u.role}
                                disabled={isBusy || isSelf}
                                onChange={(e) =>
                                  void handleUpdateUser(
                                    u.id,
                                    { role: e.target.value as NocUserRole },
                                    `Rol de @${u.username} actualizado.`
                                  )
                                }
                                className="px-2.5 py-1.5 rounded-xl border border-slate-700 bg-[#08152e] text-[11px] font-semibold text-slate-200 disabled:opacity-50 focus:outline-none focus:border-cyan-400"
                              >
                                <option value="admin">Administrador</option>
                                <option value="operador">Operador NOC</option>
                                <option value="tecnico">Técnico</option>
                              </select>
                            )}

                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setResettingUserId((prev) => (prev === u.id ? null : u.id));
                                setResetPasswordValue("");
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-sky-800 bg-[#08152e] hover:bg-sky-900/50 text-[11px] font-semibold text-sky-200 transition disabled:opacity-50"
                            >
                              <KeyRound className="h-3.5 w-3.5 text-cyan-400" />
                              <span>Clave</span>
                            </button>

                            {!u.protected && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy || isSelf}
                                  onClick={() =>
                                    void handleUpdateUser(
                                      u.id,
                                      { active: !u.active },
                                      u.active
                                        ? `Usuario @${u.username} suspendido.`
                                        : `Usuario @${u.username} reactivado.`
                                    )
                                  }
                                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold transition disabled:opacity-40 ${
                                    u.active
                                      ? "border-amber-500/35 bg-amber-950/30 hover:bg-amber-900/40 text-amber-200"
                                      : "border-emerald-500/35 bg-emerald-950/30 hover:bg-emerald-900/40 text-emerald-200"
                                  }`}
                                >
                                  <Power className="h-3.5 w-3.5" />
                                  <span>{u.active ? "Suspender" : "Activar"}</span>
                                </button>

                                {confirmDeleteId === u.id ? (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleDeleteUser(u.id, u.username)}
                                      className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold transition"
                                    >
                                      Confirmar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteId(null)}
                                      className="px-2 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold"
                                    >
                                      No
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={isBusy || isSelf}
                                    onClick={() => setConfirmDeleteId(u.id)}
                                    className="p-1.5 rounded-xl border border-rose-500/30 bg-rose-950/25 hover:bg-rose-900/40 text-rose-300 transition disabled:opacity-35"
                                    title={isSelf ? "No podés eliminar tu propio usuario" : "Eliminar usuario"}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        ) : null}
                      </div>

                      {/* Mini-panel inline para cambiar contraseña */}
                      {resettingUserId === u.id && canEditRow && (
                        <div className="mt-3 pt-3 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={resetPasswordValue}
                            onChange={(e) => setResetPasswordValue(e.target.value)}
                            placeholder={`Nueva contraseña para @${u.username} (mín. 4 caracteres)`}
                            className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-cyan-500/40 bg-[#08152e] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                          />
                          <button
                            type="button"
                            disabled={isBusy || resetPasswordValue.length < 4}
                            onClick={() =>
                              void handleUpdateUser(
                                u.id,
                                { password: resetPasswordValue },
                                `Contraseña actualizada para @${u.username}.`
                              )
                            }
                            className="px-3.5 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 text-xs font-extrabold transition"
                          >
                            Guardar clave
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResettingUserId(null);
                              setResetPasswordValue("");
                            }}
                            className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                          >
                            Cancelar
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
