import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export interface AgentQrSessionStatus {
  status: string;
  connected: boolean;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  lastEventAt?: string | null;
  lastError?: string | null;
}

export interface BridgeQrStatusResponse {
  bridgeOnline: boolean;
  bridgeUrl: string;
  cartridge?: unknown;
  cubeDiscovery?: unknown;
  sessions: {
    public: AgentQrSessionStatus;
    tech: AgentQrSessionStatus;
  };
  error?: string;
}

const OFFLINE_SESSION: AgentQrSessionStatus = {
  status: "offline",
  connected: false,
  qrDataUrl: null,
  phoneNumber: null,
  lastEventAt: null,
  lastError: null,
};

/**
 * GET /api/bridge/qr-status
 * Proxy seguro hacia el Edge Bridge Dual-QR Worker (/status) con timeout de 3 segundos.
 * Siempre responde HTTP 200 (con `bridgeOnline: false` si el worker no está accesible)
 * para que el Dashboard NOC renderice el estado sin errores.
 */
export async function GET() {
  const bridgeUrl = (process.env.EDGE_BRIDGE_WA_URL || "http://localhost:3030").replace(/\/+$/, "");
  const bridgeSecret = process.env.EDGE_BRIDGE_SECRET?.trim();
  const target = `${bridgeUrl}/status`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 3000);

  try {
    const res = await fetch(target, {
      method: "GET",
      cache: "no-store",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        ...(bridgeSecret ? { "x-bridge-secret": bridgeSecret } : {}),
      },
    });

    clearTimeout(timeoutId);

    if (!res.ok) {
      const payload: BridgeQrStatusResponse = {
        bridgeOnline: false,
        bridgeUrl,
        sessions: {
          public: { ...OFFLINE_SESSION },
          tech: { ...OFFLINE_SESSION },
        },
        error: `Edge Bridge respondió HTTP ${res.status}`,
      };
      return NextResponse.json(payload, { status: 200 });
    }

    const data = await res.json();
    const pub = data?.sessions?.public;
    const tech = data?.sessions?.tech;

    const payload: BridgeQrStatusResponse = {
      bridgeOnline: true,
      bridgeUrl,
      cartridge: data?.cartridge ?? null,
      cubeDiscovery: data?.cubeDiscovery ?? null,
      sessions: {
        public: {
          status: String(pub?.status || (pub?.connected ? "connected" : "initializing")),
          connected: Boolean(pub?.connected),
          qrDataUrl: typeof pub?.qrDataUrl === "string" ? pub.qrDataUrl : null,
          phoneNumber: typeof pub?.phoneNumber === "string" ? pub.phoneNumber : null,
          lastEventAt: pub?.lastEventAt || null,
          lastError: pub?.lastError || null,
        },
        tech: {
          status: String(tech?.status || (tech?.connected ? "connected" : "initializing")),
          connected: Boolean(tech?.connected),
          qrDataUrl: typeof tech?.qrDataUrl === "string" ? tech.qrDataUrl : null,
          phoneNumber: typeof tech?.phoneNumber === "string" ? tech.phoneNumber : null,
          lastEventAt: tech?.lastEventAt || null,
          lastError: tech?.lastError || null,
        },
      },
    };

    return NextResponse.json(payload, { status: 200 });
  } catch (err: unknown) {
    clearTimeout(timeoutId);
    const payload: BridgeQrStatusResponse = {
      bridgeOnline: false,
      bridgeUrl,
      sessions: {
        public: { ...OFFLINE_SESSION },
        tech: { ...OFFLINE_SESSION },
      },
      error:
        err instanceof Error
          ? err.name === "AbortError"
            ? "Timeout (3s) al consultar el Edge Bridge local"
            : err.message
          : "Edge Bridge inaccesible",
    };
    return NextResponse.json(payload, { status: 200 });
  }
}
