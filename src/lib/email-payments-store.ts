import { sql, isDemoMode } from "@/lib/db";

export type PaymentStatus =
  | "pendiente_compromiso"
  | "en_revision_ispcube"
  | "conciliado"
  | "observado_duplicado";

export type TriageFlowType =
  | "rebote_saldo_deudor"
  | "respuesta_sin_comprobante"
  | "comprobante_pago"
  | "otro";

export type BounceReason =
  | "buzon_lleno"
  | "direccion_invalida"
  | "rechazo_servidor"
  | "otro";

export type AdminWhatsAppMirrorScope = "important_only" | "all_replied";
export type AdminWhatsAppDeliveryStatus = "sent" | "failed" | "pending";

export interface EmailPaymentRecord {
  id: number;
  message_id: string;
  attachment_hash: string | null;
  from_email: string;
  subject: string;
  received_at: string;
  amount_hint: string | null;
  attachment_names: string[];
  gmail_thread_url: string;
  status: PaymentStatus;
  commitment_due_at: string;
  admin_whatsapp_target: string;
  notes: string;
  updated_by: string | null;
  updated_at: string;
  retry_count: number;
}

export interface EmailTriageRecord {
  id: number;
  uid: number | null;
  message_id: string;
  from_email: string;
  subject: string;
  received_at: string;
  flow_type: TriageFlowType;
  proposed_action: string;
  proposed_reply: string | null;
  bounced_recipient: string | null;
  bounce_reason: BounceReason | null;
  gmail_label: string | null;
  replied_at: string | null;
  admin_wa_status: AdminWhatsAppDeliveryStatus | null;
  admin_wa_sent_at: string | null;
  admin_wa_error: string | null;
  status: string;
  retry_count: number;
  last_error: string | null;
  updated_at: string;
}

export interface EmailSyncState {
  last_uid: number;
  last_message_id: string | null;
  sync_in_progress_until: string | null;
  email_sync_enabled: boolean;
  auto_reply_enabled: boolean;
  move_classified_in_gmail: boolean;
  notify_per_interaction: boolean;
  admin_wa_mirror_enabled: boolean;
  admin_wa_mirror_scope: AdminWhatsAppMirrorScope;
  max_auto_replies_per_day: number;
  auto_replies_sent_today: number;
  auto_replies_date: string | null;
  business_hours_only: boolean;
  business_hour_start: number;
  business_hour_end: number;
  business_timezone: string;
  admin_limit_alert_sent_date: string | null;
  sync_window_from: string | null;
  lookback_days: number;
  unread_only: boolean;
  last_sync_at: string | null;
  last_sync_summary: Record<string, unknown> | null;
}

let schemaInitialized = false;

// Fallback en memoria únicamente para DEMO_MODE sin DATABASE_URL
const memorySyncState: EmailSyncState = {
  last_uid: 0,
  last_message_id: null,
  sync_in_progress_until: null,
  email_sync_enabled: true,
  auto_reply_enabled: false,
  move_classified_in_gmail: false,
  notify_per_interaction: false,
  admin_wa_mirror_enabled: false,
  admin_wa_mirror_scope: "important_only",
  max_auto_replies_per_day: 50,
  auto_replies_sent_today: 0,
  auto_replies_date: null,
  business_hours_only: true,
  business_hour_start: 10,
  business_hour_end: 18,
  business_timezone: "America/Argentina/Buenos_Aires",
  admin_limit_alert_sent_date: null,
  sync_window_from: null,
  lookback_days: 3,
  unread_only: true,
  last_sync_at: null,
  last_sync_summary: null,
};
const memoryPayments: EmailPaymentRecord[] = [];
const memoryTriage: EmailTriageRecord[] = [];

export async function ensureEmailTables(): Promise<void> {
  if (isDemoMode || schemaInitialized) return;

  await sql`
    CREATE TABLE IF NOT EXISTS carale_email_sync_state (
      id INTEGER PRIMARY KEY DEFAULT 1,
      last_uid INTEGER NOT NULL DEFAULT 0,
      last_message_id TEXT,
      sync_in_progress_until TIMESTAMPTZ,
      auto_reply_enabled BOOLEAN NOT NULL DEFAULT FALSE,
      move_classified_in_gmail BOOLEAN NOT NULL DEFAULT FALSE,
      last_sync_at TIMESTAMPTZ,
      last_sync_summary JSONB,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    INSERT INTO carale_email_sync_state (id, last_uid, auto_reply_enabled)
    VALUES (1, 0, FALSE)
    ON CONFLICT (id) DO NOTHING
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS carale_email_payments (
      id SERIAL PRIMARY KEY,
      message_id TEXT UNIQUE NOT NULL,
      attachment_hash TEXT,
      from_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      received_at TIMESTAMPTZ NOT NULL,
      amount_hint TEXT,
      attachment_names JSONB NOT NULL DEFAULT '[]'::jsonb,
      gmail_thread_url TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pendiente_compromiso',
      commitment_due_at TIMESTAMPTZ NOT NULL,
      admin_whatsapp_target TEXT NOT NULL DEFAULT '+54 9 11 6689-6008',
      notes TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_carale_email_payments_status
    ON carale_email_payments (status)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_carale_email_payments_att_hash
    ON carale_email_payments (attachment_hash)
  `;

  await sql`
    CREATE INDEX IF NOT EXISTS idx_carale_email_payments_received_at
    ON carale_email_payments (received_at DESC)
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS carale_email_triage (
      id SERIAL PRIMARY KEY,
      uid INTEGER,
      message_id TEXT UNIQUE NOT NULL,
      from_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      received_at TIMESTAMPTZ NOT NULL,
      flow_type TEXT NOT NULL,
      proposed_action TEXT NOT NULL,
      proposed_reply TEXT,
      bounced_recipient TEXT,
      bounce_reason TEXT,
      gmail_label TEXT,
      status TEXT NOT NULL DEFAULT 'pendiente',
      retry_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  // Migraciones idempotentes para tablas ya existentes
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS email_sync_enabled BOOLEAN NOT NULL DEFAULT TRUE`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS move_classified_in_gmail BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS notify_per_interaction BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS admin_wa_mirror_enabled BOOLEAN NOT NULL DEFAULT FALSE`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS admin_wa_mirror_scope TEXT NOT NULL DEFAULT 'important_only'`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS max_auto_replies_per_day INTEGER NOT NULL DEFAULT 50`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS business_hours_only BOOLEAN NOT NULL DEFAULT TRUE`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS business_hour_start INTEGER NOT NULL DEFAULT 10`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS business_hour_end INTEGER NOT NULL DEFAULT 18`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS business_timezone TEXT NOT NULL DEFAULT 'America/Argentina/Buenos_Aires'`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS admin_limit_alert_sent_date TEXT`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS sync_window_from TIMESTAMPTZ`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS lookback_days INTEGER NOT NULL DEFAULT 3`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS unread_only BOOLEAN NOT NULL DEFAULT TRUE`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS auto_replies_sent_today INTEGER NOT NULL DEFAULT 0`;
  await sql`ALTER TABLE carale_email_sync_state ADD COLUMN IF NOT EXISTS auto_replies_date TEXT`;
  await sql`ALTER TABLE carale_email_triage ADD COLUMN IF NOT EXISTS bounced_recipient TEXT`;
  await sql`ALTER TABLE carale_email_triage ADD COLUMN IF NOT EXISTS bounce_reason TEXT`;
  await sql`ALTER TABLE carale_email_triage ADD COLUMN IF NOT EXISTS gmail_label TEXT`;
  await sql`ALTER TABLE carale_email_triage ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ`;
  await sql`ALTER TABLE carale_email_triage ADD COLUMN IF NOT EXISTS admin_wa_status TEXT`;
  await sql`ALTER TABLE carale_email_triage ADD COLUMN IF NOT EXISTS admin_wa_sent_at TIMESTAMPTZ`;
  await sql`ALTER TABLE carale_email_triage ADD COLUMN IF NOT EXISTS admin_wa_error TEXT`;
  await sql`
    CREATE INDEX IF NOT EXISTS idx_carale_email_triage_received_at
    ON carale_email_triage (received_at DESC)
  `;

  schemaInitialized = true;
}

export function getTodayDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getMaxAutoRepliesPerDay(): number {
  const raw = Number(process.env.MAX_AUTO_REPLIES_PER_DAY || "50");
  return Number.isFinite(raw) && raw > 0 ? Math.min(Math.max(Math.floor(raw), 10), 100) : 50;
}

export function isWithinBusinessHours(
  hourStart = 10,
  hourEnd = 18,
  timezone = "America/Argentina/Buenos_Aires"
): { within: boolean; currentHour: number } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      hour: "numeric",
      hour12: false,
    }).formatToParts(new Date());
    const hourPart = parts.find((p) => p.type === "hour")?.value;
    const currentHour = Number(hourPart ?? "0") % 24;
    return {
      within: currentHour >= hourStart && currentHour < hourEnd,
      currentHour,
    };
  } catch {
    // Fallback a UTC-3 (Argentina) si la zona horaria falla
    const currentHour = (new Date().getUTCHours() + 21) % 24;
    return {
      within: currentHour >= hourStart && currentHour < hourEnd,
      currentHour,
    };
  }
}

export async function getPersistentSyncState(): Promise<EmailSyncState> {
  const today = getTodayDateKey();
  if (isDemoMode) {
    const count = memorySyncState.auto_replies_date === today ? memorySyncState.auto_replies_sent_today : 0;
    return { ...memorySyncState, auto_replies_sent_today: count };
  }
  await ensureEmailTables();
  const rows = await sql`
    SELECT last_uid, last_message_id, sync_in_progress_until, email_sync_enabled,
           auto_reply_enabled, move_classified_in_gmail, notify_per_interaction,
           admin_wa_mirror_enabled, admin_wa_mirror_scope,
           max_auto_replies_per_day, auto_replies_sent_today, auto_replies_date,
           business_hours_only, business_hour_start, business_hour_end,
           business_timezone, admin_limit_alert_sent_date,
           sync_window_from, lookback_days, unread_only,
           last_sync_at, last_sync_summary
    FROM carale_email_sync_state
    WHERE id = 1
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) {
    return {
      last_uid: 0,
      last_message_id: null,
      sync_in_progress_until: null,
      email_sync_enabled: process.env.EMAIL_SYNC_ENABLED !== "false",
      auto_reply_enabled: process.env.AUTO_REPLY_ENABLED === "true",
      move_classified_in_gmail: process.env.MOVE_CLASSIFIED_IN_GMAIL === "true",
      notify_per_interaction: false,
      admin_wa_mirror_enabled: false,
      admin_wa_mirror_scope: "important_only",
      max_auto_replies_per_day: getMaxAutoRepliesPerDay(),
      auto_replies_sent_today: 0,
      auto_replies_date: today,
      business_hours_only: true,
      business_hour_start: 10,
      business_hour_end: 18,
      business_timezone: "America/Argentina/Buenos_Aires",
      admin_limit_alert_sent_date: null,
      sync_window_from: null,
      lookback_days: 3,
      unread_only: true,
      last_sync_at: null,
      last_sync_summary: null,
    };
  }
  const storedDate = row.auto_replies_date ? String(row.auto_replies_date) : null;
  const sentToday = storedDate === today ? Number(row.auto_replies_sent_today || 0) : 0;
  const dbMaxReplies = Number(row.max_auto_replies_per_day);
  const dbLookback = Number(row.lookback_days);
  const dbStart = Number(row.business_hour_start);
  const dbEnd = Number(row.business_hour_end);
  return {
    last_uid: Number(row.last_uid || 0),
    last_message_id: row.last_message_id ? String(row.last_message_id) : null,
    sync_in_progress_until: row.sync_in_progress_until
      ? new Date(row.sync_in_progress_until).toISOString()
      : null,
    email_sync_enabled: row.email_sync_enabled !== undefined ? Boolean(row.email_sync_enabled) : true,
    auto_reply_enabled: Boolean(row.auto_reply_enabled),
    move_classified_in_gmail: Boolean(row.move_classified_in_gmail),
    notify_per_interaction: Boolean(row.notify_per_interaction),
    admin_wa_mirror_enabled: Boolean(row.admin_wa_mirror_enabled),
    admin_wa_mirror_scope:
      row.admin_wa_mirror_scope === "all_replied" ? "all_replied" : "important_only",
    max_auto_replies_per_day:
      Number.isFinite(dbMaxReplies) && dbMaxReplies > 0
        ? Math.min(Math.max(Math.floor(dbMaxReplies), 10), 100)
        : getMaxAutoRepliesPerDay(),
    auto_replies_sent_today: sentToday,
    auto_replies_date: storedDate,
    business_hours_only: row.business_hours_only !== undefined ? Boolean(row.business_hours_only) : true,
    business_hour_start: Number.isFinite(dbStart) ? Math.min(Math.max(Math.floor(dbStart), 0), 23) : 10,
    business_hour_end: Number.isFinite(dbEnd) ? Math.min(Math.max(Math.floor(dbEnd), 1), 24) : 18,
    business_timezone: row.business_timezone ? String(row.business_timezone) : "America/Argentina/Buenos_Aires",
    admin_limit_alert_sent_date: row.admin_limit_alert_sent_date ? String(row.admin_limit_alert_sent_date) : null,
    sync_window_from: row.sync_window_from ? new Date(row.sync_window_from).toISOString() : null,
    lookback_days: Number.isFinite(dbLookback) && dbLookback > 0 ? Math.min(Math.floor(dbLookback), 3) : 3,
    unread_only: row.unread_only !== undefined ? Boolean(row.unread_only) : true,
    last_sync_at: row.last_sync_at ? new Date(row.last_sync_at).toISOString() : null,
    last_sync_summary: (row.last_sync_summary as Record<string, unknown>) || null,
  };
}

export async function markAdminLimitAlertSentToday(): Promise<boolean> {
  const today = getTodayDateKey();
  if (isDemoMode) {
    if (memorySyncState.admin_limit_alert_sent_date === today) return false;
    memorySyncState.admin_limit_alert_sent_date = today;
    return true;
  }
  await ensureEmailTables();
  const rows = await sql`
    UPDATE carale_email_sync_state
    SET admin_limit_alert_sent_date = ${today}, updated_at = NOW()
    WHERE id = 1
      AND (admin_limit_alert_sent_date IS NULL OR admin_limit_alert_sent_date <> ${today})
    RETURNING id
  `;
  return rows.length > 0;
}

export async function updatePersistentEmailSettings(partial: {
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
}): Promise<EmailSyncState> {
  if (isDemoMode) {
    if (typeof partial.email_sync_enabled === "boolean") {
      memorySyncState.email_sync_enabled = partial.email_sync_enabled;
    }
    if (typeof partial.auto_reply_enabled === "boolean") {
      memorySyncState.auto_reply_enabled = partial.auto_reply_enabled;
    }
    if (typeof partial.move_classified_in_gmail === "boolean") {
      memorySyncState.move_classified_in_gmail = partial.move_classified_in_gmail;
    }
    if (typeof partial.notify_per_interaction === "boolean") {
      memorySyncState.notify_per_interaction = partial.notify_per_interaction;
    }
    if (typeof partial.admin_wa_mirror_enabled === "boolean") {
      memorySyncState.admin_wa_mirror_enabled = partial.admin_wa_mirror_enabled;
    }
    if (
      partial.admin_wa_mirror_scope === "important_only" ||
      partial.admin_wa_mirror_scope === "all_replied"
    ) {
      memorySyncState.admin_wa_mirror_scope = partial.admin_wa_mirror_scope;
    }
    if (typeof partial.business_hours_only === "boolean") {
      memorySyncState.business_hours_only = partial.business_hours_only;
    }
    if (typeof partial.business_hour_start === "number" && Number.isFinite(partial.business_hour_start)) {
      memorySyncState.business_hour_start = Math.min(Math.max(Math.floor(partial.business_hour_start), 0), 23);
    }
    if (typeof partial.business_hour_end === "number" && Number.isFinite(partial.business_hour_end)) {
      memorySyncState.business_hour_end = Math.min(Math.max(Math.floor(partial.business_hour_end), 1), 24);
    }
    if (typeof partial.business_timezone === "string" && partial.business_timezone.trim()) {
      memorySyncState.business_timezone = partial.business_timezone.trim();
    }
    if (
      typeof partial.max_auto_replies_per_day === "number" &&
      Number.isFinite(partial.max_auto_replies_per_day) &&
      partial.max_auto_replies_per_day > 0
    ) {
      memorySyncState.max_auto_replies_per_day = Math.min(
        Math.max(Math.floor(partial.max_auto_replies_per_day), 10),
        100
      );
    }
    return getPersistentSyncState();
  }

  await ensureEmailTables();
  const current = await getPersistentSyncState();
  const nextSyncEnabled =
    typeof partial.email_sync_enabled === "boolean"
      ? partial.email_sync_enabled
      : current.email_sync_enabled;
  const nextAutoReply =
    typeof partial.auto_reply_enabled === "boolean"
      ? partial.auto_reply_enabled
      : current.auto_reply_enabled;
  const nextMoveGmail =
    typeof partial.move_classified_in_gmail === "boolean"
      ? partial.move_classified_in_gmail
      : current.move_classified_in_gmail;
  const nextNotify =
    typeof partial.notify_per_interaction === "boolean"
      ? partial.notify_per_interaction
      : current.notify_per_interaction;
  const nextAdminWaMirrorEnabled =
    typeof partial.admin_wa_mirror_enabled === "boolean"
      ? partial.admin_wa_mirror_enabled
      : current.admin_wa_mirror_enabled;
  const nextAdminWaMirrorScope: AdminWhatsAppMirrorScope =
    partial.admin_wa_mirror_scope === "all_replied" ||
    partial.admin_wa_mirror_scope === "important_only"
      ? partial.admin_wa_mirror_scope
      : current.admin_wa_mirror_scope;
  const nextBusinessOnly =
    typeof partial.business_hours_only === "boolean"
      ? partial.business_hours_only
      : current.business_hours_only;
  const nextStart =
    typeof partial.business_hour_start === "number" && Number.isFinite(partial.business_hour_start)
      ? Math.min(Math.max(Math.floor(partial.business_hour_start), 0), 23)
      : current.business_hour_start;
  const nextEnd =
    typeof partial.business_hour_end === "number" && Number.isFinite(partial.business_hour_end)
      ? Math.min(Math.max(Math.floor(partial.business_hour_end), 1), 24)
      : current.business_hour_end;
  const nextTz =
    typeof partial.business_timezone === "string" && partial.business_timezone.trim()
      ? partial.business_timezone.trim()
      : current.business_timezone;
  const nextMaxReplies =
    typeof partial.max_auto_replies_per_day === "number" &&
    Number.isFinite(partial.max_auto_replies_per_day) &&
    partial.max_auto_replies_per_day > 0
      ? Math.min(Math.max(Math.floor(partial.max_auto_replies_per_day), 10), 100)
      : current.max_auto_replies_per_day;

  await sql`
    UPDATE carale_email_sync_state
    SET email_sync_enabled = ${nextSyncEnabled},
        auto_reply_enabled = ${nextAutoReply},
        move_classified_in_gmail = ${nextMoveGmail},
        notify_per_interaction = ${nextNotify},
        admin_wa_mirror_enabled = ${nextAdminWaMirrorEnabled},
        admin_wa_mirror_scope = ${nextAdminWaMirrorScope},
        max_auto_replies_per_day = ${nextMaxReplies},
        business_hours_only = ${nextBusinessOnly},
        business_hour_start = ${nextStart},
        business_hour_end = ${nextEnd},
        business_timezone = ${nextTz},
        updated_at = NOW()
    WHERE id = 1
  `;

  return getPersistentSyncState();
}

export async function setPersistentNotifyPerInteraction(enabled: boolean): Promise<boolean> {
  if (isDemoMode) {
    memorySyncState.notify_per_interaction = enabled;
    return enabled;
  }
  await ensureEmailTables();
  await sql`
    UPDATE carale_email_sync_state
    SET notify_per_interaction = ${enabled}, updated_at = NOW()
    WHERE id = 1
  `;
  return enabled;
}

export async function incrementAutoRepliesToday(): Promise<number> {
  const today = getTodayDateKey();
  if (isDemoMode) {
    if (memorySyncState.auto_replies_date !== today) {
      memorySyncState.auto_replies_date = today;
      memorySyncState.auto_replies_sent_today = 1;
    } else {
      memorySyncState.auto_replies_sent_today += 1;
    }
    return memorySyncState.auto_replies_sent_today;
  }
  await ensureEmailTables();
  const rows = await sql`
    UPDATE carale_email_sync_state
    SET auto_replies_sent_today = CASE
          WHEN auto_replies_date = ${today} THEN auto_replies_sent_today + 1
          ELSE 1
        END,
        auto_replies_date = ${today},
        updated_at = NOW()
    WHERE id = 1
    RETURNING auto_replies_sent_today
  `;
  return Number(rows[0]?.auto_replies_sent_today || 1);
}

export async function hasMessageBeenReplied(messageId: string): Promise<boolean> {
  if (isDemoMode) {
    return memoryTriage.some((t) => t.message_id === messageId && Boolean(t.replied_at));
  }
  await ensureEmailTables();
  const rows = await sql`
    SELECT 1 FROM carale_email_triage
    WHERE message_id = ${messageId} AND replied_at IS NOT NULL
    LIMIT 1
  `;
  return rows.length > 0;
}

export async function markTriageReplied(messageId: string): Promise<void> {
  if (isDemoMode) {
    const rec = memoryTriage.find((t) => t.message_id === messageId);
    if (rec) rec.replied_at = new Date().toISOString();
    return;
  }
  await ensureEmailTables();
  await sql`
    UPDATE carale_email_triage
    SET replied_at = NOW(), updated_at = NOW()
    WHERE message_id = ${messageId}
  `;
}

export async function hasAdminWhatsAppBeenSent(messageId: string): Promise<boolean> {
  if (isDemoMode) {
    return memoryTriage.some(
      (t) =>
        t.message_id === messageId &&
        (t.admin_wa_status === "sent" || Boolean(t.admin_wa_sent_at))
    );
  }
  await ensureEmailTables();
  const rows = await sql`
    SELECT 1 FROM carale_email_triage
    WHERE message_id = ${messageId}
      AND (admin_wa_status = 'sent' OR admin_wa_sent_at IS NOT NULL)
    LIMIT 1
  `;
  return rows.length > 0;
}

export async function markTriageAdminWhatsAppStatus(
  messageId: string,
  status: AdminWhatsAppDeliveryStatus,
  error?: string | null
): Promise<void> {
  const cleanError = error ? String(error).slice(0, 280) : null;
  if (isDemoMode) {
    const rec = memoryTriage.find((t) => t.message_id === messageId);
    if (rec) {
      rec.admin_wa_status = status;
      if (status === "sent") {
        rec.admin_wa_sent_at = new Date().toISOString();
      }
      rec.admin_wa_error = cleanError;
      rec.updated_at = new Date().toISOString();
    }
    return;
  }
  await ensureEmailTables();
  if (status === "sent") {
    await sql`
      UPDATE carale_email_triage
      SET admin_wa_status = 'sent',
          admin_wa_sent_at = NOW(),
          admin_wa_error = NULL,
          updated_at = NOW()
      WHERE message_id = ${messageId}
    `;
  } else {
    await sql`
      UPDATE carale_email_triage
      SET admin_wa_status = ${status},
          admin_wa_error = ${cleanError},
          updated_at = NOW()
      WHERE message_id = ${messageId}
    `;
  }
}

export async function setPersistentAutoReply(enabled: boolean): Promise<boolean> {
  if (isDemoMode) {
    memorySyncState.auto_reply_enabled = enabled;
    return enabled;
  }
  await ensureEmailTables();
  await sql`
    UPDATE carale_email_sync_state
    SET auto_reply_enabled = ${enabled}, updated_at = NOW()
    WHERE id = 1
  `;
  return enabled;
}

export async function setPersistentMoveClassified(enabled: boolean): Promise<boolean> {
  if (isDemoMode) {
    memorySyncState.move_classified_in_gmail = enabled;
    return enabled;
  }
  await ensureEmailTables();
  await sql`
    UPDATE carale_email_sync_state
    SET move_classified_in_gmail = ${enabled}, updated_at = NOW()
    WHERE id = 1
  `;
  return enabled;
}

/**
 * Lock atómico anti-solapamiento (TTL 120s).
 * Retorna true si adquirió el lock; false si ya hay una sincronización en curso.
 */
export async function acquireSyncLock(ttlSeconds = 120): Promise<boolean> {
  if (isDemoMode) {
    const now = Date.now();
    if (
      memorySyncState.sync_in_progress_until &&
      new Date(memorySyncState.sync_in_progress_until).getTime() > now
    ) {
      return false;
    }
    memorySyncState.sync_in_progress_until = new Date(now + ttlSeconds * 1000).toISOString();
    return true;
  }
  await ensureEmailTables();
  const rows = await sql`
    UPDATE carale_email_sync_state
    SET sync_in_progress_until = NOW() + (${ttlSeconds} * INTERVAL '1 second'),
        updated_at = NOW()
    WHERE id = 1
      AND (sync_in_progress_until IS NULL OR sync_in_progress_until < NOW())
    RETURNING id
  `;
  return rows.length > 0;
}

export async function releaseSyncLock(update?: {
  last_uid?: number;
  last_message_id?: string | null;
  sync_window_from?: string | null;
  summary?: Record<string, unknown>;
}): Promise<void> {
  if (isDemoMode) {
    memorySyncState.sync_in_progress_until = null;
    if (typeof update?.last_uid === "number") memorySyncState.last_uid = update.last_uid;
    if (update?.last_message_id) memorySyncState.last_message_id = update.last_message_id;
    if (update?.sync_window_from) memorySyncState.sync_window_from = update.sync_window_from;
    memorySyncState.last_sync_at = new Date().toISOString();
    if (update?.summary) memorySyncState.last_sync_summary = update.summary;
    return;
  }
  await ensureEmailTables();
  await sql`
    UPDATE carale_email_sync_state
    SET sync_in_progress_until = NULL,
        last_uid = COALESCE(${typeof update?.last_uid === "number" ? update.last_uid : null}, last_uid),
        last_message_id = COALESCE(${update?.last_message_id ?? null}, last_message_id),
        sync_window_from = COALESCE(${update?.sync_window_from ?? null}::timestamptz, sync_window_from),
        lookback_days = 3,
        unread_only = TRUE,
        last_sync_at = NOW(),
        last_sync_summary = COALESCE(${update?.summary ? JSON.stringify(update.summary) : null}::jsonb, last_sync_summary),
        updated_at = NOW()
    WHERE id = 1
  `;
}

export async function isMessageAlreadyProcessed(messageId: string): Promise<boolean> {
  if (isDemoMode) {
    return (
      memoryTriage.some((t) => t.message_id === messageId && t.status !== "error") ||
      memoryPayments.some((p) => p.message_id === messageId)
    );
  }
  await ensureEmailTables();
  const rows = await sql`
    SELECT 1 FROM carale_email_triage
    WHERE message_id = ${messageId} AND (status <> 'error' OR retry_count >= 3)
    LIMIT 1
  `;
  return rows.length > 0;
}

export async function upsertPaymentReceipt(input: {
  message_id: string;
  attachment_hash: string | null;
  from_email: string;
  subject: string;
  received_at: string;
  amount_hint: string | null;
  attachment_names: string[];
  gmail_thread_url: string;
  notes?: string;
}): Promise<{ inserted: boolean; duplicate: boolean; record: EmailPaymentRecord }> {
  const receivedDate = new Date(input.received_at);
  const commitmentDue = new Date(receivedDate.getTime() + 48 * 60 * 60 * 1000).toISOString();
  const adminWhatsapp = "+54 9 11 6689-6008";

  if (isDemoMode) {
    const existingByMsg = memoryPayments.find((p) => p.message_id === input.message_id);
    if (existingByMsg) {
      return { inserted: false, duplicate: true, record: existingByMsg };
    }
    const existingByHash = input.attachment_hash
      ? memoryPayments.find((p) => p.attachment_hash === input.attachment_hash)
      : undefined;

    const status: PaymentStatus = existingByHash ? "observado_duplicado" : "pendiente_compromiso";
    const rec: EmailPaymentRecord = {
      id: memoryPayments.length + 1,
      message_id: input.message_id,
      attachment_hash: input.attachment_hash,
      from_email: input.from_email,
      subject: input.subject,
      received_at: receivedDate.toISOString(),
      amount_hint: input.amount_hint,
      attachment_names: input.attachment_names,
      gmail_thread_url: input.gmail_thread_url,
      status,
      commitment_due_at: commitmentDue,
      admin_whatsapp_target: adminWhatsapp,
      notes: existingByHash
        ? `Posible reenvío duplicado del registro #${existingByHash.id}. ${input.notes || ""}`.trim()
        : input.notes || "",
      updated_by: "Caralita IA (propuesta)",
      updated_at: new Date().toISOString(),
      retry_count: 0,
    };
    memoryPayments.unshift(rec);
    return { inserted: true, duplicate: Boolean(existingByHash), record: rec };
  }

  await ensureEmailTables();

  // 1) Chequear si ya existe por message_id exacto
  const byMsg = await sql`
    SELECT * FROM carale_email_payments WHERE message_id = ${input.message_id} LIMIT 1
  `;
  if (byMsg.length > 0) {
    return { inserted: false, duplicate: true, record: normalizePaymentRow(byMsg[0]) };
  }

  // 2) Chequear si ya existe mismo hash de adjunto (reenvío de mismo comprobante)
  let duplicateOfId: number | null = null;
  if (input.attachment_hash) {
    const byHash = await sql`
      SELECT id FROM carale_email_payments
      WHERE attachment_hash = ${input.attachment_hash}
      LIMIT 1
    `;
    if (byHash.length > 0) {
      duplicateOfId = Number(byHash[0].id);
    }
  }

  const status: PaymentStatus = duplicateOfId ? "observado_duplicado" : "pendiente_compromiso";
  const notes = duplicateOfId
    ? `Posible reenvío duplicado del registro #${duplicateOfId}. ${input.notes || ""}`.trim()
    : input.notes || "";

  const insertedRows = await sql`
    INSERT INTO carale_email_payments (
      message_id, attachment_hash, from_email, subject, received_at,
      amount_hint, attachment_names, gmail_thread_url, status,
      commitment_due_at, admin_whatsapp_target, notes, updated_by
    )
    VALUES (
      ${input.message_id},
      ${input.attachment_hash},
      ${input.from_email},
      ${input.subject},
      ${receivedDate.toISOString()},
      ${input.amount_hint},
      ${JSON.stringify(input.attachment_names)}::jsonb,
      ${input.gmail_thread_url},
      ${status},
      ${commitmentDue},
      ${adminWhatsapp},
      ${notes},
      'Caralita IA (propuesta)'
    )
    RETURNING *
  `;

  return {
    inserted: true,
    duplicate: Boolean(duplicateOfId),
    record: normalizePaymentRow(insertedRows[0]),
  };
}

export async function upsertTriageRecord(input: {
  uid: number | null;
  message_id: string;
  from_email: string;
  subject: string;
  received_at: string;
  flow_type: TriageFlowType;
  proposed_action: string;
  proposed_reply?: string | null;
  bounced_recipient?: string | null;
  bounce_reason?: BounceReason | null;
  gmail_label?: string | null;
  status?: string;
  last_error?: string | null;
  incrementRetry?: boolean;
}): Promise<void> {
  if (isDemoMode) {
    const idx = memoryTriage.findIndex((t) => t.message_id === input.message_id);
    const prevRetry = idx >= 0 ? memoryTriage[idx].retry_count : 0;
    const rec: EmailTriageRecord = {
      id: idx >= 0 ? memoryTriage[idx].id : memoryTriage.length + 1,
      uid: input.uid,
      message_id: input.message_id,
      from_email: input.from_email,
      subject: input.subject,
      received_at: input.received_at,
      flow_type: input.flow_type,
      proposed_action: input.proposed_action,
      proposed_reply: input.proposed_reply ?? null,
      bounced_recipient: input.bounced_recipient ?? null,
      bounce_reason: input.bounce_reason ?? null,
      gmail_label: input.gmail_label ?? null,
      replied_at: idx >= 0 ? memoryTriage[idx].replied_at : null,
      admin_wa_status: idx >= 0 ? memoryTriage[idx].admin_wa_status : null,
      admin_wa_sent_at: idx >= 0 ? memoryTriage[idx].admin_wa_sent_at : null,
      admin_wa_error: idx >= 0 ? memoryTriage[idx].admin_wa_error : null,
      status: input.status || "pendiente",
      retry_count: input.incrementRetry ? prevRetry + 1 : prevRetry,
      last_error: input.last_error ?? null,
      updated_at: new Date().toISOString(),
    };
    if (idx >= 0) memoryTriage[idx] = rec;
    else memoryTriage.unshift(rec);
    return;
  }

  await ensureEmailTables();
  const retryDelta = input.incrementRetry ? 1 : 0;
  await sql`
    INSERT INTO carale_email_triage (
      uid, message_id, from_email, subject, received_at,
      flow_type, proposed_action, proposed_reply, bounced_recipient, bounce_reason, gmail_label,
      status, retry_count, last_error
    )
    VALUES (
      ${input.uid},
      ${input.message_id},
      ${input.from_email},
      ${input.subject},
      ${input.received_at},
      ${input.flow_type},
      ${input.proposed_action},
      ${input.proposed_reply ?? null},
      ${input.bounced_recipient ?? null},
      ${input.bounce_reason ?? null},
      ${input.gmail_label ?? null},
      ${input.status || "pendiente"},
      ${retryDelta},
      ${input.last_error ?? null}
    )
    ON CONFLICT (message_id) DO UPDATE SET
      flow_type = EXCLUDED.flow_type,
      proposed_action = EXCLUDED.proposed_action,
      proposed_reply = COALESCE(EXCLUDED.proposed_reply, carale_email_triage.proposed_reply),
      bounced_recipient = COALESCE(EXCLUDED.bounced_recipient, carale_email_triage.bounced_recipient),
      bounce_reason = COALESCE(EXCLUDED.bounce_reason, carale_email_triage.bounce_reason),
      gmail_label = COALESCE(EXCLUDED.gmail_label, carale_email_triage.gmail_label),
      status = EXCLUDED.status,
      retry_count = carale_email_triage.retry_count + ${retryDelta},
      last_error = EXCLUDED.last_error,
      updated_at = NOW()
  `;
}

export async function listEmailPayments(params: {
  status?: string;
  q?: string;
  days?: number;
  page?: number;
  limit?: number;
}): Promise<{
  items: EmailPaymentRecord[];
  total: number;
  kpis: {
    pendiente_compromiso: number;
    vencen_menos_12h: number;
    en_revision_ispcube: number;
    conciliados_hoy: number;
    duplicados: number;
  };
}> {
  const days = Math.min(Math.max(params.days ?? 14, 1), 365);
  const page = Math.max(params.page ?? 1, 1);
  const limit = Math.min(Math.max(params.limit ?? 25, 1), 100);
  const offset = (page - 1) * limit;
  const statusFilter = params.status && params.status !== "all" ? params.status : null;
  const qFilter = params.q?.trim().toLowerCase() || null;

  if (isDemoMode) {
    const cutoff = Date.now() - days * 86400 * 1000;
    const filtered = memoryPayments.filter((p) => {
      if (new Date(p.received_at).getTime() < cutoff) return false;
      if (statusFilter && p.status !== statusFilter) return false;
      if (
        qFilter &&
        !p.from_email.toLowerCase().includes(qFilter) &&
        !p.subject.toLowerCase().includes(qFilter) &&
        !(p.notes || "").toLowerCase().includes(qFilter)
      ) {
        return false;
      }
      return true;
    });
    return {
      items: filtered.slice(offset, offset + limit),
      total: filtered.length,
      kpis: computeKpisFromList(memoryPayments),
    };
  }

  await ensureEmailTables();

  const allRecentRows = await sql`
    SELECT * FROM carale_email_payments
    WHERE received_at >= NOW() - (${days} * INTERVAL '1 day')
    ORDER BY received_at DESC
    LIMIT 500
  `;
  const allRecent = allRecentRows.map(normalizePaymentRow);
  const kpis = computeKpisFromList(allRecent);

  const filtered = allRecent.filter((p) => {
    if (statusFilter && p.status !== statusFilter) return false;
    if (
      qFilter &&
      !p.from_email.toLowerCase().includes(qFilter) &&
      !p.subject.toLowerCase().includes(qFilter) &&
      !(p.amount_hint || "").toLowerCase().includes(qFilter) &&
      !(p.notes || "").toLowerCase().includes(qFilter)
    ) {
      return false;
    }
    return true;
  });

  return {
    items: filtered.slice(offset, offset + limit),
    total: filtered.length,
    kpis,
  };
}

export async function updateEmailPayment(
  id: number,
  patch: {
    status?: PaymentStatus;
    notes?: string;
    updated_by: string;
    extendCommitment48h?: boolean;
  }
): Promise<EmailPaymentRecord | null> {
  if (isDemoMode) {
    const rec = memoryPayments.find((p) => p.id === id);
    if (!rec) return null;
    if (patch.status) rec.status = patch.status;
    if (typeof patch.notes === "string") rec.notes = patch.notes;
    if (patch.extendCommitment48h) {
      rec.commitment_due_at = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
    }
    rec.updated_by = patch.updated_by;
    rec.updated_at = new Date().toISOString();
    return rec;
  }

  await ensureEmailTables();
  const existing = await sql`SELECT * FROM carale_email_payments WHERE id = ${id} LIMIT 1`;
  if (existing.length === 0) return null;

  const current = normalizePaymentRow(existing[0]);
  const nextStatus = patch.status || current.status;
  const nextNotes = typeof patch.notes === "string" ? patch.notes : current.notes;
  const nextDue = patch.extendCommitment48h
    ? new Date(Date.now() + 48 * 3600 * 1000).toISOString()
    : current.commitment_due_at;

  const updated = await sql`
    UPDATE carale_email_payments
    SET status = ${nextStatus},
        notes = ${nextNotes},
        commitment_due_at = ${nextDue},
        updated_by = ${patch.updated_by},
        updated_at = NOW()
    WHERE id = ${id}
    RETURNING *
  `;
  return updated[0] ? normalizePaymentRow(updated[0]) : null;
}

export async function listEmailTriage(limit = 30): Promise<EmailTriageRecord[]> {
  if (isDemoMode) return memoryTriage.slice(0, limit);
  await ensureEmailTables();
  const rows = await sql`
    SELECT * FROM carale_email_triage
    ORDER BY received_at DESC
    LIMIT ${limit}
  `;
  return rows.map(normalizeTriageRow);
}

export async function getEmailTriageById(id: number): Promise<EmailTriageRecord | null> {
  if (!Number.isFinite(id) || id <= 0) return null;
  if (isDemoMode) {
    return memoryTriage.find((t) => t.id === id) || null;
  }
  await ensureEmailTables();
  const rows = await sql`
    SELECT * FROM carale_email_triage
    WHERE id = ${id}
    LIMIT 1
  `;
  return rows[0] ? normalizeTriageRow(rows[0]) : null;
}

function normalizeTriageRow(r: Record<string, unknown>): EmailTriageRecord {
  return {
    id: Number(r.id),
    uid: r.uid ? Number(r.uid) : null,
    message_id: String(r.message_id),
    from_email: String(r.from_email),
    subject: String(r.subject),
    received_at: new Date(String(r.received_at)).toISOString(),
    flow_type: String(r.flow_type) as TriageFlowType,
    proposed_action: String(r.proposed_action),
    proposed_reply: r.proposed_reply ? String(r.proposed_reply) : null,
    bounced_recipient: r.bounced_recipient ? String(r.bounced_recipient) : null,
    bounce_reason: r.bounce_reason ? (String(r.bounce_reason) as BounceReason) : null,
    gmail_label: r.gmail_label ? String(r.gmail_label) : null,
    replied_at: r.replied_at ? new Date(String(r.replied_at)).toISOString() : null,
    admin_wa_status:
      r.admin_wa_status === "sent" ||
      r.admin_wa_status === "failed" ||
      r.admin_wa_status === "pending"
        ? r.admin_wa_status
        : null,
    admin_wa_sent_at: r.admin_wa_sent_at ? new Date(String(r.admin_wa_sent_at)).toISOString() : null,
    admin_wa_error: r.admin_wa_error ? String(r.admin_wa_error) : null,
    status: String(r.status),
    retry_count: Number(r.retry_count || 0),
    last_error: r.last_error ? String(r.last_error) : null,
    updated_at: new Date(String(r.updated_at)).toISOString(),
  };
}

function normalizePaymentRow(r: Record<string, unknown>): EmailPaymentRecord {
  const names = Array.isArray(r.attachment_names)
    ? r.attachment_names.map(String)
    : [];
  return {
    id: Number(r.id),
    message_id: String(r.message_id),
    attachment_hash: r.attachment_hash ? String(r.attachment_hash) : null,
    from_email: String(r.from_email),
    subject: String(r.subject),
    received_at: new Date(String(r.received_at)).toISOString(),
    amount_hint: r.amount_hint ? String(r.amount_hint) : null,
    attachment_names: names,
    gmail_thread_url: String(r.gmail_thread_url || ""),
    status: String(r.status) as PaymentStatus,
    commitment_due_at: new Date(String(r.commitment_due_at)).toISOString(),
    admin_whatsapp_target: String(r.admin_whatsapp_target || "+54 9 11 6689-6008"),
    notes: String(r.notes || ""),
    updated_by: r.updated_by ? String(r.updated_by) : null,
    updated_at: new Date(String(r.updated_at)).toISOString(),
    retry_count: Number(r.retry_count || 0),
  };
}

function computeKpisFromList(items: EmailPaymentRecord[]) {
  const now = Date.now();
  const twelveHours = 12 * 60 * 60 * 1000;
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  let pendiente_compromiso = 0;
  let vencen_menos_12h = 0;
  let en_revision_ispcube = 0;
  let conciliados_hoy = 0;
  let duplicados = 0;

  for (const item of items) {
    if (item.status === "pendiente_compromiso") {
      pendiente_compromiso++;
      const dueMs = new Date(item.commitment_due_at).getTime();
      if (dueMs - now <= twelveHours) {
        vencen_menos_12h++;
      }
    } else if (item.status === "en_revision_ispcube") {
      en_revision_ispcube++;
    } else if (item.status === "conciliado") {
      if (new Date(item.updated_at).getTime() >= todayStart.getTime()) {
        conciliados_hoy++;
      }
    } else if (item.status === "observado_duplicado") {
      duplicados++;
    }
  }

  return {
    pendiente_compromiso,
    vencen_menos_12h,
    en_revision_ispcube,
    conciliados_hoy,
    duplicados,
  };
}
