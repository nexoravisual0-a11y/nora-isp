import crypto from "crypto";

export const NOC_COOKIE_NAME = "carale_noc_session";
export const NOC_SESSION_MAX_AGE_SECONDS = 60 * 60 * 12; // 12 horas

export const NEXORA_SUPERADMIN_USERNAME = "nexora";

export type NocUserRole = "superadmin" | "admin" | "operador" | "tecnico";

export interface NocSessionUser {
  id: number | null;
  username: string;
  fullName: string;
  role: NocUserRole;
  sector: string;
  authType: "user" | "master_key";
}

interface SignedSessionPayload {
  sub: number | null;
  username: string;
  fullName: string;
  role: NocUserRole;
  sector: string;
  authType: "user" | "master_key";
  exp: number;
}

export function isDemoPinEnabled(): boolean {
  return process.env.NOC_DISABLE_DEMO_PIN !== "true";
}

export function getNexoraDefaultPassword(): string {
  return process.env.NEXORA_SUPERADMIN_PASSWORD?.trim() || "nexora2026";
}

/**
 * Obtiene las llaves maestras válidas para acceso administrativo inicial/respaldo al NOC.
 * Prioriza NOC_ACCESS_KEY y TENANT_TOKEN; mantiene "1111" salvo que NOC_DISABLE_DEMO_PIN=true.
 */
function getConfiguredNocKeys(): string[] {
  const keys = [
    process.env.NOC_ACCESS_KEY?.trim(),
    process.env.TENANT_TOKEN?.trim(),
    isDemoPinEnabled() ? "1111" : undefined,
    "carale-dev-token",
  ].filter((k): k is string => Boolean(k && k.length > 0));
  return Array.from(new Set(keys));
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

function createLegacyV1Token(): string {
  return crypto
    .createHmac("sha256", getSigningSecret())
    .update("carale-noc-authorized-v1")
    .digest("hex");
}

export function isValidNocRole(value: unknown): value is NocUserRole {
  return value === "superadmin" || value === "admin" || value === "operador" || value === "tecnico";
}

export function isAdminOrSuperAdmin(role: NocUserRole | undefined | null): boolean {
  return role === "admin" || role === "superadmin";
}

export function verifyNexoraEmergencyPassword(candidatePassword: string): boolean {
  if (!candidatePassword) return false;
  return safeEqual(candidatePassword, getNexoraDefaultPassword());
}

export function hashNocPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyNocPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derivedHex = crypto.scryptSync(password, salt, 64).toString("hex");
    return safeEqual(derivedHex, expectedHex);
  } catch {
    return false;
  }
}

export function createNocSessionToken(user?: Partial<NocSessionUser>): string {
  const payload: SignedSessionPayload = {
    sub: typeof user?.id === "number" ? user.id : null,
    username: user?.username || "admin",
    fullName: user?.fullName || "Dirección CARALE",
    role: isValidNocRole(user?.role) ? user.role : "admin",
    sector: user?.sector || "Dirección",
    authType: user?.authType === "user" ? "user" : "master_key",
    exp: Math.floor(Date.now() / 1000) + NOC_SESSION_MAX_AGE_SECONDS,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signature = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payloadB64)
    .digest("hex");

  return `v2.${payloadB64}.${signature}`;
}

export function parseNocSessionToken(cookieValue: string | undefined): NocSessionUser | null {
  if (!cookieValue) return null;
  const trimmed = cookieValue.trim();
  if (!trimmed) return null;

  // Formato v2 firmado con identidad de usuario, sector y expiración
  if (trimmed.startsWith("v2.")) {
    const parts = trimmed.split(".");
    if (parts.length !== 3) return null;
    const [, payloadB64, signature] = parts;
    if (!payloadB64 || !signature) return null;

    const expectedSig = crypto
      .createHmac("sha256", getSigningSecret())
      .update(payloadB64)
      .digest("hex");

    if (!safeEqual(signature, expectedSig)) return null;

    try {
      const decoded = JSON.parse(
        Buffer.from(payloadB64, "base64url").toString("utf8")
      ) as Partial<SignedSessionPayload>;

      if (typeof decoded.exp !== "number" || decoded.exp <= Math.floor(Date.now() / 1000)) {
        return null;
      }

      const role: NocUserRole = isValidNocRole(decoded.role) ? decoded.role : "operador";
      return {
        id: typeof decoded.sub === "number" ? decoded.sub : null,
        username: typeof decoded.username === "string" && decoded.username ? decoded.username : "operador",
        fullName: typeof decoded.fullName === "string" && decoded.fullName ? decoded.fullName : "Personal NOC",
        role,
        sector: typeof decoded.sector === "string" && decoded.sector ? decoded.sector : "Operaciones NOC",
        authType: decoded.authType === "user" ? "user" : "master_key",
      };
    } catch {
      return null;
    }
  }

  // Compatibilidad con sesiones v1 existentes
  if (safeEqual(trimmed, createLegacyV1Token())) {
    return {
      id: null,
      username: "direccion.carale",
      fullName: "Dirección CARALE",
      role: "admin",
      sector: "Dirección",
      authType: "master_key",
    };
  }

  return null;
}

export function verifyNocAccessKey(candidateKey: string): boolean {
  const clean = candidateKey.trim();
  if (!clean) return false;
  return getConfiguredNocKeys().some((validKey) => safeEqual(clean, validKey));
}

export function isNocSessionTokenValid(cookieValue: string | undefined): boolean {
  return Boolean(parseNocSessionToken(cookieValue));
}
