import { sql, isDemoMode } from "@/lib/db";

/**
 * Contrato desacoplado entre Nora Core y el ERP/Sistema de Gestión del ISP (ISPCube / CUBE Local).
 * Permite operar con MockCubeAdapter (pruebas/demo), NeonCubeAdapter (Shadow DB actual)
 * o un futuro HttpBridgeCubeAdapter hacia el servidor Proxmox local de Carale.
 */

export interface CubeSubscriber {
  id: string;
  ispcubeId?: string;
  nombre: string;
  dni: string | null;
  telefono: string | null;
  domicilio: string | null;
  plan: string;
  ipPppoe: string | null;
  estadoPppoe: "Conectado" | "Desconectado" | string;
  estadoFacturacion: "Al día" | "Moroso" | "Suspendido" | "Pendiente" | string;
  saldoDeudor?: number;
  oltConectada: string | null;
  cajaNap: string | null;
  potenciaDbm: number | null;
  lat?: number | null;
  lng?: number | null;
}

export interface CubeTicket {
  id: string;
  cliente: string;
  customerId?: string;
  asunto: string;
  prioridad: "Alta" | "Media" | "Baja" | string;
  estado: "Abierto" | "En Proceso" | "Cerrado" | "Derivado" | string;
  creado: string | null;
  tecnicoId?: string | null;
  synced?: boolean;
}

export interface CubeSubscriberStatus {
  subscriber: CubeSubscriber;
  diagnosticoOptico: string;
  nivelOptico: "optimo" | "degradado" | "critico";
  nodeIncident: CubeNodeStatus | null;
  recentTickets: CubeTicket[];
}

export interface CubeNodeStatus {
  id: string;
  nombre: string;
  tipo: "OLT" | "NAP" | "Troncal" | string;
  ubicacion: string | null;
  estado: "Online" | "Warning" | "Critical" | string;
  potenciaSalidaDbm: number | null;
  puertosOcupados: number;
  puertosTotales: number;
  atenuacionPromedio: string | null;
}

export interface CubeTechOrder {
  id: string;
  cliente: string;
  customerId?: string;
  direccion: string;
  problema: string;
  estado: "Abierto" | "En Proceso" | "Cerrado" | "Derivado" | string;
  prioridad: "Alta" | "Media" | "Baja" | string;
  rxPower: number | null;
  cajaNap?: string | null;
  tecnicoId: string;
  lat: number | null;
  lng: number | null;
  creado: string;
}

export interface CubeCreateTicketInput {
  cliente: string;
  customerId?: string;
  asunto: string;
  prioridad: "Alta" | "Media" | "Baja";
  tipo?: string;
  tecnicoId?: string;
  origen?: string;
}

export interface CubeCreateTicketResult {
  status: "creado_con_exito";
  ticket_id: string;
  cliente: string;
  asunto: string;
  prioridad: "Alta" | "Media" | "Baja";
  estado: "Abierto";
  synced: boolean;
  adapter: "mock" | "neon";
  mensaje: string;
}

export interface CubeNetworkStats {
  totalSubscribers: number;
  openTickets: number;
}

export interface CubeAdapter {
  readonly mode: "mock" | "neon";
  findSubscriber(identifier: string): Promise<CubeSubscriber | null>;
  getSubscriberStatus(identifier: string): Promise<CubeSubscriberStatus | null>;
  getNodeStatus(nodeId: string): Promise<CubeNodeStatus | null>;
  getCriticalNodes(limit?: number): Promise<CubeNodeStatus[]>;
  getNetworkStats(): Promise<CubeNetworkStats>;
  getActiveOrdersForTech(techId?: string): Promise<CubeTechOrder[]>;
  createTicket(input: CubeCreateTicketInput): Promise<CubeCreateTicketResult>;
}

export function evaluateOpticalSignal(potenciaDbm: number | null): {
  diagnosticoOptico: string;
  nivelOptico: "optimo" | "degradado" | "critico";
} {
  const pot = Number(potenciaDbm ?? 0);
  if (pot < -27) {
    return {
      diagnosticoOptico: "CRÍTICO - Pérdida de potencia / desconexión óptica inminente",
      nivelOptico: "critico",
    };
  }
  if (pot < -24) {
    return {
      diagnosticoOptico: "ADVERTENCIA - Atenuación elevada",
      nivelOptico: "degradado",
    };
  }
  return {
    diagnosticoOptico: "ÓPTIMO - Señal dentro de norma GPON",
    nivelOptico: "optimo",
  };
}

/**
 * Implementación Mock realista para pruebas locales y demo sin depender del servidor CUBE real.
 * Cubre los 4 escenarios ISP clave:
 * 1) Cliente al día con señal óptima (CLI-1029 / DNI 32109845)
 * 2) Cliente con deuda / suspendido (CLI-1088 / CUIT 30712345678)
 * 3) Cliente en zona/NAP con incidencia crítica (CLI-1045 / DNI 28456123 / NAP-04)
 * 4) Técnico con orden activa asignada (Cuadrilla 1 / TCK-801)
 */
export class MockCubeAdapter implements CubeAdapter {
  readonly mode = "mock" as const;

  private subscribers: CubeSubscriber[] = [
    {
      id: "CLI-1029",
      ispcubeId: "1029",
      nombre: "Juan Carlos Gómez",
      dni: "32109845",
      telefono: "+5491131717941",
      domicilio: "Av. Hipólito Yrigoyen 4520, Lanús Oeste",
      plan: "Fibra 300 Mbps Simétrico",
      ipPppoe: "100.64.12.44",
      estadoPppoe: "Conectado",
      estadoFacturacion: "Al día",
      saldoDeudor: 0,
      oltConectada: "OLT-HUAWEI-01 (Pon 1/2)",
      cajaNap: "NAP-02 (Lanús Oeste)",
      potenciaDbm: -19.4,
      lat: -34.7066,
      lng: -58.3905,
    },
    {
      id: "CLI-1088",
      ispcubeId: "1088",
      nombre: "Transportes & Logística S.A.",
      dni: "30712345678",
      telefono: "+5491145001122",
      domicilio: "Av. Mitre 1450, Avellaneda",
      plan: "Plan Comercial 300 Mbps + IP Fija",
      ipPppoe: "181.45.22.10",
      estadoPppoe: "Desconectado",
      estadoFacturacion: "Moroso",
      saldoDeudor: 45000,
      oltConectada: "OLT-HUAWEI-01 (Pon 1/1)",
      cajaNap: "NAP-01 (Avellaneda Centro)",
      potenciaDbm: -17.8,
      lat: -34.6623,
      lng: -58.3647,
    },
    {
      id: "CLI-1045",
      ispcubeId: "1045",
      nombre: "María Elena Rostagno",
      dni: "28456123",
      telefono: "+5491141998877",
      domicilio: "9 de Julio 1280, Lanús Este",
      plan: "Fibra 100 Mbps Residencial",
      ipPppoe: "100.64.14.89",
      estadoPppoe: "Desconectado",
      estadoFacturacion: "Al día",
      saldoDeudor: 0,
      oltConectada: "OLT-FIBERHOME-02 (Pon 2/4)",
      cajaNap: "NAP-04 (Lanús Este)",
      potenciaDbm: -31.2,
      lat: -34.7082,
      lng: -58.3842,
    },
  ];

  private nodes: CubeNodeStatus[] = [
    {
      id: "OLT-01",
      nombre: "OLT Principal Huawei SmartAX EA5800",
      tipo: "OLT",
      ubicacion: "DataCenter Central - Rack A3",
      estado: "Online",
      potenciaSalidaDbm: 5.2,
      puertosOcupados: 14,
      puertosTotales: 16,
      atenuacionPromedio: "0.35 dB/km",
    },
    {
      id: "OLT-02",
      nombre: "OLT Secundaria FiberHome AN5516-04",
      tipo: "OLT",
      ubicacion: "Subestación Nodo Oeste",
      estado: "Online",
      potenciaSalidaDbm: 4.8,
      puertosOcupados: 6,
      puertosTotales: 8,
      atenuacionPromedio: "0.38 dB/km",
    },
    {
      id: "NAP-04",
      nombre: "Caja NAP-04 Splitter 1x16",
      tipo: "NAP",
      ubicacion: "Av. San Martín 840 (Barrio Centro)",
      estado: "Critical",
      potenciaSalidaDbm: -30.5,
      puertosOcupados: 15,
      puertosTotales: 16,
      atenuacionPromedio: "Atenuación excesiva (> 30 dB) - Incidencia activa",
    },
    {
      id: "NAP-02",
      nombre: "Caja NAP-02 Splitter 1x8",
      tipo: "NAP",
      ubicacion: "Calle Las Heras 320 (Barrio Norte)",
      estado: "Online",
      potenciaSalidaDbm: -18.9,
      puertosOcupados: 7,
      puertosTotales: 8,
      atenuacionPromedio: "Atenuación normal (18.5 dB)",
    },
    {
      id: "NAP-01",
      nombre: "Caja NAP-01 Splitter 1x8 Balanceado",
      tipo: "NAP",
      ubicacion: "Ruta 9 Km 4 - Parque Industrial",
      estado: "Online",
      potenciaSalidaDbm: -17.2,
      puertosOcupados: 6,
      puertosTotales: 8,
      atenuacionPromedio: "Atenuación óptima",
    },
  ];

  private tickets: CubeTicket[] = [
    {
      id: "TCK-801",
      cliente: "María Elena Rostagno",
      customerId: "CLI-1045",
      asunto: "Pérdida de señal de fibra / LED LOS en rojo en la ONU (NAP-04)",
      prioridad: "Alta",
      estado: "En Proceso",
      creado: "Hace 24 min",
      tecnicoId: "Cuadrilla 1",
      synced: true,
    },
    {
      id: "TCK-794",
      cliente: "Transportes & Logística S.A.",
      customerId: "CLI-1088",
      asunto: "Suspensión administrativa por mora de factura vencida ($45.000)",
      prioridad: "Media",
      estado: "Abierto",
      creado: "Hace 2 horas",
      tecnicoId: "COBRANZAS",
      synced: true,
    },
    {
      id: "TCK-780",
      cliente: "Juan Carlos Gómez",
      customerId: "CLI-1029",
      asunto: "Revisión preventiva de acometida y actualización a 300 Mbps",
      prioridad: "Baja",
      estado: "Abierto",
      creado: "Ayer",
      tecnicoId: "Cuadrilla 1",
      synced: true,
    },
  ];

  async findSubscriber(identifier: string): Promise<CubeSubscriber | null> {
    const raw = (identifier || "").trim();
    if (!raw) return null;

    const lower = raw.toLowerCase();
    const digits = raw.replace(/\D/g, "");
    const suffix8 = digits.length >= 8 ? digits.slice(-8) : digits;

    const found = this.subscribers.find((s) => {
      if (s.id.toLowerCase() === lower || s.ispcubeId === raw) return true;
      if (s.id.toLowerCase().includes(lower)) return true;
      if (digits.length >= 4 && s.dni && s.dni.replace(/\D/g, "") === digits) return true;
      if (suffix8.length >= 6 && s.telefono && s.telefono.replace(/\D/g, "").includes(suffix8)) return true;
      if (raw.length >= 3 && s.nombre.toLowerCase().includes(lower)) return true;
      return false;
    });

    return found ? { ...found } : null;
  }

  async getSubscriberStatus(identifier: string): Promise<CubeSubscriberStatus | null> {
    const subscriber = await this.findSubscriber(identifier);
    if (!subscriber) return null;

    const { diagnosticoOptico, nivelOptico } = evaluateOpticalSignal(subscriber.potenciaDbm);

    // Detectar si su caja NAP tiene una incidencia activa
    const napMatch = subscriber.cajaNap?.match(/(NAP-\d+)/i);
    const node = napMatch ? await this.getNodeStatus(napMatch[1]) : null;
    const nodeIncident = node && node.estado !== "Online" ? node : null;

    const recentTickets = this.tickets
      .filter(
        (t) =>
          t.customerId === subscriber.id ||
          t.cliente.toLowerCase().includes(subscriber.nombre.toLowerCase()) ||
          t.cliente.toLowerCase().includes(subscriber.id.toLowerCase())
      )
      .slice(0, 3);

    return {
      subscriber,
      diagnosticoOptico,
      nivelOptico,
      nodeIncident,
      recentTickets,
    };
  }

  async getNodeStatus(nodeId: string): Promise<CubeNodeStatus | null> {
    const clean = (nodeId || "").trim().toUpperCase();
    if (!clean) return null;
    const found = this.nodes.find((n) => n.id.toUpperCase() === clean || n.nombre.toUpperCase().includes(clean));
    return found ? { ...found } : null;
  }

  async getCriticalNodes(limit = 5): Promise<CubeNodeStatus[]> {
    return this.nodes.filter((n) => n.estado === "Critical" || n.estado === "Warning").slice(0, limit);
  }

  async getNetworkStats(): Promise<CubeNetworkStats> {
    return {
      totalSubscribers: this.subscribers.length,
      openTickets: this.tickets.filter((t) => t.estado !== "Cerrado").length,
    };
  }

  async getActiveOrdersForTech(techId?: string): Promise<CubeTechOrder[]> {
    const normalizedTech = (techId || "").trim().toLowerCase();
    const active = this.tickets.filter((t) => t.estado !== "Cerrado");
    const filtered = normalizedTech
      ? active.filter((t) => !t.tecnicoId || t.tecnicoId.toLowerCase().includes(normalizedTech))
      : active;

    return filtered.map((t) => {
      const sub = this.subscribers.find(
        (s) => s.id === t.customerId || s.nombre.toLowerCase() === t.cliente.toLowerCase()
      );
      return {
        id: t.id,
        cliente: t.cliente,
        customerId: sub?.id || t.customerId,
        direccion: sub?.domicilio || "Lanús / Avellaneda, Buenos Aires",
        problema: t.asunto,
        estado: t.estado,
        prioridad: t.prioridad,
        rxPower: sub?.potenciaDbm ?? -20.0,
        cajaNap: sub?.cajaNap ?? null,
        tecnicoId: t.tecnicoId || techId || "Cuadrilla 1",
        lat: sub?.lat ?? -27.5924,
        lng: sub?.lng ?? -56.6845,
        creado: t.creado || "Hoy",
      };
    });
  }

  async createTicket(input: CubeCreateTicketInput): Promise<CubeCreateTicketResult> {
    const ticketId = `TCK-${Math.floor(100 + Math.random() * 900)}`;
    const newTicket: CubeTicket = {
      id: ticketId,
      cliente: input.cliente,
      customerId: input.customerId,
      asunto: input.asunto,
      prioridad: input.prioridad,
      estado: "Abierto",
      creado: `Hace un instante (${input.origen || "MockCubeAdapter"})`,
      tecnicoId: input.tecnicoId || "Cuadrilla 1",
      synced: false,
    };

    this.tickets.unshift(newTicket);

    return {
      status: "creado_con_exito",
      ticket_id: ticketId,
      cliente: input.cliente,
      asunto: input.asunto,
      prioridad: input.prioridad,
      estado: "Abierto",
      synced: false,
      adapter: "mock",
      mensaje: `Ticket ${ticketId} registrado en modo simulación CUBE con prioridad ${input.prioridad} y asignado a ${newTicket.tecnicoId}.`,
    };
  }
}

/**
 * Implementación sobre Neon Postgres que unifica progresivamente:
 * - Esquema legacy (`clientes`, `nodos`, `tickets`)
 * - Shadow DB (`isp_customers`, `isp_services`, `isp_tickets`, `sync_queue`)
 */
export class NeonCubeAdapter implements CubeAdapter {
  readonly mode = "neon" as const;

  async findSubscriber(identifier: string): Promise<CubeSubscriber | null> {
    const rawId = (identifier || "").trim();
    if (!rawId) return null;

    const cleanDigits = rawId.replace(/\D/g, "");
    const suffix8 = cleanDigits.length >= 8 ? cleanDigits.slice(-8) : cleanDigits;

    // 1. Consulta principal sobre `clientes` enriquecida con Shadow DB (`isp_customers` / `isp_services`)
    const rows = (await sql`
      SELECT
        c.id,
        ic.id_ispcube,
        c.nombre,
        c.plan,
        COALESCE(c.ip_pppoe, s.ip) AS ip_pppoe,
        c.estado_pppoe,
        c.estado_facturacion,
        COALESCE(ic.saldo, 0) AS saldo,
        COALESCE(c.olt_conectada, s.nodo) AS olt_conectada,
        COALESCE(c.caja_nap, s.nap_puerto) AS caja_nap,
        COALESCE(c.potencia_dbm, s.rx_power) AS potencia_dbm,
        c.telefono,
        COALESCE(c.dni, ic.dni) AS dni,
        COALESCE(c.domicilio, ic.direccion) AS domicilio,
        ic.lat,
        ic.lng
      FROM clientes c
      LEFT JOIN isp_customers ic
        ON (
          ic.id_ispcube = REPLACE(c.id, 'CLI-', '')
          OR (c.dni IS NOT NULL AND ic.dni = c.dni)
          OR ic.nombre ILIKE c.nombre
        )
      LEFT JOIN isp_services s ON s.customer_id = ic.id_ispcube
      WHERE
        c.id ILIKE ${"%" + rawId + "%"}
        OR ic.id_ispcube = ${rawId}
        OR (LENGTH(${cleanDigits}) >= 4 AND regexp_replace(COALESCE(c.dni, ic.dni, ''), '[^0-9]', '', 'g') = ${cleanDigits})
        OR (LENGTH(${suffix8}) >= 6 AND regexp_replace(COALESCE(c.telefono, ''), '[^0-9]', '', 'g') LIKE ${"%" + suffix8 + "%"})
        OR c.dni ILIKE ${"%" + rawId + "%"}
        OR c.telefono ILIKE ${"%" + rawId + "%"}
        OR c.nombre ILIKE ${"%" + rawId + "%"}
      LIMIT 1;
    `) as Record<string, unknown>[];

    if (rows.length > 0) {
      const r = rows[0];
      return {
        id: String(r.id),
        ispcubeId: r.id_ispcube ? String(r.id_ispcube) : undefined,
        nombre: String(r.nombre),
        dni: r.dni ? String(r.dni) : null,
        telefono: r.telefono ? String(r.telefono) : null,
        domicilio: r.domicilio ? String(r.domicilio) : null,
        plan: String(r.plan || "Fibra FTTH"),
        ipPppoe: r.ip_pppoe ? String(r.ip_pppoe) : null,
        estadoPppoe: String(r.estado_pppoe || "Desconectado"),
        estadoFacturacion: String(r.estado_facturacion || "Al día"),
        saldoDeudor: r.saldo !== null && r.saldo !== undefined ? Number(r.saldo) : 0,
        oltConectada: r.olt_conectada ? String(r.olt_conectada) : null,
        cajaNap: r.caja_nap ? String(r.caja_nap) : null,
        potenciaDbm: r.potencia_dbm !== null && r.potencia_dbm !== undefined ? Number(r.potencia_dbm) : null,
        lat: r.lat !== null && r.lat !== undefined ? Number(r.lat) : null,
        lng: r.lng !== null && r.lng !== undefined ? Number(r.lng) : null,
      };
    }

    // 2. Fallback directo sobre Shadow DB (`isp_customers` + `isp_services`) si aún no existe en tabla legacy
    const shadowRows = (await sql`
      SELECT
        ic.id_ispcube,
        ic.dni,
        ic.nombre,
        ic.direccion,
        ic.estado,
        ic.saldo,
        ic.lat,
        ic.lng,
        s.ip,
        s.plan,
        s.nodo,
        s.nap_puerto,
        s.rx_power
      FROM isp_customers ic
      LEFT JOIN isp_services s ON s.customer_id = ic.id_ispcube
      WHERE
        ic.id_ispcube = ${rawId.replace(/^CLI-/i, "")}
        OR (LENGTH(${cleanDigits}) >= 4 AND regexp_replace(COALESCE(ic.dni, ''), '[^0-9]', '', 'g') = ${cleanDigits})
        OR ic.nombre ILIKE ${"%" + rawId + "%"}
      LIMIT 1;
    `) as Record<string, unknown>[];

    if (shadowRows.length === 0) return null;

    const sr = shadowRows[0];
    return {
      id: `CLI-${sr.id_ispcube}`,
      ispcubeId: String(sr.id_ispcube),
      nombre: String(sr.nombre),
      dni: sr.dni ? String(sr.dni) : null,
      telefono: null,
      domicilio: sr.direccion ? String(sr.direccion) : null,
      plan: String(sr.plan || "Fibra FTTH"),
      ipPppoe: sr.ip ? String(sr.ip) : null,
      estadoPppoe: String(sr.estado || "Activo") === "Activo" ? "Conectado" : "Desconectado",
      estadoFacturacion: Number(sr.saldo ?? 0) > 0 ? "Moroso" : "Al día",
      saldoDeudor: Number(sr.saldo ?? 0),
      oltConectada: sr.nodo ? String(sr.nodo) : null,
      cajaNap: sr.nap_puerto ? String(sr.nap_puerto) : null,
      potenciaDbm: sr.rx_power !== null && sr.rx_power !== undefined ? Number(sr.rx_power) : null,
      lat: sr.lat !== null && sr.lat !== undefined ? Number(sr.lat) : null,
      lng: sr.lng !== null && sr.lng !== undefined ? Number(sr.lng) : null,
    };
  }

  async getSubscriberStatus(identifier: string): Promise<CubeSubscriberStatus | null> {
    const subscriber = await this.findSubscriber(identifier);
    if (!subscriber) return null;

    const { diagnosticoOptico, nivelOptico } = evaluateOpticalSignal(subscriber.potenciaDbm);

    const napMatch = subscriber.cajaNap?.match(/(NAP-\d+)/i);
    const [node, ticketsRows] = await Promise.all([
      napMatch ? this.getNodeStatus(napMatch[1]) : Promise.resolve(null),
      sql`
        SELECT id, cliente, asunto, prioridad, estado, creado
        FROM tickets
        WHERE cliente ILIKE ${"%" + subscriber.nombre + "%"} OR cliente ILIKE ${"%" + subscriber.id + "%"}
        ORDER BY created_at DESC
        LIMIT 3;
      `,
    ]);

    const recentTickets: CubeTicket[] = (ticketsRows as Record<string, unknown>[]).map((t) => ({
      id: String(t.id),
      cliente: String(t.cliente),
      asunto: String(t.asunto),
      prioridad: String(t.prioridad || "Media"),
      estado: String(t.estado || "Abierto"),
      creado: t.creado ? String(t.creado) : null,
    }));

    return {
      subscriber,
      diagnosticoOptico,
      nivelOptico,
      nodeIncident: node && node.estado !== "Online" ? node : null,
      recentTickets,
    };
  }

  async getNodeStatus(nodeId: string): Promise<CubeNodeStatus | null> {
    const clean = (nodeId || "").trim().toUpperCase();
    if (!clean) return null;

    const rows = (await sql`
      SELECT id, nombre, tipo, ubicacion, estado, potencia_salida_dbm, puertos_ocupados, puertos_totales, atenuacion_promedio
      FROM nodos
      WHERE id ILIKE ${clean} OR nombre ILIKE ${"%" + clean + "%"}
      LIMIT 1;
    `) as Record<string, unknown>[];

    if (rows.length === 0) return null;
    const n = rows[0];
    return {
      id: String(n.id),
      nombre: String(n.nombre),
      tipo: String(n.tipo),
      ubicacion: n.ubicacion ? String(n.ubicacion) : null,
      estado: String(n.estado || "Online"),
      potenciaSalidaDbm:
        n.potencia_salida_dbm !== null && n.potencia_salida_dbm !== undefined
          ? Number(n.potencia_salida_dbm)
          : null,
      puertosOcupados: Number(n.puertos_ocupados ?? 0),
      puertosTotales: Number(n.puertos_totales ?? 0),
      atenuacionPromedio: n.atenuacion_promedio ? String(n.atenuacion_promedio) : null,
    };
  }

  async getCriticalNodes(limit = 3): Promise<CubeNodeStatus[]> {
    const rows = (await sql`
      SELECT id, nombre, tipo, ubicacion, estado, potencia_salida_dbm, puertos_ocupados, puertos_totales, atenuacion_promedio
      FROM nodos
      WHERE estado IN ('Critical', 'Warning')
      LIMIT ${limit};
    `) as Record<string, unknown>[];

    return rows.map((n) => ({
      id: String(n.id),
      nombre: String(n.nombre),
      tipo: String(n.tipo),
      ubicacion: n.ubicacion ? String(n.ubicacion) : null,
      estado: String(n.estado || "Critical"),
      potenciaSalidaDbm:
        n.potencia_salida_dbm !== null && n.potencia_salida_dbm !== undefined
          ? Number(n.potencia_salida_dbm)
          : null,
      puertosOcupados: Number(n.puertos_ocupados ?? 0),
      puertosTotales: Number(n.puertos_totales ?? 0),
      atenuacionPromedio: n.atenuacion_promedio ? String(n.atenuacion_promedio) : null,
    }));
  }

  async getNetworkStats(): Promise<CubeNetworkStats> {
    const rows = (await sql`
      SELECT
        count(*)::int AS total_clientes,
        (SELECT count(*)::int FROM tickets WHERE estado = 'Abierto') AS tickets_abiertos
      FROM clientes;
    `) as Record<string, unknown>[];

    return {
      totalSubscribers: Number(rows[0]?.total_clientes ?? 0),
      openTickets: Number(rows[0]?.tickets_abiertos ?? 0),
    };
  }

  async getActiveOrdersForTech(techId?: string): Promise<CubeTechOrder[]> {
    const rows = (await sql`
      SELECT
        t.id,
        t.cliente,
        t.asunto AS problema,
        t.prioridad,
        t.estado,
        t.creado,
        COALESCE(c.domicilio, ic.direccion, 'Lanús / Avellaneda, Buenos Aires') AS direccion,
        COALESCE(ic.lat, -27.5924) AS lat,
        COALESCE(ic.lng, -56.6845) AS lng,
        COALESCE(c.potencia_dbm, s.rx_power, -20.0) AS rx_power,
        COALESCE(c.caja_nap, s.nap_puerto) AS caja_nap,
        COALESCE(it.customer_id, c.id) AS customer_id,
        COALESCE(it.tecnico_id, ${techId || "Cuadrilla 1"}) AS tecnico_id
      FROM tickets t
      LEFT JOIN clientes c ON (c.nombre ILIKE t.cliente OR c.id ILIKE t.cliente)
      LEFT JOIN isp_tickets it ON (it.id_ispcube = t.id)
      LEFT JOIN isp_customers ic ON (ic.nombre ILIKE t.cliente OR ic.id_ispcube = it.customer_id)
      LEFT JOIN isp_services s ON (s.customer_id = ic.id_ispcube)
      WHERE t.estado != 'Cerrado'
      ORDER BY
        CASE WHEN t.prioridad = 'Alta' THEN 1 WHEN t.prioridad = 'Media' THEN 2 ELSE 3 END,
        t.created_at DESC
      LIMIT 5;
    `) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      cliente: String(r.cliente),
      customerId: r.customer_id ? String(r.customer_id) : undefined,
      direccion: String(r.direccion),
      problema: String(r.problema),
      estado: String(r.estado || "Abierto"),
      prioridad: String(r.prioridad || "Media"),
      rxPower: r.rx_power !== null && r.rx_power !== undefined ? Number(r.rx_power) : null,
      cajaNap: r.caja_nap ? String(r.caja_nap) : null,
      tecnicoId: String(r.tecnico_id || techId || "Cuadrilla 1"),
      lat: r.lat !== null && r.lat !== undefined ? Number(r.lat) : null,
      lng: r.lng !== null && r.lng !== undefined ? Number(r.lng) : null,
      creado: String(r.creado || "Hoy"),
    }));
  }

  async createTicket(input: CubeCreateTicketInput): Promise<CubeCreateTicketResult> {
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const ticketId = `TCK-${randomSuffix}`;
    const timestampDesc = `Hace un instante (${input.origen || "Caralita IA"})`;
    const customerId = input.customerId || input.cliente;
    const tecnicoId = input.tecnicoId || "GUARDIA-NOC";
    const tipo = input.tipo || "Incidencia Técnica";

    // 1. Escribir en tabla legacy `tickets` (compatibilidad NOC)
    await sql`
      INSERT INTO tickets (id, cliente, asunto, prioridad, estado, creado)
      VALUES (${ticketId}, ${input.cliente}, ${input.asunto}, ${input.prioridad}, 'Abierto', ${timestampDesc})
      ON CONFLICT (id) DO NOTHING;
    `;

    // 2. Unificar progresivamente escribiendo también en Shadow DB `isp_tickets` y encolando en `sync_queue`
    try {
      await sql`
        INSERT INTO isp_tickets (id_ispcube, customer_id, tecnico_id, estado, tipo, notas, synced)
        VALUES (${ticketId}, ${customerId}, ${tecnicoId}, 'Abierto', ${tipo}, ${input.asunto}, false);
      `;

      await sql`
        INSERT INTO sync_queue (entity, action, payload, status, retries, last_error)
        VALUES (
          'tickets',
          'create',
          ${JSON.stringify({
            external_id: ticketId,
            customer: input.cliente,
            customerId,
            subject: input.asunto,
            priority: input.prioridad,
            type: tipo,
            origin: input.origen || "core-agent",
          })},
          'pending',
          0,
          'Pendiente de sincronización con Edge Bridge CUBE'
        );
      `;
    } catch (shadowErr) {
      console.warn("[CUBE_ADAPTER SHADOW WRITE NON-BLOCKING]:", shadowErr);
    }

    return {
      status: "creado_con_exito",
      ticket_id: ticketId,
      cliente: input.cliente,
      asunto: input.asunto,
      prioridad: input.prioridad,
      estado: "Abierto",
      synced: false,
      adapter: "neon",
      mensaje: `Ticket ${ticketId} registrado en la Base de Datos Central (y Shadow DB) con prioridad ${input.prioridad} y asignado a guardia técnica.`,
    };
  }
}

// Singletons para preservar estado en memoria en MockCubeAdapter durante pruebas locales
const mockAdapterInstance = new MockCubeAdapter();
const neonAdapterInstance = new NeonCubeAdapter();

/**
 * Selector limpio de adaptador CUBE:
 * - Si `CUBE_ADAPTER_MODE=mock` o `isDemoMode` (sin DATABASE_URL / DEMO_MODE=true) -> MockCubeAdapter
 * - De lo contrario -> NeonCubeAdapter (Shadow DB + tabla legacy unificada)
 */
export function getCubeAdapter(forceMode?: "mock" | "neon"): CubeAdapter {
  const configuredMode = forceMode || (process.env.CUBE_ADAPTER_MODE as "mock" | "neon" | undefined);
  if (configuredMode === "mock" || isDemoMode) {
    return mockAdapterInstance;
  }
  return neonAdapterInstance;
}
