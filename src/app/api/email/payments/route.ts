import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { listEmailPayments, listEmailTriage } from "@/lib/email-payments-store";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const status = sp.get("status") || "all";
  const q = sp.get("q") || "";
  const days = Number(sp.get("days") || "14");
  const page = Number(sp.get("page") || "1");
  const limit = Number(sp.get("limit") || "25");
  const includeTriage = sp.get("includeTriage") === "true";

  try {
    const data = await listEmailPayments({
      status,
      q,
      days: Number.isFinite(days) ? days : 14,
      page: Number.isFinite(page) ? page : 1,
      limit: Number.isFinite(limit) ? limit : 25,
    });

    const triage = includeTriage ? await listEmailTriage(100) : undefined;
    return NextResponse.json({ ok: true, ...data, triage });
  } catch (err) {
    console.error("[API /api/email/payments GET]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos cargar el repositorio de Pagos recibidos." },
      { status: 500 }
    );
  }
}
