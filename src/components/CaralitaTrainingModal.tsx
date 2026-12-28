"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  X,
  BookOpen,
  Upload,
  FileText,
  FileSpreadsheet,
  PlusCircle,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Power,
  Lock,
  Globe,
  RotateCcw,
  ChevronDown,
  ChevronUp,
} from "lucide-react";
import type {
  DocVisibility,
  ReconciliationSummary,
  SpreadsheetIngestionDraft,
} from "@/lib/spreadsheet-ingestion";

export type TrainingSourceType = "note" | "csv" | "json" | "txt" | "md" | "xlsx" | "xls";

export interface TrainingDocItem {
  id: number;
  title: string;
  sourceType: TrainingSourceType;
  fileName: string | null;
  content: string;
  internalContent?: string | null;
  visibility?: DocVisibility;
  version?: number;
  previousVersionId?: number | null;
  reconciliationSummary?: ReconciliationSummary | null;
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

const ALLOWED_EXT_REGEX = /\.(xlsx|xls|csv|json|txt|md)$/i;
const EXCEL_EXT_REGEX = /\.(xlsx|xls)$/i;
const MAX_TEXT_FILE_BYTES = 150 * 1024; // 150 KB
const MAX_EXCEL_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

function VisibilityBadge({ visibility }: { visibility?: DocVisibility }) {
  const v = visibility || "public";
  if (v === "internal") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-200 border border-amber-400/35">
        <Lock className="h-2.5 w-2.5" />
        Solo Equipo NOC
      </span>
    );
  }
  if (v === "mixed") {
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-200 border border-sky-400/35">
        <Globe className="h-2.5 w-2.5" />
        Público + Interno
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-200 border border-cyan-400/35">
      <Globe className="h-2.5 w-2.5" />
      Público (Caralita)
    </span>
  );
}

export default function CaralitaTrainingModal({
  isOpen,
  onClose,
  onNotify,
}: CaralitaTrainingModalProps) {
  const [tab, setTab] = useState<"note" | "file">("note");
  const [docs, setDocs] = useState<TrainingDocItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [expandedInternalId, setExpandedInternalId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Nota operativa
  const [noteTitle, setNoteTitle] = useState("");
  const [noteContent, setNoteContent] = useState("");
  const [noteVisibility, setNoteVisibility] = useState<"public" | "internal">("public");

  // Archivo de conocimiento / planilla Excel
  const [fileTitle, setFileTitle] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState("");
  const [excelDraft, setExcelDraft] = useState<SpreadsheetIngestionDraft | null>(null);
  const [draftVisibility, setDraftVisibility] = useState<DocVisibility>("internal");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const flashSuccess = (msg: string) => {
    setSuccess(msg);
    setError(null);
    onNotify?.(msg);
    setTimeout(() => {
      setSuccess((prev) => (prev === msg ? null : prev));
    }, 4000);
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
    if (!isOpen) return;
    const timer = window.setTimeout(() => {
      setConfirmDeleteId(null);
      setSuccess(null);
      void loadDocs();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isOpen, loadDocs]);

  if (!isOpen) return null;

  const resetFileSelection = () => {
    setSelectedFile(null);
    setFileTitle("");
    setFilePreview("");
    setExcelDraft(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setError(null);
    setExcelDraft(null);
    setFilePreview("");

    if (!file) {
      setSelectedFile(null);
      return;
    }

    if (!ALLOWED_EXT_REGEX.test(file.name)) {
      setError("Formato no admitido. Podés subir planillas (.xlsx, .xls) o archivos .csv, .json, .txt, .md.");
      e.target.value = "";
      return;
    }

    const isExcel = EXCEL_EXT_REGEX.test(file.name);
    const maxBytes = isExcel ? MAX_EXCEL_FILE_BYTES : MAX_TEXT_FILE_BYTES;
    if (file.size > maxBytes) {
      setError(
        isExcel
          ? "La planilla supera el límite de 2 MB. Dividila antes de subirla."
          : "El archivo supera el límite de 150 KB. Dividilo o resumilo antes de subirlo."
      );
      e.target.value = "";
      return;
    }

    setSelectedFile(file);
    if (!fileTitle.trim()) {
      setFileTitle(file.name.replace(ALLOWED_EXT_REGEX, "").trim());
    }

    if (isExcel) {
      // Analizar planilla en el servidor para mostrar resumen de conciliación antes de activar
      setIsAnalyzing(true);
      try {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch("/api/noc/caralita-training/ingest", {
          method: "POST",
          credentials: "same-origin",
          body: formData,
        });
        const data = await res.json();
        if (!res.ok || !data?.ok || !data?.draft) {
          setError(data?.error || "No pudimos leer la planilla. Verificá que no esté protegida con contraseña.");
          setSelectedFile(null);
          e.target.value = "";
          return;
        }
        const draft = data.draft as SpreadsheetIngestionDraft;
        setExcelDraft(draft);
        setDraftVisibility(draft.recommendedVisibility);
        if (!fileTitle.trim()) {
          setFileTitle(draft.suggestedTitle);
        }
      } catch {
        setError("Error de red al analizar la planilla.");
        setSelectedFile(null);
        e.target.value = "";
      } finally {
        setIsAnalyzing(false);
      }
      return;
    }

    try {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith(".json")) {
        JSON.parse(text);
      }
      setFilePreview(text.slice(0, 500));
    } catch {
      setError("No pudimos leer el archivo o tiene errores de formato.");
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
      const isInternal = noteVisibility === "internal";
      const res = await fetch("/api/noc/caralita-training", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: noteTitle.trim(),
          sourceType: "note",
          visibility: noteVisibility,
          content: isInternal ? "" : noteContent.trim(),
          internalContent: isInternal ? noteContent.trim() : null,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos guardar la nota.");
        return;
      }
      await loadDocs();
      setNoteTitle("");
      setNoteContent("");
      flashSuccess(
        isInternal
          ? "Nota interna guardada solo para el equipo NOC."
          : "Nota operativa incorporada al contexto de Caralita."
      );
    } catch {
      setError("Error de red al guardar la nota.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || isSaving || isAnalyzing) return;
    setIsSaving(true);
    setError(null);

    try {
      let res: Response;
      if (excelDraft) {
        // Confirmar y activar el borrador ya conciliado
        const effectivePublic = draftVisibility === "internal" ? "" : excelDraft.publicContent;
        const effectiveInternal =
          draftVisibility === "public"
            ? null
            : excelDraft.internalContent || excelDraft.publicContent;

        res = await fetch("/api/noc/caralita-training", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: fileTitle.trim() || excelDraft.suggestedTitle,
            sourceType: excelDraft.sourceType,
            fileName: excelDraft.fileName,
            visibility: draftVisibility,
            content: effectivePublic,
            internalContent: effectiveInternal,
            reconciliationSummary: excelDraft.reconciliation,
          }),
        });
      } else {
        const formData = new FormData();
        formData.append("title", fileTitle.trim() || selectedFile.name);
        formData.append("file", selectedFile);
        res = await fetch("/api/noc/caralita-training", {
          method: "POST",
          credentials: "same-origin",
          body: formData,
        });
      }

      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos guardar el archivo.");
        return;
      }

      await loadDocs();
      resetFileSelection();
      flashSuccess(
        excelDraft
          ? `Planilla "${data.doc.title}" confirmada y activada (v${data.doc.version || 1}).`
          : `Archivo "${data.doc.fileName || data.doc.title}" incorporado a Caralita.`
      );
    } catch {
      setError("Error de red al guardar el archivo.");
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
          ? `"${doc.title}" activado.`
          : `"${doc.title}" pausado.`
      );
    } catch {
      setError("Error de red al actualizar el documento.");
    } finally {
      setBusyId(null);
    }
  };

  const handleRollback = async (doc: TrainingDocItem) => {
    setBusyId(doc.id);
    setError(null);
    try {
      const res = await fetch("/api/noc/caralita-training", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: doc.id, action: "rollback" }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setError(data?.error || "No pudimos volver a la versión anterior.");
        return;
      }
      await loadDocs();
      flashSuccess(`"${doc.title}" volvió a su versión anterior (v${data.restored?.version || 1}).`);
    } catch {
      setError("Error de red al restaurar la versión anterior.");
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
                Cargá notas operativas o planillas (.xlsx, .xls, .csv, .json, .txt, .md) separando lo público de lo interno.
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
              <span>Subir Planilla o Archivo (.xlsx / .xls / .csv / .txt)</span>
            </button>
          </div>

          {tab === "note" ? (
            <form
              onSubmit={handleCreateNote}
              className="rounded-2xl border border-sky-800/60 bg-[#091731]/80 p-4 sm:p-5 space-y-3.5"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="block text-xs font-semibold text-slate-300">Título de la nota operativa</label>
                  <input
                    type="text"
                    required
                    value={noteTitle}
                    onChange={(e) => setNoteTitle(e.target.value)}
                    placeholder="Ej. Horarios de atención comercial, promo instalación o aviso de campo..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-300">Quién puede verla</label>
                  <select
                    value={noteVisibility}
                    onChange={(e) => setNoteVisibility(e.target.value as "public" | "internal")}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white focus:outline-none focus:border-cyan-400"
                  >
                    <option value="public">Clientes (Caralita responde)</option>
                    <option value="internal">Solo equipo NOC (Interno)</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-300">
                  {noteVisibility === "internal"
                    ? "Información interna para el equipo (Caralita nunca se la dirá a clientes)"
                    : "Información que Caralita debe saber y aplicar"}
                </label>
                <textarea
                  rows={4}
                  required
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Escribí en lenguaje claro el criterio, horarios, promociones o avisos de campo..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400 resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-slate-400">
                  Si usás el mismo título de una nota activa, se guarda como nueva versión y podés volver atrás.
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
              className="rounded-2xl border border-violet-500/30 bg-[#0d1530]/85 p-4 sm:p-5 space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-300">Título descriptivo</label>
                  <input
                    type="text"
                    value={fileTitle}
                    onChange={(e) => setFileTitle(e.target.value)}
                    placeholder="Ej. Administradores de las Torres / Cobertura por calle"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-700/90 bg-[#040a17] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-violet-400"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-300">
                    Planilla o archivo (.xlsx, .xls, .csv, .json, .txt, .md)
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv,.json,.txt,.md,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv,application/json,text/plain,text/markdown"
                    onChange={handleFileChange}
                    className="w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-violet-600 file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white hover:file:bg-violet-500"
                  />
                </div>
              </div>

              {isAnalyzing && (
                <div className="rounded-xl border border-violet-500/35 bg-[#040a17] p-4 flex items-center gap-3 text-xs text-violet-200">
                  <Loader2 className="h-4 w-4 animate-spin text-violet-400 shrink-0" />
                  <span>Analizando planilla, leyendo colores de celdas y separando datos públicos de notas internas...</span>
                </div>
              )}

              {/* Resumen de conciliación para planillas Excel */}
              {excelDraft && !isAnalyzing && (
                <div className="rounded-2xl border border-cyan-500/30 bg-[#040a17] p-4 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <FileSpreadsheet className="h-4 w-4 text-emerald-400 shrink-0" />
                        <span className="text-xs font-extrabold text-white">
                          Resumen antes de activar
                        </span>
                      </div>
                      <p className="text-xs text-slate-200">{excelDraft.reconciliation.headline}</p>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[10px] font-bold uppercase text-slate-400">
                        Visibilidad sugerida
                      </label>
                      <select
                        value={draftVisibility}
                        onChange={(e) => setDraftVisibility(e.target.value as DocVisibility)}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-[#091731] text-[11px] font-semibold text-white focus:outline-none focus:border-cyan-400"
                      >
                        <option value="internal">Solo equipo NOC (Interno)</option>
                        <option value="mixed">Mixto (Público + Notas internas)</option>
                        <option value="public">Público para Caralita</option>
                      </select>
                    </div>
                  </div>

                  {/* Leyenda de colores detectados */}
                  {excelDraft.reconciliation.colorLegend.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {excelDraft.reconciliation.colorLegend.map((c) => (
                        <span
                          key={c.color}
                          className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-full border ${
                            c.color === "verde"
                              ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-200"
                              : c.color === "amarillo"
                                ? "bg-amber-500/15 border-amber-400/35 text-amber-200"
                                : c.color === "rojo"
                                  ? "bg-rose-500/15 border-rose-400/35 text-rose-200"
                                  : "bg-slate-800 border-slate-700 text-slate-200"
                          }`}
                        >
                          <span className="font-bold capitalize">{c.color}:</span>
                          <span>{c.meaning} ({c.count})</span>
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Puntos a revisar / faltantes */}
                  {excelDraft.reconciliation.ambiguities.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-200">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                        <span>
                          Puntos a revisar ({excelDraft.reconciliation.ambiguities.length}) — podés activar igual y corregir después
                        </span>
                      </div>
                      <ul className="space-y-1 text-[11px] text-amber-100/90 max-h-28 overflow-y-auto pl-4 list-disc">
                        {excelDraft.reconciliation.ambiguities.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Vista separada Público vs Interno */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-cyan-500/25 bg-slate-950/70 p-2.5 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-cyan-300 flex items-center gap-1">
                        <Globe className="h-3 w-3" />
                        Lo que Caralita puede responder a clientes
                      </span>
                      {draftVisibility === "internal" || !excelDraft.publicContent ? (
                        <p className="text-[11px] text-slate-400 italic">
                          Ningún dato de esta planilla se compartirá con clientes. Queda protegido solo para el equipo.
                        </p>
                      ) : (
                        <pre className="text-[11px] text-slate-300 whitespace-pre-wrap max-h-28 overflow-y-auto font-sans">
                          {excelDraft.publicContent.slice(0, 600)}
                          {excelDraft.publicContent.length > 600 ? "..." : ""}
                        </pre>
                      )}
                    </div>

                    <div className="rounded-xl border border-amber-500/25 bg-slate-950/70 p-2.5 space-y-1">
                      <span className="text-[10px] font-bold uppercase text-amber-300 flex items-center gap-1">
                        <Lock className="h-3 w-3" />
                        Fichas internas solo para el equipo NOC
                      </span>
                      {draftVisibility === "public" || !excelDraft.internalContent ? (
                        <p className="text-[11px] text-slate-400 italic">Sin notas internas separadas.</p>
                      ) : (
                        <pre className="text-[11px] text-slate-300 whitespace-pre-wrap max-h-28 overflow-y-auto font-sans">
                          {excelDraft.internalContent.slice(0, 600)}
                          {excelDraft.internalContent.length > 600 ? "..." : ""}
                        </pre>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {selectedFile && filePreview && !excelDraft && (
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
                  Ideal para planillas de campo enviadas por WhatsApp, listados de torres, cobertura o horarios.
                </span>
                <div className="flex items-center gap-2">
                  {excelDraft && (
                    <button
                      type="button"
                      onClick={resetFileSelection}
                      className="px-3 py-2 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-300 text-xs font-bold transition"
                    >
                      Descartar
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={isSaving || isAnalyzing || !selectedFile}
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-violet-600 to-cyan-500 hover:opacity-95 disabled:opacity-50 text-white text-xs font-extrabold transition"
                  >
                    {isSaving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                    <span>{excelDraft ? "Confirmar y activar" : "Subir y Activar"}</span>
                  </button>
                </div>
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
                <p className="text-sm font-bold text-slate-200">Aún no cargaste notas ni planillas adicionales</p>
                <p className="text-xs text-slate-400">
                  Caralita opera con sus reglas oficiales base. Todo lo público que agregues acá se aplica al instante cuando esté Activo.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {docs.map((doc) => {
                  const isBusy = busyId === doc.id;
                  const isExcelDoc = doc.sourceType === "xlsx" || doc.sourceType === "xls";
                  const previewText = doc.content || doc.internalContent || "";
                  const hasInternal = Boolean(doc.internalContent && doc.internalContent.trim().length > 0);
                  const isExpanded = expandedInternalId === doc.id;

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
                        <div className="min-w-0 space-y-1 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            {isExcelDoc ? (
                              <FileSpreadsheet className="h-4 w-4 text-emerald-400 shrink-0" />
                            ) : (
                              <FileText className="h-4 w-4 text-cyan-400 shrink-0" />
                            )}
                            <span className="text-sm font-bold text-white">{doc.title}</span>
                            <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-200 border border-violet-400/35">
                              {doc.sourceType === "note" ? "NOTA" : `.${doc.sourceType.toUpperCase()}`}
                            </span>
                            {(doc.version ?? 1) > 1 && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-200 border border-slate-700">
                                v{doc.version}
                              </span>
                            )}
                            <VisibilityBadge visibility={doc.visibility} />
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                                doc.active
                                  ? "bg-emerald-500/15 text-emerald-300 border-emerald-400/30"
                                  : "bg-slate-800 text-slate-400 border-slate-700"
                              }`}
                            >
                              {doc.active ? "Activo" : "Inactivo"}
                            </span>
                          </div>

                          <p className="text-[11px] text-slate-400">
                            {doc.fileName ? `Archivo: ${doc.fileName} · ` : ""}
                            {doc.charCount.toLocaleString("es-AR")} caracteres
                            {doc.createdBy ? ` · Cargado por ${doc.createdBy}` : ""}
                          </p>

                          {doc.reconciliationSummary?.headline && (
                            <p className="text-[11px] text-cyan-200/90">
                              {doc.reconciliationSummary.headline}
                            </p>
                          )}

                          <p className="text-xs text-slate-300 line-clamp-2 pt-1 font-mono bg-slate-950/60 rounded-lg px-2.5 py-1.5 border border-slate-800/70">
                            {previewText.slice(0, 220)}
                            {previewText.length > 220 ? "..." : ""}
                          </p>

                          {hasInternal && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => setExpandedInternalId(isExpanded ? null : doc.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300 hover:text-amber-200"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                )}
                                <span>
                                  {isExpanded ? "Ocultar fichas internas del equipo" : "Ver fichas internas del equipo"}
                                </span>
                              </button>
                              {isExpanded && (
                                <pre className="mt-1.5 text-[11px] text-amber-100/90 whitespace-pre-wrap max-h-48 overflow-y-auto rounded-lg border border-amber-500/25 bg-amber-950/15 p-2.5 font-sans">
                                  {doc.internalContent}
                                </pre>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {doc.active && doc.previousVersionId && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleRollback(doc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-sky-500/35 bg-sky-950/30 hover:bg-sky-900/40 text-sky-200 text-[11px] font-bold transition"
                              title="Volver a la versión anterior"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              <span>Volver a v{(doc.version || 2) - 1}</span>
                            </button>
                          )}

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
