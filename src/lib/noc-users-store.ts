import { sql, isDemoMode } from "@/lib/db";
import {
  type NocSessionUser,
  type NocUserRole,
  hashNocPassword,
  isValidNocRole,
  verifyNocPassword,
} from "@/lib/noc-auth";

export interface NocUserRecord {
  id: number;
  username: string;
  fullName: string;
  role: NocUserRole;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface InternalDemoUser extends NocUserRecord {
  passwordHash: string;
}

const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

let tableInitPromise: Promise<void> | null = null;

declare global {
  // eslint-disable-next-line no-var
  var __noraNocUsersDemoStore: InternalDemoUser[] | undefined;
}

function getDemoStore(): InternalDemoUser[] {
  if (!globalThis.__noraNocUsersDemoStore) {
    const now = new Date().toISOString();
    globalThis.__noraNocUsersDemoStore = [
      {
        id: 1,
        username: "admin.carale",
        fullName: "Administrador CARALE",
        role: "admin",
        active: true,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
        passwordHash: hashNocPassword("carale2026"),
      },
    ];
  }
  return globalThis.__noraNocUsersDemoStore;
}

export function normalizeNocUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export class NocUserValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "NocUserValidationError";
    this.status = status;
  }
}

async function ensureNocUsersTable(): Promise<void> {
  if (isDemoMode) return;
  if (!tableInitPromise) {
    tableInitPromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS noc_users (
          id SERIAL PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          role TEXT NOT NULL DEFAULT 'operador',
          password_hash TEXT NOT NULL,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          last_login_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
    })().catch((err) => {
      tableInitPromise = null;
      throw err;
    });
  }
  await tableInitPromise;
}

function mapDbRow(row: Record<string, unknown>): NocUserRecord {
  return {
    id: Number(row.id),
    username: String(row.username || ""),
    fullName: String(row.full_name || ""),
    role: isValidNocRole(row.role) ? row.role : "operador",
    active: Boolean(row.active),
    lastLoginAt: row.last_login_at ? new Date(String(row.last_login_at)).toISOString() : null,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function listNocUsers(): Promise<NocUserRecord[]> {
  if (isDemoMode) {
    return getDemoStore()
      .map(({ passwordHash: _ignored, ...pub }) => pub)
      .sort((a, b) => a.id - b.id);
  }

  await ensureNocUsersTable();
  const rows = (await sql`
    SELECT id, username, full_name, role, active, last_login_at, created_at, updated_at
    FROM noc_users
    ORDER BY id ASC
  `) as Record<string, unknown>[];

  return rows.map(mapDbRow);
}

export async function authenticateNocUser(
  rawUsername: string,
  rawPassword: string
): Promise<{ ok: true; user: NocSessionUser } | { ok: false; error: string }> {
  const username = normalizeNocUsername(rawUsername);
  const password = rawPassword;

  if (!username || !password) {
    return { ok: false, error: "Ingresá tu usuario y contraseña." };
  }

  if (isDemoMode) {
    const store = getDemoStore();
    const found = store.find((u) => u.username === username);
    if (!found || !verifyNocPassword(password, found.passwordHash)) {
      return { ok: false, error: "Usuario o contraseña incorrectos." };
    }
    if (!found.active) {
      return { ok: false, error: "Tu usuario está desactivado. Consultá con un administrador de CARALE." };
    }
    found.lastLoginAt = new Date().toISOString();
    return {
      ok: true,
      user: {
        id: found.id,
        username: found.username,
        fullName: found.fullName,
        role: found.role,
        authType: "user",
      },
    };
  }

  await ensureNocUsersTable();
  const rows = (await sql`
    SELECT id, username, full_name, role, password_hash, active
    FROM noc_users
    WHERE username = ${username}
    LIMIT 1
  `) as Record<string, unknown>[];

  const row = rows[0];
  if (!row) {
    return { ok: false, error: "Usuario o contraseña incorrectos." };
  }

  const passwordHash = String(row.password_hash || "");
  if (!verifyNocPassword(password, passwordHash)) {
    return { ok: false, error: "Usuario o contraseña incorrectos." };
  }

  if (!row.active) {
    return { ok: false, error: "Tu usuario está desactivado. Consultá con un administrador de CARALE." };
  }

  const id = Number(row.id);
  await sql`
    UPDATE noc_users
    SET last_login_at = NOW()
    WHERE id = ${id}
  `;

  return {
    ok: true,
    user: {
      id,
      username: String(row.username),
      fullName: String(row.full_name),
      role: isValidNocRole(row.role) ? row.role : "operador",
      authType: "user",
    },
  };
}

export async function createNocUser(input: {
  username: string;
  fullName: string;
  role: NocUserRole;
  password: string;
}): Promise<NocUserRecord> {
  const username = normalizeNocUsername(input.username || "");
  const fullName = (input.fullName || "").trim();
  const role: NocUserRole = isValidNocRole(input.role) ? input.role : "operador";
  const password = input.password || "";

  if (!USERNAME_REGEX.test(username)) {
    throw new NocUserValidationError(
      "El usuario debe tener entre 3 y 32 caracteres (solo letras minúsculas, números, punto, guion o guion bajo)."
    );
  }
  if (fullName.length < 2 || fullName.length > 80) {
    throw new NocUserValidationError("Ingresá un nombre completo válido (entre 2 y 80 caracteres).");
  }
  if (password.length < 4 || password.length > 100) {
    throw new NocUserValidationError("La contraseña debe tener al menos 4 caracteres.");
  }

  const passwordHash = hashNocPassword(password);

  if (isDemoMode) {
    const store = getDemoStore();
    if (store.some((u) => u.username === username)) {
      throw new NocUserValidationError("Ya existe un usuario con ese nombre de acceso.", 409);
    }
    const now = new Date().toISOString();
    const nextId = store.reduce((max, u) => Math.max(max, u.id), 0) + 1;
    const created: InternalDemoUser = {
      id: nextId,
      username,
      fullName,
      role,
      active: true,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
      passwordHash,
    };
    store.push(created);
    const { passwordHash: _ignored, ...pub } = created;
    return pub;
  }

  await ensureNocUsersTable();
  const existing = (await sql`
    SELECT id FROM noc_users WHERE username = ${username} LIMIT 1
  `) as Record<string, unknown>[];

  if (existing.length > 0) {
    throw new NocUserValidationError("Ya existe un usuario con ese nombre de acceso.", 409);
  }

  const inserted = (await sql`
    INSERT INTO noc_users (username, full_name, role, password_hash, active)
    VALUES (${username}, ${fullName}, ${role}, ${passwordHash}, TRUE)
    RETURNING id, username, full_name, role, active, last_login_at, created_at, updated_at
  `) as Record<string, unknown>[];

  return mapDbRow(inserted[0]);
}

export async function updateNocUser(
  id: number,
  patch: {
    fullName?: string;
    role?: NocUserRole;
    active?: boolean;
    password?: string;
  },
  actor: NocSessionUser
): Promise<NocUserRecord> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new NocUserValidationError("ID de usuario inválido.");
  }

  if (patch.active === false && actor.id !== null && actor.id === id) {
    throw new NocUserValidationError("No podés desactivar tu propio usuario mientras estás conectado.");
  }

  if (patch.role !== undefined && !isValidNocRole(patch.role)) {
    throw new NocUserValidationError("Rol inválido. Usá admin, operador o tecnico.");
  }

  if (patch.role !== undefined && patch.role !== "admin" && actor.id !== null && actor.id === id) {
    throw new NocUserValidationError("No podés quitarte el rol de administrador a vos mismo.");
  }

  if (patch.fullName !== undefined) {
    const trimmed = patch.fullName.trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      throw new NocUserValidationError("El nombre completo debe tener entre 2 y 80 caracteres.");
    }
  }

  if (patch.password !== undefined && patch.password.length > 0 && patch.password.length < 4) {
    throw new NocUserValidationError("La nueva contraseña debe tener al menos 4 caracteres.");
  }

  if (isDemoMode) {
    const store = getDemoStore();
    const target = store.find((u) => u.id === id);
    if (!target) {
      throw new NocUserValidationError("Usuario no encontrado.", 404);
    }

    const willDemoteOrDisableAdmin =
      target.role === "admin" &&
      target.active &&
      (patch.active === false || (patch.role !== undefined && patch.role !== "admin"));

    if (willDemoteOrDisableAdmin && actor.authType === "user") {
      const otherActiveAdmins = store.filter((u) => u.id !== id && u.role === "admin" && u.active);
      if (otherActiveAdmins.length === 0) {
        throw new NocUserValidationError("Debe quedar al menos un administrador activo en el NOC.");
      }
    }

    if (patch.fullName !== undefined) target.fullName = patch.fullName.trim();
    if (patch.role !== undefined) target.role = patch.role;
    if (patch.active !== undefined) target.active = patch.active;
    if (patch.password) target.passwordHash = hashNocPassword(patch.password);
    target.updatedAt = new Date().toISOString();

    const { passwordHash: _ignored, ...pub } = target;
    return pub;
  }

  await ensureNocUsersTable();
  const rows = (await sql`
    SELECT id, username, full_name, role, active, last_login_at, created_at, updated_at
    FROM noc_users
    WHERE id = ${id}
    LIMIT 1
  `) as Record<string, unknown>[];

  const existing = rows[0];
  if (!existing) {
    throw new NocUserValidationError("Usuario no encontrado.", 404);
  }

  const current = mapDbRow(existing);
  const nextFullName = patch.fullName !== undefined ? patch.fullName.trim() : current.fullName;
  const nextRole = patch.role !== undefined ? patch.role : current.role;
  const nextActive = patch.active !== undefined ? patch.active : current.active;

  const willDemoteOrDisableAdmin =
    current.role === "admin" && current.active && (!nextActive || nextRole !== "admin");

  if (willDemoteOrDisableAdmin && actor.authType === "user") {
    const countRows = (await sql`
      SELECT COUNT(*)::int AS total
      FROM noc_users
      WHERE role = 'admin' AND active = TRUE AND id <> ${id}
    `) as Record<string, unknown>[];
    const remainingAdmins = Number(countRows[0]?.total || 0);
    if (remainingAdmins === 0) {
      throw new NocUserValidationError("Debe quedar al menos un administrador activo en el NOC.");
    }
  }

  let updatedRows: Record<string, unknown>[];
  if (patch.password && patch.password.length >= 4) {
    const nextHash = hashNocPassword(patch.password);
    updatedRows = (await sql`
      UPDATE noc_users
      SET full_name = ${nextFullName},
          role = ${nextRole},
          active = ${nextActive},
          password_hash = ${nextHash},
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, username, full_name, role, active, last_login_at, created_at, updated_at
    `) as Record<string, unknown>[];
  } else {
    updatedRows = (await sql`
      UPDATE noc_users
      SET full_name = ${nextFullName},
          role = ${nextRole},
          active = ${nextActive},
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, username, full_name, role, active, last_login_at, created_at, updated_at
    `) as Record<string, unknown>[];
  }

  return mapDbRow(updatedRows[0]);
}

export async function deleteNocUser(id: number, actor: NocSessionUser): Promise<void> {
  if (!Number.isInteger(id) || id <= 0) {
    throw new NocUserValidationError("ID de usuario inválido.");
  }

  if (actor.id !== null && actor.id === id) {
    throw new NocUserValidationError("No podés eliminar tu propio usuario mientras estás conectado.");
  }

  if (isDemoMode) {
    const store = getDemoStore();
    const idx = store.findIndex((u) => u.id === id);
    if (idx === -1) {
      throw new NocUserValidationError("Usuario no encontrado.", 404);
    }
    const target = store[idx];
    if (target.role === "admin" && target.active && actor.authType === "user") {
      const otherAdmins = store.filter((u) => u.id !== id && u.role === "admin" && u.active);
      if (otherAdmins.length === 0) {
        throw new NocUserValidationError("Debe quedar al menos un administrador activo en el NOC.");
      }
    }
    store.splice(idx, 1);
    return;
  }

  await ensureNocUsersTable();
  const rows = (await sql`
    SELECT id, role, active FROM noc_users WHERE id = ${id} LIMIT 1
  `) as Record<string, unknown>[];

  const target = rows[0];
  if (!target) {
    throw new NocUserValidationError("Usuario no encontrado.", 404);
  }

  if (target.role === "admin" && Boolean(target.active) && actor.authType === "user") {
    const countRows = (await sql`
      SELECT COUNT(*)::int AS total
      FROM noc_users
      WHERE role = 'admin' AND active = TRUE AND id <> ${id}
    `) as Record<string, unknown>[];
    if (Number(countRows[0]?.total || 0) === 0) {
      throw new NocUserValidationError("Debe quedar al menos un administrador activo en el NOC.");
    }
  }

  await sql`DELETE FROM noc_users WHERE id = ${id}`;
}
