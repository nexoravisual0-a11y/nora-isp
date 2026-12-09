import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  NOC_COOKIE_NAME,
  NOC_SESSION_MAX_AGE_SECONDS,
  type NocSessionUser,
  createNocSessionToken,
  isDemoPinEnabled,
  parseNocSessionToken,
  verifyNocAccessKey,
} from "@/lib/noc-auth";
import { authenticateNocUser } from "@/lib/noc-users-store";

export const dynamic = "force-dynamic";

export async function GET() {
  const cookieStore = await cookies();
  const current = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(current);

  return NextResponse.json({
    authenticated: Boolean(user),
    user,
    demoPinEnabled: isDemoPinEnabled(),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawUsername = typeof body?.username === "string" ? body.username.trim() : "";
    const rawPassword = typeof body?.password === "string" ? body.password : "";
    const rawKey =
      typeof body?.token === "string"
        ? body.token
        : typeof body?.key === "string"
        ? body.key
        : "";

    let sessionUser: NocSessionUser | null = null;

    if (rawUsername || rawPassword) {
      const authResult = await authenticateNocUser(rawUsername, rawPassword);
      if (!authResult.ok) {
        return NextResponse.json(
          { ok: false, error: authResult.error },
          { status: 401 }
        );
      }
      sessionUser = authResult.user;
    } else if (rawKey.trim()) {
      if (!verifyNocAccessKey(rawKey)) {
        return NextResponse.json(
          {
            ok: false,
            error:
              "PIN o llave maestra inválida. Ingresá con tu usuario asignado o verificá el PIN con Dirección de CARALE.",
          },
          { status: 401 }
        );
      }
      sessionUser = {
        id: null,
        username: "direccion.carale",
        fullName: "Dirección CARALE",
        role: "admin",
        sector: "Dirección",
        authType: "master_key",
      };
    } else {
      return NextResponse.json(
        { ok: false, error: "Ingresá tu usuario y contraseña o un PIN / llave maestra válida." },
        { status: 400 }
      );
    }

    const sessionToken = createNocSessionToken(sessionUser);
    const cookieStore = await cookies();
    cookieStore.set(NOC_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: NOC_SESSION_MAX_AGE_SECONDS,
    });

    return NextResponse.json({ ok: true, user: sessionUser }, { status: 200 });
  } catch (err) {
    console.error("[NOC Auth POST] Error:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos procesar el ingreso en este momento." },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const cookieStore = await cookies();
  cookieStore.delete(NOC_COOKIE_NAME);
  return NextResponse.json({ ok: true }, { status: 200 });
}
