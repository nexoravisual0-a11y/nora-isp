import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { getEmailConfigStatus, verifyEmailConnection } from "@/lib/email-service";
import {
  getMaxAutoRepliesPerDay,
  getPersistentSyncState,
  isWithinBusinessHours,
  setPersistentAutoReply,
  setPersistentMoveClassified,
  setPersistentNotifyPerInteraction,
} from "@/lib/email-payments-store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  const url = new URL(req.url);
  const verify = url.searchParams.get("verify") === "true";
  const syncState = await getPersistentSyncState();
  const fallbackWindowFrom = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const bh = isWithinBusinessHours(
    syncState.business_hour_start,
    syncState.business_hour_end,
    syncState.business_timezone
  );
  const config = {
    ...getEmailConfigStatus(),
    email_sync_enabled: syncState.email_sync_enabled,
    auto_reply_enabled: syncState.auto_reply_enabled,
    move_classified_in_gmail: syncState.move_classified_in_gmail,
    notify_per_interaction: syncState.notify_per_interaction,
    admin_wa_mirror_enabled: syncState.admin_wa_mirror_enabled,
    admin_wa_mirror_scope: syncState.admin_wa_mirror_scope,
    auto_replies_today: syncState.auto_replies_sent_today,
    max_auto_replies_per_day: syncState.max_auto_replies_per_day || getMaxAutoRepliesPerDay(),
    business_hours_only: syncState.business_hours_only,
    business_hour_start: syncState.business_hour_start,
    business_hour_end: syncState.business_hour_end,
    business_timezone: syncState.business_timezone,
    within_business_hours: bh.within,
    admin_limit_alert_sent_date: syncState.admin_limit_alert_sent_date,
    sync_window_from: syncState.sync_window_from || fallbackWindowFrom,
    lookback_days: syncState.lookback_days || 3,
    unread_only: syncState.unread_only ?? true,
    last_sync_at: syncState.last_sync_at,
    last_sync_summary: syncState.last_sync_summary,
  };

  if (!verify) {
    return NextResponse.json({ ok: true, config });
  }

  const check = await verifyEmailConnection();
  return NextResponse.json({
    ok: check.ok,
    config,
    verification: check,
  });
}

export async function PUT(req: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const hasAutoReply = typeof body?.auto_reply_enabled === "boolean";
    const hasMoveGmail = typeof body?.move_classified_in_gmail === "boolean";
    const hasNotify = typeof body?.notify_per_interaction === "boolean";

    if (!hasAutoReply && !hasMoveGmail && !hasNotify) {
      return NextResponse.json(
        {
          ok: false,
          error: "Enviá auto_reply_enabled, move_classified_in_gmail o notify_per_interaction (boolean).",
        },
        { status: 400 }
      );
    }

    if (hasAutoReply) {
      await setPersistentAutoReply(body.auto_reply_enabled);
    }
    if (hasMoveGmail) {
      await setPersistentMoveClassified(body.move_classified_in_gmail);
    }
    if (hasNotify) {
      await setPersistentNotifyPerInteraction(body.notify_per_interaction);
    }

    const syncState = await getPersistentSyncState();
    const config = {
      ...getEmailConfigStatus(),
      auto_reply_enabled: syncState.auto_reply_enabled,
      move_classified_in_gmail: syncState.move_classified_in_gmail,
      notify_per_interaction: syncState.notify_per_interaction,
      auto_replies_today: syncState.auto_replies_sent_today,
      max_auto_replies_per_day: getMaxAutoRepliesPerDay(),
    };

    return NextResponse.json({
      ok: true,
      config,
      auto_reply_enabled: syncState.auto_reply_enabled,
      move_classified_in_gmail: syncState.move_classified_in_gmail,
      notify_per_interaction: syncState.notify_per_interaction,
    });
  } catch (err) {
    console.error("[API /api/email/status PUT]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos actualizar la configuración de correo." },
      { status: 500 }
    );
  }
}
