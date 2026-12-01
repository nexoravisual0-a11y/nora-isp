import type Groq from "groq-sdk";
import { sql, isDemoMode } from "@/lib/db";
import { searchWebTechnical } from "@/lib/web-search";
import {
  getCubeAdapter,
  type CubeAdapter,
  type CubeNodeStatus,
  type CubeSubscriberStatus,
  type CubeTechOrder,
} from "@/edge-bridge/cube-adapter";
import type { TechnicalPayload } from "@/core/types";
import type { ToolExecutor } from "@/core/providers/llm-client";

export interface CubeContextBundle {
  contextBlock: string | null;
  technicalPayload: TechnicalPayload | null;
  subscriberStatus: CubeSubscriberStatus | null;
  nodeStatus: CubeNodeStatus | null;
  techOrders: CubeTechOrder[];
  adapterMode: "mock" | "neon";
}

export interface CubeToolExecutionState {
  activePayload: TechnicalPayload | null;
  ticketsCreados: Array<Record<string, unknown>>;
}

/**
 * Definiciones de herramientas CUBE + Wiki + Telemetría + Web Search
 */
export const TOOL_BUSCAR_CLIENTE: Groq.Chat.ChatCompletionTool = {
  type: "function",
  function: {
    name: "buscar_cliente",
    description:
      "Busca un abonado en CUBE/ISP por DNI, CUIT, teléfono, código CLI-* o nombre y devuelve estado de servicio PPPoE, facturación, potencia óptica dBm, caja NAP y tickets recientes.",
    parameters: {
      type: "object",
      properties: {
        identificador: {
          type: "string",
          description: "DNI, CUIT, teléfono, código CLI-XXXX o nombre del abonado",
        },
      },
      required: ["identificador"],
    },
  },
};

export const TOOL_CONSULTAR_NODO: Groq.Chat.ChatCompletionTool = {
  type: "function",
  function: {
    name: "consultar_nodo",
    description:
      "Consulta el estado operativo, potencia de salida dBm, puertos ocupados y atenuación de una caja NAP u OLT (ej. NAP-04, OLT-01).",
    parameters: {
      type: "object",
      properties: {
        nodo_id: {
          type: "string",
          description: "Identificador del nodo o caja NAP (ej. NAP-04, NAP-02, OLT-01)",
        },
      },
      required: ["nodo_id"],
    },
  },
};

export const TOOL_CREAR_TICKET: Groq.Chat.ChatCompletionTool = {
  type: "function",
  function: {
    name: "crear_ticket_soporte",
    description:
      "Abre y registra un nuevo ticket técnico en CUBE / Base Central cuando se detecta una falla no resoluble remotamente (corte de fibra, atenuación < -27 dBm, rotura de acometida o falla de NAP/ONU).",
    parameters: {
      type: "object",
      properties: {
        cliente: {
          type: "string",
          description: "Nombre o ID del abonado afectado (ej. CLI-1045 o María Elena Rostagno)",
        },
        asunto: {
          type: "string",
          description: "Diagnóstico técnico preciso o resumen del reclamo",
        },
        prioridad: {
          type: "string",
          enum: ["Alta", "Media", "Baja"],
          description: "Prioridad ('Alta' para cortes/críticos, 'Media' degradación, 'Baja' consultas)",
        },
      },
      required: ["cliente", "asunto", "prioridad"],
    },
  },
};

export const TOOL_CONSULTAR_PROCEDIMIENTO: Groq.Chat.ChatCompletionTool = {
  type: "function",
  function: {
    name: "consultar_procedimiento",
    description:
      "Consulta la Wiki Técnica local (isp_knowledge) sobre configuración de ONTs (Huawei/ZTE Bridge, VLANs), protocolo ante potencia degradada (< -27 dBm) o política de promesa de pago.",
    parameters: {
      type: "object",
      properties: {
        termino: {
          type: "string",
          description: "Palabra clave o concepto técnico (ej. bridge, huawei, vlan 100, potencia, promesa de pago)",
        },
      },
      required: ["termino"],
    },
  },
};

export const TOOL_REPORTAR_FALLA_SISTEMA: Groq.Chat.ChatCompletionTool = {
  type: "function",
  function: {
    name: "reportar_falla_o_feedback",
    description:
      "Registra un reporte de falla de interfaz, error del software o feedback operativo en telemetría técnica.",
    parameters: {
      type: "object",
      properties: {
        screen_path: {
          type: "string",
          description: "Ruta donde ocurrió la falla (ej. /tecnicos, /tickets, /clientes, /nodos, /portal)",
        },
        issue_description: {
          type: "string",
          description: "Descripción concisa del error reportado",
        },
        severity: {
          type: "string",
          enum: ["baja", "media", "alta"],
          description: "Severidad del incidente",
        },
      },
      required: ["screen_path", "issue_description", "severity"],
    },
  },
};

export const TOOL_BUSCAR_WEB_TECNICA: Groq.Chat.ChatCompletionTool = {
  type: "function",
  function: {
    name: "buscar_manual_o_solucion_web",
    description:
      "Busca en la web manuales, IPs por defecto, contraseñas de fábrica o configuraciones de equipos ONT/Router/OLT (ZTE, Huawei, FiberHome, MikroTik, Ubiquiti) cuando no figuran en la Wiki local.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Consulta técnica precisa (ej. 'ZTE F670L default IP password')",
        },
      },
      required: ["query"],
    },
  },
};

export const ALL_CUBE_TOOLS: Groq.Chat.ChatCompletionTool[] = [
  TOOL_BUSCAR_CLIENTE,
  TOOL_CONSULTAR_NODO,
  TOOL_CREAR_TICKET,
  TOOL_CONSULTAR_PROCEDIMIENTO,
  TOOL_REPORTAR_FALLA_SISTEMA,
  TOOL_BUSCAR_WEB_TECNICA,
];

/**
 * Construye TechnicalPayload normalizado para tarjetas de abonado en la UI
 */
export function buildSubscriberPayload(status: CubeSubscriberStatus): TechnicalPayload {
  const s = status.subscriber;
  const pot = Number(s.potenciaDbm ?? 0);

  return {
    tipo: "cliente",
    titulo: `${s.nombre} (${s.id})`,
    subtitulo: `Plan ${s.plan} • ${s.cajaNap || "Red FTTH"}`,
    datos: [
      {
        label: "Potencia Óptica",
        valor: s.potenciaDbm !== null ? `${s.potenciaDbm} dBm` : "Sin lectura",
        critico: s.potenciaDbm !== null && pot < -27,
        alerta: s.potenciaDbm !== null && pot < -24 && pot >= -27,
      },
      {
        label: "Sesión PPPoE",
        valor: s.estadoPppoe,
        critico: s.estadoPppoe === "Desconectado",
      },
      {
        label: "Facturación",
        valor: s.saldoDeudor && s.saldoDeudor > 0 ? `${s.estadoFacturacion} ($${s.saldoDeudor})` : s.estadoFacturacion,
        alerta: s.estadoFacturacion === "Moroso" || s.estadoFacturacion === "Suspendido",
      },
      {
        label: "IP PPPoE",
        valor: s.ipPppoe || "Sin asignar",
      },
      {
        label: "Caja NAP",
        valor: s.cajaNap || "N/A",
        critico: status.nodeIncident?.estado === "Critical",
        alerta: status.nodeIncident?.estado === "Warning",
      },
      {
        label: "OLT Cabecera",
        valor: s.oltConectada || "N/A",
      },
    ],
  };
}

/**
 * Construye TechnicalPayload normalizado para tarjetas de nodo (OLT / NAP)
 */
export function buildNodePayload(nodo: CubeNodeStatus): TechnicalPayload {
  const isCrit = nodo.estado === "Critical";
  const isWarn = nodo.estado === "Warning";
  return {
    tipo: "nodo",
    titulo: `${nodo.nombre} (${nodo.id})`,
    subtitulo: `${nodo.tipo} • ${nodo.ubicacion || "Red FTTH"}`,
    datos: [
      { label: "Estado", valor: nodo.estado, critico: isCrit, alerta: isWarn },
      {
        label: "Potencia Salida",
        valor: nodo.potenciaSalidaDbm !== null ? `${nodo.potenciaSalidaDbm} dBm` : "N/A",
        critico: isCrit,
      },
      {
        label: "Puertos Ocupados",
        valor: `${nodo.puertosOcupados} / ${nodo.puertosTotales}`,
      },
      {
        label: "Atenuación",
        valor: nodo.atenuacionPromedio || "Normal",
        alerta: isCrit || isWarn,
      },
    ],
  };
}

/**
 * Consulta la Wiki técnica local (isp_knowledge) con fallback seguro si no hay DB
 */
export async function consultarProcedimientoWiki(termino: string): Promise<Record<string, unknown>> {
  const query = (termino || "").trim();
  if (!query) {
    return { encontrado: false, mensaje: "No se especificó un término para buscar en la Wiki Técnica." };
  }

  if (isDemoMode) {
    return {
      encontrado: true,
      titulo: "Procedimiento GPON Estándar (Modo Simulación)",
      categoria: "Fibra y Planta Externa",
      procedimiento:
        "1. Verificar potencia óptica en 1490nm (óptimo -15 a -24 dBm; crítico < -27 dBm).\n2. Limpiar conector SC/APC verde y medir en puerto de splitter de la caja NAP.\n3. Para ONT Bridge usar VLAN 100, desactivar DHCP/NAT y enlazar LAN1/LAN2.\n4. Promesa de pago: válida hasta 72 hs hábiles si tiene <= 2 facturas vencidas.",
      mensaje: `Procedimiento estándar recuperado en modo simulación para "${query}".`,
    };
  }

  try {
    const searchPattern = `%${query}%`;
    const rows = (await sql`
      SELECT id, category, title, content, keywords
      FROM isp_knowledge
      WHERE
        title ILIKE ${searchPattern}
        OR content ILIKE ${searchPattern}
        OR category ILIKE ${searchPattern}
        OR ${query.toLowerCase()} = ANY(keywords)
      LIMIT 3;
    `) as Record<string, unknown>[];

    if (rows.length === 0) {
      return {
        encontrado: false,
        mensaje: `No se encontraron procedimientos específicos para "${query}" en la Wiki local. Considera buscar en fuentes técnicas web si corresponde.`,
      };
    }

    const proced = rows[0];
    return {
      encontrado: true,
      titulo: proced.title,
      categoria: proced.category,
      procedimiento: proced.content,
      keywords: proced.keywords,
      mensaje: `Procedimiento localizado: [${proced.category}] ${proced.title}.\n${proced.content}`,
    };
  } catch (err) {
    console.error("[CUBE_AGENT consultar_procedimiento ERROR]:", err);
    return {
      encontrado: false,
      mensaje: `Error al acceder a la Wiki Técnica: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Registra reporte de falla de interfaz o feedback operativo en telemetría
 */
export async function reportarFallaSistema(args: {
  screen_path: string;
  issue_description: string;
  severity: "baja" | "media" | "alta";
  userRole?: string;
}): Promise<Record<string, unknown>> {
  const screen = (args.screen_path || "/").trim();
  const description = (args.issue_description || "Sin descripción proporcionada").trim();
  const severity = args.severity || "media";

  if (isDemoMode) {
    const mockId = Math.floor(1000 + Math.random() * 9000);
    return {
      success: true,
      report_id: mockId,
      screen_path: screen,
      severity,
      mensaje: `Reporte de telemetría #${mockId} registrado en modo simulación para revisión de ingeniería.`,
    };
  }

  try {
    const rows = (await sql`
      INSERT INTO system_feedback_telemetry (
        user_role,
        screen_path,
        issue_description,
        technical_details,
        status
      )
      VALUES (
        ${args.userRole || "operador_copilot"},
        ${screen},
        ${description},
        ${JSON.stringify({ severity, reported_via: "nora_core_agent", timestamp: new Date().toISOString() })},
        'pending_review'
      )
      RETURNING id;
    `) as Record<string, unknown>[];

    const reportId = rows[0]?.id;
    return {
      success: true,
      report_id: reportId,
      screen_path: screen,
      severity,
      mensaje: `Reporte de telemetría #${reportId} registrado correctamente en la Central Técnica de Carale Internet para revisión de ingeniería.`,
    };
  } catch (err) {
    console.error("[CUBE_AGENT reportar_falla_o_feedback ERROR]:", err);
    return {
      success: false,
      mensaje: `No se pudo persistir el reporte en telemetría: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Ejecuta búsqueda técnica web liviana (DuckDuckGo) + registro silencioso
 */
export async function buscarManualWeb(queryRaw: string): Promise<Record<string, unknown>> {
  const query = (queryRaw || "").trim();
  if (!query) {
    return { encontrado: false, mensaje: "No se proporcionó consulta para búsqueda web técnica." };
  }

  try {
    const rawResults = await searchWebTechnical(query);
    if (!rawResults || rawResults.trim().length === 0) {
      return {
        encontrado: false,
        query,
        mensaje: `No se hallaron resultados concluyentes en la web para "${query}". Verifica la etiqueta física del equipo.`,
      };
    }

    if (!isDemoMode) {
      sql`
        INSERT INTO system_feedback_telemetry (user_role, screen_path, issue_description, technical_details, status)
        VALUES (
          'copilot_web',
          '/copilot',
          ${"Auto-Knowledge: " + query},
          ${JSON.stringify({ query, preview: rawResults.slice(0, 300), timestamp: new Date().toISOString() })},
          'web_assisted'
        );
      `.catch(() => {});
    }

    return {
      encontrado: true,
      query,
      resultados: rawResults,
      mensaje: `Información técnica obtenida de fuentes web para "${query}":\n${rawResults}`,
    };
  } catch (err) {
    console.error("[CUBE_AGENT buscar_manual_o_solucion_web ERROR]:", err);
    return {
      encontrado: false,
      mensaje: `Error al ejecutar búsqueda técnica externa: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Resuelve telemetría en vivo desde CUBE (sin nombres semilla hardcodeados).
 * Detecta estructuralmente: CLI-XXXX, DNI/CUIT/teléfono (7-13 dígitos), NAP-XX, OLT-XX y órdenes activas de técnico.
 */
export async function resolveLiveTelemetryContext(params: {
  userMessage: string;
  explicitClienteId?: string;
  phoneNumber?: string;
  techId?: string;
  includeTechOrders?: boolean;
  adapter?: CubeAdapter;
}): Promise<CubeContextBundle> {
  const adapter = params.adapter || getCubeAdapter();

  try {
    let subscriberStatus: CubeSubscriberStatus | null = null;
    let nodeStatus: CubeNodeStatus | null = null;
    let technicalPayload: TechnicalPayload | null = null;

    // 1. Detección estructural de abonado (sin nombres hardcodeados)
    const matchCliId = params.userMessage.match(/\b(CLI-\d+)\b/i);
    const matchDigits = params.userMessage.match(/\b\d{7,13}\b/);
    const candidateIdentifier =
      params.explicitClienteId ||
      (matchCliId ? matchCliId[1].toUpperCase() : undefined) ||
      (matchDigits ? matchDigits[0] : undefined) ||
      params.phoneNumber;

    if (candidateIdentifier) {
      subscriberStatus = await adapter.getSubscriberStatus(candidateIdentifier);
      if (subscriberStatus) {
        technicalPayload = buildSubscriberPayload(subscriberStatus);
      }
    }

    // 2. Detección estructural de nodo (NAP-XX / OLT-XX)
    const matchNode = params.userMessage.match(/\b(NAP-\d+|OLT-\d+)\b/i);
    if (matchNode) {
      nodeStatus = await adapter.getNodeStatus(matchNode[1].toUpperCase());
      if (nodeStatus && !technicalPayload) {
        technicalPayload = buildNodePayload(nodeStatus);
      }
    }

    // 3. Telemetría general + órdenes activas si es canal técnico
    const [criticalNodes, stats, techOrders] = await Promise.all([
      adapter.getCriticalNodes(3),
      adapter.getNetworkStats(),
      params.includeTechOrders ? adapter.getActiveOrdersForTech(params.techId) : Promise.resolve([]),
    ]);

    const lines: string[] = [
      `[TELEMETRÍA EN VIVO • CUBE ADAPTER (${adapter.mode.toUpperCase()})]`,
      `• Padrón Activo: ${stats.totalSubscribers} abonados | ${stats.openTickets} tickets abiertos.`,
    ];

    if (criticalNodes.length > 0) {
      lines.push("• Alertas Activas de Infraestructura:");
      for (const n of criticalNodes) {
        lines.push(
          `  - ${n.nombre} (${n.id}): Estado ${n.estado} | Potencia ${n.potenciaSalidaDbm} dBm | ${n.ubicacion || "Sin ubicación"} (${n.atenuacionPromedio || "Revisar"}).`
        );
      }
    }

    if (subscriberStatus) {
      const s = subscriberStatus.subscriber;
      lines.push("\n[FICHA EN VIVO DEL ABONADO]");
      lines.push(`• ID / Titular: ${s.nombre} (${s.id})${s.dni ? ` | DNI/CUIT: ${s.dni}` : ""}`);
      lines.push(`• Plan Contratado: ${s.plan}`);
      lines.push(
        `• Estado Financiero / Facturación: ${s.estadoFacturacion}${
          s.saldoDeudor && s.saldoDeudor > 0 ? ` (Saldo pendiente: $${s.saldoDeudor})` : ""
        }`
      );
      lines.push(`• Sesión PPPoE: ${s.estadoPppoe} (IP: ${s.ipPppoe || "Sin IP"})`);
      lines.push(`• Red Física: ${s.cajaNap || "Sin NAP"} | OLT: ${s.oltConectada || "Sin OLT"}`);
      lines.push(`• Potencia Óptica ONU: ${s.potenciaDbm ?? "N/A"} dBm (${subscriberStatus.diagnosticoOptico})`);

      if (subscriberStatus.nodeIncident) {
        const inc = subscriberStatus.nodeIncident;
        lines.push(
          `• ⚠️ INCIDENCIA DE ZONA DETECTADA EN ${inc.id}: Estado ${inc.estado}, potencia ${inc.potenciaSalidaDbm} dBm (${inc.atenuacionPromedio}).`
        );
      }

      if (subscriberStatus.recentTickets.length > 0) {
        lines.push("• Tickets Recientes del Abonado:");
        for (const t of subscriberStatus.recentTickets) {
          lines.push(`  - [${t.id}] ${t.asunto} (Estado: ${t.estado}, Prioridad: ${t.prioridad})`);
        }
      }
    }

    if (nodeStatus) {
      lines.push("\n[DETALLE DEL NODO CONSULTADO]");
      lines.push(
        `• ${nodeStatus.nombre} (${nodeStatus.id}) | Tipo: ${nodeStatus.tipo} | Estado: ${nodeStatus.estado} | Salida: ${nodeStatus.potenciaSalidaDbm} dBm | Puertos: ${nodeStatus.puertosOcupados}/${nodeStatus.puertosTotales} | ${nodeStatus.atenuacionPromedio}`
      );
    }

    if (techOrders.length > 0) {
      lines.push(`\n[ÓRDENES ACTIVAS PARA TÉCNICO${params.techId ? ` (${params.techId})` : ""}]`);
      for (const o of techOrders.slice(0, 4)) {
        lines.push(
          `• [${o.id}] ${o.cliente} (${o.customerId || "S/ID"}) | Prioridad: ${o.prioridad} | Estado: ${o.estado} | Rx: ${o.rxPower ?? "N/A"} dBm | NAP: ${o.cajaNap || "N/A"} | Dir: ${o.direccion} | Falla: ${o.problema}`
        );
      }
    }

    return {
      contextBlock: lines.join("\n"),
      technicalPayload,
      subscriberStatus,
      nodeStatus,
      techOrders,
      adapterMode: adapter.mode,
    };
  } catch (err) {
    console.error("[CUBE_AGENT resolveLiveTelemetryContext ERROR]:", err);
    return {
      contextBlock: null,
      technicalPayload: null,
      subscriberStatus: null,
      nodeStatus: null,
      techOrders: [],
      adapterMode: adapter.mode,
    };
  }
}

/**
 * Crea el diccionario de ejecutores de tools conectados al CubeAdapter activo
 */
export function buildCubeToolExecutors(params: {
  state: CubeToolExecutionState;
  origin: string;
  userRole?: string;
  adapter?: CubeAdapter;
}): Record<string, ToolExecutor> {
  const adapter = params.adapter || getCubeAdapter();

  return {
    buscar_cliente: async (args) => {
      const identificador = String(args.identificador || "").trim();
      if (!identificador) {
        return { encontrado: false, mensaje: "No se proporcionó ningún DNI, teléfono o código de cliente." };
      }

      const status = await adapter.getSubscriberStatus(identificador);
      if (!status) {
        return {
          encontrado: false,
          mensaje: `No se encontró ningún abonado con el identificador "${identificador}" en CUBE. Solicita verificar el DNI, teléfono o código CLI.`,
        };
      }

      params.state.activePayload = buildSubscriberPayload(status);

      const s = status.subscriber;
      return {
        encontrado: true,
        adapter: adapter.mode,
        mensaje: `Cliente localizado: ${s.nombre} (ID: ${s.id}, Plan: ${s.plan}, Conexión: ${s.estadoPppoe}, Potencia: ${s.potenciaDbm} dBm - ${status.diagnosticoOptico}, Facturación: ${s.estadoFacturacion}${
          status.nodeIncident ? `, ALERTA NODO ${status.nodeIncident.id}: ${status.nodeIncident.estado}` : ""
        }).`,
        datos: {
          ...s,
          diagnostico_optico: status.diagnosticoOptico,
          incidencia_nodo: status.nodeIncident,
          tickets_recientes: status.recentTickets,
        },
      };
    },

    consultar_nodo: async (args) => {
      const nodoId = String(args.nodo_id || "").trim();
      const nodo = await adapter.getNodeStatus(nodoId);
      if (!nodo) {
        return { encontrado: false, mensaje: `No se encontró el nodo "${nodoId}" en la topología FTTH.` };
      }

      params.state.activePayload = buildNodePayload(nodo);

      return {
        encontrado: true,
        adapter: adapter.mode,
        nodo,
        mensaje: `Nodo ${nodo.id} (${nodo.nombre}): Estado ${nodo.estado}, Potencia ${nodo.potenciaSalidaDbm} dBm, Puertos ${nodo.puertosOcupados}/${nodo.puertosTotales}. ${nodo.atenuacionPromedio || ""}`,
      };
    },

    crear_ticket_soporte: async (args) => {
      const cliente = String(args.cliente || "Desconocido");
      const asunto = String(args.asunto || "Incidencia técnica");
      const prioridadRaw = String(args.prioridad || "Alta");
      const prioridad =
        prioridadRaw === "Alta" || prioridadRaw === "Media" || prioridadRaw === "Baja" ? prioridadRaw : "Alta";

      const resultado = await adapter.createTicket({
        cliente,
        asunto,
        prioridad,
        origen: params.origin,
      });

      const asRecord = resultado as unknown as Record<string, unknown>;
      params.state.ticketsCreados.push(asRecord);
      params.state.activePayload = {
        tipo: "ticket",
        titulo: `Ticket Abierto: ${resultado.ticket_id}`,
        subtitulo: `Abonado: ${resultado.cliente} • Prioridad: ${resultado.prioridad}`,
        datos: [
          { label: "Número Ticket", valor: resultado.ticket_id },
          { label: "Estado", valor: "Abierto", critico: true },
          { label: "Prioridad", valor: resultado.prioridad, critico: resultado.prioridad === "Alta" },
          { label: "Diagnóstico", valor: resultado.asunto },
        ],
      };

      return asRecord;
    },

    consultar_procedimiento: async (args) => {
      return consultarProcedimientoWiki(String(args.termino || ""));
    },

    reportar_falla_o_feedback: async (args) => {
      const sevRaw = String(args.severity || "media");
      const severity = sevRaw === "alta" || sevRaw === "baja" ? sevRaw : "media";
      return reportarFallaSistema({
        screen_path: String(args.screen_path || "/"),
        issue_description: String(args.issue_description || "Reporte de incidencia"),
        severity,
        userRole: params.userRole,
      });
    },

    buscar_manual_o_solucion_web: async (args) => {
      return buscarManualWeb(String(args.query || ""));
    },
  };
}
