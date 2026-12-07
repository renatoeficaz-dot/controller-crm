import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { aplicarEventoChamada } from "@/lib/dapiChamadas";

// Webhook de chamadas da D-API. A D-API não assina o envio: a trava é o segredo no caminho (Config.dapiWebhookSegredo),
// comparado em tempo constante. Responde 200 rápido (a D-API reenvia até 7 vezes se não for 2xx).
export async function POST(req, { params }) {
  const { segredo } = await params;
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" }, select: { dapiWebhookSegredo: true } });
  const esperado = Buffer.from(cfg?.dapiWebhookSegredo || "");
  const recebido = Buffer.from(String(segredo || ""));
  if (!esperado.length || esperado.length !== recebido.length || !crypto.timingSafeEqual(esperado, recebido)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }
  const ev = await req.json().catch(() => null);
  const tipo = String(ev?.event || "");
  const d = ev?.data || {};
  if (tipo.startsWith("call.") && d.callId) {
    const files = d.files || {};
    const url = typeof (files.full || d.url) === "string" ? files.full || d.url : null;
    await aplicarEventoChamada(String(d.callId), tipo === "call.audio" ? "recording" : tipo, {
      reason: d.reason ? String(d.reason).slice(0, 60) : null,
      gravacaoUrl: url && /^https:\/\//.test(url) ? url.slice(0, 1000) : null,
    }).catch(() => {});
  }
  return NextResponse.json({ ok: true });
}
