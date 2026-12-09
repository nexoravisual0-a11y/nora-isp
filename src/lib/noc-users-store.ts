import { sql, isDemoMode } from "@/lib/db";
import {
  NEXORA_SUPERADMIN_USERNAME,
  type NocSessionUser,
  type NocUserRole,
  getNexoraDefaultPassword,
  hashNocPassword,
  isValidNocRole,
  verifyNexoraEmergencyPassword,
  verifyNocPassword,
} from "@/lib/noc-auth";

export interface NocUserRecord {
  id: number;
  username: string;
  fullName: string;
  role: NocUserRole;
  sector: string;
  active: boolean;
  protected: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface InternalDemoUser extends Omit<NocUserRecord, "protected"> {
  passwordHash: string;
}

const USERNAME_REGEX = /^[a-z0-9._-]{3,32}$/;

let tableInitPromise: Promise<void> | null = null;

declare global {
  // eslint-disable-next-line no-var
  var __noraNocUsersDemoStore: InternalDemoUser[] | undefined;
}

function isProtectedSuperAdminUsername(username: string): boolean {
  return username.trim().toLowerCase() === NEXORA_SUPERADMIN_USERNAME;
}

function getDemoStore(): InternalDemoUser[] {
  if (!globalThis.__noraNocUsersDemoStore) {
    const now = new Date().toISOString();
    globalThis.__noraNocUsersDemoStore = [
      {
        id: 1,
        username: NEXORA_SUPERADMIN_USERNAME,
        fullName: "Soporte Nexora",
        role: "superadmin",
        sector: "Ingeniería & Soporte Nexora",
        active: true,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
        passwordHash: hashNocPassword(getNexoraDefaultPassword()),
      },
    ];
  } else if (!globalThis.__noraNocUsersDemoStore.some((u) => u.username === NEXORA_SUPERADMIN_USERNAME)) {
    const now = new Date().toISOString();
    globalThis.__noraNocUsersDemoStore.unshift({
      id: 1,
      username: NEXORA_SUPERADMIN_USERNAME,
      fullName: "Soporte Nexora",
      role: "superadmin",
      sector: "Ingeniería & Soporte Nexora",
      active: true,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
      passwordHash: hashNocPassword(getNexoraDefaultPassword()),
    });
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
          sector TEXT NOT NULL DEFAULT 'Operaciones NOC',
          password_hash TEXT NOT NULL,
          active BOOLEAN NOT NULL DEFAULT TRUE,
          last_login_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;

      // Migración idempotente por si la tabla ya existía sin columna sector
      await sql`
        ALTER TABLE noc_users
        ADD COLUMN IF NOT EXISTS sector TEXT NOT NULL DEFAULT 'Operaciones NOC'
      `;

      // Garantiza la existencia de la cuenta Super Admin protegida "nexora" para soporte técnico futuro
      const existingNexora = (await sql`
        SELECT id FROM noc_users WHERE username = ${NEXORA_SUPERADMIN_USERNAME} LIMIT 1
      `) as Record<string, unknown>[];

      if (existingNexora.length === 0) {
        const defaultHash = hashNocPassword(getNexoraDefaultPassword());
        await sql`
          INSERT INTO noc_users (username, full_name, role, sector, password_hash, active)
          VALUES (
            ${NEXORA_SUPERADMIN_USERNAME},
            ${"Soporte Nexora"},
            ${"superadmin"},
            ${"Ingeniería & Soporte Nexora"},
            ${defaultHash},
            TRUE
          )
          ON CONFLICT (username) DO NOTHING
        `;
      } else {
        // Asegura que nexora mantenga rol superadmin y estado activo
        await sql`
          UPDATE noc_users
          SET role = 'superadmin', active = TRUE
          WHERE username = ${NEXORA_SUPERADMIN_USERNAME}
            AND (role <> 'superadmin' OR active <> TRUE)
        `;
      }
    })().catch((err) => {
      tableInitPromise = null;
      throw err;
    });
  }
  await tableInitPromise;
}

function mapDbRow(row: Record<string, unknown>): NocUserRecord {
  const username = String(row.username || "");
  return {
    id: Number(row.id),
    username,
    fullName: String(row.full_name || ""),
    role: isValidNocRole(row.role) ? row.role : "operador",
    sector: String(row.sector || "Operaciones NOC"),
    active: Boolean(row.active),
    protected: isProtectedSuperAdminUsername(username),
    lastLoginAt: row.last_login_at ? new Date(String(row.last_login_at)).toISOString() : null,
    createdAt: row.created_at ? new Date(String(row.created_at)).toISOString() : new Date().toISOString(),
    updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : new Date().toISOString(),
  };
}

export async function listNocUsers(): Promise<NocUserRecord[]> {
  if (isDemoMode) {
    return getDemoStore()
      .map(({ passwordHash: _ignored, ...pub }) => ({
        ...pub,
        protected: isProtectedSuperAdminUsername(pub.username),
      }))
      .sort((a, b) => (a.protected === b.protected ? a.id - b.id : a.protected ? -1 : 1));
  }

  await ensureNocUsersTable();
  const rows = (await sql`
    SELECT id, username, full_name, role, sector, active, last_login_at, created_at, updated_at
    FROM noc_users
    ORDER BY (CASE WHEN username = ${NEXORA_SUPERADMIN_USERNAME} THEN 0 ELSE 1 END) ASC, id ASC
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

  // Acceso de recuperación garantizado para Super Admin "nexora" (aunque la DB falle)
  const isNexoraLogin = username === NEXORA_SUPERADMIN_USERNAME;

  if (isDemoMode) {
    const store = getDemoStore();
    const found = store.find((u) => u.username === username);
    if (!found) {
      return { ok: false, error: "Usuario o contraseña incorrectos." };
    }
    const validPassword =
      verifyNocPassword(password, found.passwordHash) ||
      (isNexoraLogin && verifyNexoraEmergencyPassword(password));
    if (!validPassword) {
      return { ok: false, error: "Usuario o contraseña incorrectos." };
    }
    if (!found.active && !isNexoraLogin) {
      return { ok: false, error: "Tu usuario está desactivado. Consultá con el administrador de CARALE." };
    }
    found.lastLoginAt = new Date().toISOString();
    return {
      ok: true,
      user: {
        id: found.id,
        username: found.username,
        fullName: found.fullName,
        role: isNexoraLogin ? "superadmin" : found.role,
        sector: found.sector || "Operaciones NOC",
        authType: "user",
      },
    };
  }

  try {
    await ensureNocUsersTable();
    const rows = (await sql`
      SELECT id, username, full_name, role, sector, password_hash, active
      FROM noc_users
      WHERE username = ${username}
      LIMIT 1
    `) as Record<string, unknown>[];

    const row = rows[0];
    if (!row) {
      if (isNexoraLogin && verifyNexoraEmergencyPassword(password)) {
        return {
          ok: true,
          user: {
            id: null,
            username: NEXORA_SUPERADMIN_USERNAME,
            fullName: "Soporte Nexora",
            role: "superadmin",
            sector: "Ingeniería & Soporte Nexora",
            authType: "user",
          },
        };
      }
      return { ok: false, error: "Usuario o contraseña incorrectos." };
    }

    const passwordHash = String(row.password_hash || "");
    const validPassword =
      verifyNocPassword(password, passwordHash) ||
      (isNexoraLogin && verifyNexoraEmergencyPassword(password));

    if (!validPassword) {
      return { ok: false, error: "Usuario o contraseña incorrectos." };
    }

    if (!row.active && !isNexoraLogin) {
      return { ok: false, error: "Tu usuario está desactivado. Consultá con el administrador de CARALE." };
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
        role: isNexoraLogin ? "superadmin" : isValidNocRole(row.role) ? row.role : "operador",
        sector: String(row.sector || "Operaciones NOC"),
        authType: "user",
      },
    };
  } catch (err) {
    // Si la DB estuviera caída y entra "nexora" con la clave de emergencia, igual permite ingresar para reparar
    if (isNexoraLogin && verifyNexoraEmergencyPassword(password)) {
      return {
        ok: true,
        user: {
          id: null,
          username: NEXORA_SUPERADMIN_USERNAME,
          fullName: "Soporte Nexora",
          role: "superadmin",
          sector: "Ingeniería & Soporte Nexora",
          authType: "user",
        },
      };
    }
    throw err;
  }
}

export async function createNocUser(
  input: {
    username: string;
    fullName: string;
    role: NocUserRole;
    sector?: string;
    password: string;
  },
  actor: NocSessionUser
): Promise<NocUserRecord> {
  const username = normalizeNocUsername(input.username || "");
  const fullName = (input.fullName || "").trim();
  const requestedRole: NocUserRole = isValidNocRole(input.role) ? input.role : "operador";
  const role: NocUserRole =
    requestedRole === "superadmin" && actor.role !== "superadmin" ? "admin" : requestedRole;
  const sector = (input.sector || "Operaciones NOC").trim().slice(0, 60) || "Operaciones NOC";
  const password = input.password || "";

  if (!USERNAME_REGEX.test(username)) {
    throw new NocUserValidationError(
      "El usuario debe tener entre 3 y 32 caracteres (solo letras minúsculas, números, punto, guion o guion bajo)."
    );
  }
  if (isProtectedSuperAdminUsername(username)) {
    throw new NocUserValidationError("El usuario reservado 'nexora' pertenece al soporte Super Admin.", 409);
  }
  if (fullName.length < 2 || fullName.length > 80) {
    throw new NocUserValidationError("Ingresá un nombre o sector válido (entre 2 y 80 caracteres).");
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
      sector,
      active: true,
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
      passwordHash,
    };
    store.push(created);
    const { passwordHash: _ignored, ...pub } = created;
    return { ...pub, protected: false };
  }

  await ensureNocUsersTable();
  const existing = (await sql`
    SELECT id FROM noc_users WHERE username = ${username} LIMIT 1
  `) as Record<string, unknown>[];

  if (existing.length > 0) {
    throw new NocUserValidationError("Ya existe un usuario con ese nombre de acceso.", 409);
  }

  const inserted = (await sql`
    INSERT INTO noc_users (username, full_name, role, sector, password_hash, active)
    VALUES (${username}, ${fullName}, ${role}, ${sector}, ${passwordHash}, TRUE)
    RETURNING id, username, full_name, role, sector, active, last_login_at, created_at, updated_at
  `) as Record<string, unknown>[];

  return mapDbRow(inserted[0]);
}

export async function updateNocUser(
  id: number,
  patch: {
    fullName?: string;
    role?: NocUserRole;
    sector?: string;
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
    throw new NocUserValidationError("Rol inválido.");
  }

  if (patch.role === "superadmin" && actor.role !== "superadmin") {
    throw new NocUserValidationError("Solo Super Admin puede asignar el rol Super Admin.", 403);
  }

  if (
    patch.role !== undefined &&
    patch.role !== "admin" &&
    patch.role !== "superadmin" &&
    actor.id !== null &&
    actor.id === id
  ) {
    throw new NocUserValidationError("No podés quitarte los permisos administrativos a vos mismo.");
  }

  if (patch.fullName !== undefined) {
    const trimmed = patch.fullName.trim();
    if (trimmed.length < 2 || trimmed.length > 80) {
      throw new NocUserValidationError("El nombre debe tener entre 2 y 80 caracteres.");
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

    if (isProtectedSuperAdminUsername(target.username)) {
      if (actor.role !== "superadmin") {
        throw new NocUserValidationError(
          "La cuenta Super Admin 'nexora' está protegida para soporte técnico y no puede modificarse.",
          403
        );
      }
      if (patch.active === false || (patch.role !== undefined && patch.role !== "superadmin")) {
        throw new NocUserValidationError("La cuenta 'nexora' debe mantenerse siempre activa como Super Admin.");
      }
    }

    if (patch.fullName !== undefined) target.fullName = patch.fullName.trim();
    if (patch.role !== undefined && !isProtectedSuperAdminUsername(target.username)) target.role = patch.role;
    if (patch.sector !== undefined) target.sector = patch.sector.trim().slice(0, 60) || target.sector;
    if (patch.active !== undefined && !isProtectedSuperAdminUsername(target.username)) target.active = patch.active;
    if (patch.password) target.passwordHash = hashNocPassword(patch.password);
    target.updatedAt = new Date().toISOString();

    const { passwordHash: _ignored, ...pub } = target;
    return { ...pub, protected: isProtectedSuperAdminUsername(pub.username) };
  }

  await ensureNocUsersTable();
  const rows = (await sql`
    SELECT id, username, full_name, role, sector, active, last_login_at, created_at, updated_at
    FROM noc_users
    WHERE id = ${id}
    LIMIT 1
  `) as Record<string, unknown>[];

  const existing = rows[0];
  if (!existing) {
    throw new NocUserValidationError("Usuario no encontrado.", 404);
  }

  const current = mapDbRow(existing);
  if (current.protected) {
    if (actor.role !== "superadmin") {
      throw new NocUserValidationError(
        "La cuenta Super Admin 'nexora' está protegida para soporte técnico y no puede modificarse.",
        403
      );
    }
    if (patch.active === false || (patch.role !== undefined && patch.role !== "superadmin")) {
      throw new NocUserValidationError("La cuenta 'nexora' debe mantenerse siempre activa como Super Admin.");
    }
  }

  const nextFullName = patch.fullName !== undefined ? patch.fullName.trim() : current.fullName;
  const nextRole = current.protected ? "superadmin" : patch.role !== undefined ? patch.role : current.role;
  const nextSector =
    patch.sector !== undefined ? patch.sector.trim().slice(0, 60) || current.sector : current.sector;
  const nextActive = current.protected ? true : patch.active !== undefined ? patch.active : current.active;

  let updatedRows: Record<string, unknown>[];
  if (patch.password && patch.password.length >= 4) {
    const nextHash = hashNocPassword(patch.password);
    updatedRows = (await sql`
      UPDATE noc_users
      SET full_name = ${nextFullName},
          role = ${nextRole},
          sector = ${nextSector},
          active = ${nextActive},
          password_hash = ${nextHash},
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, username, full_name, role, sector, active, last_login_at, created_at, updated_at
    `) as Record<string, unknown>[];
  } else {
    updatedRows = (await sql`
      UPDATE noc_users
      SET full_name = ${nextFullName},
          role = ${nextRole},
          sector = ${nextSector},
          active = ${nextActive},
          updated_at = NOW()
      WHERE id = ${id}
      RETURNING id, username, full_name, role, sector, active, last_login_at, created_at, updated_at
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
    if (isProtectedSuperAdminUsername(store[idx].username)) {
      throw new NocUserValidationError("La cuenta Super Admin 'nexora' está protegida y no puede eliminarse.", 403);
    }
    store.splice(idx, 1);
    return;
  }

  await ensureNocUsersTable();
  const rows = (await sql`
    SELECT id, username, role, active FROM noc_users WHERE id = ${id} LIMIT 1
  `) as Record<string, unknown>[];

  const target = rows[0];
  if (!target) {
    throw new NocUserValidationError("Usuario no encontrado.", 404);
  }

  if (isProtectedSuperAdminUsername(String(target.username || ""))) {
    throw new NocUserValidationError("La cuenta Super Admin 'nexora' está protegida y no puede eliminarse.", 403);
  }

  await sql`DELETE FROM noc_users WHERE id = ${id}`;
}
