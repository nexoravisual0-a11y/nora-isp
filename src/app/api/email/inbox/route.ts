import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { fetchInboxEmails } from "@/lib/email-service";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  const limitParam = Number(req.nextUrl.searchParams.get("limit") || "20");
  // Política estricta: solo INBOX dentro de la ventana operativa de 3 días
  const folder = "INBOX";
  const unseenOnly = req.nextUrl.searchParams.get("unseenOnly") === "true";

  try {
    const result = await fetchInboxEmails({
      limit: Number.isFinite(limitParam) ? limitParam : 20,
      folder,
      unseenOnly,
      days: 3,
    });
    return NextResponse.json({ ok: true, ...result }, { status: result.partial ? 202 : 200 });
  } catch (err) {
    console.error("[API /api/email/inbox GET]:", err);
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "No pudimos leer la casilla sac.carale@gmail.com.",
      },
      { status: 500 }
    );
  }
}
