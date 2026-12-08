import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  NOC_COOKIE_NAME,
  NOC_SESSION_MAX_AGE_SECONDS,
  createNocSessionToken,
  isNocSessionTokenValid,
  verifyNocAccessKey,
} from "@/lib/noc-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const cookieStore = await cookies();
  const current = cookieStore.get(NOC_COOKIE_NAME)?.value;
  return NextResponse.json({
    authenticated: isNocSessionTokenValid(current),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawKey = typeof body?.token === "string" ? body.token : typeof body?.key === "string" ? body.key : "";

    if (!verifyNocAccessKey(rawKey)) {
      return NextResponse.json(
        { ok: false, error: "Llave de acceso inválida. Verificá tu TENANT_TOKEN con el administrador de CARALE." },
        { status: 401 }
      );
    }

    const sessionToken = createNocSessionToken();
    const cookieStore = await cookies();
    cookieStore.set(NOC_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: NOC_SESSION_MAX_AGE_SECONDS,
    });

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch {
    return NextResponse.json({ ok: false, error: "Error procesando la solicitud de acceso." }, { status: 400 });
  }
}

export async function DELETE() {
  const cookieStore = await cookies();
  cookieStore.delete(NOC_COOKIE_NAME);
  return NextResponse.json({ ok: true }, { status: 200 });
}
