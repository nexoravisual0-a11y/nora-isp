import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { sendEmail } from "@/lib/email-service";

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
    const to = typeof body?.to === "string" ? body.to.trim() : "";
    const subject = typeof body?.subject === "string" ? body.subject.trim() : "";
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    const inReplyTo = typeof body?.inReplyTo === "string" ? body.inReplyTo.trim() : undefined;
    const references = typeof body?.references === "string" ? body.references.trim() : undefined;

    if (!to || !to.includes("@")) {
      return NextResponse.json({ ok: false, error: "Ingresá un destinatario de correo válido." }, { status: 400 });
    }
    if (!subject) {
      return NextResponse.json({ ok: false, error: "Ingresá un asunto para el correo." }, { status: 400 });
    }
    if (!text) {
      return NextResponse.json({ ok: false, error: "El cuerpo del mensaje no puede estar vacío." }, { status: 400 });
    }

    const result = await sendEmail({ to, subject, text, inReplyTo, references });
    return NextResponse.json(result);
  } catch (err) {
    console.error("[API /api/email/send POST]:", err);
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "No pudimos enviar el correo desde sac.carale@gmail.com.",
      },
      { status: 500 }
    );
  }
}
