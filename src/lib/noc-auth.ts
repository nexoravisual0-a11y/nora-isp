import crypto from "crypto";

export const NOC_COOKIE_NAME = "carale_noc_session";
export const NOC_SESSION_MAX_AGE_SECONDS = 60 * 60 * 12; // 12 horas

/**
 * Obtiene las claves válidas configuradas para acceder al NOC.
 * Prioriza NOC_ACCESS_KEY y TENANT_TOKEN; en desarrollo local sin variables usa "carale-dev-token".
 */
function getConfiguredNocKeys(): string[] {
  const keys = [process.env.NOC_ACCESS_KEY?.trim(), process.env.TENANT_TOKEN?.trim()].filter(
    (k): k is string => Boolean(k && k.length > 0)
  );
  if (keys.length > 0) {
    return Array.from(new Set(keys));
  }
  return ["carale-dev-token"];
}

function getSigningSecret(): string {
  const base =
    process.env.NOC_ACCESS_KEY?.trim() ||
    process.env.TENANT_TOKEN?.trim() ||
    process.env.EDGE_BRIDGE_SECRET?.trim() ||
    "carale-dev-token";
  return `carale-noc-hmac::${base}`;
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createNocSessionToken(): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update("carale-noc-authorized-v1")
    .digest("hex");
}

export function verifyNocAccessKey(candidateKey: string): boolean {
  const clean = candidateKey.trim();
  if (!clean) return false;
  return getConfiguredNocKeys().some((validKey) => safeEqual(clean, validKey));
}

export function isNocSessionTokenValid(cookieValue: string | undefined): boolean {
  if (!cookieValue) return false;
  const expected = createNocSessionToken();
  return safeEqual(cookieValue.trim(), expected);
}
