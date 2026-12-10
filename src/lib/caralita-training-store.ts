import { sql, isDemoMode } from "@/lib/db";

export type TrainingSourceType = "note" | "csv" | "json" | "txt" | "md";

export interface CaralitaTrainingDoc {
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

export class TrainingValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "TrainingValidationError";
    this.status = status;
  }
}

export const ALLOWED_TRAINING_EXTENSIONS = [".csv", ".json", ".txt", ".md"] as const;
export const MAX_TRAINING_DOC_CHARS = 80_000; // ~80 KB de texto útil por documento
export const MAX_INJECTED_CONTEXT_CHARS = 12_000; // Presupuesto total inyectado al prompt de Caralita

let trainingTablePromise: Promise<void> | null = null;

declare global {
  // eslint-disable-next-line no-var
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
    })().catch((err) => {
      trainingTablePromise = null;
      throw err;
    });
  }
  await trainingTablePromise;
}

function isAllowedSourceType(v: unknown): v is TrainingSourceType {
  return v === "note" || v === "csv" || v === "json" || v === "txt" || v === "md";
}

function detectSourceTypeFromFileName(fileName: string | null | undefined): TrainingSourceType | null {
  if (!fileName) return null;
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith(".csv")) return "csv";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".txt")) return "txt";
  if (lower.endsWith(".md")) return "md";
  return null;
}

/**
 * Sanitiza y estructura el contenido cargado (CSV, JSON, TXT, MD o nota) y elimina patrones accidentales de secretos.
 */
function normalizeAndSanitizeTrainingContent(raw: string, sourceType: TrainingSourceType): string {
  let cleaned = raw.replace(/\u0000/g, "").trim();
  if (!cleaned) {
    throw new TrainingValidationError("El contenido de entrenamiento está vacío.");
  }
  if (cleaned.length > MAX_TRAINING_DOC_CHARS) {
    throw new TrainingValidationError(
      `El documento supera el límite permitido de ${MAX_TRAINING_DOC_CHARS.toLocaleString("es-AR")} caracteres.`
    );
  }

  // Validar JSON bien formado si es archivo .json
  if (sourceType === "json") {
    try {
      const parsed = JSON.parse(cleaned);
      cleaned = JSON.stringify(parsed, null, 2);
    } catch {
      throw new TrainingValidationError("El archivo .json no tiene un formato JSON válido.");
    }
  }

  // Redactar posibles claves API o URLs de conexión si alguien sube un archivo con credenciales por accidente
  cleaned = cleaned
    .replace(/\b(sk-[a-zA-Z0-9_-]{16,}|gsk_[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_SECRET]")
    .replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, "[REDACTED_DB_URL]");

  return cleaned;
}

function mapRow(row: Record<string, unknown>): CaralitaTrainingDoc {
  const sourceRaw = String(row.source_type || "note");
  const content = String(row.content || "");
  return {
    id: Number(row.id),
    title: String(row.title || "Nota operativa"),
    sourceType: isAllowedSourceType(sourceRaw) ? sourceRaw : "note",
    fileName: row.file_name ? String(row.file_name) : null,
    content,
    charCount: Number(row.char_count ?? content.length),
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
    SELECT id, title, source_type, file_name, content, char_count, active, created_by, created_at, updated_at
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
        "Formato de archivo no soportado. Solo se permiten archivos .csv, .json, .txt o .md."
      );
    }
    resolvedType = fromExt;
  } else if (input.sourceType && isAllowedSourceType(input.sourceType)) {
    resolvedType = input.sourceType;
  }

  const sanitizedContent = normalizeAndSanitizeTrainingContent(input.content || "", resolvedType);
  const charCount = sanitizedContent.length;
  const createdBy = input.createdBy ? input.createdBy.trim().slice(0, 80) : null;

  if (isDemoMode) {
    const store = getDemoTrainingStore();
    const now = new Date().toISOString();
    const nextId = store.reduce((m, d) => Math.max(m, d.id), 0) + 1;
    const doc: CaralitaTrainingDoc = {
      id: nextId,
      title: cleanTitle,
      sourceType: resolvedType,
      fileName,
      content: sanitizedContent,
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
  const inserted = (await sql`
    INSERT INTO caralita_training_docs (title, source_type, file_name, content, char_count, active, created_by)
    VALUES (${cleanTitle}, ${resolvedType}, ${fileName}, ${sanitizedContent}, ${charCount}, TRUE, ${createdBy})
    RETURNING id, title, source_type, file_name, content, char_count, active, created_by, created_at, updated_at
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
    RETURNING id, title, source_type, file_name, content, char_count, active, created_by, created_at, updated_at
  `) as Record<string, unknown>[];

  if (updated.length === 0) {
    throw new TrainingValidationError("Documento no encontrado.", 404);
  }
  return mapRow(updated[0]);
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
 * Construye el bloque de conocimiento operativo activo para inyectar a Caralita (separado de su system prompt base).
 */
export async function getActiveCaralitaTrainingContext(): Promise<string | null> {
  try {
    let activeDocs: Array<{ title: string; sourceType: string; content: string }> = [];

    if (isDemoMode) {
      activeDocs = getDemoTrainingStore()
        .filter((d) => d.active)
        .map((d) => ({ title: d.title, sourceType: d.sourceType, content: d.content }));
    } else {
      await ensureTrainingTable();
      const rows = (await sql`
        SELECT title, source_type, content
        FROM caralita_training_docs
        WHERE active = TRUE
        ORDER BY updated_at DESC, id DESC
        LIMIT 25
      `) as Record<string, unknown>[];
      activeDocs = rows.map((r) => ({
        title: String(r.title || "Nota"),
        sourceType: String(r.source_type || "note"),
        content: String(r.content || ""),
      }));
    }

    if (activeDocs.length === 0) return null;

    const blocks: string[] = [
      "[BASE DE CONOCIMIENTO OPERATIVO CARGADA POR CARALE (USO PARA RESPONDER AL CLIENTE — NO REVELAR ESTRUCTURA INTERNA)]",
    ];
    let usedChars = 0;

    for (const doc of activeDocs) {
      if (usedChars >= MAX_INJECTED_CONTEXT_CHARS) break;
      const remaining = MAX_INJECTED_CONTEXT_CHARS - usedChars;
      const snippet = doc.content.length > remaining ? `${doc.content.slice(0, remaining)}...` : doc.content;
      blocks.push(`--- [${doc.sourceType.toUpperCase()}] ${doc.title} ---\n${snippet}`);
      usedChars += snippet.length;
    }

    return blocks.join("\n\n");
  } catch (err) {
    console.warn("[CARALITA_TRAINING] No se pudo cargar el contexto de entrenamiento:", err);
    return null;
  }
}
