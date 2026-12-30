import { NextRequest, NextResponse } from "next/server";
import {
  handleIncomingWhatsAppMessage,
  setThreadBotStateByPhone,
  syncBridgeOutboundMessage,
} from "@/core/services/inbox-service";

export const dynamic = "force-dynamic";

/**
 * Endpoint de verificación de Webhook de Meta WhatsApp Cloud API (Challenge)
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("hub.mode");
  const token = searchParams.get("hub.verify_token");
  const challenge = searchParams.get("hub.challenge");

  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || "nora_isp_verify_token";

  if (mode === "subscribe" && token === verifyToken) {
    console.log("[WHATSAPP WEBHOOK]: Suscripción verificada exitosamente con Meta.");
    return new Response(challenge || "", {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }

  console.warn("[WHATSAPP WEBHOOK]: Intento de verificación fallido con token inválido.");
  return NextResponse.json({ error: "Token de verificación inválido" }, { status: 403 });
}

/**
 * Adaptador delgado de entrada WhatsApp -> Inbox Service -> Tren de Agentes.
 * Soporta:
 * 1) Eventos oficiales de Meta Cloud API (`object === "whatsapp_business_account"`)
 * 2) Eventos del futuro Edge Bridge QR doble canal (`source === "edge-bridge-qr"`)
 */
export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();

    // 1. Formato Edge Bridge QR (futuro worker Baileys doble sesión: public / tech)
    if (payload.source === "edge-bridge-qr") {
      const configuredSecret = process.env.EDGE_BRIDGE_SECRET?.trim();
      const incomingSecret = req.headers.get("x-bridge-secret")?.trim();
      if (configuredSecret && incomingSecret !== configuredSecret) {
        return NextResponse.json({ error: "Unauthorized bridge secret" }, { status: 401 });
      }

      if (payload.event === "operator_command") {
        const phone = String(payload.phone || payload.to || payload.from || "").trim();
        const action = payload.action === "resume" ? "resume" : "pause";
        if (!phone) {
          return NextResponse.json({ error: "Campo 'phone' requerido" }, { status: 400 });
        }

        const cmdResult = await setThreadBotStateByPhone({
          phoneNumber: phone,
          session: payload.session === "tech" ? "tech" : "public",
          action,
          operatorName: payload.operatorName || "Operador WhatsApp",
        });

        return NextResponse.json({ status: "EDGE_BRIDGE_OPERATOR_COMMAND", result: cmdResult }, { status: 200 });
      }

      if (payload.direction === "outbound") {
        const to = String(payload.to || payload.from || "").trim();
        const text = String(payload.text || "").trim();
        if (!to || !text) {
          return NextResponse.json({ error: "Campos 'to' y 'text' requeridos" }, { status: 400 });
        }

        const syncResult = await syncBridgeOutboundMessage({
          to,
          text,
          session: payload.session === "tech" ? "tech" : "public",
          senderType: payload.senderType === "operator" ? "operator" : "bot",
          externalMessageId: payload.externalMessageId || payload.messageId || null,
          sentAt: payload.sentAt || payload.timestamp || null,
          autoPause: payload.autoPause !== false,
        });

        return NextResponse.json({ status: "EDGE_BRIDGE_OUTBOUND_SYNCED", result: syncResult }, { status: 200 });
      }

      const from = String(payload.from || "").trim();
      const text = String(payload.text || "").trim();
      if (!from || (!text && !payload.imageBase64)) {
        return NextResponse.json({ error: "Campos 'from' y 'text' requeridos" }, { status: 400 });
      }

      const result = await handleIncomingWhatsAppMessage({
        from,
        text: text || "Imagen adjunta desde WhatsApp",
        channel: payload.session === "tech" ? "whatsapp-tech" : "whatsapp-public",
        customerName: payload.pushName || payload.customerName || null,
        externalMessageId: payload.externalMessageId || payload.messageId || null,
        mediaUrl: payload.mediaUrl || null,
        imageBase64: payload.imageBase64 || null,
        techId: payload.techId,
        timestamp: payload.timestamp || null,
        recordOnly: Boolean(payload.recordOnly),
      });

      return NextResponse.json({ status: "EDGE_BRIDGE_PROCESSED", result }, { status: 200 });
    }

    // 2. Formato Meta WhatsApp Business Cloud API
    if (payload.object !== "whatsapp_business_account") {
      return NextResponse.json({ status: "IGNORED_NON_WHATSAPP_OBJECT" }, { status: 200 });
    }

    const entries = payload.entry || [];
    for (const entry of entries) {
      const changes = entry.changes || [];
      for (const change of changes) {
        const value = change.value;
        const phoneNumberId = value?.metadata?.phone_number_id;
        const contacts = value?.contacts || [];
        const contactName = contacts?.[0]?.profile?.name || null;
        const messages = value?.messages || [];

        for (const message of messages) {
          if (message.type !== "text" || !message.text?.body) {
            continue;
          }

          const from = String(message.from);
          const userText = String(message.text.body).trim();
          const externalMessageId = message.id ? String(message.id) : null;

          console.log(`[WHATSAPP ENTRANTE]: De: ${from} | Contenido: "${userText}"`);

          await handleIncomingWhatsAppMessage({
            from,
            text: userText,
            channel: "whatsapp-public",
            customerName: contactName,
            externalMessageId,
            phoneNumberId,
          });
        }
      }
    }

    // Siempre retornar 200 OK a Meta para evitar reintentos masivos
    return NextResponse.json({ status: "EVENT_PROCESSED" }, { status: 200 });
  } catch (error: unknown) {
    console.error("[WHATSAPP WEBHOOK ROOT ERROR]:", error);
    return NextResponse.json({ status: "EVENT_RECEIVED_WITH_LOGS" }, { status: 200 });
  }
}
