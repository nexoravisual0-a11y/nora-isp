import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import {
  isBlockedIngestionFile,
  parseSpreadsheetBatch,
} from "@/lib/spreadsheet-ingestion";

export const dynamic = "force-dynamic";

const MAX_BATCH_BYTES = 10 * 1024 * 1024; // 10 MB para lotes (.csv, .xlsx, .xls, .vcf, .zip)

async function requireNocSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  return parseNocSessionToken(token);
}

/**
 * POST /api/noc/caralita-training/ingest
 * Analiza una planilla .xlsx / .xls sin activarla todavía y devuelve el borrador estructurado
 * + resumen de conciliación en lenguaje de campo (separando contenido público e interno).
 */
export async function POST(req: NextRequest) {
  const user = await requireNocSession();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      return NextResponse.json(
        { ok: false, error: "Subí una planilla .xlsx o .xls para analizarla." },
        { status: 400 }
      );
    }

    const formData = await req.formData();
    const rawEntries = [...formData.getAll("files"), ...formData.getAll("file")];
    const uploadedFiles = rawEntries.filter((e): e is File => e instanceof File);

    if (uploadedFiles.length === 0) {
      return NextResponse.json({ ok: false, error: "No recibimos ningún archivo." }, { status: 400 });
    }

    const totalBytes = uploadedFiles.reduce((acc, f) => acc + f.size, 0);
    if (totalBytes > MAX_BATCH_BYTES) {
      return NextResponse.json(
        { ok: false, error: "El lote supera el límite de 10 MB. Dividilo antes de subirlo." },
        { status: 413 }
      );
    }

    if (uploadedFiles.length === 1) {
      const check = isBlockedIngestionFile(uploadedFiles[0].name);
      if (check.blocked) {
        return NextResponse.json(
          { ok: false, error: check.reason || "Archivo excluido por seguridad o formato no permitido." },
          { status: 400 }
        );
      }
    }

    const batchPayload = await Promise.all(
      uploadedFiles.map(async (f) => ({
        fileName: f.name,
        buffer: Buffer.from(await f.arrayBuffer()),
      }))
    );

    const draft = await parseSpreadsheetBatch(batchPayload);

    return NextResponse.json({ ok: true, draft });
  } catch (err) {
    console.error("[API /api/noc/caralita-training/ingest POST]:", err instanceof Error ? err.message : "ingest_error");
    const message =
      err instanceof Error && err.message
        ? err.message
        : "No pudimos analizar la planilla. Verificá que el archivo no esté dañado o protegido con contraseña.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
