import { NextRequest, NextResponse } from "next/server";
import { sql, isDemoMode } from "@/lib/db";

export const dynamic = "force-dynamic";

export interface AgentQrSessionStatus {
  status: string;
  connected: boolean;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  lastEventAt?: string | null;
}

export interface BridgeQrStatusResponse {
  bridgeOnline: boolean;
  source?: "cloud-push-memory" | "cloud-push-db" | "direct-bridge" | "waiting";
  cartridge?: unknown;
  cubeDiscovery?: unknown;
  sessions: {
    public: AgentQrSessionStatus;
    tech: AgentQrSessionStatus;
  };
  updatedAt?: string;
}

interface StoredQrSnapshot {
  cartridge?: unknown;
  cubeDiscovery?: unknown;
  sessions: {
    public: AgentQrSessionStatus;
    tech: AgentQrSessionStatus;
  };
  pushedAt: number;
}

const SNAPSHOT_TTL_MS = 30_000;
const DB_ROW_ID = "carale-primary";

const INITIALIZING_SESSION: AgentQrSessionStatus = {
  status: "initializing",
  connected: false,
  qrDataUrl: null,
  phoneNumber: null,
  lastEventAt: null,
};

// Caché en memoria (rápida para instancia activa) + persistencia en Neon (compartida entre Lambdas de Vercel)
let memorySnapshot: StoredQrSnapshot | null = null;
let tableReadyPromise: Promise<boolean> | null = null;

function ensureQrStateTable(): Promise<boolean> {
  if (isDemoMode) return Promise.resolve(false);
  if (!tableReadyPromise) {
    tableReadyPromise = (async () => {
      try {
        await sql`
          CREATE TABLE IF NOT EXISTS bridge_qr_state (
            id TEXT PRIMARY KEY,
            payload JSONB NOT NULL,
            updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
          );
        `;
        return true;
      } catch (err) {
        console.warn("[QR-STATUS] No se pudo inicializar tabla bridge_qr_state:", err);
        return false;
      }
    })();
  }
  return tableReadyPromise;
}

function normalizeSession(raw: Record<string, unknown> | null | undefined): AgentQrSessionStatus {
  if (!raw || typeof raw !== "object") {
    return { ...INITIALIZING_SESSION };
  }
  const connected = Boolean(raw.connected || raw.status === "connected");
  return {
    status: String(raw.status || (connected ? "connected" : "initializing")),
    connected,
    qrDataUrl: typeof raw.qrDataUrl === "string" ? raw.qrDataUrl : null,
    phoneNumber: typeof raw.phoneNumber === "string" ? raw.phoneNumber : null,
    lastEventAt: typeof raw.lastEventAt === "string" ? raw.lastEventAt : null,
  };
}

function isLocalhostUrl(urlStr: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(urlStr.trim());
}

/**
 * POST /api/bridge/qr-status
 * Recibe el estado en vivo empujado cada 3s (y ante eventos QR/conexión) desde el nodo local.
 * Persiste en memoria + Neon Postgres para disponibilidad inmediata en todas las instancias de Vercel.
 */
export async function POST(req: NextRequest) {
  const configuredSecret = process.env.EDGE_BRIDGE_SECRET?.trim();
  const incomingSecret = req.headers.get("x-bridge-secret")?.trim() || "";

  if (configuredSecret && incomingSecret !== configuredSecret) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = await req.json();
    const rawSessions = body?.sessions || {};

    const snapshot: StoredQrSnapshot = {
      cartridge: body?.cartridge ?? null,
      cubeDiscovery: body?.cubeDiscovery ?? null,
      sessions: {
        public: normalizeSession(rawSessions.public),
        tech: normalizeSession(rawSessions.tech),
      },
      pushedAt: Date.now(),
    };

    memorySnapshot = snapshot;

    const tableReady = await ensureQrStateTable();
    if (tableReady) {
      await sql`
        INSERT INTO bridge_qr_state (id, payload, updated_at)
        VALUES (${DB_ROW_ID}, ${JSON.stringify(snapshot)}::jsonb, NOW())
        ON CONFLICT (id) DO UPDATE
        SET payload = EXCLUDED.payload, updated_at = NOW();
      `;
    }

    return NextResponse.json({ ok: true, syncedAt: new Date(snapshot.pushedAt).toISOString() }, { status: 200 });
  } catch (err: unknown) {
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Payload inválido" },
      { status: 400 }
    );
  }
}

/**
 * GET /api/bridge/qr-status
 * 1) Devuelve el último estado empujado (< 30s) desde memoria o Neon Postgres.
 * 2) Si no hay push reciente, consulta EDGE_BRIDGE_WA_URL solo si NO es localhost en producción.
 * 3) Siempre responde HTTP 200 para una UX sin errores.
 */
export async function GET() {
  const now = Date.now();

  // 1. Estado empujado vigente en memoria (< 30s)
  if (memorySnapshot && now - memorySnapshot.pushedAt < SNAPSHOT_TTL_MS) {
    const payload: BridgeQrStatusResponse = {
      bridgeOnline: true,
      source: "cloud-push-memory",
      cartridge: memorySnapshot.cartridge,
      cubeDiscovery: memorySnapshot.cubeDiscovery,
      sessions: memorySnapshot.sessions,
      updatedAt: new Date(memorySnapshot.pushedAt).toISOString(),
    };
    return NextResponse.json(payload, { status: 200 });
  }

  // 2. Estado empujado vigente en Neon Postgres (< 30s — crítico para Vercel Serverless)
  const tableReady = await ensureQrStateTable();
  if (tableReady) {
    try {
      const rows = (await sql`
        SELECT payload, updated_at
        FROM bridge_qr_state
        WHERE id = ${DB_ROW_ID}
          AND updated_at > NOW() - INTERVAL '30 seconds'
        LIMIT 1;
      `) as Array<{ payload: StoredQrSnapshot; updated_at: string }>;

      if (rows.length > 0 && rows[0].payload?.sessions) {
        const stored = rows[0].payload;
        const dbTime = new Date(rows[0].updated_at).getTime();
        const hydrated: StoredQrSnapshot = {
          cartridge: stored.cartridge ?? null,
          cubeDiscovery: stored.cubeDiscovery ?? null,
          sessions: {
            public: normalizeSession(stored.sessions.public as unknown as Record<string, unknown>),
            tech: normalizeSession(stored.sessions.tech as unknown as Record<string, unknown>),
          },
          pushedAt: Number.isFinite(dbTime) ? dbTime : now,
        };
        memorySnapshot = hydrated;

        const payload: BridgeQrStatusResponse = {
          bridgeOnline: true,
          source: "cloud-push-db",
          cartridge: hydrated.cartridge,
          cubeDiscovery: hydrated.cubeDiscovery,
          sessions: hydrated.sessions,
          updatedAt: new Date(hydrated.pushedAt).toISOString(),
        };
        return NextResponse.json(payload, { status: 200 });
      }
    } catch (dbErr) {
      console.warn("[QR-STATUS DB READ WARNING]:", dbErr);
    }
  }

  // 3. Fallback directo al worker solo si no es localhost en producción
  const configuredUrl = (
    process.env.EDGE_BRIDGE_WA_URL ||
    process.env.WHATSAPP_BRIDGE_URL ||
    "http://localhost:3030"
  )
    .trim()
    .replace(/\/+$/, "");
  const isProd = process.env.NODE_ENV === "production";

  if (configuredUrl && !(isProd && isLocalhostUrl(configuredUrl))) {
    const bridgeSecret = process.env.EDGE_BRIDGE_SECRET?.trim();
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);

    try {
      const res = await fetch(`${configuredUrl}/status`, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          ...(bridgeSecret ? { "x-bridge-secret": bridgeSecret } : {}),
        },
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        const payload: BridgeQrStatusResponse = {
          bridgeOnline: true,
          source: "direct-bridge",
          cartridge: data?.cartridge ?? null,
          cubeDiscovery: data?.cubeDiscovery ?? null,
          sessions: {
            public: normalizeSession(data?.sessions?.public),
            tech: normalizeSession(data?.sessions?.tech),
          },
          updatedAt: new Date().toISOString(),
        };
        return NextResponse.json(payload, { status: 200 });
      }
    } catch {
      clearTimeout(timeoutId);
    }
  }

  // 4. Sin señal aún: devolver estado limpio "initializing" con HTTP 200
  const waitingPayload: BridgeQrStatusResponse = {
    bridgeOnline: false,
    source: "waiting",
    sessions: {
      public: { ...INITIALIZING_SESSION },
      tech: { ...INITIALIZING_SESSION },
    },
  };
  return NextResponse.json(waitingPayload, { status: 200 });
}
