import { NextResponse } from "next/server";
import { getPublicIntegrationsSnapshot } from "@/lib/carale-integrations-store";

export const dynamic = "force-dynamic";

/**
 * Endpoint público de solo lectura para el portal corporativo (carale.ar).
 * Devuelve ÚNICAMENTE canales y métodos de pago marcados como Activos con sus datos públicos.
 * Jamás expone tokens, claves API ni secretos.
 */
export async function GET() {
  try {
    const snapshot = await getPublicIntegrationsSnapshot();
    return NextResponse.json({
      ok: true,
      ...snapshot,
    });
  } catch {
    return NextResponse.json({
      ok: true,
      socialLinks: [],
      payments: {
        bankTransfer: null,
        mercadoPago: null,
      },
    });
  }
}
