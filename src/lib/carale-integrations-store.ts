import { sql, isDemoMode } from "@/lib/db";

export interface MetaWhatsAppConfig {
  enabled: boolean;
  appId: string;
  appSecret: string;
  accessToken: string;
  phoneNumberId: string;
  verifyToken: string;
  publicUrl: string;
}

export interface MetaPageSocialConfig {
  enabled: boolean;
  appId: string;
  appSecret: string;
  accessToken: string;
  pageId: string;
  publicUrl: string;
}

export interface XSocialConfig {
  enabled: boolean;
  apiKey: string;
  apiSecret: string;
  bearerToken: string;
  accessToken: string;
  publicUrl: string;
}

export interface CustomChannelConfig {
  enabled: boolean;
  label: string;
  apiKey: string;
  accessToken: string;
  publicUrl: string;
}

export interface BankTransferPaymentConfig {
  enabled: boolean;
  bankName: string;
  accountHolder: string;
  cuit: string;
  cbuCvu: string;
  alias: string;
  notes: string;
}

export interface MercadoPagoPaymentConfig {
  enabled: boolean;
  publicKey: string;
  accessToken: string;
  webhookSecret: string;
  paymentLink: string;
  instructions: string;
}

export interface CaraleIntegrationsFullConfig {
  social: {
    metaWhatsapp: MetaWhatsAppConfig;
    facebook: MetaPageSocialConfig;
    instagram: MetaPageSocialConfig;
    x: XSocialConfig;
    customChannel: CustomChannelConfig;
  };
  payments: {
    bankTransfer: BankTransferPaymentConfig;
    mercadoPago: MercadoPagoPaymentConfig;
  };
  updatedAt: string | null;
}

export interface PublicSocialLink {
  id: "whatsapp_cloud" | "facebook" | "instagram" | "x" | "custom";
  label: string;
  url: string;
}

export interface PublicIntegrationsSnapshot {
  socialLinks: PublicSocialLink[];
  payments: {
    bankTransfer: {
      bankName: string;
      accountHolder: string;
      cuit: string;
      cbuCvu: string;
      alias: string;
      notes: string;
    } | null;
    mercadoPago: {
      paymentLink: string;
      instructions: string;
      hasPublicKey: boolean;
    } | null;
  };
}

const CONFIG_ROW_KEY = "carale_primary_integrations_v1";
const MASK_PREFIX = "••••";

let integrationsTablePromise: Promise<void> | null = null;

declare global {
  // eslint-disable-next-line no-var
  var __caraleIntegrationsDemoConfig: CaraleIntegrationsFullConfig | undefined;
}

export function createDefaultIntegrationsConfig(): CaraleIntegrationsFullConfig {
  return {
    social: {
      metaWhatsapp: {
        enabled: false,
        appId: "",
        appSecret: "",
        accessToken: "",
        phoneNumberId: "",
        verifyToken: "",
        publicUrl: "",
      },
      facebook: {
        enabled: false,
        appId: "",
        appSecret: "",
        accessToken: "",
        pageId: "",
        publicUrl: "",
      },
      instagram: {
        enabled: false,
        appId: "",
        appSecret: "",
        accessToken: "",
        pageId: "",
        publicUrl: "",
      },
      x: {
        enabled: false,
        apiKey: "",
        apiSecret: "",
        bearerToken: "",
        accessToken: "",
        publicUrl: "",
      },
      customChannel: {
        enabled: false,
        label: "",
        apiKey: "",
        accessToken: "",
        publicUrl: "",
      },
    },
    payments: {
      bankTransfer: {
        enabled: false,
        bankName: "",
        accountHolder: "",
        cuit: "",
        cbuCvu: "",
        alias: "",
        notes: "",
      },
      mercadoPago: {
        enabled: false,
        publicKey: "",
        accessToken: "",
        webhookSecret: "",
        paymentLink: "",
        instructions: "",
      },
    },
    updatedAt: null,
  };
}

async function ensureIntegrationsTable(): Promise<void> {
  if (isDemoMode) return;
  if (!integrationsTablePromise) {
    integrationsTablePromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS carale_integrations_config (
          config_key TEXT PRIMARY KEY,
          config_json JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
    })().catch((err) => {
      integrationsTablePromise = null;
      throw err;
    });
  }
  await integrationsTablePromise;
}

export function maskSecretValue(raw: string | undefined | null): string {
  const clean = (raw || "").trim();
  if (!clean) return "";
  if (clean.length <= 4) return `${MASK_PREFIX}${clean}`;
  return `${MASK_PREFIX}${clean.slice(-4)}`;
}

function isMaskedPlaceholder(candidate: unknown): boolean {
  if (typeof candidate !== "string") return false;
  return candidate.trim().startsWith(MASK_PREFIX);
}

/**
 * Si el valor entrante es una máscara ("••••1234"), conserva el secreto anterior almacenado en servidor.
 * Si viene "__CLEAR__" o vacío explícito cuando clearEmpty=true, lo limpia; si viene un nuevo valor real, lo guarda.
 */
function resolveSecretUpdate(incoming: unknown, previous: string): string {
  if (typeof incoming !== "string") return previous;
  const trimmed = incoming.trim();
  if (trimmed === "__CLEAR__") return "";
  if (!trimmed) return previous;
  if (isMaskedPlaceholder(trimmed)) return previous;
  return trimmed.slice(0, 512);
}

function cleanText(val: unknown, maxLen = 200): string {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

function sanitizePublicUrl(raw: unknown): string {
  const val = cleanText(raw, 300);
  if (!val) return "";
  if (/^https?:\/\//i.test(val)) return val;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(val)) return `https://${val}`;
  return "";
}

function mergeWithDefaults(raw: Partial<CaraleIntegrationsFullConfig> | null | undefined): CaraleIntegrationsFullConfig {
  const base = createDefaultIntegrationsConfig();
  if (!raw || typeof raw !== "object") return base;

  const s = (raw.social || {}) as Partial<CaraleIntegrationsFullConfig["social"]>;
  const p = (raw.payments || {}) as Partial<CaraleIntegrationsFullConfig["payments"]>;

  return {
    social: {
      metaWhatsapp: { ...base.social.metaWhatsapp, ...(s.metaWhatsapp || {}) },
      facebook: { ...base.social.facebook, ...(s.facebook || {}) },
      instagram: { ...base.social.instagram, ...(s.instagram || {}) },
      x: { ...base.social.x, ...(s.x || {}) },
      customChannel: { ...base.social.customChannel, ...(s.customChannel || {}) },
    },
    payments: {
      bankTransfer: { ...base.payments.bankTransfer, ...(p.bankTransfer || {}) },
      mercadoPago: { ...base.payments.mercadoPago, ...(p.mercadoPago || {}) },
    },
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
  };
}

async function readRawServerConfig(): Promise<CaraleIntegrationsFullConfig> {
  if (isDemoMode) {
    if (!globalThis.__caraleIntegrationsDemoConfig) {
      globalThis.__caraleIntegrationsDemoConfig = createDefaultIntegrationsConfig();
    }
    return mergeWithDefaults(globalThis.__caraleIntegrationsDemoConfig);
  }

  try {
    await ensureIntegrationsTable();
    const rows = (await sql`
      SELECT config_json, updated_at
      FROM carale_integrations_config
      WHERE config_key = ${CONFIG_ROW_KEY}
      LIMIT 1
    `) as Record<string, unknown>[];

    if (rows.length === 0) {
      return createDefaultIntegrationsConfig();
    }

    const rawJson =
      typeof rows[0].config_json === "string"
        ? (JSON.parse(rows[0].config_json) as Partial<CaraleIntegrationsFullConfig>)
        : (rows[0].config_json as Partial<CaraleIntegrationsFullConfig>);

    const merged = mergeWithDefaults(rawJson);
    merged.updatedAt = rows[0].updated_at ? new Date(String(rows[0].updated_at)).toISOString() : merged.updatedAt;
    return merged;
  } catch (err) {
    console.warn("[INTEGRATIONS_STORE] Fallback a configuración vacía por error de lectura:", err);
    return createDefaultIntegrationsConfig();
  }
}

/**
 * Devuelve la configuración para el panel administrativo del NOC con TODOS los secretos enmascarados (••••1234).
 */
export async function getMaskedIntegrationsForAdmin(): Promise<CaraleIntegrationsFullConfig> {
  const raw = await readRawServerConfig();
  return {
    social: {
      metaWhatsapp: {
        ...raw.social.metaWhatsapp,
        appSecret: maskSecretValue(raw.social.metaWhatsapp.appSecret),
        accessToken: maskSecretValue(raw.social.metaWhatsapp.accessToken),
        verifyToken: maskSecretValue(raw.social.metaWhatsapp.verifyToken),
      },
      facebook: {
        ...raw.social.facebook,
        appSecret: maskSecretValue(raw.social.facebook.appSecret),
        accessToken: maskSecretValue(raw.social.facebook.accessToken),
      },
      instagram: {
        ...raw.social.instagram,
        appSecret: maskSecretValue(raw.social.instagram.appSecret),
        accessToken: maskSecretValue(raw.social.instagram.accessToken),
      },
      x: {
        ...raw.social.x,
        apiKey: maskSecretValue(raw.social.x.apiKey),
        apiSecret: maskSecretValue(raw.social.x.apiSecret),
        bearerToken: maskSecretValue(raw.social.x.bearerToken),
        accessToken: maskSecretValue(raw.social.x.accessToken),
      },
      customChannel: {
        ...raw.social.customChannel,
        apiKey: maskSecretValue(raw.social.customChannel.apiKey),
        accessToken: maskSecretValue(raw.social.customChannel.accessToken),
      },
    },
    payments: {
      bankTransfer: { ...raw.payments.bankTransfer },
      mercadoPago: {
        ...raw.payments.mercadoPago,
        accessToken: maskSecretValue(raw.payments.mercadoPago.accessToken),
        webhookSecret: maskSecretValue(raw.payments.mercadoPago.webhookSecret),
      },
    },
    updatedAt: raw.updatedAt,
  };
}

/**
 * Actualiza la configuración en servidor preservando secretos existentes cuando llegan enmascarados.
 */
export async function saveIntegrationsFromAdmin(
  incoming: Partial<CaraleIntegrationsFullConfig>
): Promise<CaraleIntegrationsFullConfig> {
  const prev = await readRawServerConfig();
  const inSocial = (incoming.social || {}) as Partial<CaraleIntegrationsFullConfig["social"]>;
  const inPay = (incoming.payments || {}) as Partial<CaraleIntegrationsFullConfig["payments"]>;

  const next: CaraleIntegrationsFullConfig = {
    social: {
      metaWhatsapp: {
        enabled: Boolean(inSocial.metaWhatsapp?.enabled ?? prev.social.metaWhatsapp.enabled),
        appId: cleanText(inSocial.metaWhatsapp?.appId ?? prev.social.metaWhatsapp.appId, 120),
        appSecret: resolveSecretUpdate(inSocial.metaWhatsapp?.appSecret, prev.social.metaWhatsapp.appSecret),
        accessToken: resolveSecretUpdate(inSocial.metaWhatsapp?.accessToken, prev.social.metaWhatsapp.accessToken),
        phoneNumberId: cleanText(inSocial.metaWhatsapp?.phoneNumberId ?? prev.social.metaWhatsapp.phoneNumberId, 120),
        verifyToken: resolveSecretUpdate(inSocial.metaWhatsapp?.verifyToken, prev.social.metaWhatsapp.verifyToken),
        publicUrl: sanitizePublicUrl(inSocial.metaWhatsapp?.publicUrl ?? prev.social.metaWhatsapp.publicUrl),
      },
      facebook: {
        enabled: Boolean(inSocial.facebook?.enabled ?? prev.social.facebook.enabled),
        appId: cleanText(inSocial.facebook?.appId ?? prev.social.facebook.appId, 120),
        appSecret: resolveSecretUpdate(inSocial.facebook?.appSecret, prev.social.facebook.appSecret),
        accessToken: resolveSecretUpdate(inSocial.facebook?.accessToken, prev.social.facebook.accessToken),
        pageId: cleanText(inSocial.facebook?.pageId ?? prev.social.facebook.pageId, 120),
        publicUrl: sanitizePublicUrl(inSocial.facebook?.publicUrl ?? prev.social.facebook.publicUrl),
      },
      instagram: {
        enabled: Boolean(inSocial.instagram?.enabled ?? prev.social.instagram.enabled),
        appId: cleanText(inSocial.instagram?.appId ?? prev.social.instagram.appId, 120),
        appSecret: resolveSecretUpdate(inSocial.instagram?.appSecret, prev.social.instagram.appSecret),
        accessToken: resolveSecretUpdate(inSocial.instagram?.accessToken, prev.social.instagram.accessToken),
        pageId: cleanText(inSocial.instagram?.pageId ?? prev.social.instagram.pageId, 120),
        publicUrl: sanitizePublicUrl(inSocial.instagram?.publicUrl ?? prev.social.instagram.publicUrl),
      },
      x: {
        enabled: Boolean(inSocial.x?.enabled ?? prev.social.x.enabled),
        apiKey: resolveSecretUpdate(inSocial.x?.apiKey, prev.social.x.apiKey),
        apiSecret: resolveSecretUpdate(inSocial.x?.apiSecret, prev.social.x.apiSecret),
        bearerToken: resolveSecretUpdate(inSocial.x?.bearerToken, prev.social.x.bearerToken),
        accessToken: resolveSecretUpdate(inSocial.x?.accessToken, prev.social.x.accessToken),
        publicUrl: sanitizePublicUrl(inSocial.x?.publicUrl ?? prev.social.x.publicUrl),
      },
      customChannel: {
        enabled: Boolean(inSocial.customChannel?.enabled ?? prev.social.customChannel.enabled),
        label: cleanText(inSocial.customChannel?.label ?? prev.social.customChannel.label, 60),
        apiKey: resolveSecretUpdate(inSocial.customChannel?.apiKey, prev.social.customChannel.apiKey),
        accessToken: resolveSecretUpdate(inSocial.customChannel?.accessToken, prev.social.customChannel.accessToken),
        publicUrl: sanitizePublicUrl(inSocial.customChannel?.publicUrl ?? prev.social.customChannel.publicUrl),
      },
    },
    payments: {
      bankTransfer: {
        enabled: Boolean(inPay.bankTransfer?.enabled ?? prev.payments.bankTransfer.enabled),
        bankName: cleanText(inPay.bankTransfer?.bankName ?? prev.payments.bankTransfer.bankName, 100),
        accountHolder: cleanText(inPay.bankTransfer?.accountHolder ?? prev.payments.bankTransfer.accountHolder, 120),
        cuit: cleanText(inPay.bankTransfer?.cuit ?? prev.payments.bankTransfer.cuit, 30),
        cbuCvu: cleanText(inPay.bankTransfer?.cbuCvu ?? prev.payments.bankTransfer.cbuCvu, 40),
        alias: cleanText(inPay.bankTransfer?.alias ?? prev.payments.bankTransfer.alias, 80),
        notes: cleanText(inPay.bankTransfer?.notes ?? prev.payments.bankTransfer.notes, 240),
      },
      mercadoPago: {
        enabled: Boolean(inPay.mercadoPago?.enabled ?? prev.payments.mercadoPago.enabled),
        publicKey: cleanText(inPay.mercadoPago?.publicKey ?? prev.payments.mercadoPago.publicKey, 160),
        accessToken: resolveSecretUpdate(inPay.mercadoPago?.accessToken, prev.payments.mercadoPago.accessToken),
        webhookSecret: resolveSecretUpdate(inPay.mercadoPago?.webhookSecret, prev.payments.mercadoPago.webhookSecret),
        paymentLink: sanitizePublicUrl(inPay.mercadoPago?.paymentLink ?? prev.payments.mercadoPago.paymentLink),
        instructions: cleanText(inPay.mercadoPago?.instructions ?? prev.payments.mercadoPago.instructions, 240),
      },
    },
    updatedAt: new Date().toISOString(),
  };

  if (isDemoMode) {
    globalThis.__caraleIntegrationsDemoConfig = next;
    return getMaskedIntegrationsForAdmin();
  }

  await ensureIntegrationsTable();
  const jsonStr = JSON.stringify(next);
  await sql`
    INSERT INTO carale_integrations_config (config_key, config_json, updated_at)
    VALUES (${CONFIG_ROW_KEY}, ${jsonStr}::jsonb, NOW())
    ON CONFLICT (config_key)
    DO UPDATE SET config_json = ${jsonStr}::jsonb, updated_at = NOW()
  `;

  return getMaskedIntegrationsForAdmin();
}

/**
 * Snapshot 100% seguro y de solo lectura para el portal público (carale.ar).
 * SOLO incluye proveedores marcados como Activos y con datos públicos cargados; jamás devuelve tokens ni secretos.
 */
export async function getPublicIntegrationsSnapshot(): Promise<PublicIntegrationsSnapshot> {
  const raw = await readRawServerConfig();
  const socialLinks: PublicSocialLink[] = [];

  if (raw.social.facebook.enabled && raw.social.facebook.publicUrl) {
    socialLinks.push({ id: "facebook", label: "Facebook", url: raw.social.facebook.publicUrl });
  }
  if (raw.social.instagram.enabled && raw.social.instagram.publicUrl) {
    socialLinks.push({ id: "instagram", label: "Instagram", url: raw.social.instagram.publicUrl });
  }
  if (raw.social.x.enabled && raw.social.x.publicUrl) {
    socialLinks.push({ id: "x", label: "X", url: raw.social.x.publicUrl });
  }
  if (raw.social.metaWhatsapp.enabled && raw.social.metaWhatsapp.publicUrl) {
    socialLinks.push({ id: "whatsapp_cloud", label: "WhatsApp Oficial", url: raw.social.metaWhatsapp.publicUrl });
  }
  if (raw.social.customChannel.enabled && raw.social.customChannel.publicUrl) {
    socialLinks.push({
      id: "custom",
      label: raw.social.customChannel.label || "Canal Oficial",
      url: raw.social.customChannel.publicUrl,
    });
  }

  const bt = raw.payments.bankTransfer;
  const hasBankData = Boolean(bt.cbuCvu || bt.alias);
  const bankTransfer =
    bt.enabled && hasBankData
      ? {
          bankName: bt.bankName,
          accountHolder: bt.accountHolder,
          cuit: bt.cuit,
          cbuCvu: bt.cbuCvu,
          alias: bt.alias,
          notes: bt.notes,
        }
      : null;

  const mp = raw.payments.mercadoPago;
  const hasMpData = Boolean(mp.paymentLink || mp.publicKey);
  const mercadoPago =
    mp.enabled && hasMpData
      ? {
          paymentLink: mp.paymentLink,
          instructions: mp.instructions,
          hasPublicKey: Boolean(mp.publicKey),
        }
      : null;

  return {
    socialLinks,
    payments: {
      bankTransfer,
      mercadoPago,
    },
  };
}

/**
 * Contexto público de cobranzas activo para inyectar a Caralita sin exponer ningún token ni secreto.
 */
export async function getActivePaymentsContextForCaralita(): Promise<string | null> {
  const snap = await getPublicIntegrationsSnapshot();
  const lines: string[] = [];

  if (snap.payments.bankTransfer) {
    const bt = snap.payments.bankTransfer;
    const parts = [
      bt.bankName ? `Entidad: ${bt.bankName}` : null,
      bt.accountHolder ? `Titular: ${bt.accountHolder}` : null,
      bt.cuit ? `CUIT: ${bt.cuit}` : null,
      bt.alias ? `Alias: ${bt.alias}` : null,
      bt.cbuCvu ? `CBU/CVU: ${bt.cbuCvu}` : null,
      bt.notes ? `Nota: ${bt.notes}` : null,
    ].filter(Boolean);
    lines.push(`• Transferencia Bancaria Activa: ${parts.join(" | ")}`);
  }

  if (snap.payments.mercadoPago) {
    const mp = snap.payments.mercadoPago;
    const parts = [
      mp.paymentLink ? `Link de pago oficial: ${mp.paymentLink}` : "Pasarela Mercado Pago habilitada",
      mp.instructions ? `Indicaciones: ${mp.instructions}` : null,
    ].filter(Boolean);
    lines.push(`• Mercado Pago Activo: ${parts.join(" | ")}`);
  }

  if (lines.length === 0) return null;

  return [
    "[MEDIOS DE PAGO OFICIALES HABILITADOS POR CARALE]",
    ...lines,
    "• Recordá: Para gestiones administrativas o envío de comprobantes, derivar a 'Carale Admin' (+54 9 11 6689-6008) solicitando número de cliente (si lo tiene disponible) y teléfono de contacto (SIN pedir número de DNI).",
  ].join("\n");
}
