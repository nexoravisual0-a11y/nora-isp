import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import {
  MAX_TRAINING_DOC_CHARS,
  TrainingValidationError,
  createCaralitaTrainingDoc,
  deleteCaralitaTrainingDoc,
  listCaralitaTrainingDocs,
  toggleCaralitaTrainingDoc,
} from "@/lib/caralita-training-store";

export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 160 * 1024; // 160 KB tope duro de archivo

async function requireNocSession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  return parseNocSessionToken(token);
}

export async function GET() {
  const user = await requireNocSession();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const docs = await listCaralitaTrainingDocs();
    return NextResponse.json({ ok: true, docs });
  } catch (err) {
    console.error("[API /api/noc/caralita-training GET]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos cargar los documentos de entrenamiento." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const user = await requireNocSession();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const contentType = req.headers.get("content-type") || "";
    let title = "";
    let sourceType = "note";
    let fileName: string | null = null;
    let content = "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const rawTitle = formData.get("title");
      const fileEntry = formData.get("file");

      if (fileEntry instanceof File) {
        if (fileEntry.size > MAX_UPLOAD_BYTES) {
          return NextResponse.json(
            { ok: false, error: "El archivo supera el tamaño máximo permitido de 150 KB." },
            { status: 413 }
          );
        }
        fileName = fileEntry.name;
        content = await fileEntry.text();
        title =
          typeof rawTitle === "string" && rawTitle.trim()
            ? rawTitle.trim()
            : fileEntry.name.replace(/\.(csv|json|txt|md)$/i, "");
      } else {
        title = typeof rawTitle === "string" ? rawTitle : "";
        const rawContent = formData.get("content");
        content = typeof rawContent === "string" ? rawContent : "";
      }
    } else {
      const body = await req.json().catch(() => ({}));
      title = typeof body?.title === "string" ? body.title : "";
      sourceType = typeof body?.sourceType === "string" ? body.sourceType : "note";
      fileName = typeof body?.fileName === "string" && body.fileName.trim() ? body.fileName.trim() : null;
      content = typeof body?.content === "string" ? body.content : "";
    }

    if (content.length > MAX_TRAINING_DOC_CHARS) {
      return NextResponse.json(
        {
          ok: false,
          error: `El contenido supera el máximo de ${MAX_TRAINING_DOC_CHARS.toLocaleString("es-AR")} caracteres.`,
        },
        { status: 413 }
      );
    }

    const doc = await createCaralitaTrainingDoc({
      title,
      sourceType,
      fileName,
      content,
      createdBy: `${user.fullName} (@${user.username})`,
    });

    return NextResponse.json({ ok: true, doc }, { status: 201 });
  } catch (err) {
    if (err instanceof TrainingValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    console.error("[API /api/noc/caralita-training POST]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos guardar el conocimiento operativo." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const user = await requireNocSession();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const body = await req.json().catch(() => ({}));
    const id = Number(body?.id);
    const active = Boolean(body?.active);
    const doc = await toggleCaralitaTrainingDoc(id, active);
    return NextResponse.json({ ok: true, doc });
  } catch (err) {
    if (err instanceof TrainingValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    console.error("[API /api/noc/caralita-training PATCH]:", err);
    return NextResponse.json({ ok: false, error: "No pudimos actualizar el documento." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const user = await requireNocSession();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const qId = req.nextUrl.searchParams.get("id");
    let id = qId ? Number(qId) : NaN;
    if (!Number.isInteger(id)) {
      const body = await req.json().catch(() => ({}));
      id = Number(body?.id);
    }
    await deleteCaralitaTrainingDoc(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof TrainingValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    console.error("[API /api/noc/caralita-training DELETE]:", err);
    return NextResponse.json({ ok: false, error: "No pudimos eliminar el documento." }, { status: 500 });
  }
}
