import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";
import { valorParcelaAtual, horaLimiteEfetiva } from "@/lib/finance";
import { aplicarBaixaParcial } from "@/lib/baixaParcial";
import { criarTarefaConferirPagamento } from "@/lib/tarefaConferirPagamento";
import { chamarVisao, serial } from "@/lib/fluxoDoc";
import { dataBR, motivoDataInvalida } from "@/lib/comprovanteData";

// Lead em "Recebimento" que manda imagem/PDF: a IA lê o comprovante (Pix/transferência) e dá a baixa pelo valor,
// do mesmo jeito da baixa manual em valor único (começa na 1ª parcela em aberto do ciclo e o que sobra vai
// para as seguintes). Só dá baixa sozinha quando TUDO confere (recebedor = o Pix cadastrado, pagamento concluído,
// data de hoje, valor dentro do que está em aberto, comprovante ainda não usado). Qualquer dúvida vira uma
// tarefa para a equipe conferir — nunca dá baixa na dúvida.
const ORIGEM = "Comprovante lido pela IA";
const TITULO_TAREFA = "Comprovante de pagamento recebido — conferir e dar baixa";

const PROMPT =
  "Esta imagem é um comprovante de pagamento ou transferência bancária (Pix, TED, DOC, boleto)? " +
  "Responda APENAS um JSON, sem texto fora dele, neste formato: " +
  '{"comprovante": true|false, "concluido": true|false, "valor": numero ou null, "data": "AAAA-MM-DD" ou null, "hora": "HH:MM" ou null, ' +
  '"pagador": texto ou null, "recebedor": texto ou null, "documento_ou_chave_recebedor": texto ou null, "id_transacao": texto ou null}. ' +
  '"comprovante" é true só se for um comprovante de pagamento/transferência (não vale foto de pessoa, documento, print de conversa, extrato de recebimentos). ' +
  '"concluido" é true se mostra pagamento realizado/efetivado (false se agendado, pendente, falhou). "valor" é o valor pago, em reais, como número (ex.: 54.5). ' +
  '"recebedor" é o nome de QUEM RECEBEU. "id_transacao" é o ID/código de autenticação/E2E da transação.';

const norm = (v) => String(v || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const soDig = (v) => String(v || "").replace(/\D/g, "");
const brl = (n) => Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function lerJson(txt) {
  const m = String(txt || "").match(/\{[\s\S]*\}/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}

function numero(v) {
  if (typeof v === "number") return v;
  const s = String(v || "").replace(/[^\d.,]/g, "");
  if (!s) return null;
  const n = s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
  return Number.isFinite(n) ? n : null;
}

async function criarTarefaConferir(contact, motivo, notasExtras) {
  const ja = await prisma.task.count({ where: { contactId: contact.id, title: TITULO_TAREFA, done: false } });
  if (ja) return;
  await prisma.task.create({
    data: { contactId: contact.id, title: TITULO_TAREFA, notes: [motivo, notasExtras].filter(Boolean).join("\n"), dueDate: new Date(), responsavel: "gestor" }, // sempre o gestor (pedido do Renato), não o dono do lead
  }).catch(() => {});
}

async function enviarTexto(contact, instance, corpo) {
  try {
    const { sendWhatsappText, semEmoji } = await import("@/lib/evolution");
    const body = semEmoji(corpo);
    const env = await sendWhatsappText(contact.phone, body, instance).catch(() => ({ ok: false }));
    await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body, kind: "text", fromMe: true, status: env.simulated ? "simulado" : env.ok ? "enviado" : "erro", instance } });
  } catch {}
}

async function arquivarChat(contact) {
  await prisma.contact.update({ where: { id: contact.id }, data: { chatArquivado: true, chatVoltaEm: null } }).catch(() => {});
}

// Devolve true quando tratou o comprovante (deu a baixa); false para seguir o fluxo normal.
export function tratarComprovantePagamento({ contact, saved, instance }) {
  return serial(contact.id, () => tratar({ contact, saved, instance }));
}

async function tratar({ contact, saved, instance }) {
  const mime = String(saved.mimeType || "");
  const ehImagem = saved.kind === "image" || (saved.kind === "document" && mime.startsWith("image/"));
  const ehPdf = saved.kind === "document" && mime === "application/pdf";
  if (!(ehImagem || ehPdf) || !saved.mediaUrl || !contact?.stageId) return false;
  const etapa = await prisma.stage.findUnique({ where: { id: contact.stageId }, select: { name: true } });
  if (etapa?.name !== "Recebimento") return false;

  const cfg = await prisma.config.findUnique({ where: { id: "singleton" } });
  if (!cfg?.deepinfraApiKey) return false;
  const parcelas = await prisma.parcela.findMany({ where: { contactId: contact.id, paid: false, renegociada: false }, orderBy: [{ ciclo: "asc" }, { number: "asc" }] });
  if (!parcelas.length) return false;

  const { readMediaAsBase64 } = await import("@/lib/mediaStorage");
  let base64 = await readMediaAsBase64(saved.mediaUrl).catch(() => null);
  if (!base64) return false;
  const sha = createHash("sha1").update(Buffer.from(base64, "base64")).digest("hex").slice(0, 12);
  let mimetype = mime || "image/jpeg";
  if (ehPdf) {
    if (Buffer.from(base64, "base64").subarray(0, 200000).toString("latin1").includes("/Encrypt")) return false;
    const { pdfPrimeiraPaginaComoImagem } = await import("@/lib/pdfPreview");
    const conv = await pdfPrimeiraPaginaComoImagem(base64).catch(() => null);
    if (!conv) return false;
    base64 = conv.base64;
    mimetype = conv.mimetype;
  }

  const data = await chamarVisao(cfg.deepinfraApiKey, {
    model: "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8",
    temperature: 0,
    max_tokens: 400,
    messages: [{ role: "user", content: [{ type: "text", text: PROMPT }, { type: "image_url", image_url: { url: "data:" + mimetype + ";base64," + base64 } }] }],
  });
  const lido = lerJson(data?.choices?.[0]?.message?.content);
  if (!lido || lido.comprovante !== true) return false; // não é comprovante: segue o fluxo normal

  // O ID do Pix (E2E: "E" + ISPB de 8 dígitos + AAAAMMDDHHMM em UTC + ...) traz a data/hora do pagamento. A leitura da imagem às vezes
  // erra o mês (Joice 09/12: leu "09/09" e o comprovante de hoje virou "antigo") — mas também erra os DÍGITOS do ID com frequência
  // (10/12: Jéssica, Naiara, Reis Ka, Emerson... IDs com dígitos inventados davam 01/12 ou 04/12 e derrubaram comprovantes de hoje).
  // Por isso o ID só SALVA: se a data impressa não vale e a do ID (data/hora possíveis) é de hoje, usa a do ID. Nunca recusa por ele.
  const e2e = String(lido.id_transacao || "").replace(/\s+/g, "").toUpperCase().match(/^E\d{8}(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})/);
  const e2eOk = e2e && +e2e[2] >= 1 && +e2e[2] <= 12 && +e2e[3] >= 1 && +e2e[3] <= 31 && +e2e[4] <= 23 && +e2e[5] <= 59;
  if (e2eOk && motivoDataInvalida(lido.data)) {
    const utc = new Date(Date.UTC(+e2e[1], +e2e[2] - 1, +e2e[3], +e2e[4], +e2e[5]));
    if (!Number.isNaN(utc.getTime()) && utc.getUTCDate() === +e2e[3] && utc.getTime() <= Date.now() + 3600e3 && !motivoDataInvalida(dataBR(utc))) {
      lido.data = dataBR(utc);
      lido.hora = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(utc);
    }
  }
  const valor = numero(lido.valor);
  const resumo = `Lido: ${valor != null ? brl(valor) : "valor não identificado"} · recebedor ${lido.recebedor || "?"} · ${lido.data || "sem data"} ${lido.hora || ""} · ID ${lido.id_transacao || "—"}`;

  // --- conferências: qualquer falha = tarefa para a equipe, sem baixa ---
  const falhas = [];
  if (lido.concluido !== true) falhas.push("o comprovante não mostra pagamento concluído");
  if (!(valor > 0)) falhas.push("não consegui ler o valor");

  // Recebedor tem que ser o Pix cadastrado em Configurações → Gestão (nome ou chave).
  const nomeCfg = norm(cfg.pixNomeRecebedor).split(" ").filter((t) => t.length > 2 && !["de", "da", "do", "das", "dos"].includes(t));
  const recebedor = norm(lido.recebedor);
  const bateNome = nomeCfg.length >= 2 && nomeCfg.slice(0, 2).every((t) => recebedor.includes(t));
  const chaveCfg = String(cfg.pixChave || "").trim().toLowerCase();
  const docLido = String(lido.documento_ou_chave_recebedor || "").trim().toLowerCase();
  const bateChave = !!chaveCfg && !!docLido && (docLido === chaveCfg || (soDig(chaveCfg).length >= 8 && soDig(docLido) === soDig(chaveCfg)));
  if (!bateNome && !bateChave) falhas.push("o recebedor do comprovante não confere com o Pix cadastrado");

  // Data de hoje ou de ontem (horário de Brasília): comprovante antigo não vale.
  const hoje = dataBR(new Date());
  // Comprovante sem data visível (ex.: tela "transferência concluída" do app): vale o dia em que chegou no chat.
  // Só vale o de HOJE: cliente reenvia comprovante de dias anteriores (já baixado ou não) e isso nunca pode virar baixa automática.
  const motivoData = motivoDataInvalida(lido.data);
  if (motivoData) falhas.push(motivoData);

  // Não usar o mesmo comprovante duas vezes.
  const refs = [`[comp:${sha}]`, lido.id_transacao ? `[tx:${String(lido.id_transacao).replace(/\s+/g, "").slice(0, 40)}]` : null].filter(Boolean);
  const usado = await prisma.lancamento.findFirst({ where: { OR: refs.map((r) => ({ description: { contains: r } })) }, select: { id: true } });
  if (usado) return true; // já foi dado baixa com este comprovante: não repete

  // Pagou pelo link da InfinitePay e mandou o comprovante também: a baixa já saiu pelo webhook — dar outra quitaria parcelas a mais.
  if (valor > 0) {
    const { linksPagosRecentes } = await import("@/lib/linkPagamentoServidor");
    const { comprovanteDeLinkPago } = await import("@/lib/linkPagamento");
    if (comprovanteDeLinkPago({ valorComprovante: valor, linksPagos: await linksPagosRecentes(contact.id) })) return true;
  }

  // Comprovante de um dia anterior com o mesmo valor de um pagamento que a equipe já lançou na mão: provavelmente é o mesmo pagamento
  // reenviado (cliente reenvia prints para provar o que pagou) — dar baixa de novo quitaria parcelas a mais (Genivaldo, 60 + 66 em dobro).
  if (valor > 0 && lido.data && lido.data !== hoje) {
    const jaManual = await prisma.lancamento.findFirst({
      where: {
        contactId: contact.id, type: "entrada", parcelaId: { not: null },
        createdAt: { gte: new Date(`${lido.data}T00:00:00-03:00`) },
        amount: { gte: valor - 0.01, lte: valor + 0.01 },
        AND: [{ NOT: { description: { contains: "[comp:" } } }, { NOT: { description: { contains: "[tx:" } } }],
      },
      select: { id: true },
    });
    if (jaManual) falhas.push(`já existe um pagamento de ${brl(valor)} lançado pela equipe desde ${lido.data.split("-").reverse().join("/")} — pode ser o mesmo pagamento reenviado`);
  }

  // Cliente que quitou sem os juros e agora manda a diferença: reajusta a baixa (não mexe nas próximas parcelas).
  const pend = await prisma.lancamento.findFirst({
    where: { contactId: contact.id, description: { contains: "[difjuros:" }, createdAt: { gte: new Date(Date.now() - 7 * 24 * 3600e3) } },
    orderBy: { createdAt: "desc" },
  });
  const difPend = pend ? Number((pend.description.match(/\[difjuros:([\d.]+)\]/) || [])[1]) : 0;
  if (!falhas.length && pend && difPend > 0 && valor >= difPend - 0.01 && valor <= difPend + 1) {
    const par = await prisma.parcela.findUnique({ where: { id: pend.parcelaId } });
    if (par) {
      const novo = Math.round(((par.amountPago ?? par.valorPago ?? par.amount) + valor) * 100) / 100;
      await prisma.parcela.update({ where: { id: par.id }, data: { valorPago: novo, amountPago: novo } });
      await prisma.contact.update({ where: { id: contact.id }, data: { ultimoPagamentoEm: new Date() } }).catch(() => {});
      await prisma.lancamento.create({ data: { type: "entrada", amount: valor, description: `Diferença de juros — parcela ${par.number}ª — ${contact.name || ""} — ${ORIGEM} ${refs.join(" ")}`.trim(), contactId: contact.id, parcelaId: par.id, bancoId: cfg.contaRecebimentoId || null } });
      await prisma.lancamento.update({ where: { id: pend.id }, data: { description: pend.description.replace("[difjuros:", "[difjuros-pago:") } });
      await criarTarefaConferirPagamento(contact.id, { parcelaId: par.id, valor, forma: "pix", horario: String(lido.hora || "").slice(0, 5) || undefined, pagador: lido.pagador || undefined }).catch(() => {});
      await arquivarChat(contact);
      return true;
    }
  }

  // Valor dentro do que está em aberto no ciclo atual (com multa/juros, igual à tela).
  const cicloAtual = parcelas[parcelas.length - 1].ciclo;
  // O plano segue a ORDEM DE VENCIMENTO (não o número): parcela adiada pela equipe para o fim do ciclo não pode levar o pagamento de hoje.
  // Parcela que já recebeu o valor cheio mas segue em aberto (só falta juros) fica de fora: baixa de valor 0 dava "Informe um valor válido".
  const porVenc = parcelas.filter((p) => p.ciclo === cicloAtual).sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate) || a.number - b.number);
  const comSaldo = porVenc.filter((p) => p.amount - (p.valorPago || 0) > 0.01);
  const doCiclo = comSaldo.length ? comSaldo : porVenc;
  const hl = horaLimiteEfetiva({ tipoCliente: contact.tipoCliente, horarioRecebimento: contact.horarioRecebimento }, cfg);
  const totalAberto = doCiclo.reduce((s, p) => s + Math.max(0, valorParcelaAtual(p, undefined, { multaPct: cfg.multaPct, horaLimite: hl }) - (p.valorPago || 0)), 0);
  // Pagou um pouco a mais que o aberto (acerto combinado com juros, ex.: Angelica mandou R$ 40 para "matar" R$ 27,33 — Renato, 15/12):
  // quita tudo o que está em aberto e lança a sobra como entrada à parte. Só vale se a sobra for pequena (até R$ 30 ou metade do aberto);
  // muito acima disso continua indo para a equipe conferir (pode ser comprovante de outro cliente ou pagamento de outra coisa).
  const sobra = valor > 0 && totalAberto > 0.01 ? Math.round((valor - totalAberto) * 100) / 100 : 0;
  const sobraAceita = sobra > 1 && sobra <= Math.max(30, totalAberto * 0.5);
  if (valor > 0 && valor > totalAberto + 1 && !sobraAceita) falhas.push(`o valor (${brl(valor)}) é maior que o que está em aberto (${brl(totalAberto)})`);

  if (falhas.length) {
    await criarTarefaConferir(contact, "Cliente mandou um comprovante e a IA não deu a baixa: " + falhas.join("; ") + ".", resumo);
    return false;
  }

  // Juros do atraso só é cobrado se o pagamento foi depois das 17h (horário do comprovante; sem hora, o de agora).
  const horaPg = /^\d{1,2}:\d{2}/.test(String(lido.hora || "")) ? String(lido.hora) : new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date());
  const depois17 = Number(horaPg.split(":")[0]) >= 17;
  const hmPg = /^\d{1,2}:\d{2}/.test(String(lido.hora || "")) ? String(lido.hora).slice(0, 5).padStart(5, "0") : null;
  const pagoEm = hmPg ? new Date(`${lido.data || hoje}T${hmPg}:00-03:00`) : new Date();
  const origem = `${ORIGEM} ${refs.join(" ")}`;
  // Plano: valor que fecha certinho N parcelas pelo valor SEM juros (ex.: R$ 96 = 2 x R$ 48) quita as N;
  // valor ~ N parcelas COM juros (ex.: R$ 120 ~ 2 x R$ 59,40) também quita as N (sobra de centavos é ignorada);
  // qualquer outro valor segue o caminho normal (começa na 1ª em aberto, o resto vai para as próximas).
  const cent = (n) => Math.round(n * 100) / 100;
  const base = doCiclo.map((p) => cent(p.amount - (p.valorPago || 0)));
  const cheio = doCiclo.map((p) => cent(Math.max(0, valorParcelaAtual(p, undefined, { multaPct: cfg.multaPct, horaLimite: hl }) - (p.valorPago || 0))));
  let plano = null;
  let somaB = 0, somaC = 0;
  for (let k = 0; k < doCiclo.length && !plano; k++) {
    somaB += base[k]; somaC += cheio[k];
    if (k >= 1 && Math.abs(somaB - valor) <= 0.5) plano = doCiclo.slice(0, k + 1).map((p, i) => ({ id: p.id, valor: base[i], semJuros: true }));
    else if (k >= 1 && Math.abs(somaC - valor) <= Math.max(2, cheio[k] * 0.04)) plano = doCiclo.slice(0, k + 1).map((p, i) => ({ id: p.id, valor: cheio[i], semJuros: false }));
  }
  if (sobraAceita) plano = doCiclo.map((p, i) => ({ id: p.id, valor: cheio[i], semJuros: false })).filter((it) => it.valor > 0.009);
  if (!plano) plano = [{ id: doCiclo[0].id, valor, semJuros: true }];
  let r = null, difTotal = 0, faltaUltima = 0;
  for (const it of plano) {
    r = await aplicarBaixaParcial({ id: it.id, valor: it.valor, formaPagamento: "pix", usuarioNome: "IA", origem, semJuros: it.semJuros, cobrarDif: depois17, horaPagamento: horaPg, pagoEm });
    if (r.erro) break;
    difTotal += r.diferencaJuros || 0;
    faltaUltima = r.completou ? 0 : r.faltam;
  }
  if (r.erro) {
    await criarTarefaConferir(contact, "Cliente mandou um comprovante e a baixa automática falhou: " + r.erro, resumo);
    return false;
  }
  if (sobraAceita) {
    const ult = plano[plano.length - 1];
    await prisma.lancamento.create({ data: { type: "entrada", amount: sobra, date: pagoEm, description: `Valor a mais (juros/acerto) — ${contact.name || ""} — pagou ${brl(valor)} com ${brl(totalAberto)} em aberto — ${ORIGEM} [sobra]`.trim(), contactId: contact.id, parcelaId: ult?.id || null, bancoId: cfg.contaRecebimentoId || null } }).catch(() => {});
  }

  // Confirma pro cliente (número de cobrança nunca usa emoji).
  // Só escreve pro cliente se faltou valor; baixa completa = sem mensagem e o chat da lead é fechado (arquivado).
  const partes = [];
  if (faltaUltima > 0) partes.push(`Recebi ${brl(valor)}. Ainda falta ${brl(faltaUltima)} desta parcela.`);
  // A diferença de juros NÃO é mais cobrada do cliente depois do pagamento (pedido do Arthur, 10/11/2026: a IA pediu R$ 5,40 à
  // Reis Ka logo após ela pagar). A baixa continua registrando a diferença; se o cliente mandar por conta própria, ela é reajustada.
  void difTotal;
  if (partes.length) await enviarTexto(contact, instance, partes.join(" "));
  await arquivarChat(contact);
  return true;
}
