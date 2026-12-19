// Processamento de mensagem recebida, compartilhado entre os webhooks de
// TODOS os provedores (Evolution, WAHA, ...). Cada webhook só extrai os dados
// do formato específico do provedor e chama processIncomingMessage — toda a
// lógica de negócio (criar lead, auto-tag, mover etapa, IA) mora só aqui.
import { responsavelTarefasAuto } from "@/lib/responsavelTarefas";
import { prisma } from "@/lib/prisma";
import { moveContactStage, getIaConfig, detectarGeneroPorNome } from "@/lib/ia";
import { fluxoIa } from "@/lib/fluxoIa";
import { instanciaDaIa } from "@/lib/instanciaIa";
import { saveMediaBase64 } from "@/lib/mediaStorage";
import { enviarPerguntaGuiada, processarRespostaGuiada } from "@/lib/formularioGuiado";

// Ordem de progresso do ✓✓: nunca deixa um ack atrasado (que chega fora de
// ordem, comum quando o provedor reentrega webhook) voltar o status pra trás
// — ex.: "lido" chegando antes de "entregue" não pode virar "entregue" depois.
const ORDEM_STATUS_ENVIO = { enviado: 0, simulado: 0, entregue: 1, lido: 2 };

// Processa um evento de confirmação de entrega/leitura (ack) de uma mensagem
// NOSSA já enviada — comum aos webhooks de Evolution e WAHA, cada um só
// extrai o `waMessageId` e o novo status do formato específico do provedor
// antes de chamar isso (ver extractAckWaha em lib/waha.js e
// extractAcksEvolution em lib/evolution.js).
export async function processMessageAck(waMessageId, novoStatus) {
  if (!waMessageId || !(novoStatus in ORDEM_STATUS_ENVIO)) return;
  const msg = await prisma.message.findUnique({
    where: { waMessageId },
    select: { id: true, fromMe: true, status: true },
  });
  // Só mensagem NOSSA (fromMe) tem ✓✓ — ack de mensagem do cliente não existe.
  if (!msg || !msg.fromMe) return;
  const atual = ORDEM_STATUS_ENVIO[msg.status] ?? -1;
  if (ORDEM_STATUS_ENVIO[novoStatus] <= atual) return;
  await prisma.message.update({ where: { id: msg.id }, data: { status: novoStatus } }).catch(() => {});
}

// Deixa o texto tolerante a pequenas variações de digitação antes de comparar
// com a regra de auto-tag (que é um "contains" exato) — cliente digitando
// "mais ?" (espaço antes da pontuação) contra a regra "mais?" já quebrava o
// match inteiro, mesmo a frase batendo perfeitamente pra qualquer humano
// lendo as duas. Normaliza os DOIS lados (mensagem recebida e regra) do
// mesmo jeito: minúsculas, espaços múltiplos viram um só, e espaço logo
// antes de pontuação (? ! . , ; :) é removido.
function normalizarParaAutoTag(texto) {
  return (texto || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\s+([?!.,;:])/g, "$1")
    .trim();
}

// Serializa a busca+criação de contato por telefone: se duas mensagens do
// mesmo número chegam quase juntas, as duas requisições rodavam o "findFirst"
// em paralelo e criavam um lead duplicado. Isso enfileira as requisições do
// MESMO telefone (não trava as de números diferentes).
const contactLocks = new Map();
function withPhoneLock(tail, fn) {
  const prev = contactLocks.get(tail) || Promise.resolve();
  const result = prev.then(fn, fn);
  const cleanup = result.then(() => {}, () => {});
  contactLocks.set(tail, cleanup);
  cleanup.finally(() => {
    if (contactLocks.get(tail) === cleanup) contactLocks.delete(tail);
  });
  return result;
}

// `downloadMedia` (opcional): async () => { base64, mimetype, fileName } | null
export async function processIncomingMessage({
  instance,
  fromMe,
  isGroup,
  number,
  numeroEhLid, // true quando `number` veio só de um @lid (WhatsApp não revelou o telefone real) — ver telefoneDeJid/apenasLid em lib/evolution.js
  pushName,
  text,
  media, // { kind, mimetype, caption, fileName } | null
  location, // { url, label } | null
  contacts, // [{ nome, telefone }] | undefined — contato(s) do WhatsApp enviados (item 73)
  downloadMedia,
  waMessageId, // id da mensagem no provedor, se disponível
  backfill = null, // { timestamp } — recuperação de mensagens perdidas: grava com a data original e NÃO dispara IA/automações
}) {
  if (isGroup) return; // ignora grupos
  if (!number) return;
  if (!text && !media && !location && !contacts?.length) return; // nada que saibamos exibir

  // O `number` às vezes vem sendo o número da PRÓPRIA empresa (ex.: alguém
  // manda mensagem pra si mesmo pelo WhatsApp Web, ou o provedor entrega um
  // evento de "self-chat" como se fosse conversa nova) — sem essa checagem
  // isso criava um lead de verdade com o telefone sendo o nosso próprio
  // WhatsApp, e a "conversa" ficava sendo o sistema falando sozinho consigo
  // mesmo (achado investigando um relato: lead com telefone idêntico ao
  // número "Vendas Capcred", cliente de verdade tinha outro número).
  if (!fromMe) {
    const tailNumero = number.slice(-8);
    const ehNossoProprioNumero = await prisma.whatsappNumber.findFirst({
      where: { number: { endsWith: tailNumero } },
      select: { id: true },
    });
    if (ehNossoProprioNumero) return;
  }

  // Tag de rastreio injetada pelo redirecionamento /l/[slug] (link de UTM) na
  // mensagem pré-preenchida do WhatsApp — some do texto visível, só fica
  // guardada como atribuição (campanhaId) na criação do lead.
  let campanhaSlug = null;
  if (text) {
    const m = text.match(/\[ref:([a-z0-9-]+)\]/i);
    if (m) {
      campanhaSlug = m[1];
      text = text.replace(m[0], "").trim();
    }
  }

  const tail = number.slice(-8);
  const lockResult = await withPhoneLock(tail, async () => {
    // Evolution/WAHA reentregam o mesmo webhook em retry de rede (timeout,
    // instabilidade) — sem essa checagem a mensagem era processada de novo e
    // a IA respondia duplicado (às vezes até 3x) pro cliente. Precisa rodar
    // AQUI DENTRO do lock por telefone: fora dele, duas entregas do mesmo
    // webhook quase simultâneas passavam as duas pelo "findUnique" antes de
    // qualquer uma ter gravado a mensagem — a checagem em si não tinha
    // proteção nenhuma contra a corrida que ela deveria evitar.
    if (waMessageId) {
      const jaExiste = await prisma.message.findUnique({ where: { waMessageId } });
      if (jaExiste) return { stop: true };
    }

    // Prefere sempre um cadastro ATIVO. Antes a busca não olhava `excluidoEm`,
    // então a mensagem era grudada num lead excluído: ela não aparecia no Chat
    // nem no funil (as duas telas filtram excluídos) e em 24h a purga apagava
    // o lead junto com tudo que o cliente tinha escrito. Ninguém via.
    let contact = await prisma.contact.findFirst({ where: { phone: { endsWith: tail }, excluidoEm: null } });
    // Outro número do mesmo cliente (cadastro juntado): cai no cadastro que tem o histórico, em vez de abrir lead vazio.
    if (!contact) {
      contact = await prisma.contact.findFirst({ where: { telefonesCliente: { contains: tail }, excluidoEm: null } });
      // Cliente escreveu pelo OUTRO número dele: esse vira o principal (o antigo fica guardado em telefonesCliente), senão a resposta
      // do CRM ia para o número antigo — outra conversa no celular (Francisca, 15/12: escreveu pelo da pastelaria e a resposta sumia).
      if (contact && !fromMe && !numeroEhLid && contact.phone && !contact.phone.endsWith(tail)) {
        const outros = String(contact.telefonesCliente || "").split(",").map((t) => t.replace(/\D/g, "")).filter((t) => t && !t.endsWith(tail));
        const novos = [...new Set([contact.phone.replace(/\D/g, ""), ...outros])].join(",");
        contact = await prisma.contact.update({ where: { id: contact.id }, data: { phone: number, telefonesCliente: novos } });
        prisma.auditLog.create({ data: { usuario: "sistema", acao: "trocar_numero_principal", entidade: "Contact", entidadeId: contact.id, detalhe: `Cliente escreveu pelo número ${number}: virou o principal (antigo guardado em outros números)` } }).catch(() => {});
      }
    }
    if (!contact) {
      const excluido = await prisma.contact.findFirst({
        where: { phone: { endsWith: tail }, excluidoEm: { not: null } },
        orderBy: { excluidoEm: "desc" },
      });
      // Cliente voltou a escrever dentro da janela de desfazer: restaura em vez
      // de criar um cadastro novo (perderia o histórico) ou de engolir a
      // mensagem. Fica registrado na auditoria pra ninguém achar que "voltou
      // sozinho".
      if (excluido) {
        contact = await prisma.contact.update({ where: { id: excluido.id }, data: { excluidoEm: null } });
        prisma.auditLog
          .create({
            data: {
              acao: "restaurar_contato",
              entidade: "Contact",
              entidadeId: contact.id,
              detalhe: `${contact.name || number} voltou a mandar mensagem e foi restaurado automaticamente`,
            },
          })
          .catch(() => {});
      }
    }

    // Mensagem enviada por nós direto pelo celular (fora do CRM): só registra se o
    // contato já existir — não cria lead novo nem aplica auto-tag por isso.
    if (fromMe && !contact) return { stop: true };

    let leadNovo = false;
    if (!contact) {
      const first = await prisma.stage.findFirst({ orderBy: { order: "asc" } });
      if (!first) return { stop: true };
      let campanhaId = null;
      if (campanhaSlug) {
        const campanha = await prisma.linkCampanha.findUnique({ where: { slug: campanhaSlug } });
        if (campanha) campanhaId = campanha.id;
      }
      let campanha = null;
      if (campanhaId) campanha = await prisma.linkCampanha.findUnique({ where: { id: campanhaId } });
      const iniciaGuiado = campanha?.modoColeta === "perguntar";

      // estado começa vazio de propósito (não usa o DDD aqui) — é o que o
      // cliente disse de verdade na conversa (detectarEstadoConversa) que
      // deve preencher, e só roda enquanto o campo estiver vazio. Preencher
      // já na criação com o DDD travava essa detecção pra sempre (DDD nem
      // sempre bate com onde a pessoa mora — quem mudou de cidade mantendo o
      // número antigo nunca tinha o estado corrigido, e por causa disso o
      // cobrador errado era enviado). O DDD ainda é usado como fallback na
      // hora de decidir o cobrador, só não fica gravado permanentemente aqui.
      contact = await prisma.contact.create({
        data: {
          name: pushName || number, phone: number, stageId: first.id, campanhaId,
          formularioEmAndamento: iniciaGuiado,
          // @lid: o "número" gravado é só um identificador interno do
          // WhatsApp, não um telefone discável — nenhum envio (IA, formulário
          // guiado, template) nunca vai funcionar pra esse lead. Sem pausar,
          // a conversa fica com o cliente esperando resposta que nunca vem
          // (achado investigando conversas "travadas": 4 casos assim só nos
          // últimos 20 dias, todos após queda/reconexão do WhatsApp) e
          // ninguém percebe o motivo real. iaPausada evita ficar tentando à
          // toa; a nota explica o motivo pra quem for olhar o card depois.
          ...(numeroEhLid
            ? {
                iaPausada: true,
                notes: "⚠️ Número recebido como @lid (WhatsApp não revelou o telefone real) — este \"telefone\" não é discável, nenhum envio automático vai funcionar. Só é possível responder se o cliente escrever nesse mesmo número de novo e o WhatsApp mandar o JID verdadeiro dessa vez, ou por outro canal.",
              }
            : {}),
        },
      });

      if (iniciaGuiado) {
        await enviarPerguntaGuiada(contact, campanha, instance).catch(() => {});
        return { contact, guiadoIniciadoAgora: true };
      }
      leadNovo = true;

      // Gênero pelo nome (IA, uma vez só) — não bloqueia a criação do lead.
      if (pushName) {
        getIaConfig()
          .then((cfg) => (cfg?.iaGlobalPausada ? null : detectarGeneroPorNome(pushName, cfg?.deepinfraApiKey)))
          .then((genero) => {
            if (genero) return prisma.contact.update({ where: { id: contact.id }, data: { genero } });
          })
          .catch(() => {});
      }

      // Auto-tag: se a 1ª mensagem conter um texto configurado, atribui a tag.
      // Normaliza espaços (múltiplos -> 1, e removidos antes de pontuação)
      // antes de comparar — sem isso, um cliente digitando "mais ?" com um
      // espaço a mais que a regra "mais?" já quebrava o "contains" e a tag
      // nunca era atribuída, mesmo com a frase claramente batendo.
      const msgText = normalizarParaAutoTag(text || "");
      if (msgText) {
        const rules = await prisma.autoTagRule.findMany({ include: { tag: true } });
        const matched = rules.filter((r) => msgText.includes(normalizarParaAutoTag(r.match)));
        if (matched.length) {
          await prisma.contact.update({
            where: { id: contact.id },
            data: { tags: { connect: matched.map((r) => ({ id: r.tagId })) } },
          });
        }
      }
    }
    return { contact, leadNovo };
  });
  if (lockResult.stop) return;
  let { contact, guiadoIniciadoAgora, leadNovo } = lockResult;

  // Monta a mensagem (texto ou mídia)
  const msg = fromMe
    ? { contactId: contact.id, fromMe: true, enviadoPor: "Celular", status: "enviado", instance, waMessageId: waMessageId || null }
    : { contactId: contact.id, fromMe: false, status: "recebido", instance, waMessageId: waMessageId || null };
  let incomingAudio = null;
  if (media) {
    // Uma segunda tentativa antes de desistir: o download falhava por timeout
    // passageiro do provedor e a mídia era descartada pra sempre (virava só um
    // texto "não foi possível baixar"), sem forma de recuperar depois.
    let file = downloadMedia ? await downloadMedia().catch(() => null) : null;
    if (downloadMedia && !file?.base64) {
      await new Promise((r) => setTimeout(r, 1500));
      file = await downloadMedia().catch(() => null);
    }
    if (file?.base64) {
      const mime = file.mimetype || media.mimetype;
      const fileName = file.fileName || media.fileName || null;
      // saveMediaBase64 recusa extensão perigosa ou arquivo grande demais —
      // isso não pode derrubar a mensagem inteira (nem travar o processamento
      // do resto do webhook), só vira texto explicando o que houve.
      const mediaUrl = await saveMediaBase64(file.base64, mime, fileName).catch((err) => {
        console.error("[webhookCommon] mídia recusada:", err.message);
        return null;
      });
      if (mediaUrl) {
        msg.kind = media.kind;
        msg.body = media.caption || "";
        msg.mediaUrl = mediaUrl;
        msg.mimeType = mime;
        msg.fileName = fileName;
        if (media.kind === "audio") incomingAudio = { base64: file.base64, mimetype: mime };
      } else {
        msg.kind = "text";
        msg.body = media.caption || `[${media.kind} recebido — arquivo recusado (tipo ou tamanho não permitido)]`;
      }
    } else {
      msg.kind = "text";
      msg.body = media.caption || `[${media.kind} recebido — não foi possível baixar o arquivo]`;
    }
  } else if (location) {
    msg.kind = "location";
    msg.body = location.label ? `${location.label}\n${location.url}` : location.url;
  } else if (contacts?.length) {
    msg.kind = "text";
    msg.body = contacts.map((c) => `📇 Contato enviado: ${c.nome} — ${c.telefone}`).join("\n");
  } else {
    msg.kind = "text";
    msg.body = text;
  }

  // Eco do que NÓS mandamos pelo sistema: o WAHA ("message.any") devolve a própria mensagem enviada como se fosse
  // enviada do celular — sem esta checagem ela era gravada de novo como "Celular" (aparecia duplicada no chat).
  if (fromMe && msg.body) {
    const eco = await prisma.message.count({
      where: { contactId: msg.contactId, fromMe: true, body: msg.body, createdAt: { gte: new Date(Date.now() - 180000) } },
    });
    if (eco) return { stop: true };
  }

  if (backfill?.timestamp) {
    const quando = new Date(Number(backfill.timestamp) * 1000);
    // Não duplica o que já está gravado (mesmo contato, mesmo texto, mesma hora ±10s).
    const ja = await prisma.message.count({
      where: {
        contactId: msg.contactId,
        fromMe: msg.fromMe,
        body: msg.body,
        createdAt: { gte: new Date(quando.getTime() - 10000), lte: new Date(quando.getTime() + 10000) },
      },
    });
    if (ja) return;
    msg.createdAt = quando;
    await prisma.message.create({ data: msg }).catch((err) => { if (err?.code !== "P2002") throw err; });
    return; // recuperação: só grava no histórico
  }

  // Entrega duplicada do mesmo webhook (chegou 2x ao mesmo tempo): a 2ª bate na chave única do waMessageId e é ignorada, sem erro.
  const saved = await prisma.message.create({ data: msg }).catch((err) => { if (err?.code === "P2002") return null; throw err; });
  if (!saved) return { stop: true };

  // Conversa fechada no chat volta pra lista assim que o cliente escreve de novo (ou quando uma pessoa responde pelo celular).
  // Exceção: acabou de dar baixa (últimos 10 min) e o cliente só mandou um recado curto ("6/10", "ok", "obrigado"): continua fechada.
  let manterFechada = false;
  if (contact.chatArquivado === true && !msg.fromMe && (!msg.body || String(msg.body).length <= 20) && (msg.kind || "text") === "text") {
    const baixaRecente = await prisma.lancamento.count({ where: { contactId: contact.id, type: "entrada", parcelaId: { not: null }, createdAt: { gte: new Date(Date.now() - 10 * 60e3) } } }).catch(() => 0);
    manterFechada = baixaRecente > 0;
  }
  if (contact.chatArquivado !== false && !manterFechada) await prisma.contact.updateMany({ where: { id: contact.id, chatArquivado: true }, data: { chatArquivado: false, chatVoltaEm: null } }).catch(() => {});

  // Lead que a IA tinha dado como perdido (não respondeu, sem documento, cancelou...) e volta pelo anúncio/formulário de novo: é um lead
  // novo de verdade e a IA não respondia (Viviane Corrêa mandou o formulário e ficou 5h sem resposta). Reabre em "Novo" e segue o fluxo.
  // Perda por suspeita de fraude, CLT etc. é decisão de pessoa/perfil e não reabre sozinha.
  if (!fromMe && !leadNovo && msg.kind === "text" && contact.stageId) {
    const MOTIVOS_REABRE = ["Não respondeu", "Sem documento", "cancelou", "Sem CNPJ", "Sem ponto fixo", "Não diário"];
    const ehFormulario = /preenchi\s+(o\s+|a\s+|seu\s+|teu\s+|meu\s+)?(seu\s+|teu\s+)?formul[aá]rio/i.test(String(text || ""));
    const { pareceLeadDeAnuncio } = await import("@/lib/leadAnuncio");
    const perdidoHa = contact.perdidoEm ? Date.now() - new Date(contact.perdidoEm).getTime() : Infinity;
    const etapaAtual = await prisma.stage.findUnique({ where: { id: contact.stageId }, select: { name: true } }).catch(() => null);
    // Mensagem chegando no número de COBRANÇA, ou de quem já está sendo cobrado à mão por ele, não é lead de anúncio: é cliente (às vezes
    // escrevendo de outro número). Um "Oii" da Eliane no Cobrança SP reabriu o card em Novo e a IA mandou o boas-vindas (Renato, 19/12/2026).
    const pelaCobranca = /cobran/i.test(String(instance || "")) || (await prisma.message.count({ where: { contactId: contact.id, fromMe: true, instance: { contains: "cobranca" }, enviadoPor: { notIn: ["IA", "Automático", "Agendada"] } } }).catch(() => 0)) > 0;
    if (!pelaCobranca && etapaAtual?.name === "Venda perdida" && MOTIVOS_REABRE.includes(contact.motivoPerda || "") && (ehFormulario || (pareceLeadDeAnuncio(text) && perdidoHa > 48 * 3600e3))) {
      const primeira = await prisma.stage.findFirst({ orderBy: { order: "asc" } });
      if (primeira) {
        const atual = await prisma.contact.update({ where: { id: contact.id }, data: { stageId: primeira.id, motivoPerda: null, perdidoEm: null, iaPausada: false, tipoCliente: null, docPedido: null, iaProcessouAte: null, entrouEtapaEm: new Date() } });
        await prisma.etapaLog.create({ data: { contactId: contact.id, deEtapa: "Venda perdida", paraEtapa: primeira.name, usuario: "IA", motivo: "Cliente voltou pelo anúncio/formulário" } }).catch(() => {});
        Object.assign(contact, atual);
        leadNovo = true;
      }
    }
  }

  // Lead NOVO escrevendo pela 1ª vez: manda a mensagem pronta de boas-vindas
  // (regra fixa, sem IA — configurável em Configurações → IA). Não manda pra
  // lead @lid (iaPausada) nem fora do número configurado.
  if (leadNovo && !fromMe && !contact.iaPausada) {
    const cfgMi = await prisma.config.findUnique({
      where: { id: "singleton" },
      select: { mensagemInicialAtiva: true, mensagemInicialTitulo: true, mensagemInicialInstancia: true },
    }).catch(() => null);
    const { pareceLeadDeAnuncio } = await import("@/lib/leadAnuncio");
    // No número de cobrança só manda o boas-vindas se o número configurado for ele mesmo (quem escreve ali costuma ser cliente).
    if (cfgMi?.mensagemInicialAtiva && (!cfgMi.mensagemInicialInstancia || cfgMi.mensagemInicialInstancia === instance || (pareceLeadDeAnuncio(text) && !/cobran/i.test(String(instance || ""))))) {
      const { sendTemplateByTitle } = await import("@/lib/ia");
      await sendTemplateByTitle(cfgMi.mensagemInicialTitulo, contact, await instanciaDaIa(instance)).catch((err) => {
        console.error("[mensagem inicial] falhou:", err?.message || err);
      });
    }
  }

  // Item 73: contato do WhatsApp que o cliente mandou (parente, vizinho...)
  // vira referência automaticamente — sem isso ficava só no texto da
  // conversa, e o cobrador tinha que copiar nome/telefone na mão de lá.
  if (!fromMe && contacts?.length) {
    const existentes = await prisma.contatoReferencia.findMany({ where: { contactId: contact.id }, select: { telefone: true } });
    const jaTem = new Set(existentes.map((r) => r.telefone));
    const propriaTail = (contact.phone || "").slice(-8);
    for (const c of contacts) {
      const ehProprio = c.telefone.slice(-8) === propriaTail;
      if (jaTem.has(c.telefone)) continue;
      if (ehProprio && contact.tipoCliente !== "comerciante") {
        // Contato que é o próprio número do cliente: não conta — avisa (1x a cada 3 h) que precisa ser de outra pessoa.
        const aviso = `O contato "${String(c.nome || "").slice(0, 40)}" que você enviou é o seu próprio número. Preciso de um contato de outra pessoa (nome e telefone).`;
        const ja = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: aviso, createdAt: { gte: new Date(Date.now() - 3 * 3600e3) } } });
        if (!ja && !contact.iaPausada) {
          const { sendWhatsappText } = await import("@/lib/evolution");
          const r = await sendWhatsappText(contact.phone, aviso, await instanciaDaIa(instance)).catch(() => ({ ok: false }));
          await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: aviso, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } }).catch(() => {});
        }
        continue;
      }
      await prisma.contatoReferencia.create({ data: { contactId: contact.id, nome: c.nome, telefone: c.telefone } }).catch(() => {});
      jaTem.add(c.telefone);
    }
    // Contatos de referência suficientes → marca no checklist de documentação.
    const { atualizarMarcaReferencias } = await import("@/lib/fluxoDoc");
    await atualizarMarcaReferencias(contact.id).catch(() => {});
  }

  // Já mandamos a 1ª pergunta do formulário guiado na criação do lead, acima
  // — essa mensagem que acabou de chegar é a saudação inicial dele, não uma
  // resposta a nada ainda. Não passa pela automação normal nesse turno.
  if (guiadoIniciadoAgora) return;

  // Preenchimento guiado em andamento: essa mensagem é a resposta da pergunta
  // atual. Consome aqui e não deixa cair na automação normal/IA.
  if (!fromMe && msg.kind === "text" && contact.formularioEmAndamento) {
    const consumida = await processarRespostaGuiada(contact, text, instance).catch(() => false);
    if (consumida) return;
  }

  // Cliente mandou o primeiro documento/foto de verdade nesta conversa: move
  // automaticamente pra "Documentação". Só avança (nunca move pra trás).
  if (!fromMe && (msg.kind === "image" || msg.kind === "document")) {
    const [currentStage, documentacao] = await Promise.all([
      prisma.stage.findUnique({ where: { id: contact.stageId } }),
      prisma.stage.findFirst({ where: { name: "Documentação" } }),
    ]);
    // Cliente que está falando com uma pessoa (cobrador pagando parcela, 2+ mensagens humanas em 24h) não entra no funil só por mandar foto.
    const humanasRecentes = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, enviadoPor: { notIn: ["IA", "Automático", "Agendada"] }, createdAt: { gte: new Date(Date.now() - 24 * 3600e3) } } });
    if (documentacao && currentStage && currentStage.order < documentacao.order && humanasRecentes < 2) {
      await moveContactStage(contact.id, "Documentação", instance).catch(() => {});
    }
  }

  // Fluxo da IA (lib/fluxoIa.js): regras fixas sobre o que o cliente escreveu.
  // Só reage a mensagens recebidas do cliente; erro é logado, nunca derruba o webhook.
  // Lead perdido há pouco por "Sem CNPJ" que explica que é MEI: MEI tem CNPJ → volta para Documentação e pede o número.
  if (!fromMe && contact.iaPausada && contact.motivoPerda === "Sem CNPJ" && contact.perdidoEm && Date.now() - new Date(contact.perdidoEm).getTime() < 12 * 3600e3 && msg.kind === "text" && /(\bmei\b|microempreendedor|tenho\s+cnpj|abri\s+(o\s+)?cnpj)/i.test(text || "") && !/(?:n[aã]o\s+(?:tenho|possuo|tem|abri|sou)|ainda\s+n[aã]o|sem\s+(?:o\s+)?(?:cnpj|mei)|abrir|abertura|solicit|pretendo|quero\s+abrir)/i.test(text || "")) {
    const doc = await prisma.stage.findFirst({ where: { name: "Documentação" } });
    if (doc) {
      const deVP = contact.stageId;
      await prisma.contact.update({ where: { id: contact.id }, data: { stageId: doc.id, motivoPerda: null, perdidoEm: null, iaPausada: false, docPedido: "cnpj", entrouEtapaEm: new Date() } });
      await prisma.etapaLog.create({ data: { contactId: contact.id, deEtapa: "Venda perdida", paraEtapa: "Documentação", usuario: "IA", motivo: null } }).catch(() => {});
      const resp = "Entendi! O MEI tem CNPJ sim 😊 Pode me enviar o número do CNPJ?";
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, resp, await instanciaDaIa(instance)).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } }).catch(() => {});
      return;
    }
  }

  // Lead perdido há pouco por "Sem CNPJ"/"Sem ponto fixo" que logo depois diz que trabalha com aplicativo ("vamos fazer como aplicativo"):
  // volta para "Em conversa" sem tipo e a IA segue o fluxo de motorista com essa mensagem.
  if (!fromMe && contact.iaPausada && (contact.motivoPerda === "Sem CNPJ" || contact.motivoPerda === "Sem ponto fixo") && contact.perdidoEm && Date.now() - new Date(contact.perdidoEm).getTime() < 12 * 3600e3 && msg.kind === "text" && /(aplicativo|\bapp\b|uber|\b99\b|indriver|motorista|motoboy)/i.test(text || "") && !/n[aã]o\s+(sou|trabalho|fa[cç]o)/i.test(text || "")) {
    const conversa = await prisma.stage.findFirst({ where: { name: "Em conversa" } });
    if (conversa) {
      const antes = await prisma.stage.findUnique({ where: { id: contact.stageId }, select: { name: true } }).catch(() => null);
      const atual = await prisma.contact.update({ where: { id: contact.id }, data: { stageId: conversa.id, motivoPerda: null, perdidoEm: null, iaPausada: false, tipoCliente: null, docPedido: null, entrouEtapaEm: new Date() } });
      await prisma.etapaLog.create({ data: { contactId: contact.id, deEtapa: antes?.name || "Venda perdida", paraEtapa: "Em conversa", usuario: "IA", motivo: null } }).catch(() => {});
      Object.assign(contact, atual);
    }
  }

  // Perdido pela IA por SILÊNCIO ("Sem documento" / "Não respondeu") e o cliente voltou a escrever em até 7 dias com algo de verdade
  // ("Como funciona?", "bom dia"...): quem volta a falar quer seguir. Reabre na etapa de onde saiu, religa a IA e mantém o que já foi
  // coletado (tipo, documento pedido). Antes ficava em Venda perdida só com uma tarefa, sem resposta (cliente "Como q fuciona?" ignorado).
  if (!fromMe && contact.iaPausada && contact.perdidoEm && Date.now() - new Date(contact.perdidoEm).getTime() < 7 * 24 * 3600e3
    && ["Sem documento", "Não respondeu"].includes(contact.motivoPerda || "")
    && msg.kind === "text" && String(text || "").trim()
    && !/^(ok|okay|blz|beleza|certo|obrigad[oa]|muito obrigad[oa]|obg|valeu|kk+|k+|n[aã]o|n[aã]o quero|n[aã]o tenho interesse|[\s.!,👍🙏❤️🤝]+)+$/iu.test(String(text || "").trim())) {
    const perda = await prisma.etapaLog.findFirst({ where: { contactId: contact.id, paraEtapa: "Venda perdida" }, orderBy: { createdAt: "desc" }, select: { usuario: true, deEtapa: true } }).catch(() => null);
    if (perda && (!perda.usuario || perda.usuario === "IA")) {
      const destino = (perda.deEtapa && (await prisma.stage.findFirst({ where: { name: perda.deEtapa } }))) || (await prisma.stage.findFirst({ where: { name: "Em conversa" } }));
      if (destino) {
        const atual = await prisma.contact.update({ where: { id: contact.id }, data: { stageId: destino.id, motivoPerda: null, perdidoEm: null, iaPausada: false, iaProcessouAte: null, entrouEtapaEm: new Date() } });
        await prisma.etapaLog.create({ data: { contactId: contact.id, deEtapa: "Venda perdida", paraEtapa: destino.name, usuario: "IA", motivo: "Cliente voltou a escrever" } }).catch(() => {});
        Object.assign(contact, atual);
      }
    }
  }

  // Lead que a IA mandou para Venda perdida nas últimas 48h e voltou a escrever (algo além de "ok/obrigado"): a IA não responde mais,
  // então avisa a equipe com uma tarefa (antes o cliente ficava sem resposta: "??", "não vai dar continuidade?", "fala com atendente").
  if (!fromMe && contact.iaPausada && contact.perdidoEm && Date.now() - new Date(contact.perdidoEm).getTime() < 48 * 3600e3
    && ["Sem documento", "Não respondeu", "cancelou", "Sem CNPJ", "Sem ponto fixo", "Não diário"].includes(contact.motivoPerda || "")
    && !(msg.kind === "text" && /^(ok|okay|blz|beleza|certo|obrigad[oa]|muito obrigad[oa]|obg|valeu|kk+|k+|[\s.!,👍🙏❤️🤝]+)+$/iu.test(String(text || "").trim()))) {
    const perda = await prisma.etapaLog.findFirst({ where: { contactId: contact.id, paraEtapa: "Venda perdida" }, orderBy: { createdAt: "desc" }, select: { usuario: true } }).catch(() => null);
    const titulo = "Cliente respondeu depois da perda automática — verificar";
    if (perda && (!perda.usuario || perda.usuario === "IA") && !(await prisma.task.count({ where: { contactId: contact.id, title: titulo, done: false } }))) {
      await prisma.task.create({ data: { contactId: contact.id, title: titulo, notes: "Perdido automaticamente (" + contact.motivoPerda + "). Última mensagem do cliente: " + String(text || "[" + msg.kind + "]").slice(0, 200), dueDate: new Date(), responsavel: await responsavelTarefasAuto(contact.responsavel) } }).catch(() => {});
    }
  }

  // Lead em "Recebimento" mandando imagem/PDF: a IA lê o comprovante de pagamento e dá a baixa pelo valor (lib/baixaPorComprovante.js).
  if (!fromMe && !isGroup && (msg.kind === "image" || msg.kind === "document")) {
    const { tratarComprovantePagamento } = await import("@/lib/baixaPorComprovante");
    const tratou = await tratarComprovantePagamento({ contact, saved, instance }).catch((err) => { console.error("[baixaPorComprovante]", err?.message || err); return false; });
    if (tratou) return;
  }

  // Lead em "Vídeo chamada" chamando o número de cobrança SP: pergunta o melhor horário e ajusta a tarefa da vídeo chamada.
  if (!fromMe && !isGroup) {
    const { tratarVideoChamadaCobranca } = await import("@/lib/videoChamadaHorario");
    const tratou = await tratarVideoChamadaCobranca({ contact, saved, instance, text }).catch((err) => { console.error("[videoChamadaHorario]", err?.message || err); return false; });
    if (tratou) return;
  }

  if (!fromMe && !contact.iaPausada) {
    await fluxoIa({ contact, saved, instance, incomingAudio, leadNovo }).catch((err) => {
      console.error(`[fluxoIa] falhou pra ${contact.name} (${contact.id}):`, err?.message || err);
    });
  }
}
