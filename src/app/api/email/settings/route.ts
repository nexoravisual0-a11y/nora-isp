import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import {
  getPersistentSyncState,
  isWithinBusinessHours,
  updatePersistentEmailSettings,
  type AdminWhatsAppMirrorScope,
  type EmailSyncState,
} from "@/lib/email-payments-store";

export const dynamic = "force-dynamic";

async function requireNocUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  return parseNocSessionToken(token);
}

function serializeSettings(state: EmailSyncState) {
  const bh = isWithinBusinessHours(
    state.business_hour_start,
    state.business_hour_end,
    state.business_timezone
  );
  return {
    email_sync_enabled: state.email_sync_enabled,
    auto_reply_enabled: state.auto_reply_enabled,
    move_classified_in_gmail: state.move_classified_in_gmail,
    notify_per_interaction: state.notify_per_interaction,
    admin_wa_mirror_enabled: state.admin_wa_mirror_enabled,
    admin_wa_mirror_scope: state.admin_wa_mirror_scope,
    max_auto_replies_per_day: state.max_auto_replies_per_day,
    auto_replies_sent_today: state.auto_replies_sent_today,
    business_hours_only: state.business_hours_only,
    business_hour_start: state.business_hour_start,
    business_hour_end: state.business_hour_end,
    business_timezone: state.business_timezone,
    admin_limit_alert_sent_date: state.admin_limit_alert_sent_date,
    within_business_hours: bh.within,
    current_business_hour: bh.currentHour,
    last_sync_at: state.last_sync_at,
  };
}

export async function GET() {
  const user = await requireNocUser();
  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const state = await getPersistentSyncState();
    return NextResponse.json({ ok: true, settings: serializeSettings(state) });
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
      admin_wa_mirror_enabled?: boolean;
      admin_wa_mirror_scope?: AdminWhatsAppMirrorScope;
      max_auto_replies_per_day?: number;
      business_hours_only?: boolean;
      business_hour_start?: number;
      business_hour_end?: number;
      business_timezone?: string;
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
    if (typeof body?.admin_wa_mirror_enabled === "boolean") {
      partial.admin_wa_mirror_enabled = body.admin_wa_mirror_enabled;
    }
    if (
      body?.admin_wa_mirror_scope === "important_only" ||
      body?.admin_wa_mirror_scope === "all_replied"
    ) {
      partial.admin_wa_mirror_scope = body.admin_wa_mirror_scope;
    }
    if (
      typeof body?.max_auto_replies_per_day === "number" &&
      Number.isFinite(body.max_auto_replies_per_day) &&
      body.max_auto_replies_per_day > 0
    ) {
      partial.max_auto_replies_per_day = body.max_auto_replies_per_day;
    }
    if (typeof body?.business_hours_only === "boolean") {
      partial.business_hours_only = body.business_hours_only;
    }
    if (typeof body?.business_hour_start === "number" && Number.isFinite(body.business_hour_start)) {
      partial.business_hour_start = body.business_hour_start;
    }
    if (typeof body?.business_hour_end === "number" && Number.isFinite(body.business_hour_end)) {
      partial.business_hour_end = body.business_hour_end;
    }
    if (typeof body?.business_timezone === "string" && body.business_timezone.trim()) {
      partial.business_timezone = body.business_timezone.trim();
    }

    if (Object.keys(partial).length === 0) {
      return NextResponse.json(
        { ok: false, error: "Enviá al menos un campo de configuración válido." },
        { status: 400 }
      );
    }

    const updated = await updatePersistentEmailSettings(partial);
    return NextResponse.json({ ok: true, settings: serializeSettings(updated) });
  } catch (err) {
    console.error("[API /api/email/settings PATCH]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos actualizar la configuración de correo." },
      { status: 500 }
    );
  }
}
