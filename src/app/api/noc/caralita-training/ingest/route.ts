import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { parseSpreadsheetBuffer } from "@/lib/spreadsheet-ingestion";

export const dynamic = "force-dynamic";

const MAX_SPREADSHEET_BYTES = 2 * 1024 * 1024; // 2 MB para planillas Excel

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
    const fileEntry = formData.get("file");

    if (!(fileEntry instanceof File)) {
      return NextResponse.json({ ok: false, error: "No recibimos ningún archivo." }, { status: 400 });
    }

    if (!/\.(xlsx|xls)$/i.test(fileEntry.name)) {
      return NextResponse.json(
        { ok: false, error: "Esta vista previa es solo para planillas Excel (.xlsx o .xls)." },
        { status: 400 }
      );
    }

    if (fileEntry.size > MAX_SPREADSHEET_BYTES) {
      return NextResponse.json(
        { ok: false, error: "La planilla supera el límite de 2 MB. Dividila antes de subirla." },
        { status: 413 }
      );
    }

    const arrayBuffer = await fileEntry.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const draft = await parseSpreadsheetBuffer(buffer, fileEntry.name);

    return NextResponse.json({ ok: true, draft });
  } catch (err) {
    console.error("[API /api/noc/caralita-training/ingest POST]:", err);
    const message =
      err instanceof Error && err.message
        ? err.message
        : "No pudimos analizar la planilla. Verificá que el archivo no esté dañado o protegido con contraseña.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}
