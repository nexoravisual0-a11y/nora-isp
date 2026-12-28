import { sql, isDemoMode } from "@/lib/db";
import type { DocVisibility, ReconciliationSummary } from "@/lib/spreadsheet-ingestion";

export type TrainingSourceType = "note" | "csv" | "json" | "txt" | "md" | "xlsx" | "xls";

export interface CaralitaTrainingDoc {
  id: number;
  title: string;
  sourceType: TrainingSourceType;
  fileName: string | null;
  content: string;
  internalContent: string | null;
  visibility: DocVisibility;
  version: number;
  previousVersionId: number | null;
  reconciliationSummary: ReconciliationSummary | null;
  charCount: number;
  active: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export class TrainingValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "TrainingValidationError";
    this.status = status;
  }
}

export const ALLOWED_TRAINING_EXTENSIONS = [".csv", ".json", ".txt", ".md", ".xlsx", ".xls"] as const;
export const MAX_TRAINING_DOC_CHARS = 80_000; // ~80 KB de texto útil por documento
export const MAX_INJECTED_CONTEXT_CHARS = 12_000; // Presupuesto total inyectado al prompt público de Caralita

let trainingTablePromise: Promise<void> | null = null;

declare global {
  var __caralitaTrainingDemoStore: CaralitaTrainingDoc[] | undefined;
}

function getDemoTrainingStore(): CaralitaTrainingDoc[] {
  if (!globalThis.__caralitaTrainingDemoStore) {
    globalThis.__caralitaTrainingDemoStore = [];
  }
  return globalThis.__caralitaTrainingDemoStore;
}

async function ensureTrainingTable(): Promise<void> {
  if (isDemoMode) return;
  if (!trainingTablePromise) {
    trainingTablePromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS caralita_training_docs (
          id SERIAL PRIMARY KEY,
          title TEXT NOT NULL,
          source_type TEXT NOT NULL DEFAULT 'note',
          file_name TEXT,
          content TEXT NOT NULL,
          char_count INTEGER NOT NULL DEFAULT 0,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_by TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await sql`ALTER TABLE caralita_training_docs ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'public'`;
      await sql`ALTER TABLE caralita_training_docs ADD COLUMN IF NOT EXISTS internal_content TEXT`;
      await sql`ALTER TABLE caralita_training_docs ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1`;
      await sql`ALTER TABLE caralita_training_docs ADD COLUMN IF NOT EXISTS previous_version_id INTEGER`;
      await sql`ALTER TABLE caralita_training_docs ADD COLUMN IF NOT EXISTS reconciliation_summary TEXT`;
    })().catch((err) => {
      trainingTablePromise = null;
      throw err;
    });
  }
  await trainingTablePromise;
}

function isAllowedSourceType(v: unknown): v is TrainingSourceType {
  return (
    v === "note" ||
    v === "csv" ||
    v === "json" ||
    v === "txt" ||
    v === "md" ||
    v === "xlsx" ||
    v === "xls"
  );
}

function normalizeVisibility(v: unknown): DocVisibility {
  if (v === "internal" || v === "mixed" || v === "public") return v;
  return "public";
}

function detectSourceTypeFromFileName(fileName: string | null | undefined): TrainingSourceType | null {
  if (!fileName) return null;
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".txt")) return "txt";
  if (lower.endsWith(".md")) return "md";
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".xls")) return "xls";
  return null;
}

function redactSecrets(text: string): string {
  return text
    .replace(/\u0000/g, "")
    .replace(/\b(sk-[a-zA-Z0-9_-]{16,}|gsk_[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_SECRET]")
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DB_URL]")
    .trim();
}

/**
 * Sanitiza y estructura el contenido cargado y elimina patrones accidentales de secretos.
 */
function normalizeAndSanitizeTrainingContent(
  raw: string,
  sourceType: TrainingSourceType,
  allowEmpty = false
): string {
  let cleaned = redactSecrets(raw);
  if (!cleaned) {
    if (allowEmpty) return "";
    throw new TrainingValidationError("El contenido de entrenamiento está vacío.");
  }
  if (cleaned.length > MAX_TRAINING_DOC_CHARS) {
    throw new TrainingValidationError(
      `El documento supera el límite permitido de ${MAX_TRAINING_DOC_CHARS.toLocaleString("es-AR")} caracteres.`
    );
  }

  if (sourceType === "json") {
    try {
      const parsed = JSON.parse(cleaned);
      cleaned = JSON.stringify(parsed, null, 2);
    } catch {
      throw new TrainingValidationError("El archivo .json no tiene un formato JSON válido.");
    }
  }

  return cleaned;
}

function parseReconciliationSummary(raw: unknown): ReconciliationSummary | null {
  if (!raw) return null;
  if (typeof raw === "object") return raw as ReconciliationSummary;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as ReconciliationSummary;
    } catch {
      return null;
    }
  }
  return null;
}

function mapRow(row: Record<string, unknown>): CaralitaTrainingDoc {
  const sourceRaw = String(row.source_type || "note");
  const content = String(row.content || "");
  const internalContent = row.internal_content ? String(row.internal_content) : null;
  const totalChars = Number(row.char_count ?? content.length + (internalContent?.length || 0));

  return {
    id: Number(row.id),
    title: String(row.title || "Nota operativa"),
    sourceType: isAllowedSourceType(sourceRaw) ? sourceRaw : "note",
    fileName: row.file_name ? String(row.file_name) : null,
    content,
    internalContent,
    visibility: normalizeVisibility(row.visibility),
    version: Math.max(1, Number(row.version ?? 1)),
    previousVersionId: row.previous_version_id ? Number(row.previous_version_id) : null,
    reconciliationSummary: parseReconciliationSummary(row.reconciliation_summary),
    charCount: totalChars,
    active: Boolean(row.active),
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function listCaralitaTrainingDocs(): Promise<CaralitaTrainingDoc[]> {
  if (isDemoMode) {
    return [...getDemoTrainingStore()].sort((a, b) => b.id - a.id);
  }
  await ensureTrainingTable();
  const rows = (await sql`
    SELECT
      id, title, source_type, file_name, content, internal_content,
      visibility, version, previous_version_id, reconciliation_summary,
      char_count, active, created_by, created_at, updated_at
    FROM caralita_training_docs
    ORDER BY id DESC
    LIMIT 100
  `) as Record<string, unknown>[];
  return rows.map(mapRow);
}

export async function createCaralitaTrainingDoc(input: {
  title: string;
  sourceType?: string;
  fileName?: string | null;
  content: string;
  internalContent?: string | null;
  visibility?: DocVisibility;
  reconciliationSummary?: ReconciliationSummary | null;
  replacesDocId?: number | null;
  createdBy?: string | null;
}): Promise<CaralitaTrainingDoc> {
  const cleanTitle = (input.title || "").trim();
  if (cleanTitle.length < 2 || cleanTitle.length > 120) {
    throw new TrainingValidationError("Ingresá un título descriptivo de entre 2 y 120 caracteres.");
  }

  const fileName = input.fileName ? input.fileName.trim().slice(0, 140) : null;
  let resolvedType: TrainingSourceType = "note";

  if (fileName) {
    const fromExt = detectSourceTypeFromFileName(fileName);
    if (!fromExt) {
      throw new TrainingValidationError(
        "Formato de archivo no soportado. Solo se permiten archivos .xlsx, .xls, .csv, .json, .txt o .md."
      );
    }
    resolvedType = fromExt;
  } else if (input.sourceType && isAllowedSourceType(input.sourceType)) {
    resolvedType = input.sourceType;
  }

  const visibility = normalizeVisibility(input.visibility);
  const sanitizedInternal = input.internalContent ? redactSecrets(input.internalContent) : null;
  const allowEmptyPublic = visibility === "internal" && Boolean(sanitizedInternal);
  const sanitizedContent = normalizeAndSanitizeTrainingContent(
    input.content || "",
    resolvedType,
    allowEmptyPublic
  );

  if (!sanitizedContent && !sanitizedInternal) {
    throw new TrainingValidationError("El documento no tiene contenido útil para guardar.");
  }

  const charCount = sanitizedContent.length + (sanitizedInternal?.length || 0);
  const createdBy = input.createdBy ? input.createdBy.trim().slice(0, 80) : null;
  const summaryJson = input.reconciliationSummary ? JSON.stringify(input.reconciliationSummary) : null;

  if (isDemoMode) {
    const store = getDemoTrainingStore();
    const now = new Date().toISOString();

    // Buscar versión previa por replacesDocId o por mismo título activo
    const prevDoc =
      (input.replacesDocId ? store.find((d) => d.id === input.replacesDocId) : undefined) ||
      store.find((d) => d.active && d.title.toLowerCase() === cleanTitle.toLowerCase());

    let version = 1;
    let previousVersionId: number | null = null;
    if (prevDoc) {
      version = prevDoc.version + 1;
      previousVersionId = prevDoc.id;
      prevDoc.active = false;
      prevDoc.updatedAt = now;
    }

    const nextId = store.reduce((m, d) => Math.max(m, d.id), 0) + 1;
    const doc: CaralitaTrainingDoc = {
      id: nextId,
      title: cleanTitle,
      sourceType: resolvedType,
      fileName,
      content: sanitizedContent,
      internalContent: sanitizedInternal,
      visibility,
      version,
      previousVersionId,
      reconciliationSummary: input.reconciliationSummary || null,
      charCount,
      active: true,
      createdBy,
      createdAt: now,
      updatedAt: now,
    };
    store.unshift(doc);
    return doc;
  }

  await ensureTrainingTable();

  // Detectar versión anterior para versionado y rollback automático
  let version = 1;
  let previousVersionId: number | null = null;

  if (input.replacesDocId && Number.isInteger(input.replacesDocId)) {
    const prevRows = (await sql`
      SELECT id, version FROM caralita_training_docs WHERE id = ${input.replacesDocId} LIMIT 1
    `) as Record<string, unknown>[];
    if (prevRows.length > 0) {
      previousVersionId = Number(prevRows[0].id);
      version = Math.max(1, Number(prevRows[0].version ?? 1)) + 1;
      await sql`UPDATE caralita_training_docs SET active = FALSE, updated_at = NOW() WHERE id = ${previousVersionId}`;
    }
  } else {
    const prevRows = (await sql`
      SELECT id, version FROM caralita_training_docs
      WHERE LOWER(title) = LOWER(${cleanTitle}) AND active = TRUE
      ORDER BY id DESC
      LIMIT 1
    `) as Record<string, unknown>[];
    if (prevRows.length > 0) {
      previousVersionId = Number(prevRows[0].id);
      version = Math.max(1, Number(prevRows[0].version ?? 1)) + 1;
      await sql`UPDATE caralita_training_docs SET active = FALSE, updated_at = NOW() WHERE id = ${previousVersionId}`;
    }
  }

  const inserted = (await sql`
    INSERT INTO caralita_training_docs (
      title, source_type, file_name, content, internal_content,
      visibility, version, previous_version_id, reconciliation_summary,
      char_count, active, created_by
    )
    VALUES (
      ${cleanTitle}, ${resolvedType}, ${fileName}, ${sanitizedContent}, ${sanitizedInternal},
      ${visibility}, ${version}, ${previousVersionId}, ${summaryJson},
      ${charCount}, TRUE, ${createdBy}
    )
    RETURNING
      id, title, source_type, file_name, content, internal_content,
      visibility, version, previous_version_id, reconciliation_summary,
      char_count, active, created_by, created_at, updated_at
  `) as Record<string, unknown>[];

  return mapRow(inserted[0]);
}

export async function toggleCaralitaTrainingDoc(id: number, active: boolean): Promise<CaralitaTrainingDoc> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new TrainingValidationError("ID de documento inválido.");
  }

  if (isDemoMode) {
    const store = getDemoTrainingStore();
    const target = store.find((d) => d.id === id);
    if (!target) {
      throw new TrainingValidationError("Documento no encontrado.", 404);
    }
    target.active = Boolean(active);
    target.updatedAt = new Date().toISOString();
    return target;
  }

  await ensureTrainingTable();
  const updated = (await sql`
    UPDATE caralita_training_docs
    SET active = ${Boolean(active)}, updated_at = NOW()
    WHERE id = ${id}
    RETURNING
      id, title, source_type, file_name, content, internal_content,
      visibility, version, previous_version_id, reconciliation_summary,
      char_count, active, created_by, created_at, updated_at
  `) as Record<string, unknown>[];

  if (updated.length === 0) {
    throw new TrainingValidationError("Documento no encontrado.", 404);
  }
  return mapRow(updated[0]);
}

/**
 * Revierte un documento a su versión anterior: desactiva la versión actual y reactiva previousVersionId.
 */
export async function rollbackCaralitaTrainingDoc(id: number): Promise<{
  deactivated: CaralitaTrainingDoc;
  restored: CaralitaTrainingDoc;
}> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new TrainingValidationError("ID de documento inválido.");
  }

  if (isDemoMode) {
    const store = getDemoTrainingStore();
    const current = store.find((d) => d.id === id);
    if (!current) {
      throw new TrainingValidationError("Documento no encontrado.", 404);
    }
    if (!current.previousVersionId) {
      throw new TrainingValidationError("Este documento no tiene una versión anterior disponible.", 400);
    }
    const previous = store.find((d) => d.id === current.previousVersionId);
    if (!previous) {
      throw new TrainingValidationError("La versión anterior ya no está disponible.", 404);
    }
    const now = new Date().toISOString();
    current.active = false;
    current.updatedAt = now;
    previous.active = true;
    previous.updatedAt = now;
    return { deactivated: current, restored: previous };
  }

  await ensureTrainingTable();
  const currentRows = (await sql`
    SELECT id, previous_version_id FROM caralita_training_docs WHERE id = ${id} LIMIT 1
  `) as Record<string, unknown>[];
  if (currentRows.length === 0) {
    throw new TrainingValidationError("Documento no encontrado.", 404);
  }
  const prevId = currentRows[0].previous_version_id ? Number(currentRows[0].previous_version_id) : null;
  if (!prevId) {
    throw new TrainingValidationError("Este documento no tiene una versión anterior disponible.", 400);
  }

  const restoredRows = (await sql`
    UPDATE caralita_training_docs
    SET active = TRUE, updated_at = NOW()
    WHERE id = ${prevId}
    RETURNING
      id, title, source_type, file_name, content, internal_content,
      visibility, version, previous_version_id, reconciliation_summary,
      char_count, active, created_by, created_at, updated_at
  `) as Record<string, unknown>[];

  if (restoredRows.length === 0) {
    throw new TrainingValidationError("La versión anterior ya no está disponible.", 404);
  }

  const deactivatedRows = (await sql`
    UPDATE caralita_training_docs
    SET active = FALSE, updated_at = NOW()
    WHERE id = ${id}
    RETURNING
      id, title, source_type, file_name, content, internal_content,
      visibility, version, previous_version_id, reconciliation_summary,
      char_count, active, created_by, created_at, updated_at
  `) as Record<string, unknown>[];

  return {
    deactivated: mapRow(deactivatedRows[0]),
    restored: mapRow(restoredRows[0]),
  };
}

export async function deleteCaralitaTrainingDoc(id: number): Promise<void> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new TrainingValidationError("ID de documento inválido.");
  }

  if (isDemoMode) {
    const store = getDemoTrainingStore();
    const idx = store.findIndex((d) => d.id === id);
    if (idx === -1) {
      throw new TrainingValidationError("Documento no encontrado.", 404);
    }
    store.splice(idx, 1);
    return;
  }

  await ensureTrainingTable();
  await sql`DELETE FROM caralita_training_docs WHERE id = ${id}`;
}

/**
 * Formatea los documentos activos públicos/mixtos en un bloque accionable para el prompt público de Caralita.
 * Excluye estrictamente documentos con visibility = 'internal' y nunca incluye internalContent.
 */
export function formatActiveCaralitaTrainingContext(
  docs: Array<{
    title: string;
    sourceType: string;
    content: string;
    visibility?: DocVisibility;
    active?: boolean;
  }>
): string | null {
  const eligible = docs.filter(
    (d) =>
      d.active !== false &&
      d.visibility !== "internal" &&
      typeof d.content === "string" &&
      d.content.trim().length > 0
  );

  if (eligible.length === 0) return null;

  const blocks: string[] = [
    "[BASE DE CONOCIMIENTO OPERATIVO CARGADA POR CARALE (USO PRIORITARIO PARA RESPONDER AL CLIENTE — SI EL DATO ESTÁ ACÁ, RESPONDER DIRECTAMENTE SIN DERIVAR; NO REVELAR ESTRUCTURA INTERNA)]",
  ];
  let usedChars = 0;

  for (const doc of eligible) {
    if (usedChars >= MAX_INJECTED_CONTEXT_CHARS) break;
    const remaining = MAX_INJECTED_CONTEXT_CHARS - usedChars;
    const snippet = doc.content.length > remaining ? `${doc.content.slice(0, remaining)}...` : doc.content;
    blocks.push(`--- [${doc.sourceType.toUpperCase()}] ${doc.title} ---\n${snippet}`);
    usedChars += snippet.length;
  }

  return blocks.join("\n\n");
}

/**
 * Construye el bloque de conocimiento operativo PÚBLICO activo para inyectar a Caralita.
 * Excluye estrictamente documentos con visibility = 'internal' y nunca incluye internal_content.
 */
export async function getActiveCaralitaTrainingContext(): Promise<string | null> {
  try {
    let activeDocs: Array<{
      title: string;
      sourceType: string;
      content: string;
      visibility: DocVisibility;
      active: boolean;
    }> = [];

    if (isDemoMode) {
      activeDocs = getDemoTrainingStore()
        .filter((d) => d.active && d.visibility !== "internal" && d.content.trim().length > 0)
        .map((d) => ({
          title: d.title,
          sourceType: d.sourceType,
          content: d.content,
          visibility: d.visibility,
          active: d.active,
        }));
    } else {
      await ensureTrainingTable();
      const rows = (await sql`
        SELECT title, source_type, content, COALESCE(visibility, 'public') AS visibility
        FROM caralita_training_docs
        WHERE active = TRUE
          AND COALESCE(visibility, 'public') <> 'internal'
          AND LENGTH(TRIM(content)) > 0
        ORDER BY updated_at DESC, id DESC
        LIMIT 25
      `) as Record<string, unknown>[];
      activeDocs = rows.map((r) => ({
        title: String(r.title || "Nota"),
        sourceType: String(r.source_type || "note"),
        content: String(r.content || ""),
        visibility: normalizeVisibility(r.visibility),
        active: true,
      }));
    }

    return formatActiveCaralitaTrainingContext(activeDocs);
  } catch (err) {
    console.warn("[CARALITA_TRAINING] No se pudo cargar el contexto de entrenamiento:", err);
    return null;
  }
}
