import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import {
  getPersistentSyncState,
  updatePersistentEmailSettings,
} from "@/lib/email-payments-store";

export const dynamic = "force-dynamic";

async function requireNocUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  return parseNocSessionToken(token);
}

export async function GET() {
  const user = await requireNocUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const state = await getPersistentSyncState();
    return NextResponse.json({
      ok: true,
      settings: {
        email_sync_enabled: state.email_sync_enabled,
        auto_reply_enabled: state.auto_reply_enabled,
        move_classified_in_gmail: state.move_classified_in_gmail,
        notify_per_interaction: state.notify_per_interaction,
        max_auto_replies_per_day: state.max_auto_replies_per_day,
        auto_replies_sent_today: state.auto_replies_sent_today,
        last_sync_at: state.last_sync_at,
      },
    });
  } catch (err) {
    console.error("[API /api/email/settings GET]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos leer la configuración de correo." },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const user = await requireNocUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const partial: {
      email_sync_enabled?: boolean;
      auto_reply_enabled?: boolean;
      move_classified_in_gmail?: boolean;
      notify_per_interaction?: boolean;
      max_auto_replies_per_day?: number;
    } = {};

    if (typeof body?.email_sync_enabled === "boolean") {
      partial.email_sync_enabled = body.email_sync_enabled;
    }
    if (typeof body?.auto_reply_enabled === "boolean") {
      partial.auto_reply_enabled = body.auto_reply_enabled;
    }
    if (typeof body?.move_classified_in_gmail === "boolean") {
      partial.move_classified_in_gmail = body.move_classified_in_gmail;
    }
    if (typeof body?.notify_per_interaction === "boolean") {
      partial.notify_per_interaction = body.notify_per_interaction;
    }
    if (
      typeof body?.max_auto_replies_per_day === "number" &&
      Number.isFinite(body.max_auto_replies_per_day) &&
      body.max_auto_replies_per_day > 0
    ) {
      partial.max_auto_replies_per_day = body.max_auto_replies_per_day;
    }

    if (Object.keys(partial).length === 0) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "Enviá al menos un campo válido (email_sync_enabled, auto_reply_enabled, move_classified_in_gmail, notify_per_interaction o max_auto_replies_per_day).",
        },
        { status: 400 }
      );
    }

    const updated = await updatePersistentEmailSettings(partial);
    return NextResponse.json({
      ok: true,
      settings: {
        email_sync_enabled: updated.email_sync_enabled,
        auto_reply_enabled: updated.auto_reply_enabled,
        move_classified_in_gmail: updated.move_classified_in_gmail,
        notify_per_interaction: updated.notify_per_interaction,
        max_auto_replies_per_day: updated.max_auto_replies_per_day,
        auto_replies_sent_today: updated.auto_replies_sent_today,
        last_sync_at: updated.last_sync_at,
      },
    });
  } catch (err) {
    console.error("[API /api/email/settings PATCH]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos actualizar la configuración de correo." },
      { status: 500 }
    );
  }
}
