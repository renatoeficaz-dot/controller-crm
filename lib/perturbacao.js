import { prisma } from "@/lib/prisma";
import { dapiFetch, listaDeSessoes, chaveDapi } from "@/lib/dapi";
import { podeReceberAutomatico } from "@/lib/envioAutomatico";

// Modo perturbação (ligado no card do lead):
//  1. manda "?" pelo número com MAIS conversa com o lead;
//  2. quando chega o ✓✓ (entregue/lido) dessa mensagem, liga pela D-API pelo MESMO número;
//  3. repete a ligação a cada 30 min (seg–sáb, 8h–20h de Brasília) até o lead responder no WhatsApp;
//  4. para sozinho quando o lead responde, quando alguém desliga, em "não perturbar"/excluído, ou depois de 48h.
const INTERVALO_MS = 30 * 60 * 1000;
const LIMITE_MS = 48 * 3600 * 1000;
const fim8 = (v) => String(v || "").replace(/\D/g, "").slice(-8);

function dentroDoHorario(agora = new Date()) {
  const br = new Date(agora.getTime() - 3 * 3600e3); // Brasília (sem horário de verão)
  const dia = br.getUTCDay();
  const h = br.getUTCHours();
  return dia !== 0 && h >= 8 && h < 20;
}

// Instância (número) com mais mensagens trocadas com o lead.
export async function numeroComMaisConversa(contactId) {
  const grupos = await prisma.message.groupBy({ by: ["instance"], where: { contactId, instance: { not: null } }, _count: { _all: true } });
  grupos.sort((a, b) => b._count._all - a._count._all);
  for (const g of grupos) {
    const n = await prisma.whatsappNumber.findFirst({ where: { instance: g.instance }, select: { instance: true, number: true, label: true } });
    if (n) return { ...n, mensagens: g._count._all };
  }
  return null;
}

// Confere se o número escolhido está conectado na D-API. Devolve null se está tudo certo, ou o motivo do problema.
async function problemaDapi(numero) {
  if (!(await chaveDapi())) return "a chave da D-API não está salva (Configurações → IA (campo Chave de API — D-API))";
  const r = await dapiFetch("/api/v1/sessions?type=unofficial");
  if (!r.ok) return "a D-API respondeu: " + r.erro;
  const ok = listaDeSessoes(r.data).some((s) => s.status === "CONNECTED" && fim8(s.phone) && fim8(s.phone) === fim8(numero?.number));
  return ok ? null : `o ${numero?.label || "número"} não está conectado na D-API`;
}

export async function ativarPerturbacao(contactId, user) {
  const c = await prisma.contact.findUnique({ where: { id: contactId } });
  if (!c?.phone) return { ok: false, erro: "Lead sem telefone." };
  if (!podeReceberAutomatico(c)) return { ok: false, erro: "Lead está em \"não perturbar\" ou excluído." };
  // Clique duplo / duas abas: ligar de novo mandava outro "?" ao lead e zerava a contagem.
  if (c.perturbacaoAtiva) return { ok: false, erro: "O modo perturbação já está ligado para este lead." };
  // Número fixado no card ("Cobrando por") manda; sem ele, o número com mais conversa.
  const fixo = c.numeroCobranca ? await prisma.whatsappNumber.findFirst({ where: { instance: c.numeroCobranca }, select: { instance: true, number: true, label: true } }) : null;
  const numero = fixo ? { ...fixo, mensagens: await prisma.message.count({ where: { contactId, instance: fixo.instance } }) } : await numeroComMaisConversa(contactId);
  if (!numero) return { ok: false, erro: "Não achei por qual número esse lead conversa." };
  const { sendWhatsappText, extractSentMessageId } = await import("@/lib/evolution");
  const r = await sendWhatsappText(c.phone, "?", numero.instance);
  if (!r?.ok) return { ok: false, erro: "Não consegui mandar o \"?\": " + (r?.error || "erro no envio") };
  const waMessageId = extractSentMessageId(r.data);
  const msg = await prisma.message.create({
    data: { contactId, body: "?", kind: "text", fromMe: true, status: r.simulated ? "simulado" : "enviado", instance: numero.instance, enviadoPor: "Modo perturbação", waMessageId: waMessageId || null },
  });
  await prisma.contact.update({
    where: { id: contactId },
    data: { perturbacaoAtiva: true, perturbacaoInicio: msg.createdAt, perturbacaoPor: user?.name || null, perturbacaoInstance: numero.instance, perturbacaoMsgId: msg.id, perturbacaoUltLig: null, perturbacaoLigacoes: 0, perturbacaoFim: null, perturbacaoMotivo: null },
  });
  await prisma.auditLog.create({ data: { usuario: user?.name || null, acao: "perturbacao_ligar", entidade: "Contact", entidadeId: contactId, detalhe: `Modo perturbação ligado pelo número ${numero.label} (${numero.mensagens} mensagens)` } }).catch(() => {});
  const problema = await problemaDapi(numero);
  return { ok: true, numero: numero.label, semDapi: !!problema, motivoDapi: problema };
}

export async function desligarPerturbacao(contactId, motivo, usuario = null) {
  await prisma.contact.update({ where: { id: contactId }, data: { perturbacaoAtiva: false, perturbacaoFim: new Date(), perturbacaoMotivo: motivo } }).catch(() => {});
  await prisma.auditLog.create({ data: { usuario, acao: "perturbacao_desligar", entidade: "Contact", entidadeId: contactId, detalhe: `Modo perturbação desligado: ${motivo}` } }).catch(() => {});
}

// Situação para o card: o que o modo está esperando agora.
export async function situacaoPerturbacao(contactId) {
  const c = await prisma.contact.findUnique({ where: { id: contactId }, select: { perturbacaoAtiva: true, perturbacaoInicio: true, perturbacaoPor: true, perturbacaoInstance: true, perturbacaoMsgId: true, perturbacaoUltLig: true, perturbacaoLigacoes: true, perturbacaoFim: true, perturbacaoMotivo: true } });
  if (!c) return null;
  let msgStatus = null;
  if (c.perturbacaoMsgId) msgStatus = (await prisma.message.findUnique({ where: { id: c.perturbacaoMsgId }, select: { status: true } }))?.status || null;
  const numero = c.perturbacaoInstance ? await prisma.whatsappNumber.findFirst({ where: { instance: c.perturbacaoInstance }, select: { label: true } }) : null;
  const aviso = c.perturbacaoAtiva ? await problemaDapi({ label: numero?.label, number: (await prisma.whatsappNumber.findFirst({ where: { instance: c.perturbacaoInstance || "" }, select: { number: true } }))?.number }) : null;
  // Ligações feitas DENTRO desta perturbação (as que a D-API aceitou + as recusadas), mais recentes primeiro.
  let ligacoes = [];
  if (c.perturbacaoInicio) {
    const fone = String((await prisma.contact.findUnique({ where: { id: contactId }, select: { phone: true } }))?.phone || "").replace(/\D/g, "");
    const [feitas, recusadas] = await Promise.all([
      prisma.hasosChamada.findMany({ where: { contactId, provedor: "dapi", startedAt: { gte: c.perturbacaoInicio } }, orderBy: { startedAt: "desc" }, take: 50, select: { startedAt: true, status: true, endReason: true, durationSec: true } }),
      fone ? prisma.hasosDisparo.findMany({ where: { ok: false, criadoEm: { gte: c.perturbacaoInicio }, erro: { startsWith: "Modo perturbação" }, fone: { endsWith: fone.slice(-8) } }, orderBy: { criadoEm: "desc" }, take: 50, select: { criadoEm: true, erro: true } }) : [],
    ]);
    ligacoes = [
      ...feitas.map((l) => ({ em: l.startedAt, status: l.status, motivo: l.endReason, duracao: l.durationSec })),
      ...recusadas.map((d) => ({ em: d.criadoEm, status: "falhou", motivo: String(d.erro || "").replace(/^Modo perturbação: /, "") })),
    ].sort((a, b) => new Date(b.em) - new Date(a.em));
  }
  return { ...c, msgStatus, avisoDapi: aviso, ligacoes, numeroLabel: numero?.label || c.perturbacaoInstance, proximaLigacao: c.perturbacaoUltLig ? new Date(c.perturbacaoUltLig.getTime() + INTERVALO_MS) : null };
}

function segurarEDesligar(wsUrl, ms) {
  if (!wsUrl || typeof WebSocket === "undefined") return;
  let ws;
  try { ws = new WebSocket(wsUrl); } catch { return; }
  ws.binaryType = "arraybuffer";
  const t = setTimeout(() => {
    try { if (ws.readyState === 1) ws.send(JSON.stringify({ type: "hangup" })); } catch {}
    setTimeout(() => { try { ws.close(1000, "perturbacao"); } catch {} }, 1500);
  }, ms);
  ws.addEventListener("close", () => clearTimeout(t));
  ws.addEventListener("error", () => {});
}

let rodando = false;
// Roda no tick de 5 em 5 min (instrumentation.js).
export async function processarPerturbacao() {
  if (rodando) return;
  rodando = true;
  try {
    const ativos = await prisma.contact.findMany({ where: { perturbacaoAtiva: true } });
    if (!ativos.length) return;
    let sessoes = null;
    for (const c of ativos) {
      if (!podeReceberAutomatico(c)) { await desligarPerturbacao(c.id, "lead em não perturbar/excluído"); continue; }
      const respondeu = await prisma.message.findFirst({ where: { contactId: c.id, fromMe: false, createdAt: { gt: c.perturbacaoInicio } }, select: { id: true } });
      if (respondeu) { await desligarPerturbacao(c.id, "lead respondeu no WhatsApp"); continue; }
      if (Date.now() - c.perturbacaoInicio.getTime() > LIMITE_MS) { await desligarPerturbacao(c.id, "48h sem resposta"); continue; }
      const msg = c.perturbacaoMsgId ? await prisma.message.findUnique({ where: { id: c.perturbacaoMsgId }, select: { status: true } }) : null;
      if (!["entregue", "lido"].includes(msg?.status)) continue; // ainda sem ✓✓
      if (c.perturbacaoUltLig && Date.now() - c.perturbacaoUltLig.getTime() < INTERVALO_MS) continue;
      if (!dentroDoHorario()) continue;

      if (!sessoes) {
        const r = await dapiFetch("/api/v1/sessions?type=unofficial");
        sessoes = r.ok ? listaDeSessoes(r.data) : [];
      }
      const numero = await prisma.whatsappNumber.findFirst({ where: { instance: c.numeroCobranca || c.perturbacaoInstance }, select: { number: true } });
      const sessao = sessoes.find((s) => s.status === "CONNECTED" && fim8(s.phone) && fim8(s.phone) === fim8(numero?.number));
      if (!sessao) continue; // número da conversa não está conectado na D-API — o card mostra o aviso

      let fone = String(c.phone).replace(/\D/g, "");
      if (fone.length === 10 || fone.length === 11) fone = "55" + fone;
      // Marca a tentativa antes de ligar: se a D-API recusar (número ocupado em outra ligação), tenta de novo no próximo ciclo de 30 min.
      await prisma.contact.update({ where: { id: c.id }, data: { perturbacaoUltLig: new Date(), perturbacaoLigacoes: { increment: 1 } } });
      // A D-API não tem /calls/place (respondia sem callId e nunca ligava): liga no modo stream, igual ao botão Ligar.
      const r = await dapiFetch("/api/v1/calls/stream", { method: "POST", body: { sessionId: sessao.id, phone: fone, record: false } });
      const por = c.perturbacaoPor ? await prisma.user.findFirst({ where: { name: c.perturbacaoPor }, select: { id: true } }) : null;
      if (!r.ok || !r.data?.callId) {
        await prisma.hasosDisparo.create({ data: { userId: por?.id || "perturbacao", instanceId: sessao.id, fone, ok: false, erro: ("Modo perturbação: " + (r.erro || "a D-API não iniciou a ligação")).slice(0, 200) } }).catch(() => {});
        continue;
      }
      const callId = String(r.data.callId);
      await prisma.hasosChamada.create({
        data: { id: "dapi:" + callId, whatsappCallId: callId, instanceId: sessao.id, direction: "OUTGOING", status: "calling", peerPhone: fone, startedAt: new Date(), userId: por?.id || null, provedor: "dapi", contactId: c.id, endReason: null },
      }).catch(() => {});
      // Ninguém fala do lado de cá: se o lead atender, desliga em 40s (o objetivo é ele responder no WhatsApp).
      // A chamada no modo stream só segue com o socket de mídia aberto; ninguém fala daqui, então ele só fica aberto
      // e, passados 40s, manda "hangup" (a D-API não tem rota de encerrar ligação).
      segurarEDesligar(r.data?.wsUrl, 40000);
    }
  } finally {
    rodando = false;
  }
}

// Para a tela de Configurações: problema que trava TODAS as ligações (sem chave / D-API fora).
export async function problemaDapiGeral() {
  if (!(await chaveDapi())) return "a chave da D-API não está salva (Configurações → IA (campo Chave de API — D-API))";
  const r = await dapiFetch("/api/v1/sessions?type=unofficial");
  return r.ok ? null : "a D-API respondeu: " + r.erro;
}
