import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { getCurrentUser, isAdmin } from "@/lib/session";
import { registrarAuditoria } from "@/lib/auditoria";
import { lerCorpo, texto } from "@/lib/corpo";
import crypto from "crypto";
import { validarOpcoesSnoop } from "@/lib/snoopOpcoes.mjs";

// Garante que a linha única de config exista
async function getConfig() {
  return prisma.config.upsert({
    where: { id: "singleton" },
    update: {},
    create: { id: "singleton" },
  });
}

// Chaves de API não podem sair daqui pra quem não é admin: as telas comuns só
// precisam de honorários/multa/horário, mas a resposta inteira ia junto e
// entregava a API key da Evolution pra qualquer usuário logado.
const CAMPOS_SECRETOS = [
  "evolutionApiKey", "wahaApiKey", "deepinfraApiKey",
  "fishAudioApiKey", "elevenLabsApiKey", "cattaApiKey", "wavoipToken", "hasosApiKey", "dapiApiKey", "dapiWebhookSegredo", "cnpjaApiKey", "dataApiKey", "snoopApiKey",
  // O token do webhook entra aqui também: se vazasse pra qualquer usuário
  // logado, a trava do webhook viraria enfeite — bastaria ler o token e
  // continuar injetando mensagem falsa.
  "webhookToken",
  // As URLs dos gateways de WhatsApp também: a do WAHA é o IP cru da VPS numa
  // porta sem TLS. Entregar isso pra qualquer usuário logado é dar o endereço
  // de um serviço interno que não fica atrás do mesmo login do CRM.
  "evolutionUrl", "wahaUrl",
  // WABA (API oficial da Meta): segredo do app e token de verificação do webhook.
  "wabaAppSecret", "wabaVerifyToken",
  // O código da calculadora é disfarce, não senha — mas entregá-lo pra
  // qualquer usuário logado tornaria o disfarce inútil dentro da própria
  // equipe, que é justamente de quem ele às vezes precisa esconder a tela.
  "codigoCalculadora",
  // Credenciais da integração Meta Ads — mesmo motivo dos tokens acima.
  "metaAdsAppSecret", "metaAdsPageToken",
];

// Mudar isso aqui muda dinheiro (honorários, multa) ou credenciais de
// integração — mesmo só admin conseguindo (o middleware já trava isso),
// não tinha NENHUM registro de quem mudou o quê. Com 2+ admins, "os
// honorários foram de 30% pra 1%" ficava sem rastro nenhum de autoria.
// Metas entram aqui também: mudar a % de uma meta muda a faixa do dia e, com ela, a comissão paga — precisa ter autor registrado.
const CAMPOS_METAS = [
  "metaPctRecebimentoMinima", "metaPctRecebimentoMedia", "metaPctRecebimento",
  "metaPctLiberacaoMinima", "metaPctLiberacaoMedia", "metaPctLiberacao",
  "metaValorVendasMinima", "metaValorVendasMedia", "metaValorVendasDia",
  "metaRecuperacaoMinima", "metaRecuperacaoMedia", "metaRecuperacaoDia",
  "metaRenovacaoMinima", "metaRenovacaoMedia", "metaRenovacaoDia",
];
// Chaves que nem o admin vê depois de salvas (URLs, código da calculadora e verify tokens que a pessoa precisa copiar continuam visíveis).
const SEGREDOS_MASCARADOS_ADMIN = [
  "evolutionApiKey", "wahaApiKey", "deepinfraApiKey", "fishAudioApiKey", "elevenLabsApiKey", "cattaApiKey", "wavoipToken",
  "hasosApiKey", "dapiApiKey", "dapiWebhookSegredo", "cnpjaApiKey", "dataApiKey", "snoopApiKey", "webhookToken", "wabaAppSecret", "metaAdsAppSecret", "metaAdsPageToken",
];
const CAMPOS_AUDITADOS = ["honorariosPct", "multaPct", "iaGlobalPausada", "dataApiAtivo", "snoopAtivo", "snoopOpcoes", ...CAMPOS_METAS, ...CAMPOS_SECRETOS];

// Cada meta tem 3 níveis que precisam crescer: mínima <= média <= meta cheia (0 = nível desligado). Fora de ordem, o dia "bate a média"
// sem ter batido a mínima e as faixas (e a comissão) saem trocadas — acontecia com um zero a mais ou a menos na digitação.
const GRUPOS_META = [
  ["recebimento (%)", ["metaPctRecebimentoMinima", "metaPctRecebimentoMedia", "metaPctRecebimento"]],
  ["liberação (%)", ["metaPctLiberacaoMinima", "metaPctLiberacaoMedia", "metaPctLiberacao"]],
  ["capital liberado (R$)", ["metaValorVendasMinima", "metaValorVendasMedia", "metaValorVendasDia"]],
  ["recuperação (R$)", ["metaRecuperacaoMinima", "metaRecuperacaoMedia", "metaRecuperacaoDia"]],
  ["renovação", ["metaRenovacaoMinima", "metaRenovacaoMedia", "metaRenovacaoDia"]],
];

export async function GET() {
  let cfg = await getConfig();
  // Gerado uma vez só, na primeira vez que alguém abre a tela — é o valor
  // que vai no campo "Verify Token" do Webhook no Meta for Developers.
  if (!cfg.metaAdsVerifyToken) {
    cfg = await prisma.config.update({
      where: { id: "singleton" },
      data: { metaAdsVerifyToken: crypto.randomBytes(24).toString("hex") },
    });
  }
  if (!cfg.wabaVerifyToken) {
    cfg = await prisma.config.update({ where: { id: "singleton" }, data: { wabaVerifyToken: crypto.randomBytes(24).toString("hex") } });
  }
  const user = await getCurrentUser().catch(() => null);
  if (isAdmin(user)) {
    // Nem o admin recebe a chave de volta: a tela só precisa saber se está configurada ("***"). Antes toda chave (Evolution, DeepInfra,
    // Hasos, ElevenLabs, token da página do Meta...) ia em texto puro pro navegador de qualquer admin — sessão roubada, extensão
    // maliciosa ou print da tela entregavam todas as integrações. Pra trocar, digita a nova; "***" no PATCH mantém a atual.
    const mascarado = { ...cfg };
    for (const campo of SEGREDOS_MASCARADOS_ADMIN) if (mascarado[campo]) mascarado[campo] = "***";
    return NextResponse.json(mascarado);
  }

  const seguro = { ...cfg };
  for (const campo of CAMPOS_SECRETOS) {
    // Mantém a informação de "está configurado ou não" (a tela usa isso),
    // sem devolver o segredo em si.
    if (seguro[campo]) seguro[campo] = "***";
  }
  return NextResponse.json(seguro);
}

// Atualiza configurações globais (ex.: % de honorários)
export async function PATCH(req) {
  const body = await lerCorpo(req);
  // "***" é a máscara que o GET devolve: voltar com ela significa "não mexi nessa chave".
  for (const campo of SEGREDOS_MASCARADOS_ADMIN) if (body[campo] === "***") delete body[campo];
  await getConfig();
  const data = {};
  // Estes dois definem TODO o dinheiro do sistema (parcela = capital x
  // (1 + honorários/100); atraso = valor x (1 + multa/100)) e eram os únicos
  // percentuais sem faixa: `Number(x) || 0` aceitava -50 (inverte a conta e a
  // empresa passa a pagar pra emprestar) e 1e9 (parcela astronômica em toda a
  // carteira). Os outros percentuais da tela já usavam Math.min/Math.max.
  // O teto é folgado de propósito — 80% é o valor real de uso, 1000% é só pra
  // barrar o absurdo e o erro de digitação, não pra limitar a operação.
  const pctFinanceiro = (v) => Math.min(1000, Math.max(0, Number(v) || 0));
  // Honorários/multa em branco ou com texto viravam 0% — e TODA parcela nova saía sem honorários. Valor que não é número é recusado.
  for (const c of ["honorariosPct", "multaPct"]) {
    if (c in body && (body[c] === "" || body[c] === null || !Number.isFinite(Number(body[c])))) {
      return NextResponse.json({ error: c === "honorariosPct" ? "Informe o % de honorários (número)." : "Informe o % de multa (número)." }, { status: 400 });
    }
  }
  // Horários "HH:MM": texto inválido (ex.: "17h", "abc") quebrava a comparação de atraso/multa e o horário comercial sem nenhum aviso.
  const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const c of ["pagamentoHoraLimite", "horarioComercialInicio", "horarioComercialFim", "alertaHora", "pixAdimplentesHora"]) {
    if (c in body && body[c] !== null && body[c] !== "" && !HORA.test(typeof body[c] === "string" ? body[c].trim() : "")) {
      return NextResponse.json({ error: `Horário inválido em ${c}: use o formato HH:MM (ex.: 17:00).` }, { status: 400 });
    }
  }
  // Conta de liberação/recebimento que não existe (apagada, id velho) dava erro 500 ou deixava a conciliação sem conta.
  for (const c of ["contaLiberacaoId", "contaRecebimentoId"]) {
    if (c in body && body[c] && !(await prisma.banco.findUnique({ where: { id: String(body[c]) }, select: { id: true } }))) {
      return NextResponse.json({ error: "Conta (banco) não encontrada." }, { status: 400 });
    }
  }
  // Teto do capital escalonado com texto virava 0 e travava TODA liberação (o próprio comentário abaixo avisa disso).
  if ("escalonamentoTeto" in body && body.escalonamentoTeto !== null && body.escalonamentoTeto !== "" && !Number.isFinite(Number(body.escalonamentoTeto))) {
    return NextResponse.json({ error: "Teto do capital escalonado inválido." }, { status: 400 });
  }
  // Campos inteiros (Int no schema) sem teto máximo aceitavam qualquer valor
  // — um número acima do limite de 32 bits (ex.: 999999999999) não dava erro
  // na hora, mas CORROMPIA a linha: toda leitura/escrita seguinte de Config
  // (GET e PATCH, usados o tempo todo pelo app) passava a quebrar com 500,
  // até alguém consertar direto no banco. Teto bem folgado (nenhum desses
  // campos é "dias" ou "quantidade" de verdade acima disso), só pra nunca
  // mais estourar o tipo da coluna.
  const inteiro = (v, min = 0) => Math.min(1000000, Math.max(min, Math.round(Number(v)) || min));
  if ("honorariosPct" in body) data.honorariosPct = pctFinanceiro(body.honorariosPct);
  if ("multaPct" in body) data.multaPct = pctFinanceiro(body.multaPct);
  if ("pagamentoHoraLimite" in body) data.pagamentoHoraLimite = texto(body.pagamentoHoraLimite) || null;
  // Em branco desliga o disfarce e volta o login normal.
  if ("codigoCalculadora" in body) data.codigoCalculadora = texto(body.codigoCalculadora) || null;
  if ("evolutionUrl" in body) data.evolutionUrl = texto(body.evolutionUrl) || null;
  if ("evolutionApiKey" in body) data.evolutionApiKey = texto(body.evolutionApiKey) || null;
  if ("wahaUrl" in body) data.wahaUrl = texto(body.wahaUrl) || null;
  if ("wahaApiKey" in body) data.wahaApiKey = texto(body.wahaApiKey) || null;
  if ("webhookToken" in body) data.webhookToken = texto(body.webhookToken) || null;
  if ("wabaAppId" in body) data.wabaAppId = texto(body.wabaAppId).replace(/\D/g, "") || null;
  if ("wabaAppSecret" in body && body.wabaAppSecret !== "***") data.wabaAppSecret = texto(body.wabaAppSecret).trim() || null;
  if ("wabaVerifyToken" in body && body.wabaVerifyToken) data.wabaVerifyToken = texto(body.wabaVerifyToken).trim().slice(0, 200);
  if ("wabaConfigId" in body) data.wabaConfigId = texto(body.wabaConfigId).replace(/\D/g, "") || null;
  if ("wabaGraphVersion" in body) data.wabaGraphVersion = /^v\d{1,2}\.\d$/.test(texto(body.wabaGraphVersion).trim()) ? texto(body.wabaGraphVersion).trim() : "v23.0";
  if ("wabaTemplateForaJanela" in body) data.wabaTemplateForaJanela = texto(body.wabaTemplateForaJanela).trim().replace(/[^a-z0-9_]/gi, "").toLowerCase() || null;
  if ("wabaTemplateIdioma" in body) data.wabaTemplateIdioma = texto(body.wabaTemplateIdioma).trim() || "pt_BR";
  if ("metaAdsAppSecret" in body) data.metaAdsAppSecret = texto(body.metaAdsAppSecret) || null;
  if ("metaAdsPageId" in body) data.metaAdsPageId = texto(body.metaAdsPageId) || null;
  if ("metaAdsPageToken" in body) data.metaAdsPageToken = texto(body.metaAdsPageToken) || null;
  if ("metaAdsNumeroId" in body) data.metaAdsNumeroId = texto(body.metaAdsNumeroId) || null;
  if ("iaGlobalPausada" in body) data.iaGlobalPausada = !!body.iaGlobalPausada;
  if ("mensagemInicialAtiva" in body) data.mensagemInicialAtiva = !!body.mensagemInicialAtiva;
  if ("mensagemInicialTitulo" in body) data.mensagemInicialTitulo = texto(body.mensagemInicialTitulo) || "1 - Mensagem inicial";
  if ("mensagemInicialInstancia" in body) data.mensagemInicialInstancia = texto(body.mensagemInicialInstancia) || null;
  if ("deepinfraApiKey" in body) data.deepinfraApiKey = texto(body.deepinfraApiKey) || null;
  if ("cnpjaApiKey" in body) data.cnpjaApiKey = texto(body.cnpjaApiKey) || null;
  if ("snoopApiKey" in body && body.snoopApiKey !== "***") {
    const chave = texto(body.snoopApiKey).trim();
    if (chave.length > 512 || /[\r\n]/.test(chave)) return NextResponse.json({ error: "Chave SnoopIntelligence inválida." }, { status: 400 });
    data.snoopApiKey = chave || null;
    data.snoopErro = null;
  }
  if ("snoopAtivo" in body) {
    if (typeof body.snoopAtivo !== "boolean") return NextResponse.json({ error: "Ativação SnoopIntelligence inválida." }, { status: 400 });
    data.snoopAtivo = body.snoopAtivo;
    data.snoopErro = null;
  }
  if ("snoopOpcoes" in body) {
    if (!validarOpcoesSnoop(body.snoopOpcoes)) return NextResponse.json({ error: "Seleção de consultas ou campos inválida." }, { status: 400 });
    data.snoopOpcoes = JSON.stringify(body.snoopOpcoes);
  }
  if ("dataApiKey" in body && body.dataApiKey !== "***") {
    const chave = texto(body.dataApiKey).trim();
    if (chave.length > 512) return NextResponse.json({ error: "Chave DataAPI muito longa." }, { status: 400 });
    data.dataApiKey = chave || null;
    data.dataApiErro = null;
  }
  if ("dataApiAtivo" in body) {
    if (typeof body.dataApiAtivo !== "boolean") return NextResponse.json({ error: "Ativação DataAPI inválida." }, { status: 400 });
    data.dataApiAtivo = body.dataApiAtivo;
    data.dataApiErro = null;
  }
  if ("wavoipToken" in body) data.wavoipToken = texto(body.wavoipToken) || null;
  if ("hasosApiKey" in body) data.hasosApiKey = texto(body.hasosApiKey) || null;
  if ("dapiApiKey" in body) data.dapiApiKey = texto(body.dapiApiKey).trim() || null;
  if ("cattaApiKey" in body) data.cattaApiKey = texto(body.cattaApiKey) || null;
  if ("cattaAtivo" in body) data.cattaAtivo = !!body.cattaAtivo;
  if ("fishAudioApiKey" in body) data.fishAudioApiKey = texto(body.fishAudioApiKey) || null;
  if ("elevenLabsApiKey" in body) data.elevenLabsApiKey = texto(body.elevenLabsApiKey) || null;
  if ("contaLiberacaoId" in body) data.contaLiberacaoId = texto(body.contaLiberacaoId) || null;
  if ("contaRecebimentoId" in body) data.contaRecebimentoId = texto(body.contaRecebimentoId) || null;
  if ("horarioComercialInicio" in body) data.horarioComercialInicio = texto(body.horarioComercialInicio) || null;
  if ("horarioComercialFim" in body) data.horarioComercialFim = texto(body.horarioComercialFim) || null;
  if ("metaPctRecebimentoMinima" in body) data.metaPctRecebimentoMinima = Math.min(1000, Math.max(0, Number(body.metaPctRecebimentoMinima) || 0));
  if ("metaPctRecebimentoMedia" in body) data.metaPctRecebimentoMedia = Math.min(1000, Math.max(0, Number(body.metaPctRecebimentoMedia) || 0));
  for (const k of ["metaPctLiberacaoMinima", "metaPctLiberacaoMedia", "metaPctLiberacao"]) {
    if (k in body) data[k] = Math.min(1000, Math.max(0, Number(body[k]) || 0));
  }
  if ("metaPctRecebimento" in body) data.metaPctRecebimento = Math.min(1000, Math.max(0, Number(body.metaPctRecebimento) || 0));
  if ("metaVendasMinima" in body) data.metaVendasMinima = inteiro(body.metaVendasMinima);
  if ("metaVendasMedia" in body) data.metaVendasMedia = inteiro(body.metaVendasMedia);
  if ("metaVendasDia" in body) data.metaVendasDia = inteiro(body.metaVendasDia);
  if ("metaRenovacaoMinima" in body) data.metaRenovacaoMinima = inteiro(body.metaRenovacaoMinima);
  if ("metaRenovacaoMedia" in body) data.metaRenovacaoMedia = inteiro(body.metaRenovacaoMedia);
  if ("metaRenovacaoDia" in body) data.metaRenovacaoDia = inteiro(body.metaRenovacaoDia);
  if ("descontoAtivo" in body) data.descontoAtivo = !!body.descontoAtivo;
  if ("descontoPct" in body) data.descontoPct = Math.min(100, Math.max(0, Number(body.descontoPct) || 0));
  if ("descontoDiasMin" in body) data.descontoDiasMin = inteiro(body.descontoDiasMin);
  if ("descontoMensagem" in body) data.descontoMensagem = texto(body.descontoMensagem) || null;
  if ("alertaWhatsapp" in body) data.alertaWhatsapp = texto(body.alertaWhatsapp).replace(/\D/g, "") || null;
  if ("alertaResumoDiario" in body) data.alertaResumoDiario = !!body.alertaResumoDiario;
  if ("alertaHora" in body) data.alertaHora = texto(body.alertaHora) || null;
  if ("alertaCriticos" in body) data.alertaCriticos = !!body.alertaCriticos;
  if ("alertaCapitalMin" in body) data.alertaCapitalMin = Math.max(0, Number(body.alertaCapitalMin) || 0);

  // Capital escalonado por ciclo. O teto aceita null ("sem teto"), então não
  // pode cair no `|| 0` — zeraria o limite e travaria tudo.
  if ("escalonamentoAtivo" in body) data.escalonamentoAtivo = !!body.escalonamentoAtivo;
  if ("escalonamentoBase" in body) data.escalonamentoBase = Math.max(0, Number(body.escalonamentoBase) || 0);
  if ("escalonamentoIncremento" in body) data.escalonamentoIncremento = Math.max(0, Number(body.escalonamentoIncremento) || 0);
  if ("escalonamentoTeto" in body) {
    data.escalonamentoTeto =
      body.escalonamentoTeto === null || body.escalonamentoTeto === "" ? null : Math.max(0, Number(body.escalonamentoTeto) || 0);
  }
  if ("bloqueioCpfAtivo" in body) data.bloqueioCpfAtivo = !!body.bloqueioCpfAtivo;
  // Dias null = escalonamento por atraso desligado.
  if ("escalonamentoAtrasoDias" in body) {
    data.escalonamentoAtrasoDias =
      body.escalonamentoAtrasoDias === null || body.escalonamentoAtrasoDias === ""
        ? null
        : inteiro(body.escalonamentoAtrasoDias, 1);
  }
  if ("escalonamentoAtrasoResponsavel" in body) {
    data.escalonamentoAtrasoResponsavel = texto(body.escalonamentoAtrasoResponsavel) || null;
  }
  if ("capitalOciosoDias" in body) data.capitalOciosoDias = inteiro(body.capitalOciosoDias);

  // Metas de valor (R$) — 0 significa "meta desligada", então não há mínimo.
  const rs = (v) => Math.max(0, Number(v) || 0);
  for (const c of [
    "metaValorVendasMinima", "metaValorVendasMedia", "metaValorVendasDia",
    "metaRecuperacaoMinima", "metaRecuperacaoMedia", "metaRecuperacaoDia",
  ]) {
    if (c in body) data[c] = rs(body[c]);
  }

  const pct = (v) => Math.min(100, Math.max(0, Number(v) || 0));
  if ("provisaoPct0a7" in body) data.provisaoPct0a7 = pct(body.provisaoPct0a7);
  if ("provisaoPct8a15" in body) data.provisaoPct8a15 = pct(body.provisaoPct8a15);
  if ("provisaoPct16a30" in body) data.provisaoPct16a30 = pct(body.provisaoPct16a30);
  if ("provisaoPct31mais" in body) data.provisaoPct31mais = pct(body.provisaoPct31mais);

  // SLA de 1ª resposta / aviso de acúmulo — null desliga.
  if ("slaPrimeiraRespostaMin" in body) {
    data.slaPrimeiraRespostaMin = body.slaPrimeiraRespostaMin === null || body.slaPrimeiraRespostaMin === "" ? null : inteiro(body.slaPrimeiraRespostaMin, 1);
  }
  if ("avisoAcumuloLimite" in body) {
    data.avisoAcumuloLimite = body.avisoAcumuloLimite === null || body.avisoAcumuloLimite === "" ? null : inteiro(body.avisoAcumuloLimite, 1);
  }

  // Pix pra gerar Copia-e-Cola/QR das parcelas.
  if ("pixChave" in body) data.pixChave = texto(body.pixChave) || null;
  if ("pixNomeRecebedor" in body) data.pixNomeRecebedor = texto(body.pixNomeRecebedor) || null;
  if ("pixCidade" in body) data.pixCidade = texto(body.pixCidade) || null;

  // Mensagem automática de Pix pra adimplentes.
  if ("pixAdimplentesAtivo" in body) data.pixAdimplentesAtivo = !!body.pixAdimplentesAtivo;
  if ("pixAdimplentesDiasAntes" in body) data.pixAdimplentesDiasAntes = Math.max(0, Math.min(5, Number(body.pixAdimplentesDiasAntes) || 0));
  if ("pixAdimplentesHora" in body) data.pixAdimplentesHora = texto(body.pixAdimplentesHora) || "08:00"; // número/objeto derrubava a rota no .trim()
  // A mensagem do Pix automático NÃO é editável: é montada pelo código (lib/pixAdimplentes.js)
  // a partir da chave, do recebedor e do banco — texto digitado à mão já saiu com a chave errada.
  if ("pixBanco" in body) data.pixBanco = texto(body.pixBanco) || "Infinitepay";

  // Valida a ordem dos níveis juntando o que veio com o que já está salvo (o PATCH pode mandar só um campo).
  if (GRUPOS_META.some(([, campos]) => campos.some((c) => c in data))) {
    const atual = await getConfig();
    for (const [nome, campos] of GRUPOS_META) {
      if (!campos.some((c) => c in data)) continue;
      const [min, med, meta] = campos.map((c) => Number(c in data ? data[c] : atual[c]) || 0);
      if (meta > 0 && (min > med || med > meta)) {
        return NextResponse.json({ error: `Meta de ${nome}: a mínima precisa ser menor ou igual à média, e a média menor ou igual à meta cheia (hoje: ${min} / ${med} / ${meta}).` }, { status: 400 });
      }
    }
  }

  const mudouSensivel = CAMPOS_AUDITADOS.some((c) => c in data);
  const antes = mudouSensivel ? await prisma.config.findUnique({ where: { id: "singleton" } }) : null;

  const config = await prisma.config.update({ where: { id: "singleton" }, data });

  if (mudouSensivel) {
    const user = await getCurrentUser().catch(() => null);
    const mudancas = CAMPOS_AUDITADOS.filter((c) => c in data && antes?.[c] !== config[c]);
    if (mudancas.length) {
      const detalhe = mudancas
        .map((c) => {
          // Chave de API/token: nunca loga o valor, só que mudou — o log de
          // auditoria não pode virar um segundo lugar pra vazar credencial.
          if (CAMPOS_SECRETOS.includes(c)) return `${c} alterado`;
          return `${c}: ${antes[c]} → ${config[c]}`;
        })
        .join("; ");
      registrarAuditoria({
        usuario: user?.name,
        acao: "alterar_config",
        entidade: "Config",
        entidadeId: "singleton",
        detalhe,
      });
    }
  }

  // Mudou a meta de recebimento: atualiza já o retrato de hoje (senão ficaria até 5 min com o % antigo, inclusive no bônus).
  if (Object.keys(body).some((k) => k.startsWith("metaPct"))) await import("@/lib/metas").then((m) => m.registrarMetaDoDia()).catch(() => {});

  // Resposta mascarada igual ao GET: antes só duas chaves vinham com "***" e TODAS as outras (Evolution, DeepInfra, Hasos, token do
  // webhook, segredo do Meta...) voltavam em texto puro para o navegador a cada vez que alguém salvava qualquer configuração.
  const resposta = { ...config };
  for (const campo of SEGREDOS_MASCARADOS_ADMIN) if (resposta[campo]) resposta[campo] = "***";
  return NextResponse.json(resposta);
}
