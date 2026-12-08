import { prisma } from "@/lib/prisma";
import { fluxoIa } from "@/lib/fluxoIa";

// Varredura contínua (roda a cada 5 min): pega qualquer lead do funil cuja ÚLTIMA mensagem é do
// CLIENTE e que a IA ainda não processou — por exemplo porque o servidor reiniciou (deploy) no
// meio do atendimento, ou porque o webhook falhou. Faz a IA se recuperar sozinha.
//  - Novo e nunca falamos com ele → manda a "1 - Mensagem inicial"
//  - Em conversa / Documentação → processa a última mensagem pelo fluxo da IA
// `Contact.iaProcessouAte` guarda a hora da última mensagem do cliente já tratada pela IA, então
// um lead nunca é reprocessado em loop (mesmo quando a IA decide, de propósito, não responder).
const ETAPAS = ["Novo", "Em conversa", "Documentação", "Análise", "Vídeo chamada"];
const SETE_DIAS = 7 * 24 * 3600e3;
const ESPERA_MIN_MS = 3 * 60e3; // dá tempo do fluxo normal terminar antes de considerar "travado"
const LIMITE_POR_RODADA = 12;
const pausa = (min, max) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));
let rodando = false;

// Cliente que mandou algo (foto + legenda, resposta que a IA não soube tratar...) e ficou sem NENHUMA resposta nossa: a IA "processou" a mensagem
// mas não pediu o próximo item. Aqui a varredura retoma com o mesmo passo do fluxo (pede o próximo documento ou repete o pendente).
// Mensagem da IA que falhou no envio (número de vendas desconectado, por exemplo): quando o número volta, reenvia — só se ela
// ainda é a última mensagem da conversa (o cliente não escreveu nada depois) e no máximo 12h depois.
async function reenviarMensagensComErro() {
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" }, select: { mensagemInicialInstancia: true } });
  if (!cfg?.mensagemInicialInstancia) return;
  const numero = await prisma.whatsappNumber.findFirst({ where: { instance: cfg.mensagemInicialInstancia }, select: { ultimoEstado: true } });
  if (numero?.ultimoEstado !== "open") return;
  // Fora do horário comercial não reenvia (antes mandava chave Pix à meia-noite).
  const h = new Date(Date.now() - 3 * 3600e3).getUTCHours();
  if (h < 8 || h >= 21) return;
  // Só reenvia o que falhou NO PRÓPRIO número de vendas. Antes pegava falhas de qualquer número (lembrete/Pix/IA dos números de
  // cobrança) e reenviava pelo número de vendas: em 07–08/12 clientes em Recebimento receberam a chave Pix 3x pelo Vendas.
  const falhas = await prisma.message.findMany({ where: { fromMe: true, status: "erro", kind: "text", enviadoPor: { in: ["IA", "Automático"] }, instance: cfg.mensagemInicialInstancia, createdAt: { gte: new Date(Date.now() - 12 * 3600e3) } }, orderBy: { createdAt: "asc" }, take: 20, include: { contact: { select: { phone: true, excluidoEm: true } } } });
  const { sendWhatsappText } = await import("@/lib/evolution");
  for (const m of falhas) {
    if (m.contact?.excluidoEm || !m.contact?.phone) continue;
    const depois = await prisma.message.count({ where: { contactId: m.contactId, createdAt: { gt: m.createdAt }, id: { not: m.id } } });
    if (depois) { await prisma.message.update({ where: { id: m.id }, data: { status: "cancelado" } }).catch(() => {}); continue; }
    const r = await sendWhatsappText(m.contact.phone, m.body, cfg.mensagemInicialInstancia).catch(() => ({ ok: false }));
    if (r.ok !== false) { await prisma.message.update({ where: { id: m.id }, data: { status: "enviado", instance: cfg.mensagemInicialInstancia } }).catch(() => {}); console.log("[varrerSemResposta] mensagem com erro reenviada:", m.contactId); }
    await new Promise((res) => setTimeout(res, 4000 + Math.random() * 6000));
  }
}
const tentadas = new Set();
const SO_AGRADECE = /^(ok|okay|blz|beleza|certo|combinado|t[aá]|t[aá]\s+bom|show|valeu|obrigad[oa]|muito\s+obrigad[oa]|brigad[oa]|obg|👍|🙏|[\s.!,]+)+$/i;
const AGUARDANDO = /(um\s+instante|j[aá]\s*j[aá]|daqui\s+a\s+pouco|aguard|espera|so\s+um\s+momento|s[oó]\s+um\s+momento)/i;
async function retomarSilenciosos() {
  const { perguntarProximo } = await import("@/lib/fluxoDoc");
  const etapas = await prisma.stage.findMany({ where: { name: { in: ["Em conversa", "Documentação"] } }, select: { id: true } });
  const leads = await prisma.contact.findMany({ where: { excluidoEm: null, iaPausada: false, stageId: { in: etapas.map((e) => e.id) }, iaProcessouAte: { not: null }, docPedido: { not: null } }, select: { id: true, iaProcessouAte: true } });
  let feitos = 0;
  for (const l of leads) {
    if (feitos >= 10) break;
    const ultima = await prisma.message.findFirst({ where: { contactId: l.id }, orderBy: { createdAt: "desc" } });
    if (!ultima || ultima.fromMe || !ultima.instance || tentadas.has(ultima.id)) continue;
    const idade = Date.now() - ultima.createdAt.getTime();
    if (idade < 5 * 60e3 || idade > 24 * 3600e3) continue;
    const corpo = String(ultima.body || "").trim();
    if (ultima.kind === "text" && (SO_AGRADECE.test(corpo) || AGUARDANDO.test(corpo) || corpo.length < 3)) continue;
    tentadas.add(ultima.id);
    try {
      await perguntarProximo({ contactId: l.id, instance: ultima.instance, savedAt: ultima.createdAt, mudou: false, ehMidia: ultima.kind !== "text", retomar: true, jaEnviou: false, texto: corpo });
      feitos++;
      console.log("[varrerSemResposta] cliente sem resposta retomado:", l.id);
    } catch (err) { console.error("[retomarSilenciosos]", err?.message || err); }
  }
}

// Cliente perdido por "Sem CNPJ" que escreveu "só MEI" no mesmo minuto: as duas mensagens são processadas ao mesmo tempo e a 2ª
// ainda não via o lead como perdido. Aqui a varredura confere e devolve o lead para Documentação pedindo o CNPJ.
async function restaurarMeiPerdidos() {
  const lost = await prisma.contact.findMany({
    where: { excluidoEm: null, iaPausada: true, motivoPerda: "Sem CNPJ", perdidoEm: { gte: new Date(Date.now() - 6 * 3600e3) } },
    select: { id: true, name: true, phone: true, perdidoEm: true, stageId: true },
  });
  if (!lost.length) return;
  const doc = await prisma.stage.findFirst({ where: { name: "Documentação" } });
  if (!doc) return;
  for (const c of lost) {
    const msgs = await prisma.message.findMany({ where: { contactId: c.id, fromMe: false, kind: "text", createdAt: { gte: new Date(c.perdidoEm.getTime() - 120e3) } }, select: { body: true, instance: true } });
    const mei = msgs.find((m) => /(\bmei\b|microempreendedor|abri\s+(o\s+)?cnpj)/i.test(m.body || "") && !/(?:n[aã]o\s+(?:tenho|possuo|tem|abri|sou)|ainda\s+n[aã]o|sem\s+(?:o\s+)?(?:cnpj|mei)|abrir|abertura|solicit|pretendo|quero\s+abrir)/i.test(m.body || ""));
    if (!mei) continue;
    const resp = "Entendi! O MEI tem CNPJ sim 😊 Pode me enviar o número do CNPJ?";
    if (await prisma.message.count({ where: { contactId: c.id, fromMe: true, body: resp } })) continue;
    await prisma.contact.update({ where: { id: c.id }, data: { stageId: doc.id, motivoPerda: null, perdidoEm: null, iaPausada: false, docPedido: "cnpj", entrouEtapaEm: new Date() } });
    await prisma.etapaLog.create({ data: { contactId: c.id, deEtapa: "Venda perdida", paraEtapa: "Documentação", usuario: "IA", motivo: null } }).catch(() => {});
    const instance = mei.instance || msgs.find((m) => m.instance)?.instance;
    if (instance) {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const { instanciaDaIa } = await import("@/lib/instanciaIa");
      const r = await sendWhatsappText(c.phone, resp, await instanciaDaIa(instance)).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: c.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } }).catch(() => {});
    }
    console.log("[varrerSemResposta] MEI restaurado:", c.name);
  }
}

// Cliente perdido por "Sem CNPJ"/"Sem ponto fixo" que, no mesmo minuto, escreveu que é motorista de aplicativo ("meu comércio é virtual /
// mais sou motorista de aplicativo"): as duas mensagens são processadas ao mesmo tempo e a 2ª não via o lead como perdido. A varredura
// devolve o lead para "Em conversa" sem tipo e a IA segue o fluxo de motorista com essa mensagem.
async function restaurarAppPerdidos() {
  const lost = await prisma.contact.findMany({
    where: { excluidoEm: null, iaPausada: true, motivoPerda: { in: ["Sem CNPJ", "Sem ponto fixo"] }, perdidoEm: { gte: new Date(Date.now() - 6 * 3600e3) } },
    select: { id: true, name: true, perdidoEm: true },
  });
  if (!lost.length) return;
  const conversa = await prisma.stage.findFirst({ where: { name: "Em conversa" } });
  if (!conversa) return;
  for (const c of lost) {
    const msgs = await prisma.message.findMany({ where: { contactId: c.id, fromMe: false, kind: "text", createdAt: { gte: new Date(c.perdidoEm.getTime() - 120e3) } }, select: { body: true } });
    const app = msgs.find((m) => /(aplicativo|\bapp\b|uber|\b99\b|indriver|motorista|motoboy)/i.test(m.body || "") && !/n[aã]o\s+(sou|trabalho|fa[cç]o)/i.test(m.body || ""));
    if (!app) continue;
    await prisma.contact.update({ where: { id: c.id }, data: { stageId: conversa.id, motivoPerda: null, perdidoEm: null, iaPausada: false, tipoCliente: null, docPedido: null, iaProcessouAte: null, entrouEtapaEm: new Date() } });
    await prisma.etapaLog.create({ data: { contactId: c.id, deEtapa: "Venda perdida", paraEtapa: "Em conversa", usuario: "IA", motivo: null } }).catch(() => {});
    console.log("[varrerSemResposta] motorista de app restaurado:", c.name);
  }
}

export async function varrerSemResposta() {
  if (rodando) return;
  const cfg = await prisma.config.findUnique({
    where: { id: "singleton" },
    select: { iaGlobalPausada: true, mensagemInicialTitulo: true, mensagemInicialInstancia: true, mensagemInicialAtiva: true },
  });
  if (!cfg || cfg.iaGlobalPausada) return;
  const { vendasConectado } = await import("@/lib/instanciaIa");
  if (!(await vendasConectado())) return; // número de vendas desconectado: nada sai, então não adianta tentar
  await restaurarMeiPerdidos().catch((err) => console.error("[meiPerdidos]", err.message));
  await restaurarAppPerdidos().catch((err) => console.error("[appPerdidos]", err.message));
  await import("@/lib/reenviarFalhas").then((m) => m.reenviarFalhas()).catch((err) => console.error("[reenviarFalhas]", err.message));
  await retomarSilenciosos().catch((err) => console.error("[retomarSilenciosos]", err.message));
  await reenviarMensagensComErro().catch((err) => console.error("[reenviarErros]", err.message));
  rodando = true;
  try {
    const { sendTemplateByTitle } = await import("@/lib/ia");
    const etapas = await prisma.stage.findMany({ where: { name: { in: ETAPAS } }, select: { id: true, name: true } });
    const leads = await prisma.contact.findMany({
      where: { excluidoEm: null, iaPausada: false, stageId: { in: etapas.map((e) => e.id) } },
      select: { id: true, stageId: true, iaProcessouAte: true },
      orderBy: { createdAt: "asc" },
    });

    let tratados = 0;
    for (const l of leads) {
      if (tratados >= LIMITE_POR_RODADA) break;
      const ultima = await prisma.message.findFirst({ where: { contactId: l.id }, orderBy: { createdAt: "desc" } });
      if (!ultima || ultima.fromMe) continue;
      const idade = Date.now() - ultima.createdAt.getTime();
      if (idade < ESPERA_MIN_MS || idade > SETE_DIAS) continue;
      if (l.iaProcessouAte && l.iaProcessouAte >= ultima.createdAt) continue;
      if (!ultima.instance) continue;
      // Outro número (ex.: Cobrança SP): se já falamos com o lead por qualquer número (saudação, IA...), ele é nosso e é atendido;
      // se nunca falamos, só atende quando a 1ª mensagem é de lead de anúncio.
      if (cfg.mensagemInicialInstancia && ultima.instance !== cfg.mensagemInicialInstancia) {
        const nossasTotal = await prisma.message.count({ where: { contactId: l.id, fromMe: true } });
        if (nossasTotal === 0) {
          const { pareceLeadDeAnuncio } = await import("@/lib/leadAnuncio");
          const primeira = await prisma.message.findFirst({ where: { contactId: l.id, fromMe: false }, orderBy: { createdAt: "asc" }, select: { body: true } });
          if (!pareceLeadDeAnuncio(primeira?.body)) continue;
        }
      }

      const contact = await prisma.contact.findUnique({ where: { id: l.id } });
      const etapa = etapas.find((e) => e.id === l.stageId);
      const nossas = await prisma.message.count({ where: { contactId: l.id, fromMe: true } });

      try {
        if (etapa?.name === "Novo" && nossas === 0) {
          if (cfg.mensagemInicialAtiva) await sendTemplateByTitle(cfg.mensagemInicialTitulo, contact, cfg.mensagemInicialInstancia || ultima.instance);
          await prisma.contact.update({ where: { id: l.id }, data: { iaProcessouAte: ultima.createdAt } });
        } else {
          let incomingAudio = null;
          if (ultima.kind === "audio" && ultima.mediaUrl) {
            const { readMediaAsBase64 } = await import("@/lib/mediaStorage");
            const base64 = await readMediaAsBase64(ultima.mediaUrl).catch(() => null);
            if (base64) incomingAudio = { base64, mimetype: ultima.mimeType || "audio/ogg" };
          }
          await fluxoIa({ contact, saved: ultima, instance: ultima.instance, incomingAudio, leadNovo: false });
        }
        tratados++;
      } catch (err) {
        console.error("[varrerSemResposta]", contact.name, err?.message || err);
      }
      await pausa(8000, 15000); // espaçamento entre clientes (evita padrão de disparo em massa)
    }
    if (tratados) console.log(`[varrerSemResposta] ${tratados} lead(s) retomados`);
  } finally {
    rodando = false;
  }
}
