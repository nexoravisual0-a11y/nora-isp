import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { updateEmailPayment, type PaymentStatus } from "@/lib/email-payments-store";

export const dynamic = "force-dynamic";

const ALLOWED_STATUSES: PaymentStatus[] = [
  "pendiente_compromiso",
  "en_revision_ispcube",
  "conciliado",
  "observado_duplicado",
];

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  const { id: rawId } = await context.params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return NextResponse.json({ ok: false, error: "ID de pago inválido." }, { status: 400 });
  }

  try {
    const body = await req.json();
    const status = typeof body?.status === "string" ? (body.status as PaymentStatus) : undefined;
    if (status && !ALLOWED_STATUSES.includes(status)) {
      return NextResponse.json({ ok: false, error: "Estado inválido." }, { status: 400 });
    }

    const notes = typeof body?.notes === "string" ? body.notes.trim() : undefined;
    const extendCommitment48h = Boolean(body?.extendCommitment48h);

    const updated = await updateEmailPayment(id, {
      status,
      notes,
      extendCommitment48h,
      updated_by: user.fullName || user.username || "Operador NOC",
    });

    if (!updated) {
      return NextResponse.json({ ok: false, error: "Registro no encontrado." }, { status: 404 });
    }

    return NextResponse.json({ ok: true, payment: updated });
  } catch (err) {
    console.error("[API /api/email/payments/:id PATCH]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos actualizar el registro de pago." },
      { status: 500 }
    );
  }
}
