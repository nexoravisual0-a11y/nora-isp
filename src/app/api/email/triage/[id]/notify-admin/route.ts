import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { getEmailTriageById } from "@/lib/email-payments-store";
import { mirrorTriageRecordToAdminWhatsApp } from "@/lib/email-sync-engine";

export const dynamic = "force-dynamic";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const { id: rawId } = await context.params;
    const id = Number(rawId);
    if (!Number.isFinite(id) || id <= 0) {
      return NextResponse.json({ ok: false, error: "ID de registro inválido." }, { status: 400 });
    }

    const record = await getEmailTriageById(id);
    if (!record) {
      return NextResponse.json({ ok: false, error: "Registro no encontrado." }, { status: 404 });
    }

    const result = await mirrorTriageRecordToAdminWhatsApp(record);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    console.error("[API /api/email/triage/[id]/notify-admin POST]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos enviar el aviso por WhatsApp en este momento." },
      { status: 500 }
    );
  }
}
