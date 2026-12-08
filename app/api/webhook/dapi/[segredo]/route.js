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
  // Diagnóstico (temporário): formato do evento que a D-API manda, sem texto de mensagem.
  if (!tipo.startsWith("call.")) console.log("[dapi-webhook]", tipo, ev?.sessionId, JSON.stringify({ ...d, text: undefined, body: undefined, message: d.message ? "<msg>" : undefined, content: undefined }).slice(0, 400));

  // Conversas (só números com provider "dapi" no CRM): ✓✓ e mensagens recebidas / enviadas pelo celular.
  if (tipo === "message.delivered" || tipo === "message.read") {
    const { extractAckDapi } = await import("@/lib/dapiMsg");
    const { processMessageAck } = await import("@/lib/webhookCommon");
    const { waMessageId, status } = extractAckDapi(ev);
    if (waMessageId && status) await processMessageAck(waMessageId, status).catch(() => {});
    return NextResponse.json({ ok: true });
  }
  if (tipo === "messages.received") {
    const { instanceDaSessao, extractIncomingFromDapi, fetchIncomingMediaBase64Dapi } = await import("@/lib/dapiMsg");
    const instance = await instanceDaSessao(String(ev?.sessionId || ""));
    if (!instance) return NextResponse.json({ ok: true }); // sessão só de ligação: mensagens seguem pela Evolution/WAHA
    const m = extractIncomingFromDapi(ev);
    if (m.editada) return NextResponse.json({ ok: true });
    const { processIncomingMessage } = await import("@/lib/webhookCommon");
    await processIncomingMessage({
      instance,
      fromMe: m.fromMe,
      isGroup: m.isGroup,
      number: m.number,
      numeroEhLid: m.numeroEhLid,
      pushName: m.pushName,
      text: m.text,
      media: m.media,
      location: m.location,
      contacts: m.contacts,
      downloadMedia: m.media?.url ? () => fetchIncomingMediaBase64Dapi(m.media.url) : null,
      waMessageId: m.waMessageId,
    });
    return NextResponse.json({ ok: true });
  }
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
