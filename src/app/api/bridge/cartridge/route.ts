import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export interface BridgeCartridge {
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
    public: {
      session: "public";
      label: string;
      channel: "whatsapp-public";
      enabled: boolean;
    };
    tech: {
      session: "tech";
      label: string;
      channel: "whatsapp-tech";
      enabled: boolean;
    };
  };
  cubeActionMap: {
    findSubscriber: { method: "GET"; path: string };
    getSubscriberStatus: { method: "GET"; path: string };
    getNodeStatus: { method: "GET"; path: string };
    getActiveOrdersForTech: { method: "GET"; path: string };
    createTicket: { method: "POST"; path: string };
    closeTicket: { method: "POST"; path: string };
  };
  policies: {
    timeoutMs: number;
    maxRetries: number;
    respectHumanHandoff: boolean;
  };
}

/**
 * GET /api/bridge/cartridge
 * Entrega el cartucho remoto de configuración del tenant (Carale Comunicaciones)
 * validando `x-tenant-token` y exponiendo el estado activo / kill-switch.
 */
export async function GET(req: NextRequest) {
  const incomingToken = req.headers.get("x-tenant-token")?.trim() || "";
  const expectedToken = (process.env.TENANT_TOKEN || "carale-dev-token").trim();
  const killSwitch = process.env.BRIDGE_KILL_SWITCH === "true";

  if (!incomingToken || incomingToken !== expectedToken) {
    return NextResponse.json(
      {
        ok: false,
        active: false,
        killSwitch: true,
        error: "x-tenant-token ausente o inválido.",
      },
      { status: 401 }
    );
  }

  const cartridge: BridgeCartridge = {
    tenantId: "carale-comunicaciones",
    ispName: "CARALE Comunicaciones",
    brandShort: "CARALE",
    version: "1.0.0",
    active: !killSwitch,
    killSwitch,
    hydratedAt: new Date().toISOString(),
    webhookTarget: "/api/webhooks/whatsapp",
    agents: {
      subscriber: {
        enabled: !killSwitch,
        name: "Caralita Público",
        channel: "whatsapp-public",
      },
      fieldTech: {
        enabled: !killSwitch,
        name: "Nora Técnicos",
        channel: "whatsapp-tech",
      },
      cube: {
        enabled: !killSwitch,
        fallbackToMock: true,
      },
      noc: {
        enabled: !killSwitch,
      },
    },
    whatsappSessions: {
      public: {
        session: "public",
        label: "Caralita Público",
        channel: "whatsapp-public",
        enabled: !killSwitch,
      },
      tech: {
        session: "tech",
        label: "Nora Técnicos",
        channel: "whatsapp-tech",
        enabled: !killSwitch,
      },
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

  return NextResponse.json({
    ok: true,
    cartridge,
  });
}
