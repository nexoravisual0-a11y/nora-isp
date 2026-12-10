"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  X,
  BookOpen,
  Upload,
  FileText,
  PlusCircle,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Power,
} from "lucide-react";

export type TrainingSourceType = "note" | "csv" | "json" | "txt" | "md";

export interface TrainingDocItem {
  id: number;
  title: string;
  sourceType: TrainingSourceType;
  fileName: string | null;
  content: string;
  charCount: number;
  active: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

interface CaralitaTrainingModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

const ALLOWED_EXT_REGEX = /\.(csv|json|txt|md)$/i;
const MAX_FILE_BYTES = 150 * 1024; // 150 KB

export default function CaralitaTrainingModal({
  isOpen,
  onClose,
  onNotify,
}: CaralitaTrainingModalProps) {
  const [tab, setTab] = useState<"note" | "file">("note");
  const [docs, setDocs] = useState<TrainingDocItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Nota operativa
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");

  // Archivo de conocimiento
  const [fileTitle, setFileTitle] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const flashSuccess = (msg: string) => {
    setSuccess(msg);
    setError(null);
    onNotify?.(msg);
    setTimeout(() => {
      setSuccess((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const loadDocs = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/noc/caralita-training", {
        credentials: "same-origin",
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos cargar la base de entrenamiento.");
        return;
      }
      setDocs(Array.isArray(data.docs) ? data.docs : []);
    } catch {
      setError("Error de red al cargar los documentos de Caralita.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setConfirmDeleteId(null);
      setSuccess(null);
      void loadDocs();
    }
  }, [isOpen, loadDocs]);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setError(null);

    if (!file) {
      setSelectedFile(null);
      setFilePreview("");
      return;
    }

    if (!ALLOWED_EXT_REGEX.test(file.name)) {
      setError("Formato inválido. Solo se aceptan archivos .csv, .json, .txt o .md.");
      e.target.value = "";
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setError("El archivo supera el límite de 150 KB. Dividilo o resumilo antes de subirlo.");
      e.target.value = "";
      return;
    }

    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith(".json")) {
        JSON.parse(text);
      }
      setSelectedFile(file);
      setFilePreview(text.slice(0, 500));
      if (!fileTitle.trim()) {
        setFileTitle(file.name.replace(ALLOWED_EXT_REGEX, ""));
      }
    } catch {
      setError("No pudimos leer el archivo o el JSON tiene errores de sintaxis.");
      setSelectedFile(null);
      setFilePreview("");
      e.target.value = "";
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim() || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/noc/caralita-training", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: noteTitle.trim(),
          sourceType: "note",
          content: noteContent.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos guardar la nota.");
        return;
      }
      setDocs((prev) => [data.doc as TrainingDocItem, ...prev]);
      setNoteTitle("");
      setNoteContent("");
      flashSuccess("Nota operativa incorporada al contexto de Caralita.");
    } catch {
      setError("Error de red al guardar la nota.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("title", fileTitle.trim() || selectedFile.name);
      formData.append("file", selectedFile);

      const res = await fetch("/api/noc/caralita-training", {
        method: "POST",
        credentials: "same-origin",
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos subir el archivo.");
        return;
      }
      setDocs((prev) => [data.doc as TrainingDocItem, ...prev]);
      setSelectedFile(null);
      setFileTitle("");
      setFilePreview("");
      if (fileInputRef.current) fileInputRef.current.value = "";
      flashSuccess(`Archivo "${data.doc.fileName || data.doc.title}" incorporado a Caralita.`);
    } catch {
      setError("Error de red al subir el archivo.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (doc: TrainingDocItem) => {
    setBusyId(doc.id);
    setError(null);
    try {
      const res = await fetch("/api/noc/caralita-training", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: doc.id, active: !doc.active }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos actualizar el estado.");
        return;
      }
      setDocs((prev) => prev.map((d) => (d.id === doc.id ? (data.doc as TrainingDocItem) : d)));
      flashSuccess(
        !doc.active
          ? `"${doc.title}" activado en el contexto de Caralita.`
          : `"${doc.title}" pausado del contexto de Caralita.`
      );
    } catch {
      setError("Error de red al actualizar el documento.");
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (doc: TrainingDocItem) => {
    setBusyId(doc.id);
    setError(null);
    try {
      const res = await fetch(`/api/noc/caralita-training?id=${doc.id}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos eliminar el documento.");
        return;
      }
      setDocs((prev) => prev.filter((d) => d.id !== doc.id));
      setConfirmDeleteId(null);
      flashSuccess(`Documento "${doc.title}" eliminado.`);
    } catch {
      setError("Error de red al eliminar el documento.");
    } finally {
      setBusyId(null);
    }
  };

  const activeCount = docs.filter((d) => d.active).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Entrenamiento Operativo de Caralita"
    >
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl border border-cyan-500/30 bg-[#071226] text-slate-100 shadow-2xl shadow-black/80">
        {/* Cabecera */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-sky-900/70 bg-[#071226]/95 px-5 sm:px-6 py-4 backdrop-blur-xl">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-2xl bg-violet-500/15 border border-violet-400/35 flex items-center justify-center shrink-0">
              <BookOpen className="h-5 w-5 text-violet-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-white truncate">
                Entrenamiento Caralita — Base de Conocimiento
              </h2>
              <p className="text-xs text-slate-400">
                Cargá notas operativas o archivos (.csv, .json, .txt, .md) separados del prompt base para entrenar a Caralita.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadDocs()}
              disabled={isLoading}
              className="p-2 rounded-xl border border-sky-900/70 bg-[#0a1933] hover:bg-sky-900/50 text-slate-300 hover:text-white transition"
              title="Actualizar documentos"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? "animate-spin text-cyan-400" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition"
              aria-label="Cerrar panel de entrenamiento"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {/* Alertas */}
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

          {/* Selector de modo de carga */}
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-sky-900/70 bg-[#040a17] p-1">
            <button
              type="button"
              onClick={() => {
                setTab("note");
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition ${
                tab === "note"
                  ? "bg-cyan-500/20 text-cyan-200 border border-cyan-400/35"
                  : "text-slate-400 hover:text-white border border-transparent"
              }`}
            >
              <PlusCircle className="h-4 w-4" />
              <span>Nota Operativa</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab("file");
                setError(null);
              }}
              className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-bold transition ${
                tab === "file"
                  ? "bg-violet-500/20 text-violet-200 border border-violet-400/35"
                  : "text-slate-400 hover:text-white border border-transparent"
              }`}
            >
              <Upload className="h-4 w-4" />
              <span>Subir Archivo (.csv / .json / .txt / .md)</span>
            </button>
          </div>

          {tab === "note" ? (
            <form
              onSubmit={handleCreateNote}
              className="rounded-2xl border border-sky-800/60 bg-[#091731]/80 p-4 sm:p-5 space-y-3.5"
            >
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-300">Título de la nota operativa</label>
                <input
                  type="text"
                  required
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Ej. Horarios de atención comercial, promo instalación o preguntas frecuentes..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-300">
                  Información que Caralita debe saber y aplicar
                </label>
                <textarea
                  rows={4}
                  required
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Escribí en lenguaje claro el criterio, horarios, promociones o respuestas oficiales de CARALE..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-400">
                  Se guarda separado del prompt base y podés activarlo o pausarlo en cualquier momento.
                </span>
                <button
                  type="submit"
                  disabled={isSaving || !noteTitle.trim() || !noteContent.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 disabled:opacity-50 text-white text-xs font-extrabold transition"
                >
                  {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PlusCircle className="h-3.5 w-3.5" />}
                  <span>Guardar en Caralita</span>
                </button>
              </div>
            </form>
          ) : (
            <form
              onSubmit={handleUploadFile}
              className="rounded-2xl border border-violet-500/30 bg-[#0d1530]/85 p-4 sm:p-5 space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-300">Título descriptivo</label>
                  <input
                    type="text"
                    value={fileTitle}
                    onChange={(e) => setFileTitle(e.target.value)}
                    placeholder="Ej. Wiki Atención CARALE / Exportación ISPCube"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-300">
                    Archivo (.csv, .json, .txt, .md — máx. 150 KB)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,.json,.txt,.md,text/csv,application/json,text/plain,text/markdown"
                    onChange={handleFileChange}
                    className="w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-violet-600 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white hover:file:bg-violet-500"
                  />
                </div>
              </div>

              {selectedFile && filePreview && (
                <div className="rounded-xl border border-slate-800 bg-[#040a17] p-3 space-y-1">
                  <span className="text-[10px] font-bold uppercase text-violet-300 block">
                    Vista previa ({selectedFile.name} · {(selectedFile.size / 1024).toFixed(1)} KB)
                  </span>
                  <pre className="text-[11px] text-slate-300 font-mono whitespace-pre-wrap max-h-28 overflow-y-auto">
                    {filePreview}
                  </pre>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-400">
                  Ideal para wikis internas, listados de calles con cobertura o catálogos exportados de ISPCube.
                </span>
                <button
                  type="submit"
                  disabled={isSaving || !selectedFile}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 hover:opacity-95 disabled:opacity-50 text-white text-xs font-extrabold transition"
                >
                  {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                  <span>Subir y Activar</span>
                </button>
              </div>
            </form>
          )}

          {/* Documentos cargados */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-white">
                Documentos de Conocimiento ({docs.length} total · {activeCount} activos)
              </h3>
            </div>

            {isLoading && docs.length === 0 ? (
              <div className="rounded-2xl border border-sky-900/60 bg-[#040a17]/70 p-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
                <span>Cargando documentos de entrenamiento...</span>
              </div>
            ) : docs.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-sky-800/70 bg-[#040a17]/60 p-7 text-center space-y-1">
                <p className="text-sm font-bold text-slate-200">Aún no cargaste notas ni archivos adicionales</p>
                <p className="text-xs text-slate-400">
                  Caralita opera con sus reglas oficiales base. Todo lo que agregues acá se inyecta al instante cuando esté Activo.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {docs.map((doc) => {
                  const isBusy = busyId === doc.id;
                  return (
                    <div
                      key={doc.id}
                      className={`rounded-2xl border p-3.5 sm:p-4 transition ${
                        doc.active
                          ? "border-sky-900/70 bg-[#040a17]/85"
                          : "border-slate-800/80 bg-[#040a17]/40 opacity-75"
                      }`}
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <FileText className="h-4 w-4 text-cyan-400 shrink-0" />
                            <span className="text-sm font-bold text-white">{doc.title}</span>
                            <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-200 border border-violet-400/35">
                              {doc.sourceType === "note" ? "NOTA" : `.${doc.sourceType.toUpperCase()}`}
                            </span>
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                                doc.active
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                                  : "bg-slate-800 text-slate-400 border-slate-700"
                              }`}
                            >
                              {doc.active ? "Activo en Caralita" : "Inactivo"}
                            </span>
                          </div>

                          <p className="text-[11px] text-slate-400">
                            {doc.fileName ? `Archivo: ${doc.fileName} · ` : ""}
                            {doc.charCount.toLocaleString("es-AR")} caracteres
                            {doc.createdBy ? ` · Cargado por ${doc.createdBy}` : ""}
                          </p>

                          <p className="text-xs text-slate-300 line-clamp-2 pt-1 font-mono bg-slate-950/60 rounded-lg px-2.5 py-1.5 border border-slate-800/70">
                            {doc.content.slice(0, 220)}
                            {doc.content.length > 220 ? "..." : ""}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleActive(doc)}
                            className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-[11px] font-bold transition ${
                              doc.active
                                ? "border-amber-500/35 bg-amber-950/30 hover:bg-amber-900/40 text-amber-200"
                                : "border-emerald-500/35 bg-emerald-950/30 hover:bg-emerald-900/40 text-emerald-200"
                            }`}
                          >
                            <Power className="h-3.5 w-3.5" />
                            <span>{doc.active ? "Desactivar" : "Activar"}</span>
                          </button>

                          {confirmDeleteId === doc.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDelete(doc)}
                                className="px-2.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold"
                              >
                                Confirmar
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2 py-1.5 rounded-xl bg-slate-800 text-slate-300 text-[11px]"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(doc.id)}
                              className="p-1.5 rounded-xl border border-rose-500/30 bg-rose-950/25 hover:bg-rose-900/40 text-rose-300 transition"
                              title="Eliminar documento"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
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
