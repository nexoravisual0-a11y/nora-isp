import { NextRequest, NextResponse } from "next/server";
import { getEmailConfigStatus, sendEmail } from "@/lib/email-service";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const email = typeof body?.email === "string" ? body.email.trim() : "";
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    const clientNumber = typeof body?.clientNumber === "string" ? body.clientNumber.trim() : "";
    const topic = typeof body?.topic === "string" ? body.topic.trim() : "Consulta general";
    const message = typeof body?.message === "string" ? body.message.trim() : "";

    if (!name || name.length < 2) {
      return NextResponse.json({ ok: false, error: "Ingresá tu nombre y apellido." }, { status: 400 });
    }
    if (!email || !email.includes("@")) {
      return NextResponse.json({ ok: false, error: "Ingresá un correo electrónico válido." }, { status: 400 });
    }
    if (!message || message.length < 5) {
      return NextResponse.json({ ok: false, error: "Contanos brevemente tu consulta." }, { status: 400 });
    }

    const cfg = getEmailConfigStatus();
    const subject = `[Portal carale.ar] ${topic} — ${name}`;
    const text = [
      `Nueva consulta recibida desde el portal público carale.ar`,
      ``,
      `Nombre: ${name}`,
      `Email de contacto: ${email}`,
      `Teléfono: ${phone || "No informado"}`,
      `N° de cliente: ${clientNumber || "No informado"}`,
      `Motivo: ${topic}`,
      ``,
      `Mensaje:`,
      message,
    ].join("\n");

    await sendEmail({
      to: cfg.user,
      subject,
      text,
      replyTo: email,
    });

    return NextResponse.json({
      ok: true,
      message: "Tu consulta fue enviada a sac.carale@gmail.com. Te responderemos a la brevedad.",
    });
  } catch (err) {
    console.error("[API /api/public/contact-email POST]:", err);
    return NextResponse.json(
      {
        ok: false,
        error: "No pudimos enviar el correo en este momento. Podés escribirnos directo a sac.carale@gmail.com o por WhatsApp.",
      },
      { status: 500 }
    );
  }
}
