import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { NOC_COOKIE_NAME, parseNocSessionToken } from "@/lib/noc-auth";
import { listEmailPayments } from "@/lib/email-payments-store";

export const dynamic = "force-dynamic";

function csvEscape(val: unknown): string {
  const s = String(val ?? "").replace(/\r?\n/g, " ");
  if (s.includes(",") || s.includes('"') || s.includes(";")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export async function GET(req: NextRequest) {
  const cookieStore = await cookies();
  const token = cookieStore.get(NOC_COOKIE_NAME)?.value;
  const user = parseNocSessionToken(token);

  if (!user) {
    return NextResponse.json({ ok: false, error: "Sesión NOC requerida." }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const status = sp.get("status") || "all";
  const q = sp.get("q") || "";
  const days = Number(sp.get("days") || "30");

  try {
    const { items } = await listEmailPayments({
      status,
      q,
      days: Number.isFinite(days) ? days : 30,
      page: 1,
      limit: 500,
    });

    const headers = [
      "ID",
      "Fecha Recepcion",
      "Remitente",
      "Asunto",
      "Monto Estimado",
      "Adjuntos",
      "Estado",
      "Vencimiento Compromiso 48h",
      "WhatsApp Admin",
      "Notas",
      "Actualizado Por",
      "Actualizado El",
      "Message-ID",
      "Link Gmail",
    ];

    const lines = [
      headers.join(","),
      ...items.map((item) =>
        [
          item.id,
          item.received_at,
          item.from_email,
          item.subject,
          item.amount_hint || "",
          item.attachment_names.join(" | "),
          item.status,
          item.commitment_due_at,
          item.admin_whatsapp_target,
          item.notes,
          item.updated_by || "",
          item.updated_at,
          item.message_id,
          item.gmail_thread_url,
        ]
          .map(csvEscape)
          .join(",")
      ),
    ];

    const csv = "\uFEFF" + lines.join("\r\n");
    const filename = `carale-pagos-recibidos-${new Date().toISOString().slice(0, 10)}.csv`;

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    console.error("[API /api/email/payments/export GET]:", err);
    return NextResponse.json(
      { ok: false, error: "No pudimos exportar el CSV de Pagos recibidos." },
      { status: 500 }
    );
  }
}
