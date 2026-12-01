import fs from "node:fs";
import net from "node:net";
import os from "node:os";

/**
 * Módulo de Auto-Descubrimiento no invasivo + Hidratación de Cartucho Remoto
 * para Nora Edge Bridge (patrón Ibera Soft).
 * Sin dependencias externas: utilizable desde Next.js Core o desde el worker independiente.
 */

export interface CubeProbeRecord {
  target: string;
  kind: "env-url" | "local-path" | "tcp-port" | "http-probe";
  reachable: boolean;
  detail: string;
}

export interface CubeDiscoveryResult {
  mode: "live" | "mock";
  adapter: "HttpBridgeCubeAdapter" | "MockCubeAdapter";
  reachable: boolean;
  targetUrl: string | null;
  localPathsFound: string[];
  lanSubnetsDetected: string[];
  probedTargets: CubeProbeRecord[];
  reason: string;
  discoveredAt: string;
}

export interface RemoteCartridgePayload {
  tenantId: string;
  ispName: string;
  brandShort: string;
  version: string;
  active: boolean;
  killSwitch: boolean;
  hydratedAt: string;
  webhookTarget: string;
  agents: {
    subscriber: { enabled: boolean; name: string; channel: "whatsapp-public" };
    fieldTech: { enabled: boolean; name: string; channel: "whatsapp-tech" };
    cube: { enabled: boolean; fallbackToMock: boolean };
    noc: { enabled: boolean };
  };
  whatsappSessions: {
    public: { session: "public"; label: string; channel: "whatsapp-public"; enabled: boolean };
    tech: { session: "tech"; label: string; channel: "whatsapp-tech"; enabled: boolean };
  };
  cubeActionMap: Record<string, { method: string; path: string }>;
  policies: {
    timeoutMs: number;
    maxRetries: number;
    respectHumanHandoff: boolean;
  };
}

export interface CartridgeHydrationResult {
  hydrated: boolean;
  source: "remote" | "fallback-local" | "rejected";
  active: boolean;
  killSwitch: boolean;
  coreUrl: string;
  cartridge: RemoteCartridgePayload;
  error?: string;
}

const DEFAULT_LOCAL_CUBE_PATHS = [
  "/opt/ispcube",
  "/var/www/ispcube",
  "/etc/ispcube",
  "C:\\ispcube",
  "D:\\ispcube",
];

const COMMON_CUBE_PORTS = [8080, 8000, 3080, 8088, 8443];

function createFallbackCartridge(): RemoteCartridgePayload {
  return {
    tenantId: "carale-comunicaciones",
    ispName: "CARALE Comunicaciones",
    brandShort: "CARALE",
    version: "1.0.0-fallback",
    active: true,
    killSwitch: false,
    hydratedAt: new Date().toISOString(),
    webhookTarget: "/api/webhooks/whatsapp",
    agents: {
      subscriber: { enabled: true, name: "Caralita Público", channel: "whatsapp-public" },
      fieldTech: { enabled: true, name: "Nora Técnicos", channel: "whatsapp-tech" },
      cube: { enabled: true, fallbackToMock: true },
      noc: { enabled: true },
    },
    whatsappSessions: {
      public: { session: "public", label: "Caralita Público", channel: "whatsapp-public", enabled: true },
      tech: { session: "tech", label: "Nora Técnicos", channel: "whatsapp-tech", enabled: true },
    },
    cubeActionMap: {
      findSubscriber: { method: "GET", path: "/api/customers/search" },
      getSubscriberStatus: { method: "GET", path: "/api/customers/{id}/status" },
      getNodeStatus: { method: "GET", path: "/api/nodes/{id}" },
      getActiveOrdersForTech: { method: "GET", path: "/api/tickets?status=open" },
      createTicket: { method: "POST", path: "/api/tickets/create" },
      closeTicket: { method: "POST", path: "/api/tickets/close" },
    },
    policies: {
      timeoutMs: 6000,
      maxRetries: 2,
      respectHumanHandoff: true,
    },
  };
}

function getLocalLanSubnets(): string[] {
  const subnets = new Set<string>();
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const info of entries) {
      if (info.family === "IPv4" && !info.internal) {
        const parts = info.address.split(".");
        if (parts.length === 4) {
          subnets.add(`${parts[0]}.${parts[1]}.${parts[2]}.0/24`);
        }
      }
    }
  }
  return Array.from(subnets);
}

function probeTcpPort(host: string, port: number, timeoutMs = 450): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));

    try {
      socket.connect(port, host);
    } catch {
      done(false);
    }
  });
}

async function probeHttpEndpoint(
  baseUrl: string,
  timeoutMs = 1500
): Promise<{ reachable: boolean; isCubeLike: boolean; detail: string }> {
  const cleanUrl = baseUrl.replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${cleanUrl}/api/health`, {
      method: "GET",
      signal: controller.signal,
      headers: { Accept: "application/json, text/plain;q=0.8" },
    });
    clearTimeout(timer);

    const bodySnippet = (await res.text().catch(() => "")).slice(0, 200).toLowerCase();
    const serverHeader = (res.headers.get("server") || "").toLowerCase();
    const isCubeLike =
      res.ok ||
      res.status === 401 ||
      res.status === 403 ||
      bodySnippet.includes("ispcube") ||
      bodySnippet.includes("cube") ||
      serverHeader.includes("ispcube");

    return {
      reachable: true,
      isCubeLike,
      detail: `HTTP ${res.status}`,
    };
  } catch (err) {
    clearTimeout(timer);
    return {
      reachable: false,
      isCubeLike: false,
      detail: err instanceof Error ? err.message : "timeout/unreachable",
    };
  }
}

/**
 * Escáner no invasivo del entorno local / LAN para detectar ISPCube.
 * Si no encuentra instancia accesible (o si CUBE_ADAPTER_MODE=mock), activa automáticamente modo `mock` sin fallar.
 */
export async function discoverCubeEnvironment(): Promise<CubeDiscoveryResult> {
  const probedTargets: CubeProbeRecord[] = [];
  const localPathsFound: string[] = [];
  const lanSubnetsDetected = getLocalLanSubnets();
  const discoveredAt = new Date().toISOString();

  // Si el operador forzó modo mock explícitamente, respetarlo sin escanear puertos
  if (process.env.CUBE_ADAPTER_MODE === "mock") {
    return {
      mode: "mock",
      adapter: "MockCubeAdapter",
      reachable: false,
      targetUrl: null,
      localPathsFound,
      lanSubnetsDetected,
      probedTargets,
      reason: "CUBE_ADAPTER_MODE=mock configurado explícitamente.",
      discoveredAt,
    };
  }

  // 1. Verificar rutas locales habituales (solo lectura de existencia, 100% no invasivo)
  const pathsToCheck = [
    ...(process.env.CUBE_LOCAL_PATH ? [process.env.CUBE_LOCAL_PATH.trim()] : []),
    ...DEFAULT_LOCAL_CUBE_PATHS,
  ];

  for (const p of pathsToCheck) {
    const exists = fs.existsSync(p);
    probedTargets.push({
      target: p,
      kind: "local-path",
      reachable: exists,
      detail: exists ? "Directorio local detectado" : "No existe",
    });
    if (exists) {
      localPathsFound.push(p);
    }
  }

  // 2. Verificar variable de entorno ISPCUBE_API_URL / CUBE_BRIDGE_URL
  const envUrls = [process.env.ISPCUBE_API_URL, process.env.CUBE_BRIDGE_URL]
    .map((u) => (u || "").trim())
    .filter(Boolean);

  for (const url of envUrls) {
    const probe = await probeHttpEndpoint(url, 1800);
    probedTargets.push({
      target: url,
      kind: "env-url",
      reachable: probe.reachable,
      detail: probe.detail,
    });

    if (probe.reachable && probe.isCubeLike) {
      return {
        mode: "live",
        adapter: "HttpBridgeCubeAdapter",
        reachable: true,
        targetUrl: url.replace(/\/+$/, ""),
        localPathsFound,
        lanSubnetsDetected,
        probedTargets,
        reason: `Instancia ISPCube accesible detectada en variable de entorno (${url}).`,
        discoveredAt,
      };
    }
  }

  // 3. Sondeo no invasivo en localhost y hosts LAN declarados en CUBE_PROBE_HOSTS
  const extraLanHosts = (process.env.CUBE_PROBE_HOSTS || "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);

  const hostsToProbe = ["127.0.0.1", ...extraLanHosts];

  for (const host of hostsToProbe) {
    const portChecks = await Promise.all(
      COMMON_CUBE_PORTS.map(async (port) => {
        const open = await probeTcpPort(host, port, 400);
        return { host, port, open };
      })
    );

    for (const check of portChecks) {
      if (!check.open) continue;

      const candidateUrl = `http://${check.host}:${check.port}`;
      probedTargets.push({
        target: `${check.host}:${check.port}`,
        kind: "tcp-port",
        reachable: true,
        detail: "Puerto TCP abierto; verificando firma HTTP ISPCube",
      });

      const httpProbe = await probeHttpEndpoint(candidateUrl, 1000);
      const confirmedCube =
        httpProbe.reachable &&
        (httpProbe.detail === "HTTP 200" || httpProbe.detail === "HTTP 401") &&
        (host !== "127.0.0.1" || localPathsFound.length > 0);

      probedTargets.push({
        target: candidateUrl,
        kind: "http-probe",
        reachable: httpProbe.reachable,
        detail: httpProbe.detail,
      });

      if (confirmedCube) {
        return {
          mode: "live",
          adapter: "HttpBridgeCubeAdapter",
          reachable: true,
          targetUrl: candidateUrl,
          localPathsFound,
          lanSubnetsDetected,
          probedTargets,
          reason: `Servicio compatible con ISPCube detectado en ${candidateUrl}.`,
          discoveredAt,
        };
      }
    }
  }

  // 4. Ninguna instancia real accesible -> activar automáticamente modo Mock sin fallar
  return {
    mode: "mock",
    adapter: "MockCubeAdapter",
    reachable: false,
    targetUrl: null,
    localPathsFound,
    lanSubnetsDetected,
    probedTargets,
    reason:
      "No se detectó instancia local/LAN de ISPCube accesible. Activando automáticamente modo simulación (MockCubeAdapter).",
    discoveredAt,
  };
}

/**
 * Descarga e hidrata el cartucho de configuración del tenant desde Nora Core.
 * Valida `TENANT_TOKEN` y respeta el kill-switch remoto.
 */
export async function hydrateRemoteCartridge(
  tenantToken?: string,
  coreBaseUrl?: string
): Promise<CartridgeHydrationResult> {
  const coreUrl = (coreBaseUrl || process.env.NORA_CORE_URL || "http://localhost:3000").replace(/\/+$/, "");
  const token = (tenantToken || process.env.TENANT_TOKEN || "carale-dev-token").trim();
  const endpoint = `${coreUrl}/api/bridge/cartridge`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(endpoint, {
      method: "GET",
      headers: {
        "x-tenant-token": token,
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 401 || res.status === 403) {
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      const blockedCartridge = createFallbackCartridge();
      blockedCartridge.active = false;
      blockedCartridge.killSwitch = true;

      return {
        hydrated: false,
        source: "rejected",
        active: false,
        killSwitch: true,
        coreUrl,
        cartridge: blockedCartridge,
        error: errBody?.error || `TENANT_TOKEN rechazado por Nora Core (HTTP ${res.status}).`,
      };
    }

    if (!res.ok) {
      throw new Error(`HTTP ${res.status} al consultar ${endpoint}`);
    }

    const data = (await res.json()) as { cartridge?: RemoteCartridgePayload };
    const cartridge: RemoteCartridgePayload = data?.cartridge || createFallbackCartridge();

    return {
      hydrated: true,
      source: "remote",
      active: Boolean(cartridge.active && !cartridge.killSwitch),
      killSwitch: Boolean(cartridge.killSwitch),
      coreUrl,
      cartridge,
    };
  } catch (err) {
    clearTimeout(timer);
    const fallback = createFallbackCartridge();
    return {
      hydrated: false,
      source: "fallback-local",
      active: true,
      killSwitch: false,
      coreUrl,
      cartridge: fallback,
      error: `Nora Core no accesible en ${endpoint} (${
        err instanceof Error ? err.message : String(err)
      }). Usando cartucho local de contingencia.`,
    };
  }
}
