import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { runGuardedEmailSync } from "@/lib/email-sync-engine";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isAuthorizedByCronSecret(req: NextRequest): boolean {
  const configured = process.env.CRON_SECRET?.trim();
  if (!configured) return false;
  const headerSecret = req.headers.get("x-cron-secret")?.trim();
  const authHeader = req.headers.get("authorization")?.trim();
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  return headerSecret === configured || bearer === configured;
}

export async function POST(req: NextRequest) {
  let authorized = isAuthorizedByCronSecret(req);

  if (!authorized) {
    const cookieStore = await cookies();
    const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
    const user = parseNocSessionToken(token);
    if (user) authorized = true;
  }

  if (!authorized) {
    return NextResponse.json(
      { ok: false, error: "Autorización requerida (sesión NOC o x-cron-secret válido)." },
      { status: 401 }
    );
  }

  try {
    let maxEmails: number | undefined;
    let days: number | undefined;
    try {
      const body = await req.json();
      if (typeof body?.maxEmails === "number") maxEmails = body.maxEmails;
      if (typeof body?.days === "number") days = body.days;
    } catch {
      // Body opcional
    }

    const result = await runGuardedEmailSync({ maxEmails, days });
    const status = result.ok ? (result.partial ? 202 : 200) : 500;
    return NextResponse.json(result, { status });
  } catch (err) {
    console.error("[API /api/email/sync POST]:", err);
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "Error ejecutando sincronización de correo.",
      },
      { status: 500 }
    );
  }
}
