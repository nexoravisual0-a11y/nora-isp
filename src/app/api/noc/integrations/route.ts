import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, isAdminOrSuperAdmin, parseNocSessionToken } from "@/lib/noc-auth";
import {
  type CaraleIntegrationsFullConfig,
  getMaskedIntegrationsForAdmin,
  saveIntegrationsFromAdmin,
} from "@/lib/carale-integrations-store";

export const dynamic = "force-dynamic";

function resolveWebhookUrls(req: NextRequest) {
  const origin =
    process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, "") ||
    req.nextUrl.origin ||
    "https://www.carale.ar";

  return {
    metaWhatsapp: `${origin}/api/webhooks/whatsapp`,
    mercadoPago: `${origin}/api/webhooks/mercadopago`,
  };
}

export async function GET(req: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const config = await getMaskedIntegrationsForAdmin();
    return NextResponse.json({
      ok: true,
      canEdit: isAdminOrSuperAdmin(user.role),
      config,
      webhookUrls: resolveWebhookUrls(req),
    });
  } catch (err) {
    console.error("[API /api/noc/integrations GET]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos cargar la configuración de integraciones." },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  if (!isAdminOrSuperAdmin(user.role)) {
    return NextResponse.json(
      { ok: false, error: "Solo Administradores pueden modificar integraciones, claves API y métodos de pago." },
      { status: 403 }
    );
  }

  try {
    const body = await req.json().catch(() => ({}));
    const incoming = (body?.config || body) as Partial<CaraleIntegrationsFullConfig>;
    const maskedUpdated = await saveIntegrationsFromAdmin(incoming);
    return NextResponse.json({
      ok: true,
      config: maskedUpdated,
      webhookUrls: resolveWebhookUrls(req),
    });
  } catch (err) {
    console.error("[API /api/noc/integrations PUT]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos guardar las integraciones." },
      { status: 500 }
    );
  }
}
