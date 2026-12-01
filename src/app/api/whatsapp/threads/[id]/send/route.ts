import { NextRequest, NextResponse } from "next/server";
import { sendOperatorReply } from "@/core/services/inbox-service";

export const dynamic = "force-dynamic";

/**
 * POST /api/whatsapp/threads/[id]/send
 * Envía un mensaje de operador humano a través del Inbox Service unificado:
 * persiste en whatsapp_messages, pausa al bot (in_human_call) y despacha por Meta o Edge Bridge QR.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const threadId = parseInt(id, 10);

    if (isNaN(threadId)) {
      return NextResponse.json({ success: false, error: "ID de hilo inválido" }, { status: 400 });
    }

    const body = await req.json();
    const content = String(body.content || "").trim();
    const operatorName = body.operator_name || "Operador NOC";
    const session =
      body.session === "tech" || body.session === "public" ? body.session : undefined;

    if (!content) {
      return NextResponse.json({ success: false, error: "El mensaje no puede estar vacío" }, { status: 400 });
    }

    const { record, outbound } = await sendOperatorReply({
      threadId,
      content,
      operatorName,
      session,
    });

    return NextResponse.json({
      success: true,
      message: outbound.delivered
        ? `Mensaje enviado al cliente vía ${outbound.transport}.`
        : "Mensaje registrado en bandeja NOC (transporte saliente en modo simulado/pendiente).",
      data: record,
      outbound,
    });
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : "Error al enviar mensaje";
    const status = errorMsg.includes("no encontrado") ? 404 : 500;
    return NextResponse.json({ success: false, error: errorMsg }, { status });
  }
}
