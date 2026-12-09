import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import {
  NOC_COOKIE_NAME,
  type NocSessionUser,
  type NocUserRole,
  isAdminOrSuperAdmin,
  isDemoPinEnabled,
  isValidNocRole,
  parseNocSessionToken,
} from "@/lib/noc-auth";
import {
  NocUserValidationError,
  createNocUser,
  deleteNocUser,
  listNocUsers,
  updateNocUser,
} from "@/lib/noc-users-store";

export const dynamic = "force-dynamic";

async function requireSession(): Promise<
  { ok: true; user: NocSessionUser } | { ok: false; response: NextResponse }
> {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Sesión no válida o expirada. Volvé a iniciar sesión en el NOC." },
        { status: 401 }
      ),
    };
  }
  return { ok: true, user };
}

function requireAdmin(user: NocSessionUser): NextResponse | null {
  if (!isAdminOrSuperAdmin(user.role)) {
    return NextResponse.json(
      {
        ok: false,
        error: "Solo usuarios con rol Administrador o Super Admin pueden gestionar accesos del NOC.",
      },
      { status: 403 }
    );
  }
  return null;
}

export async function GET() {
  const session = await requireSession();
  if (!session.ok) return session.response;

  try {
    const users = await listNocUsers();
    return NextResponse.json({
      ok: true,
      currentUser: session.user,
      demoPinEnabled: isDemoPinEnabled(),
      users,
    });
  } catch (err) {
    console.error("[API /api/noc/users GET] Error:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos cargar el listado de usuarios del NOC." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const session = await requireSession();
  if (!session.ok) return session.response;

  const adminError = requireAdmin(session.user);
  if (adminError) return adminError;

  try {
    const body = await req.json().catch(() => ({}));
    const username = typeof body?.username === "string" ? body.username : "";
    const fullName = typeof body?.fullName === "string" ? body.fullName : "";
    const sector = typeof body?.sector === "string" ? body.sector : "Operaciones NOC";
    const role: NocUserRole = isValidNocRole(body?.role) ? body.role : "operador";
    const password = typeof body?.password === "string" ? body.password : "";

    const created = await createNocUser({ username, fullName, role, sector, password }, session.user);
    return NextResponse.json({ ok: true, user: created }, { status: 201 });
  } catch (err) {
    if (err instanceof NocUserValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    console.error("[API /api/noc/users POST] Error:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos crear el usuario. Verificá los datos e intentá nuevamente." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const session = await requireSession();
  if (!session.ok) return session.response;

  const adminError = requireAdmin(session.user);
  if (adminError) return adminError;

  try {
    const body = await req.json().catch(() => ({}));
    const id = Number(body?.id);
    const patch: {
      fullName?: string;
      role?: NocUserRole;
      sector?: string;
      active?: boolean;
      password?: string;
    } = {};

    if (typeof body?.fullName === "string") patch.fullName = body.fullName;
    if (typeof body?.role === "string" && isValidNocRole(body.role)) patch.role = body.role;
    if (typeof body?.sector === "string") patch.sector = body.sector;
    if (typeof body?.active === "boolean") patch.active = body.active;
    if (typeof body?.password === "string" && body.password.length > 0) patch.password = body.password;

    const updated = await updateNocUser(id, patch, session.user);
    return NextResponse.json({ ok: true, user: updated }, { status: 200 });
  } catch (err) {
    if (err instanceof NocUserValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    console.error("[API /api/noc/users PATCH] Error:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos actualizar el usuario." },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const session = await requireSession();
  if (!session.ok) return session.response;

  const adminError = requireAdmin(session.user);
  if (adminError) return adminError;

  try {
    const queryId = req.nextUrl.searchParams.get("id");
    let id = queryId ? Number(queryId) : NaN;
    if (!Number.isInteger(id)) {
      const body = await req.json().catch(() => ({}));
      id = Number(body?.id);
    }

    await deleteNocUser(id, session.user);
    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    if (err instanceof NocUserValidationError) {
      return NextResponse.json({ ok: false, error: err.message }, { status: err.status });
    }
    console.error("[API /api/noc/users DELETE] Error:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos eliminar el usuario." },
      { status: 500 }
    );
  }
}
