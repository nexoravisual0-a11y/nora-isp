import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { draftCaralitaEmailReply } from "@/lib/email-service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const from = typeof body?.from === "string" ? body.from.trim() : "Cliente";
    const subject = typeof body?.subject === "string" ? body.subject.trim() : "Consulta";
    const emailBody = typeof body?.body === "string" ? body.body.trim() : "";
    const operatorNotes = typeof body?.operatorNotes === "string" ? body.operatorNotes.trim() : undefined;

    if (!emailBody) {
      return NextResponse.json({ ok: false, error: "Falta el contenido del correo original." }, { status: 400 });
    }

    const draft = await draftCaralitaEmailReply({
      from,
      subject,
      body: emailBody,
      operatorNotes,
    });

    return NextResponse.json({ ok: true, draft });
  } catch (err) {
    console.error("[API /api/email/draft POST]:", err);
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "No pudimos generar el borrador con Caralita IA.",
      },
      { status: 500 }
    );
  }
}
