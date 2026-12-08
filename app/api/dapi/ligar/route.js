import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/session";
import { dapiFetch, listaDeSessoes } from "@/lib/dapi";
import { instanciasDoUsuario } from "@/lib/hasos";
import { lerCorpo, texto } from "@/lib/corpo";

// Inicia uma ligação pela D-API (modo stream) e devolve ao navegador só o callId + wsUrl daquela chamada.
// O navegador abre o áudio por WebRTC (d-api-sdk / LiveCall). Registra a chamada (HasosChamada, provedor "dapi") já com
// quem clicou, para o relatório de ligações por colaborador.
export async function POST(req) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const body = await lerCorpo(req);
  const sessionId = texto(body.sessionId).slice(0, 120);
  let fone = String(body.telefone || "").replace(/\D/g, "");
  if (fone.length === 10 || fone.length === 11) fone = "55" + fone;
  if (!sessionId) return NextResponse.json({ error: "Escolha o número." }, { status: 400 });
  if (fone.length < 12 || fone.length > 15) return NextResponse.json({ error: "Telefone inválido." }, { status: 400 });

  const lista = await dapiFetch("/api/v1/sessions?type=unofficial");
  if (!lista.ok) return NextResponse.json({ error: lista.erro }, { status: 502 });
  const permitidas = await instanciasDoUsuario(user, listaDeSessoes(lista.data));
  if (!permitidas.some((x) => x.id === sessionId)) return NextResponse.json({ error: "Você não tem permissão para ligar por este número." }, { status: 403 });

  // Lead com número fixado ("Cobrando por"): só liga por ele.
  // Sem contactId (ligação feita de outra tela), acha o lead pelo telefone: antes, sem o id, a trava do "Cobrando por" não valia.
  const cid = texto(body.contactId).slice(0, 40) || (await prisma.contact.findFirst({ where: { excluidoEm: null, numeroCobranca: { not: null }, phone: { endsWith: fone.slice(-8) } }, select: { id: true } }))?.id || "";
  if (cid) {
    const ct = await prisma.contact.findUnique({ where: { id: cid }, select: { numeroCobranca: true } });
    const fixo = ct?.numeroCobranca ? await prisma.whatsappNumber.findFirst({ where: { instance: ct.numeroCobranca }, select: { number: true, label: true } }) : null;
    const sess = permitidas.find((x) => x.id === sessionId);
    const f8 = (v) => String(v || "").replace(/\D/g, "").slice(-8);
    if (fixo && f8(sess?.phone) !== f8(fixo.number)) return NextResponse.json({ error: `Este lead está sendo cobrado pelo ${fixo.label}: ligue só por ele.` }, { status: 400 });
  }
  const r = await dapiFetch("/api/v1/calls/stream", { method: "POST", body: { sessionId, phone: fone, record: true } });
  const registrarFalha = (erro) => prisma.hasosDisparo.create({ data: { userId: user.id, instanceId: sessionId, fone, ok: false, erro: String(erro || "").slice(0, 200) || null } }).catch(() => {});
  if (!r.ok) { await registrarFalha(r.erro); return NextResponse.json({ error: r.erro }, { status: 502 }); }
  const callId = r.data?.callId;
  const wsUrl = r.data?.wsUrl;
  if (!callId || !wsUrl) { await registrarFalha("sem callId/wsUrl"); return NextResponse.json({ error: "A D-API não devolveu os dados da ligação." }, { status: 502 }); }

  const contactId = texto(body.contactId).slice(0, 40) || null;
  await prisma.hasosChamada.create({
    data: { id: "dapi:" + callId, whatsappCallId: String(callId), instanceId: sessionId, direction: "OUTGOING", status: "calling", peerPhone: fone, startedAt: new Date(), userId: user.id, provedor: "dapi", contactId },
  }).catch(() => {});
  await prisma.hasosDisparo.create({ data: { userId: user.id, instanceId: sessionId, fone, ok: true } }).catch(() => {});
  return NextResponse.json({ callId, wsUrl });
}
