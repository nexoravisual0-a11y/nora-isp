import React from "react";
import { sql, isDemoMode } from "@/lib/db";
import { MOCK_CLIENTES, MOCK_KPIS, MOCK_NODOS, MOCK_TICKETS } from "@/lib/mock-data";
import NocCommandDashboard, {
  type NocActivityItem,
  type NocCrewItem,
  type NocDashboardInitialData,
  type NocNodeItem,
  type NocTicketItem,
} from "@/components/NocCommandDashboard";

export const dynamic = "force-dynamic";

function formatIspcubeTicketCode(rawId: string): string {
  const clean = rawId.trim();
  if (clean.startsWith("#TK-")) return clean;
  if (/^TCK-/i.test(clean)) return `#TK-${clean.slice(4)}`;
  if (/^TK-/i.test(clean)) return `#${clean.toUpperCase()}`;
  return `#TK-${clean}`;
}

const DEFAULT_CREWS: NocCrewItem[] = [
  {
    id: "C1",
    nombre: "Cuadrilla 1",
    tecnico: "Carlos Benítez",
    estado: "Interviniendo NAP",
    tone: "amber",
    ubicacion: "Av. San Martín 840, Ituzaingó",
    gpsPrecision: "GPS ±8m",
    ticketAsignado: "#TK-801",
    mapX: 52,
    mapY: 54,
  },
  {
    id: "C2",
    nombre: "Cuadrilla 2",
    tecnico: "Marcos Maidana",
    estado: "En Ruta Fusión OLT",
    tone: "cyan",
    ubicacion: "Calle Las Heras 320, Barrio Norte",
    gpsPrecision: "GPS ±12m",
    ticketAsignado: "#TK-780",
    mapX: 28,
    mapY: 32,
  },
];

const DEFAULT_ACTIVITY: NocActivityItem[] = [
  {
    id: "act-1",
    actor: "Caralita",
    titulo: "Nuevo reclamo FTTH escalado (#TK-801)",
    detalle: "María Elena Rostagno reportó luz roja LOS en ONU. Se generó ticket y aviso a guardia técnica.",
    hora: "Hace 6 min",
    referencia: "#TK-801",
  },
  {
    id: "act-2",
    actor: "Nora",
    titulo: "Cuadrilla 1 llegó a Caja NAP-04",
    detalle: "Carlos Benítez reportó lectura preliminar -30.5 dBm en splitter 1x16 (Av. San Martín 840).",
    hora: "Hace 11 min",
    referencia: "NAP-04",
  },
  {
    id: "act-3",
    actor: "Operador",
    titulo: "Verificación de facturación en ISPCube",
    detalle: "Se validó aviso de mora en cuenta corporativa Transportes & Logística S.A. (#TK-794).",
    hora: "Hace 24 min",
    referencia: "#TK-794",
  },
  {
    id: "act-4",
    actor: "Caralita",
    titulo: "Consulta comercial respondida",
    detalle: "Cotización de Fibra Hogar 300 Mbps + cobertura en Barrio Norte enviada por WhatsApp.",
    hora: "Hace 38 min",
  },
];

export default async function NocDashboardPage() {
  let abonadosActivos = MOCK_KPIS.clientesActivos;
  let abonadosMorosos = MOCK_KPIS.clientesMorosos;
  let nodos: NocNodeItem[] = MOCK_NODOS.map((n) => ({ ...n }));
  let tickets: NocTicketItem[] = MOCK_TICKETS.map((t, idx) => {
    const matchedClient = MOCK_CLIENTES.find((c) => c.nombre.toLowerCase() === t.cliente.toLowerCase());
    return {
      id: formatIspcubeTicketCode(t.id),
      rawId: t.id,
      cliente: t.cliente,
      clienteId: matchedClient?.id,
      direccion:
        idx === 0
          ? "Av. San Martín 840, Ituzaingó"
          : idx === 1
          ? "Ruta 9 Km 4 - Parque Industrial"
          : "Calle Las Heras 320, Barrio Norte",
      asunto: t.asunto,
      prioridad: t.prioridad,
      estado: t.estado,
      cuadrilla: idx === 0 ? "Cuadrilla 1 · Carlos Benítez" : idx === 1 ? "Mesa Comercial NOC" : "Cuadrilla 2 · Marcos Maidana",
      creado: t.creado,
      rxPower: matchedClient?.potenciaDbm ?? null,
      cajaNap: matchedClient?.cajaNap,
      ipPppoe: matchedClient?.ipPppoe,
      plan: matchedClient?.plan,
      synced: true,
    };
  });
  let actividad: NocActivityItem[] = [...DEFAULT_ACTIVITY];
  let handoffPendientes = 0;

  if (!isDemoMode) {
    try {
      const [cTotal, cMorosos, nodosRows, ticketRows, threadRows, handoffCountRows] = await Promise.all([
        sql`SELECT count(*)::int AS count FROM clientes;`,
        sql`SELECT count(*)::int AS count FROM clientes WHERE estado_facturacion = 'Moroso';`,
        sql`
          SELECT id, nombre, tipo, ubicacion, estado, potencia_salida_dbm, puertos_ocupados, puertos_totales, atenuacion_promedio
          FROM nodos
          ORDER BY CASE WHEN estado = 'Critical' THEN 1 WHEN estado = 'Warning' THEN 2 ELSE 3 END, id ASC
          LIMIT 25;
        `,
        sql`
          SELECT
            t.id,
            t.cliente,
            t.asunto,
            t.prioridad,
            t.estado,
            t.creado,
            c.id AS cliente_id,
            c.domicilio,
            c.potencia_dbm,
            c.caja_nap,
            c.ip_pppoe,
            c.plan
          FROM tickets t
          LEFT JOIN clientes c ON (c.nombre ILIKE t.cliente OR c.id ILIKE t.cliente)
          ORDER BY
            CASE WHEN t.prioridad = 'Alta' THEN 1 WHEN t.prioridad = 'Media' THEN 2 ELSE 3 END,
            t.created_at DESC
          LIMIT 20;
        `,
        sql`
          SELECT id, customer_name, phone_number, status, last_message_preview, last_activity
          FROM whatsapp_threads
          ORDER BY last_activity DESC
          LIMIT 6;
        `.catch(() => []),
        sql`
          SELECT count(*)::int AS count
          FROM whatsapp_threads
          WHERE status = 'requires_human';
        `.catch(() => [{ count: 0 }]),
      ]);

      const dbClientes = Number(cTotal[0]?.count ?? 0);
      if (dbClientes > 0) {
        abonadosActivos = dbClientes;
        abonadosMorosos = Number(cMorosos[0]?.count ?? 0);
      }

      if (Array.isArray(nodosRows) && nodosRows.length > 0) {
        nodos = nodosRows.map((r) => ({
          id: String(r.id),
          nombre: String(r.nombre || r.id),
          tipo: String(r.tipo || "NAP"),
          ubicacion: String(r.ubicacion || "Planta Externa CARALE"),
          estado: (r.estado === "Critical" || r.estado === "Warning" ? r.estado : "Online") as
            | "Online"
            | "Warning"
            | "Critical",
          potenciaSalidaDbm: r.potencia_salida_dbm !== null ? Number(r.potencia_salida_dbm) : -19.0,
          puertosOcupados: Number(r.puertos_ocupados ?? 0),
          puertosTotales: Number(r.puertos_totales ?? 16),
          atenuacionPromedio: String(r.atenuacion_promedio || "Nominal"),
        }));
      }

      if (Array.isArray(ticketRows) && ticketRows.length > 0) {
        tickets = ticketRows.map((r, idx) => {
          const rawId = String(r.id);
          const prioridad = (r.prioridad === "Alta" || r.prioridad === "Baja" ? r.prioridad : "Media") as
            | "Alta"
            | "Media"
            | "Baja";
          const estado = (
            r.estado === "En Proceso" || r.estado === "Cerrado" ? r.estado : "Abierto"
          ) as "Abierto" | "En Proceso" | "Cerrado";
          return {
            id: formatIspcubeTicketCode(rawId),
            rawId,
            cliente: String(r.cliente || "Abonado CARALE"),
            clienteId: r.cliente_id ? String(r.cliente_id) : undefined,
            direccion: String(r.domicilio || "Ituzaingó, Corrientes"),
            asunto: String(r.asunto || "Revisión técnica de servicio FTTH"),
            prioridad,
            estado,
            cuadrilla:
              prioridad === "Alta"
                ? "Cuadrilla 1 · Carlos Benítez"
                : idx % 2 === 1
                ? "Cuadrilla 2 · Marcos Maidana"
                : "Guardia NOC CARALE",
            creado: String(r.creado || "Reciente"),
            rxPower: r.potencia_dbm !== null && r.potencia_dbm !== undefined ? Number(r.potencia_dbm) : null,
            cajaNap: r.caja_nap ? String(r.caja_nap) : undefined,
            ipPppoe: r.ip_pppoe ? String(r.ip_pppoe) : undefined,
            plan: r.plan ? String(r.plan) : undefined,
            synced: true,
          };
        });
      }

      if (Array.isArray(threadRows) && threadRows.length > 0) {
        const dbActivity: NocActivityItem[] = threadRows.map((row) => ({
          id: `wa-${row.id}`,
          actor:
            row.status === "in_human_call"
              ? "Operador"
              : row.status === "requires_human"
              ? "Caralita"
              : "Caralita",
          titulo:
            row.status === "requires_human"
              ? `Handoff solicitado: ${row.customer_name || row.phone_number}`
              : `Conversación WhatsApp: ${row.customer_name || row.phone_number}`,
          detalle: String(row.last_message_preview || "Interacción registrada en Mesa de Entrada."),
          hora: row.last_activity
            ? new Date(String(row.last_activity)).toLocaleTimeString("es-AR", {
                hour: "2-digit",
                minute: "2-digit",
              })
            : "Reciente",
        }));
        actividad = [...dbActivity, ...DEFAULT_ACTIVITY.slice(0, 2)];
      }

      handoffPendientes = Number(handoffCountRows[0]?.count ?? 0);
    } catch (err) {
      console.error("[NOC COMMAND DASHBOARD DB FALLBACK]:", err);
    }
  }

  const nodosCriticos = nodos.filter((n) => n.estado === "Critical").length;
  const nodosOperativos = nodos.filter((n) => n.estado === "Online").length;
  const ticketsAbiertos = tickets.filter((t) => t.estado !== "Cerrado").length;
  const ticketsAltaPrioridad = tickets.filter((t) => t.prioridad === "Alta" && t.estado !== "Cerrado").length;

  const adapterMode = (process.env.CUBE_ADAPTER_MODE || "mock").toLowerCase();
  const ispcubeApiUrl = process.env.ISPCUBE_API_URL?.trim() || null;

  const initialData: NocDashboardInitialData = {
    kpis: {
      abonadosActivos,
      abonadosMorosos,
      ticketsAbiertos,
      ticketsAltaPrioridad,
      cuadrillasEnCalle: DEFAULT_CREWS.length,
      cuadrillasTotales: 3,
      nodosOperativos,
      nodosTotales: nodos.length,
      nodosCriticos,
      traficoActualGbps: 8.4,
      traficoCapacidadGbps: 10,
      traficoPorcentaje: 84,
    },
    ispcubeBridge: {
      mode: adapterMode,
      configuredUrl: ispcubeApiUrl && !ispcubeApiUrl.includes("reemplazar") ? ispcubeApiUrl : null,
      online: true,
      label: adapterMode === "neon" ? "Live Sync" : "Shadow Mock",
    },
    nodos,
    tickets,
    cuadrillas: DEFAULT_CREWS,
    actividad,
    handoffPendientes,
  };

  return <NocCommandDashboard initialData={initialData} />;
}
