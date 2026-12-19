import { responsavelTarefasAuto } from "@/lib/responsavelTarefas";
import { prisma } from "@/lib/prisma";
import { validarCPF } from "@/lib/cpf";
import { ufDoWhatsapp } from "@/lib/ddd";
import { FOLLOW_2, FOLLOW_3 } from "@/lib/followUp";
import { PASSOS_DOC } from "@/lib/checklistDoc";
import { responderDuvida, FALLBACK_EQUIPE, RESPOSTA_SEM_DOC_FISICO } from "@/lib/fluxoDuvida";
import { instanciaDaIa } from "@/lib/instanciaIa";
import { cnpjValido, registrarCategoria, limparCategoria, serial, marcarChecklistDoc, atualizarMarcaReferencias, estadoDocumentacao, lerDocumento, perguntarProximo, tipoDosPassos, soCep } from "@/lib/fluxoDoc";
import {
  MODELO_TEXTO,
  getIaConfig,
  moveContactStage,
  autoMoverVendaPerdida,
  sendTemplateByTitle,
  transcribeAudio,
  logCampoIa,
} from "@/lib/ia";

// Fluxo da IA (versão reescrita): regras fixas e previsíveis. O modelo NÃO
// conversa com o cliente — ele só LÊ o que o cliente escreveu (tipo, profissão,
// ponto fixo, dados) e o sistema decide o que fazer com isso.
//
//  Novo ──(cliente responde)──> Em conversa
//  Em conversa: diz que é motorista/comerciante → manda a mensagem pronta do tipo
//  Dados/documentos → Documentação (+ preenche a ficha com o que der pra ler)
//  CLT, dona de casa, atende a domicílio, comerciante sem ponto fixo → Venda perdida

const MODELO_RESERVA = "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8";
const ETAPAS_FUNIL = ["Novo", "Em conversa", "Documentação"];
const RESPOSTA_FAMILIAR = "Pode sim! O comprovante pode estar no nome de um familiar, desde que você envie também um documento que comprove o vínculo com ele (por exemplo, certidão de nascimento ou de casamento).";
const TEXTO_EQUIPE_ANALISA = "Entendi! Vou pedir para a nossa equipe analisar o seu caso e já retornamos com uma resposta.";
// Só vale como "comprovante em nome de familiar" se o cliente fala de parentesco (evita confundir com contrato/correspondência dele).
const FAMILIAR_RE = /m[ãa]e|pai|espos|marid|filh|irm[ãa]o|irm[ãa]|famil|sogr|tio|tia|av[óo]|nome d[eao]|namorad|companheir/i;
const AVISO_CNPJ_INVALIDO = "O número do CNPJ está inválido. Consegue me mandar o correto?";
const AVISO_CPF_INVALIDO = "Esse CPF não parece válido. Pode conferir os números e me enviar de novo?";
const RESPOSTA_DIARIO = "Trabalhamos apenas com pagamento diário.";
const RESPOSTA_VISITA = "Só fazemos visita caso haja atraso no pagamento.";
const MOTIVO_POR_OCUPACAO = {
  clt: ["CLT", "disse que trabalha de carteira assinada (CLT)"],
  dona_de_casa: ["Dona de casa", "disse que é dona de casa"],
  atende_domicilio: ["Atende em domicílio", "disse que atende a domicílio"],
  sem_veiculo: ["Bike", "disse que não tem veículo (bicicleta/a pé)"],
};

async function pedirJson(system, user, apiKey) {
  try {
    const montar = (model) => JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 400,
      response_format: { type: "json_object" },
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    });
    let res, data;
    // Modelo ocupado (429/5xx): tenta de novo e, se continuar ocupado, usa o modelo reserva.
    const modelos = [MODELO_TEXTO, MODELO_TEXTO, MODELO_RESERVA, MODELO_RESERVA];
    for (let t = 0; t < modelos.length; t++) {
      res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: montar(modelos[t]),
      });
      data = await res.json().catch(() => null);
      if (res.ok || (res.status !== 429 && res.status < 500)) break;
      await new Promise((r) => setTimeout(r, 2000 * (t + 1)));
    }
    if (!res.ok) throw new Error(`DeepInfra ${res.status}: ${JSON.stringify(data).slice(0, 200)}`);
    const txt = data?.choices?.[0]?.message?.content || "";
    const ini = txt.indexOf("{");
    const fim = txt.lastIndexOf("}");
    if (ini < 0 || fim < ini) return null;
    return JSON.parse(txt.slice(ini, fim + 1));
  } catch (err) {
    console.error("[fluxoIa] leitura da mensagem falhou:", err.message);
    return null;
  }
}

const SISTEMA_LEITURA = `Você lê UMA mensagem de um cliente de uma financeira de microcrédito (Capcred), que empresta para motoristas de aplicativo e comerciantes. Você NÃO responde ao cliente: só extrai informações. Responda APENAS com um JSON, sem texto fora dele, neste formato:

{
  "tipo": "motorista" | "comerciante" | null,
  "veiculo_quebrado": true | false,
  "ocupacao": "clt" | "dona_de_casa" | "atende_domicilio" | "sem_veiculo" | null,
  "ponto_fixo": true | false | null,
  "trabalha_em_casa": true | false | null,
  "tem_cnpj": true | false | null,
  "pergunta_visita": true | false,
  "pergunta": true | false,
  "sem_documento_fisico": true | false,
  "comprovante_de_familiar": true | false,
  "endereco_igual": true | false,
  "quer_pagamento_nao_diario": true | false,
  "desistiu": true | false,
  "enviando_dados": true | false,
  "contatos": [ { "nome": string | null, "telefone": string } ],
  "dados": { "nome": null, "cpf": null, "cnpj": null, "endereco_residencial": null, "endereco_comercial": null, "razao_social": null, "placa": null, "comercio": null }
}

Regras:
- tipo: "motorista" se o cliente diz que é motorista de aplicativo (Uber, 99, InDrive, "motorista de app", "motorista", "faço corrida"); "comerciante" se diz que é comerciante / tem comércio, loja, negócio próprio, ou se diz que é AUTÔNOMO / trabalha por conta própria / é MEI / vende por conta própria (autônomo que NÃO é motorista de aplicativo conta como comerciante; "motorista autônomo" ou "autônomo, faço Uber" continua sendo motorista). Resposta curta como "motorista" ou "comerciante" também vale. Se não disser, null.
- veiculo_quebrado: true SOMENTE se o cliente diz que o carro/moto/veículo dele está quebrado, estragado, parado ou na oficina AGORA (por isso não consegue mostrar o veículo). Se já foi consertado, ou só falou de um problema no passado, false.
- ocupacao: só se o cliente afirmar sobre SI MESMO. "clt" = diz que trabalha de carteira assinada / registrado em empresa (CLT). Quem diz que NÃO é CLT, que é PJ, MEI, autônomo ou dono de negócio NÃO é clt, mesmo que também tenha outro emprego ou salário. "dona_de_casa" = é dona de casa / do lar. "atende_domicilio" = trabalha atendendo a domicílio / na casa dos clientes / sem local próprio de atendimento. "sem_veiculo" = faz entregas/corridas de BICICLETA (bike), a pé, patinete, ou diz que não tem carro nem moto/veículo próprio com placa. Quem tem carro ou moto NÃO é sem_veiculo. Caso contrário, null. Motorista de aplicativo NÃO é clt.
- ponto_fixo: false se o cliente diz que NÃO tem ponto fixo, estabelecimento ou loja (ex.: trabalha na rua, ambulante, vende andando, sem local nenhum); true se diz que tem; null se não fala disso. Trabalhar EM CASA (cozinha de casa, ateliê em casa, vende de casa, atende em casa) NÃO é ponto fixo: use false.
- trabalha_em_casa: true se o cliente diz que o negócio funciona na própria casa/residência dele (ex.: "trabalho na cozinha de casa", "faço marmita em casa"); false ou null caso contrário. Atender na casa DOS CLIENTES não é isso (é "atende_domicilio"). Use a "última mensagem nossa" para entender respostas curtas como "não" ou "tenho".
- tem_cnpj: false se o cliente diz que NÃO tem CNPJ ("não tenho cnpj", "sem cnpj", "ainda não abri empresa", "não tenho empresa"); true se diz que tem (inclui MEI); null se não fala disso. Use a "última mensagem nossa" para entender respostas curtas ("não") a uma pergunta sobre CNPJ.
- endereco_igual: true se o cliente diz que o endereço residencial e o comercial são o MESMO ("o endereço é o mesmo da loja", "moro no mesmo lugar do comércio", "é o mesmo endereço"). Senão false.
- comprovante_de_familiar: true se o cliente diz que o comprovante de residência/endereço NÃO é no nome dele e sim no nome de um familiar (filha, filho, mãe, pai, esposa, marido, irmão...) ou pergunta se pode ser no nome de outra pessoa. Senão false.
- pergunta: true se o cliente FAZ UMA PERGUNTA ou mostra dúvida/confusão que precisa de resposta ("qual rede social?", "como assim?", "1.500 não libera?", "qual o seu nome?", "precisa ser do mês?", "quanto tempo demora?"). false para saudação, agradecimento, dados enviados, respostas às nossas perguntas e conversa solta.
- sem_documento_fisico: true se o cliente diz que NÃO tem o documento físico/impresso ("não possuo documento físico", "só tenho o digital", "só tenho a CNH digital"). Senão false.
- pergunta_visita: true se o cliente PERGUNTA sobre visita (se vamos visitá-lo, ir até a casa/comércio, fazer visita, se alguém vai até lá). Senão false.
- quer_pagamento_nao_diario: true se o cliente diz que QUER ou pergunta se tem pagamento semanal, quinzenal ou mensal (qualquer forma de pagar que não seja diária). Senão false.
- desistiu: true SOMENTE se o cliente diz EXPLICITAMENTE que não quer mais / não tem interesse / desistiu / quer cancelar ("não quero mais", "desisti", "não tenho interesse", "deixa pra lá", "pode cancelar", "não preciso mais do empréstimo"). NÃO é desistir: não ter ou não poder fazer algo que pedimos ("não tenho CNPJ", "não posso fazer vídeo", "não tenho comprovante"), dúvidas, reclamar, dizer que vai demorar, agradecer, mandar dados ou endereço, "vou pensar". Na dúvida, false.
- dados.comercio: nome e/ou tipo do comércio do cliente, nas palavras dele (ex.: "Bar do Mané - bar", "vendo bolos e doces", "salão de beleza Bela"). null se não disser.
- enviando_dados: true SOMENTE se a mensagem traz um dado cadastral concreto do cliente: CPF, CNPJ, endereço, razão social, placa ou telefones de referência. Só dizer o NOME ("me chamo Roberta", "Maria da Silva"), responder o tipo ("motorista"), falar da profissão ou do negócio ("tenho oficina de costura") NÃO é enviar dados.
- contatos: pessoas que o cliente INDICA como contato de referência (parente, amigo, vizinho, conhecido) com telefone. Inclua só quando a mensagem traz um telefone (cole só os dígitos) e o nome da pessoa (ou o nome vem logo antes/depois do número, ou nossa última mensagem pediu contatos de referência). NÃO inclua o telefone do próprio cliente nem telefone do comércio dele. Lista vazia se não houver.
- dados: preencha SOMENTE o que está escrito na mensagem; nunca invente. cpf e cnpj só com dígitos. Campos ausentes = null.

Exemplos:
"Sou motorista de uber" -> {"tipo":"motorista","ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Autonomo" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Sou autônomo, trabalho por conta própria" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Sou motorista autônomo, faço Uber" -> {"tipo":"motorista","ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{}}
"comerciante" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Trabalho de carteira assinada numa loja" -> {"tipo":null,"ocupacao":"clt","ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Tenho uma loja virtual e trabalho de gerente numa empresa, mas não tenho CLT, sou PJ" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Faço entrega de bike" -> {"tipo":"motorista","ocupacao":"sem_veiculo","ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Sou dona de casa" -> {"tipo":null,"ocupacao":"dona_de_casa","ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Sou manicure, atendo na casa das clientes" -> {"tipo":null,"ocupacao":"atende_domicilio","ponto_fixo":null,"enviando_dados":false,"dados":{}}
"Sou comerciante mas não tenho ponto fixo, vendo na rua" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":false,"enviando_dados":false,"dados":{}}
"Tenho uma loja de roupas na rua tal" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":true,"trabalha_em_casa":false,"enviando_dados":false,"dados":{}}
"Faço marmitas, trabalho na cozinha de casa" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":false,"trabalha_em_casa":true,"enviando_dados":false,"dados":{}}
"Maria da Silva, cpf 123.456.789-09, moro na rua A 10 centro" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"enviando_dados":true,"dados":{"nome":"Maria da Silva","cpf":"12345678909","endereco_residencial":"rua A 10 centro"}}
"Vocês fazem visita na minha casa?" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"pergunta_visita":true,"enviando_dados":false,"dados":{}}
"Eu não tenho CNPJ ainda" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":false,"enviando_dados":false,"dados":{}}
"Não posso fazer vídeo" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":false,"enviando_dados":false,"dados":{}}
"Não tenho mais interesse" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":true,"enviando_dados":false,"dados":{}}
"Queria pagamento semanal" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"quer_pagamento_nao_diario":true,"desistiu":false,"enviando_dados":false,"dados":{}}
"+55 11 98961-0709\nRafa" (nossa última mensagem pediu "os nomes e telefones dos 3 contatos de referência") -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"enviando_dados":true,"contatos":[{"nome":"Rafa","telefone":"5511989610709"}],"dados":{}}
"Não tenho CNPJ" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"tem_cnpj":false,"enviando_dados":false,"dados":{}}
"Me chamo Roberta" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{"nome":null}}
"Tenho oficina de costura" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{}}
"O endereço é o mesmo da loja" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"endereco_igual":true,"enviando_dados":false,"dados":{}}
"Os comprovantes não são no meu nome, é no nome da minha filha, serve?" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"comprovante_de_familiar":true,"enviando_dados":false,"dados":{}}
"Qual rede social?" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"pergunta":true,"enviando_dados":false,"dados":{}}
"Não possuo documento físico" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"sem_documento_fisico":true,"pergunta":false,"enviando_dados":false,"dados":{}}
"Deixa quieto" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":true,"pergunta":false,"enviando_dados":false,"dados":{}}
"Diária não dá pra mim não" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":true,"pergunta":false,"enviando_dados":false,"dados":{}}
"E só diária" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":false,"quer_pagamento_nao_diario":true,"pergunta":true,"enviando_dados":false,"dados":{}}
"Vcs fazem Rio?" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":false,"pergunta":true,"pergunta_visita":false,"enviando_dados":false,"dados":{}}
"É só pra motorista?" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":false,"pergunta":true,"enviando_dados":false,"dados":{}}
"É só motorista" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":false,"pergunta":true,"enviando_dados":false,"dados":{}}
"Achei que fosse empréstimo pra CLT" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":true,"pergunta":false,"enviando_dados":false,"dados":{}}
"É só pra comerciantes? pensei que era clt também" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"desistiu":true,"pergunta":false,"enviando_dados":false,"dados":{}}
"Tenho salão de beleza como funciona o empréstimo ?" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":null,"pergunta":true,"enviando_dados":false,"dados":{}}
"Será que não dá pra ser até 13 hora?" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"pergunta":true,"enviando_dados":false,"dados":{}}
"Qual informação precisa?" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"pergunta":true,"enviando_dados":false,"dados":{}}
"Eu nn tenho o próprio comércio entao nn da ne?" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":false,"pergunta":false,"enviando_dados":false,"dados":{}}
"Meu comércio é online, não tenho loja" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":false,"pergunta":false,"enviando_dados":false,"dados":{}}
"É em casa" -> {"tipo":null,"ocupacao":null,"ponto_fixo":false,"trabalha_em_casa":true,"pergunta":false,"enviando_dados":false,"dados":{}}
"2000 fica quanto ?" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"pergunta":true,"quer_pagamento_nao_diario":false,"enviando_dados":false,"dados":{}}
"Sou pintor" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":false,"pergunta":false,"enviando_dados":false,"dados":{}}
"Trabalho com pintura, sou autônomo" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":false,"pergunta":false,"enviando_dados":false,"dados":{}}
"Ah só tenho da mãe" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"comprovante_de_familiar":true,"pergunta":false,"enviando_dados":false,"dados":{}}
"É no nome deles" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"comprovante_de_familiar":true,"pergunta":false,"enviando_dados":false,"dados":{}}
"Ah ok" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"pergunta":false,"enviando_dados":false,"dados":{}}
"Tá bom" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"pergunta":false,"enviando_dados":false,"dados":{}}
"Chamei errado é pra comércio esse né" -> {"tipo":"comerciante","ocupacao":null,"ponto_fixo":null,"pergunta":false,"enviando_dados":false,"dados":{}}
"Bom dia" -> {"tipo":null,"ocupacao":null,"ponto_fixo":null,"enviando_dados":false,"dados":{}}`;

export async function lerMensagem(texto, ultimaNossa, apiKey) {
  const r = await pedirJson(
    SISTEMA_LEITURA,
    `Última mensagem nossa: "${(ultimaNossa || "").slice(0, 300)}"\nMensagem do cliente: "${texto.slice(0, 1500)}"`,
    apiKey
  );
  return r && typeof r === "object" ? r : null;
}

// Reaproveita o motivo que já existe com o mesmo nome (sem diferenciar maiúscula/minúscula, ex.: "bike" criado na mão) e devolve o nome exato.
async function garantirMotivo(nome) {
  const todos = await prisma.motivoPerda.findMany({ select: { nome: true } }).catch(() => []);
  const norm = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
  const existente = todos.find((m) => norm(m.nome) === norm(nome));
  if (existente) return existente.nome;
  await prisma.motivoPerda.create({ data: { nome } }).catch(() => {});
  return nome;
}

// Etiqueta automática "<UF>-<UBER|Comer>-54" (ex.: SP-Comer-54) quando o lead ainda não tem etiqueta:
// a IA descobre o tipo (uber/comerciante) e a UF vem do DDD.
async function aplicarTagPorTipo(contact) {
  const tipo = contact.tipoCliente === "comerciante" ? "comer" : contact.tipoCliente === "uber" ? "uber" : null;
  if (!tipo || !contact.estado) return;
  const ja = await prisma.contact.findUnique({ where: { id: contact.id }, select: { tags: { select: { id: true } } } });
  if (ja?.tags?.length) return;
  const alvo = (contact.estado + "-" + tipo + "-54").toLowerCase();
  const tags = await prisma.tag.findMany();
  const tag = tags.find((t) => String(t.name).replace(/\s+/g, "").toLowerCase() === alvo);
  if (!tag) return;
  await prisma.contact.update({ where: { id: contact.id }, data: { tags: { connect: [{ id: tag.id }] } } });
  logCampoIa(contact.id, "etiqueta", tag.name);
}

async function avisarCnpjInvalido(contact, instance, saved) {
  const recente = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: AVISO_CNPJ_INVALIDO, createdAt: { gt: saved.createdAt } } });
  if (recente) return;
  const { sendWhatsappText } = await import("@/lib/evolution");
  const r = await sendWhatsappText(contact.phone, AVISO_CNPJ_INVALIDO, instance).catch(() => ({ ok: false }));
  await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: AVISO_CNPJ_INVALIDO, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
}

async function perder(contact, etapa, motivo, detalhe, acao, instance, forcar = false) {
  const ehCancelou = motivo === "cancelou";
  motivo = await garantirMotivo(motivo);
  const moveu = await autoMoverVendaPerdida({
    contact,
    currentStage: etapa,
    motivo,
    acaoAuditoria: acao,
    detalheAuditoria: `${contact.name}: ${detalhe} — movido para "Venda perdida" (${motivo})`,
    forcar,
  });
  // Mensagem automática ligada ao motivo (Configurações → Motivos de perda) — mesma regra do
  // movimento manual no Kanban. Antes só o movimento manual enviava.
  if (moveu && instance) {
    const m = await prisma.motivoPerda.findUnique({ where: { nome: motivo }, include: { template: true } }).catch(() => null);
    if (m?.template) await sendTemplateByTitle(m.template.title, contact, instance).catch(() => {});
  }
  if (moveu) {
    const { limparChatDoLead } = await import("@/lib/ia");
    await limparChatDoLead(contact.id);
  }
  // Perda automática pausada (só "cancelou" e 30h em Novo andam sozinhas): o cliente não pode ficar sem
  // resposta, então avisa que a equipe vai analisar o caso (1x a cada 6h).
  if (!moveu && instance && !ehCancelou) {
    const jaDisse = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: TEXTO_EQUIPE_ANALISA, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } } });
    if (!jaDisse) {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, TEXTO_EQUIPE_ANALISA, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: TEXTO_EQUIPE_ANALISA, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    }
  }
  return moveu;
}

const apenasDigitos = (v) => String(v || "").replace(/\D/g, "");

async function preencherFicha(contact, dados) {
  // O cliente responde ao endereço que PEDIMOS: se o modelo classificou no campo errado, corrige pelo pedido atual.
  if (contact.docPedido === "enderecoComercial" && dados.endereco_residencial && !dados.endereco_comercial) {
    dados = { ...dados, endereco_comercial: dados.endereco_residencial, endereco_residencial: null };
  } else if (contact.docPedido === "enderecoResidencial" && dados.endereco_comercial && !dados.endereco_residencial) {
    dados = { ...dados, endereco_residencial: dados.endereco_comercial, endereco_comercial: null };
  }
  const data = {};
  const cpf = apenasDigitos(dados.cpf);
  if (!contact.cpf && cpf.length === 11 && validarCPF(cpf)) data.cpf = cpf;
  const cnpj = apenasDigitos(dados.cnpj);
  if (!contact.cnpj && cnpj.length === 14 && cnpjValido(cnpj)) data.cnpj = cnpj;
  // Endereço: se o que já está salvo é só o CEP, o texto novo (rua/número/bairro) completa com o CEP em vez de ser ignorado.
  const juntaCep = (atual, novo) => {
    const n = String(novo).trim();
    if (soCep(n)) return n;
    const cep = String(atual).replace(/\D/g, "");
    return n.replace(/\D/g, "").includes(cep) ? n : `${n}, CEP ${cep.slice(0, 5)}-${cep.slice(5)}`;
  };
  if (dados.endereco_residencial && (!contact.endereco || soCep(contact.endereco))) data.endereco = (contact.endereco ? juntaCep(contact.endereco, dados.endereco_residencial) : String(dados.endereco_residencial)).slice(0, 500);
  if (dados.endereco_comercial && (!contact.enderecoComercial || soCep(contact.enderecoComercial))) data.enderecoComercial = (contact.enderecoComercial ? juntaCep(contact.enderecoComercial, dados.endereco_comercial) : String(dados.endereco_comercial)).slice(0, 500);
  if (data.endereco === contact.endereco) delete data.endereco;
  if (data.enderecoComercial === contact.enderecoComercial) delete data.enderecoComercial;
  if (!contact.razaoSocial && dados.razao_social) data.razaoSocial = String(dados.razao_social).slice(0, 200);
  if (!contact.comercioDescricao && dados.comercio) data.comercioDescricao = String(dados.comercio).trim().slice(0, 200);
  const placa = String(dados.placa || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!contact.placaVeiculo && /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(placa)) data.placaVeiculo = placa;
  // O nome do lead vem do WhatsApp ("DG", "Vanessa ✨", só o telefone...). Quando o
  // documento revela o nome completo, passa a valer o do documento — a menos que o
  // lead já tenha um nome completo (escrito pela equipe), que nunca é sobrescrito.
  const nomeAtualCompleto = (contact.name || "").trim().split(/\s+/).filter((t) => /^[A-Za-zÀ-ÿ'.-]{2,}$/.test(t)).length >= 2;
  const nomeNovo = String(dados.nome || "").trim();
  if (!nomeAtualCompleto && nomeNovo.split(/\s+/).length >= 2 && /^[A-Za-zÀ-ÿ'. -]+$/.test(nomeNovo)) {
    // Documento vem em CAIXA ALTA ("JOAO DA SILVA"): deixa como nome próprio.
    const arruma = (n) => (n === n.toUpperCase()
      ? n.toLowerCase().replace(/(^|\s)([a-zà-ÿ])/g, (m, e, l) => e + l.toUpperCase()).replace(/\s(Da|De|Do|Das|Dos|E)(?=\s)/g, (m, x) => " " + x.toLowerCase())
      : n);
    data.name = arruma(nomeNovo.replace(/\s+/g, " ")).slice(0, 120);
  }
  // Comércio na residência: o endereço residencial vale como comercial.
  const residencial = data.endereco || contact.endereco;
  if (contact.comercioNaResidencia && residencial && !soCep(residencial) && !contact.enderecoComercial && !data.enderecoComercial) data.enderecoComercial = residencial;
  const campos = Object.keys(data);
  if (!campos.length) return;
  await prisma.contact.update({ where: { id: contact.id }, data });
  Object.assign(contact, data);
  if (data.cpf) import("@/lib/puxadas").then((m) => m.agendarPuxada(contact.id)).catch(() => {});
  for (const c of campos) logCampoIa(contact.id, c, data[c]);
  const marcar = [];
  if (data.cpf) marcar.push("cpf");
  if (data.cnpj) marcar.push("cnpj");
  if (data.endereco && !soCep(data.endereco)) marcar.push("enderecoResidencial", "endereco");
  if (data.enderecoComercial && !soCep(data.enderecoComercial)) marcar.push("enderecoComercial");
  await marcarChecklistDoc(contact.id, marcar).catch(() => {});
}

// Cria os contatos de referência (sem repetir e sem aceitar o telefone do próprio cliente),
// espelha os 3 primeiros nos campos "Parente / Contato 2 / Contato 3" da conferência e
// marca "contatos de referência" no checklist quando chegar a 3.
export async function salvarReferencias(contact, lista) {
  const { normalizeBrPhone } = await import("@/lib/evolution");
  const existentes = await prisma.contatoReferencia.findMany({ where: { contactId: contact.id }, select: { telefone: true } });
  const jaTem = new Set(existentes.map((r) => r.telefone.slice(-8)));
  const proprio = String(contact.phone || "").slice(-8);
  let criou = false;
  for (const c of lista.slice(0, 6)) {
    let tel = normalizeBrPhone(String(c?.telefone || ""));
    if (!tel) {
      // Número sem DDD (ex.: "961902048"): assume o mesmo DDD do próprio cliente.
      const dig = String(c?.telefone || "").replace(/\D/g, "");
      const ddd = String(contact.phone || "").replace(/\D/g, "").replace(/^55/, "").slice(0, 2);
      if ((dig.length === 9 || dig.length === 8) && ddd.length === 2) tel = normalizeBrPhone("55" + ddd + dig);
    }
    if (!tel || jaTem.has(tel.slice(-8))) continue;
    // O contato do comércio costuma ser o próprio número do cliente: vale uma vez só, para comerciante.
    if (tel.slice(-8) === proprio && contact.tipoCliente !== "comerciante") continue;
    const nome = String(c?.nome || "").trim().slice(0, 200) || "Sem nome";
    await prisma.contatoReferencia.create({ data: { contactId: contact.id, nome, telefone: tel } });
    jaTem.add(tel.slice(-8));
    criou = true;
    logCampoIa(contact.id, "contato de referência", `${nome} — ${tel}`);
  }
  if (!criou) return;
  await atualizarMarcaReferencias(contact.id);
}

// Endereço residencial e comercial iguais: copia o que existe para o campo que está vazio.
async function aplicarEnderecoIgual(contact) {
  const data = {};
  const marcar = [];
  if (soCep(contact.enderecoComercial) || soCep(contact.endereco)) return;
  if (contact.enderecoComercial && !contact.endereco) { data.endereco = contact.enderecoComercial; marcar.push("enderecoResidencial"); }
  else if (contact.endereco && !contact.enderecoComercial) { data.enderecoComercial = contact.endereco; marcar.push("enderecoComercial"); }
  if (!Object.keys(data).length) return;
  await prisma.contact.update({ where: { id: contact.id }, data });
  Object.assign(contact, data);
  for (const k of Object.keys(data)) logCampoIa(contact.id, k, data[k]);
  await marcarChecklistDoc(contact.id, marcar).catch(() => {});
}

// Marca o checklist e preenche a ficha a partir de UMA mídia recebida (foto, PDF ou vídeo).
async function aplicarMidia(contact, saved, apiKey) {
  const ehVideo = saved.kind === "document" && String(saved.mimeType || "").startsWith("video/");
  if (ehVideo) {
    limparCategoria(contact.id); // a confirmação não deve repetir o rótulo da foto anterior ("Recebido (foto com o veículo)" para um vídeo)
    // Vídeo não é analisado: vale para o primeiro passo de vídeo ainda pendente.
    const e = await estadoDocumentacao(contact.id);
    const pedido = e?.passos?.find((p) => p.chave === contact.docPedido);
    if (pedido && pedido.tipo === "video") {
      await marcarChecklistDoc(contact.id, [pedido.chave]);
    } else if (pedido && (pedido.chave === "selfieDocumento" || pedido.chave === "selfieVeiculo")) {
      // Cliente mandou a selfie em vídeo (ex.: documento digital ao lado da tela): vale para esse item.
      await marcarChecklistDoc(contact.id, [pedido.chave]);
      contact._categoria = pedido.chave === "selfieDocumento" ? "selfie_documento" : "selfie_veiculo";
    }
    // Vídeo fora de hora (item pedido não é vídeo nem selfie): não marca nada no checklist.
    return;
  }
  const lido = await lerDocumento(contact, saved, apiKey).catch((err) => { console.error("[fluxoIa] documento:", err.message); return null; });
  if (!lido || lido.falhou) { contact._leituraFalhou = true; contact._semLeitura = true; return; } // leitor de imagem fora do ar: a varredura tenta de novo, o cliente não recebe "não consegui identificar"
  contact._categoria = lido.categoria || "outro"; // usado para dizer ao cliente o que foi identificado
  registrarCategoria(contact.id, lido.categoria);
  await preencherFicha(contact, lido.dados).catch(() => {});
  if (lido.marcas.length) await marcarChecklistDoc(contact.id, lido.marcas).catch(() => {});
  if (lido.vinculoPorRg) {
    const tit = "Conferir vínculo pelo RG/CNH (filiação)";
    if (!(await prisma.task.count({ where: { contactId: contact.id, title: tit, done: false } }))) {
      await prisma.task.create({ data: { contactId: contact.id, title: tit, notes: "Cliente enviou o RG/CNH para provar o vínculo com o titular do comprovante: conferir se o nome na filiação bate.", dueDate: new Date(), responsavel: await responsavelTarefasAuto(contact.responsavel) } }).catch(() => {});
    }
  }
  if (lido.cnpjInvalido) logCampoIa(contact.id, "cnpj (lido da imagem, dígitos não conferem — confira na foto)", lido.cnpjInvalido);
  if (lido.genero) {
    await prisma.contact.update({ where: { id: contact.id }, data: { genero: lido.genero } }).catch(() => {});
    logCampoIa(contact.id, "genero", lido.genero);
  }
}

// Fotos/vídeos que o cliente mandou ANTES do atendimento por etapas: lê todas uma única vez
// (silenciosamente) para marcar o checklist e não pedir de novo o que já foi enviado.
async function garantirHistoricoLido(contactId, apiKey, ignorarId) {
  const c = await prisma.contact.findUnique({ where: { id: contactId } });
  if (!c || c.docHistoricoLido) return;
  const midias = await prisma.message.findMany({
    where: { contactId, fromMe: false, kind: { in: ["image", "document"] }, id: { not: ignorarId || "" } },
    orderBy: { createdAt: "asc" },
  });
  for (const m of midias) await aplicarMidia(c, m, apiKey).catch(() => {});
  // Textos antigos com cara de dado (endereço, CPF, CNPJ, "é o mesmo da loja", telefones...).
  const textos = await prisma.message.findMany({
    where: { contactId, fromMe: false, kind: "text", id: { not: ignorarId || "" } },
    orderBy: { createdAt: "asc" },
    select: { body: true },
  });
  const candidatos = textos.filter((t) => /\d{5,}|endere|\brua\b|avenida|\bav\b|cnpj|cpf|mesmo/i.test(t.body || "")).slice(-25);
  for (const t of candidatos) {
    const leitura = await lerMensagem(t.body, "", apiKey).catch(() => null);
    if (!leitura) continue;
    if (leitura.dados && typeof leitura.dados === "object") await preencherFicha(c, leitura.dados).catch(() => {});
    if (Array.isArray(leitura.contatos) && leitura.contatos.length) await salvarReferencias(c, leitura.contatos).catch(() => {});
    if (leitura.endereco_igual === true) await aplicarEnderecoIgual(c).catch(() => {});
  }
  await prisma.contact.update({ where: { id: contactId }, data: { docHistoricoLido: true } });
}

// Ponto de entrada: chamado pelo webhook a cada mensagem RECEBIDA do cliente.
export async function fluxoIa(args) {
  const id = args.contact.id;
  args.instanciaOrigem = args.instance; // número onde o cliente de fato escreveu (a IA responde só pelo de vendas)
  args.instance = await instanciaDaIa(args.instance);
  try {
    const r = await serial(id, () => processar(args));
    // O pedido do próximo documento acontece FORA da fila (espera a rajada de envios acabar).
    if (r && r.perguntar) {
      await perguntarProximo({ contactId: id, instance: args.instance, savedAt: args.saved.createdAt, mudou: r.mudou, retomar: r.retomar, jaEnviou: r.jaEnviou, texto: r.texto, categoria: r.categoria, novasRefs: r.novasRefs, ehMidia: r.ehMidia, preparar: () => garantirHistoricoLido(id, r.apiKey, args.saved.id) });
    }
  } finally {
    // Só marca como tratada se chegou até aqui: se o servidor reiniciar no meio, a varredura retoma.
    if (!args.contact._leituraFalhou) await prisma.contact.updateMany({
      where: { id, OR: [{ iaProcessouAte: null }, { iaProcessouAte: { lt: args.saved.createdAt } }] },
      data: { iaProcessouAte: args.saved.createdAt },
    }).catch(() => {});
  }
}


// ---------------------------------------------------------------------------
// Vídeo que o cliente não consegue gravar agora: a IA pergunta o melhor horário e volta a chamar nele.
// ---------------------------------------------------------------------------
const NL = String.fromCharCode(10);
const RESPOSTA_PAIS = "Pode sim! Como o comprovante está no nome dos seus pais, o nome deles aparece na filiação do seu RG/CNH, que já comprova o vínculo. Me envie o comprovante e depois a foto do seu documento (mostrando a filiação).";
const PERGUNTA_QUEM = "Entendi! No nome de quem está o comprovante? E você consegue comprovar o vínculo com essa pessoa (por exemplo, certidão de nascimento ou casamento, ou o seu RG/CNH com o nome dela na filiação)?";
const PASSOS_VIDEO = ["videoCasa", "videoApp", "videoEstabelecimento"];
const PERGUNTA_HORARIO_V1 = "Tudo bem! Qual o melhor horário para você gravar o vídeo? Me diga o horário (ex.: 18h ou amanhã às 9h) que eu te chamo nessa hora para continuar.";
const PERGUNTA_HORARIO = "Tudo bem! Qual o melhor horário para você me enviar? Me diga o horário (ex.: 18h ou amanhã às 9h) que eu te chamo nessa hora para continuar.";
const PEDIR_HORARIO_DE_NOVO = "Não consegui entender o horário. Pode me dizer só a hora? Ex.: 18h, ou amanhã às 9h.";
const NAO_AGORA_RE = /deixa\s+eu\s+chegar|quando\s+(eu\s+)?chegar|assim\s+que\s+chegar|(estou|to|tô)\s+(no\s+m[eé]dico|dirigindo|a\s+caminho)|(vou|s[oó])\s+poder\s+(mandar|enviar|fazer|gravar)|(t[oô]|estou|to)\s+(trabalhando|dirigindo|na\s+rua|no\s+trabalho|ocupad[oa]|sem\s+tempo)|n[aã]o\s+(estou|to|tô|t[oô])\s+(em\s+casa|no\s+(local|com[eé]rcio|estabelecimento|trabalho|carro))|n[aã]o\s+(consigo|posso|d[aá])\s+(agora|gravar|fazer)|agora\s+n[aã]o|mais\s+tarde|s[oó]\s+(mais\s+tarde|[aà]\s+noite|amanh[aã]|depois)|depois\s+(eu\s+)?(mando|gravo|fa[cç]o)|amanh[aã]|n[aã]o\s+estou\s+em\s+casa|n[aã]o\s+(estou|to|tô)\s+(no|na)\s+(estacionamento|garagem)|(sem|n[aã]o\s+(estou|to|tô)\s+com)\s+(o\s+)?(carro|moto|ve[ií]culo)|(carro|moto|ve[ií]culo)\s+n[aã]o\s+(est[aá]|ta|tá)\s+(aqui|comigo)|s[oó]\s+(pego|busco|retiro)\s+(o\s+)?(carro|moto)/i;

// Lê um horário em português ("18h", "às 9", "amanhã de manhã", "meio dia") e devolve a data (UTC) — horário de Brasília, UTC-3.
export function lerHorarioCombinado(texto, agora = new Date()) {
  const t = String(texto || "").toLowerCase();
  // Prazo relativo: "jajá", "daqui a pouco", "em 30 minutos", "daqui a 2 horas".
  const relMin = t.match(/(?:daqui\s+a|em|dentro\s+de)\s+(\d{1,3})\s*min/);
  const relHora = t.match(/(?:daqui\s+a|em|dentro\s+de)\s+(\d{1,2})\s*horas?/);
  if (relMin) return new Date(agora.getTime() + Number(relMin[1]) * 60e3);
  if (relHora) return new Date(agora.getTime() + Number(relHora[1]) * 3600e3);
  if (/j[aá]\s*j[aá]|daqui\s+a\s+pouco|em\s+instantes|em\s+alguns\s+minutos|daqui\s+uns\s+minutos/.test(t)) return new Date(agora.getTime() + 20 * 60e3);
  let hora = null;
  let min = 0;
  let m = t.match(/(\d{1,2})\s*(?::|h|hs|horas?)\s*(\d{2})?/);
  // Resposta só com o número ("15"): vale como hora cheia entre 6 e 23.
  if (!m && /^\s*\d{1,2}\s*[.!]?\s*$/.test(t) && Number(t) >= 6 && Number(t) <= 23) m = [t, t.trim().replace(/\D/g, "")];
  if (!m) m = t.match(/(?<![a-zà-ÿ])(?:[àa]s?|das|umas|pelas?|por\s+volta\s+das?)\s+(\d{1,2})(?![\d:]|\s*(?:de|\/))/);
  if (!m) m = t.match(/(\d{1,2})\s*(?:da|de|do|pela)\s*(?:manh|tarde|noite)/);
  if (m) { hora = Number(m[1]); min = Number(m[2] || 0); }
  else if (/meio[\s-]?dia/.test(t)) hora = 12;
  else if (/manh[aã]/.test(t)) hora = 9;
  else if (/tarde/.test(t)) hora = 15;
  else if (/noite/.test(t)) hora = 19;
  if (hora == null || hora > 23 || min > 59) return null;
  if (hora < 12 && /tarde|noite/.test(t)) hora += 12;
  else if (hora >= 1 && hora <= 6 && !/manh[aã]|madrugada/.test(t)) hora += 12;
  const br = new Date(agora.getTime() - 3 * 3600e3);
  let dias = /depois\s+de\s+amanh/.test(t) ? 2 : /amanh[aã]/.test(t) ? 1 : 0;
  let alvo = Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), br.getUTCDate() + dias, hora, min) + 3 * 3600e3;
  if (alvo <= agora.getTime() + 5 * 60e3) alvo += 86400e3; // já passou hoje: vale amanhã
  return new Date(alvo);
}

async function processar({ contact, saved, instance, instanciaOrigem, incomingAudio, leadNovo }) {
  const refsAntes = await prisma.contatoReferencia.count({ where: { contactId: contact.id } }).catch(() => 0);
  // O objeto `contact` vem do webhook e pode estar desatualizado quando o cliente manda várias mensagens
  // seguidas (a anterior pode ter acabado de mover o lead para Venda perdida e pausar a IA). Recarrega do banco.
  const atual = await prisma.contact.findUnique({ where: { id: contact.id } }).catch(() => null);
  if (!atual || atual.excluidoEm) return;
  Object.assign(contact, atual);
  const cfg = await getIaConfig();
  if (!cfg || cfg.iaGlobalPausada || contact.iaPausada || !cfg.deepinfraApiKey) return;
  const apiKey = cfg.deepinfraApiKey;

  let etapa = await prisma.stage.findUnique({ where: { id: contact.stageId } });
  // Fornecedor (Renato, 19/12/2026): contato pessoal, não é cliente. Só entra ali à mão, e a IA não mexe nele.
  if (etapa?.name === "Fornecedor") return;
  // Cliente já em Análise perguntando de prazo/retorno: responde que estamos analisando (1x a cada 3h). Em Vídeo chamada a IA fica quieta.
  const soAgradece = /^(ok|okay|blz|beleza|certo|combinado|t[aá]|t[aá]\s+bom|show|valeu|obrigad[oa]|muito\s+obrigad[oa]|brigad[oa]|obg|👍|🙏|[\s.!,]+)+$/i.test(String(saved.body || "").trim());
  if (etapa && (etapa.name === "Análise" || etapa.name === "Vídeo chamada") && !soAgradece && (saved.kind === "image" || saved.kind === "document" || /(demora|retorno|resposta|quanto\s+tempo|ainda\s+hoje|hoje\s*\?|aguardando|novidade|alguma\s+not[ií]cia|e\s+a[ií]\s*\?|\?|mandei|enviei)/i.test(String(saved.body || "")))) {
    // Em "Vídeo chamada" o cliente está sendo atendido pelo cobrador/equipe (horário, vídeo): a IA não manda "estamos analisando".
    if (etapa.name === "Vídeo chamada") return;
    // Fora do horário da análise (09:00-11:00 em dia útil): diz quando ela acontece, em vez de "estamos analisando".
    let resp = "Estamos analisando o seu caso e logo entraremos em contato com o resultado.";
    if (etapa.name === "Análise") {
      const fd = await import("@/lib/fluxoDuvida");
      const BR = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short", hour: "numeric", hour12: false }).formatToParts(new Date());
      const dia = BR.find((x) => x.type === "weekday")?.value;
      const h = Number(BR.find((x) => x.type === "hour")?.value) % 24;
      if (fd.analiseForaDoHorario()) resp = fd.TEXTO_ANALISE_FORA_HORARIO;
      else if (fd.analiseForaDaJanelaDiaria()) resp = h < 9 ? fd.TEXTO_ANALISE_FORA_DA_JANELA : `Nossas análises são das 09:00 às 11:00, amanhã às 09:00 iniciamos sua análise.`;
    }
    const ja = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: resp, createdAt: { gte: new Date(Date.now() - 3 * 3600e3) } } });
    // Uma pessoa (cobrador/atendente) falou com o cliente nas últimas 2h: o cliente está respondendo a ela, a IA não interfere.
    const humanoAgora = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, enviadoPor: { notIn: ["IA", "Automático", "Agendada"] }, createdAt: { gte: new Date(Date.now() - 2 * 3600e3) } } });
    // Cliente que escreveu no número de cobrança (conversando com o cobrador) não recebe resposta da IA pelo número de vendas: parecia outra pessoa respondendo.
    const escreveuEmOutroNumero = !!instanciaOrigem && instanciaOrigem !== instance;
    if (!ja && !humanoAgora && !escreveuEmOutroNumero) {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, resp, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    }
    return;
  }
  if (!etapa || !ETAPAS_FUNIL.includes(etapa.name)) return; // só mexe de Novo até Documentação

  // Uma pessoa (cobrador/atendente, pelo celular ou pelo sistema) foi a última a falar com o lead nas últimas 24h e o lead ainda
  // está em Novo/Em conversa: é conversa humana (ex.: cliente pagando com o cobrador), a IA não responde nem manda para Venda perdida.
  // Também vale em Documentação quando o funil nem começou (sem tipo nem item pedido): o cliente só mandou um comprovante/foto à pessoa (Kauane Antunes).
  if (etapa.name === "Novo" || etapa.name === "Em conversa" || (etapa.name === "Documentação" && !contact.docPedido && !contact.tipoCliente)) {
    const ultimaNossa = await prisma.message.findFirst({ where: { contactId: contact.id, fromMe: true, id: { not: saved.id } }, orderBy: { createdAt: "desc" }, select: { enviadoPor: true, createdAt: true } });
    if (ultimaNossa && !["IA", "Automático", "Agendada"].includes(ultimaNossa.enviadoPor || "IA") && Date.now() - ultimaNossa.createdAt.getTime() < 24 * 3600e3) {
      // Conversa de verdade = pelo menos 2 mensagens humanas nas últimas 24h (uma só pode ser um envio manual de modelo).
      const humanas = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, enviadoPor: { notIn: ["IA", "Automático", "Agendada"] }, createdAt: { gte: new Date(Date.now() - 24 * 3600e3) } } });
      if (humanas >= 2) return;
    }
  }

  // Arquivo que o sistema não conseguiu receber (grande demais, formato não aceito ou falha no download): avisa o cliente em vez de
  // pedir o mesmo item de novo sem explicar (o cliente achava que já tinha enviado e chegou a desistir).
  if (saved.kind === "text" && /^\[(image|video|audio|document|sticker)\w* recebido — (arquivo recusado|não foi possível baixar)/i.test(String(saved.body || ""))) {
    const aviso = "Não consegui receber esse arquivo (pode ser grande demais ou de um formato que eu não abro) 😕 Pode enviar de novo? Se for vídeo, tente gravar um pouco mais curto, ou envie como foto/print.";
    const ja = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: aviso, createdAt: { gte: new Date(Date.now() - 10 * 60e3) } } });
    if (!ja) {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, aviso, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: aviso, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    }
    return;
  }

  // Estado (UF) pelo DDD do WhatsApp — tabela oficial, sem adivinhar. Só preenche se vazio.
  if (!contact.estado) {
    const uf = ufDoWhatsapp(contact.phone);
    if (uf) {
      await prisma.contact.update({ where: { id: contact.id }, data: { estado: uf } }).catch(() => {});
      contact.estado = uf;
      logCampoIa(contact.id, "estado", uf);
    }
  }

  // Quantos passos do checklist estavam prontos antes desta mensagem (pra saber se ela avançou algo).
  const antes = (await estadoDocumentacao(contact.id))?.feitos.size || 0;

  // Texto da mensagem (áudio vira texto)
  let texto = saved.kind === "text" ? saved.body || "" : "";
  if (saved.kind === "audio" && incomingAudio) {
    const t = await transcribeAudio(incomingAudio.base64, incomingAudio.mimetype, apiKey).catch(() => null);
    if (t) {
      texto = t;
      await prisma.message.update({ where: { id: saved.id }, data: { body: t } }).catch(() => {});
    }
  }

  // 1) Cliente respondeu à nossa mensagem → "Em conversa"
  if (etapa.name === "Novo" && !leadNovo) {
    const jaFalamos = await prisma.message.count({ where: { contactId: contact.id, fromMe: true } });
    if (jaFalamos > 0 && (await moveContactStage(contact.id, "Em conversa", instance).catch(() => false))) {
      const nova = await prisma.stage.findFirst({ where: { name: "Em conversa" } });
      if (nova) { etapa = nova; contact.stageId = nova.id; }
    }
  }

  // Comerciante escreve "Contato do comércio: 1399... (somente ligações) 1298... whatsapp": salva um número como referência "Comércio"
  // (o que está marcado como whatsapp; senão o primeiro). Antes o modelo às vezes não pegava e a IA seguia sem o contato do comércio.
  if (contact.docPedido === "referencias" && contact.tipoCliente === "comerciante" && texto) {
    const m = /contato\s+(?:do\s+|de\s+)?com[eé]rc(?:io|ial)\s*:?\s*([^\n]{6,200})/i.exec(texto);
    if (m) {
      const nums = [...m[1].matchAll(/\d[\d\s().-]{7,}\d/g)].map((x) => ({ n: x[0], depois: m[1].slice(x.index + x[0].length, x.index + x[0].length + 25) }));
      const escolhido = nums.find((x) => /whats|zap/i.test(x.depois)) || nums[0];
      if (escolhido) await salvarReferencias(contact, [{ nome: "Comércio", telefone: escolhido.n.replace(/\D/g, "") }]).catch(() => {});
    }
  }

  // Comerciante diz que o contato do comércio é o próprio número dele
  const contatoComercialEhOMeu = /(contato|n[uú]mero|telefone)\s+(do\s+)?com[eé]rc(io|ial)(al)?[^.!?]*(é\s+o\s+meu|meu\s+mesmo|mesmo\s+(n[uú]mero|telefone)|é\s+este|é\s+esse)|(contato|n[uú]mero|telefone)\s+comercial\s+é\s+o\s+meu/i.test(String(texto || ""));
  // Comerciante diz que o comércio não tem telefone: vale o próprio número dele como contato do comércio.
  if (contact.docPedido === "referencias" && contact.tipoCliente === "comerciante" && (contatoComercialEhOMeu || /com[eé]rcio[^.!?]*(n[aã]o\s+(tem|tenho)|sem)\s+(telefone|n[uú]mero|contato|whats)/i.test(String(texto || "")) || /(contato|n[uú]mero|telefone)\s+(de|do)\s+com[eé]rcio\s+n[aã]o\s+(tem|tenho)/i.test(String(texto || "")))) {
    await salvarReferencias(contact, [{ nome: "Comércio (número do cliente)", telefone: contact.phone }]).catch(() => {});
  }

  // Cliente diz que já mandou o item pedido → perguntarProximo explica o que ainda falta.
  {
    const ultNossa = await prisma.message.findFirst({ where: { contactId: contact.id, fromMe: true }, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
    const recentes = await prisma.message.findMany({ where: { contactId: contact.id, fromMe: false, kind: "text", createdAt: { gt: ultNossa?.createdAt || new Date(0) } }, select: { body: true }, take: 5 });
    if (recentes.some((m) => /j[aá]\s+(enviei|mandei|foi|enviado|mandado)/i.test(String(m.body || "")))) contact._jaEnviou = true;
  }

  // 2) Leitura do que o cliente escreveu
  let leitura = null;
  let ultimaNossaTexto = "";
  if (texto.trim()) {
    const ultima = await prisma.message.findFirst({
      where: { contactId: contact.id, fromMe: true },
      orderBy: { createdAt: "desc" },
      select: { body: true },
    });
    ultimaNossaTexto = ultima?.body || "";
    leitura = await lerMensagem(texto, ultima?.body, apiKey);
    if (!leitura) contact._leituraFalhou = true; // modelo indisponível: a varredura tenta de novo depois
  }

  // Pedimos o CPF e o cliente mandou só números com tamanho errado → avisa (o modelo nem sempre trata).
  if (contact.docPedido === "cpf" && !contact.cpf && /^[\d.\-\s]+$/.test(texto.trim())) {
    const dig = texto.replace(/\D/g, "");
    if (dig.length >= 8 && dig.length !== 14 && (dig.length !== 11 || !validarCPF(dig))) {
      const jaAvisou = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: AVISO_CPF_INVALIDO, createdAt: { gt: saved.createdAt } } });
      if (!jaAvisou) {
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, AVISO_CPF_INVALIDO, instance).catch(() => ({ ok: false }));
        await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: AVISO_CPF_INVALIDO, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
      }
      return;
    }
  }

  // Documentação: CNPJ que não existe ou endereço comercial diferente do endereço do CNPJ → Venda perdida.
  if (etapa?.name === "Documentação" && contact.cnpj) {
    const conf = await import("@/lib/cnpja").then((m) => m.conferirCnpjDoLead(contact.id)).catch(() => null);
    if (conf?.cnpjInvalido) {
      await import("@/lib/cnpja").then((m) => m.descartarCnpjInvalido(contact.id)).catch(() => {});
      contact.cnpj = null;
      await avisarCnpjInvalido(contact, instance, saved);
      return;
    }
    if (conf) {
      await import("@/lib/cnpja").then((m) => m.garantirMotivoPerda(conf.motivo)).catch(() => {});
      await perder(contact, etapa, conf.motivo, conf.detalhe, conf.acao, instance, true);
      return;
    }
  }

  // Pedimos os contatos de referência e o cliente diz que não tem (e ainda não mandou nenhum): suspeita de fraude → Venda perdida.
  if (contact.docPedido === "referencias" && texto && !leadNovo) {
    const semContato = /n[aã]o\s+(tenho|possuo|vou\s+passar|quero\s+passar|posso\s+passar|vou\s+informar|consigo\s+passar)[^.!?]{0,30}(contato|refer[eê]ncia|ningu[eé]m|telefone|n[uú]mero)|ningu[eé]m\s+(pra|para)\s+(indicar|passar)|sem\s+contatos?\s*(de\s+refer[eê]ncia)?\s*$/i.test(texto);
    if (semContato && (await prisma.contatoReferencia.count({ where: { contactId: contact.id } })) === 0) {
      await perder(contact, etapa, "Suspeita de fraude", "disse que não tem contatos de referência", "auto_venda_perdida_sem_referencia", instance, true);
      return;
    }
  }

  // "Não" em resposta ao follow-up automático ("?", "Vai querer dar segmento?"...) é desistência, não resposta ao item pedido: sem esta checagem
  // quem dizia "Não" ao "Vai querer dar segmento?" era perdido como "Suspeita de fraude" / "Sem ponto fixo" (William Neffe).
  const ultimaNossaMsg = await prisma.message.findFirst({ where: { contactId: contact.id, fromMe: true, id: { not: saved.id } }, orderBy: { createdAt: "desc" }, select: { body: true } });
  const respondeAoFollowUp = !!ultimaNossaMsg && (ultimaNossaMsg.body === "?" || ultimaNossaMsg.body === FOLLOW_2 || ultimaNossaMsg.body === FOLLOW_3);

  // Pedimos o print da conversa com parente e o cliente diz que não tem conversa com parente: suspeita de fraude → Venda perdida.
  if (contact.docPedido === "conversaParentes" && saved.kind === "text" && texto && !respondeAoFollowUp) {
    const naoTem = /(n[aã]o\s+(tenho|possuo|converso|falo|tem|existe)|nunca\s+(converso|falo)|sem\s+conversa)/i.test(texto) || /^\s*n[aã]o[\s.!]*$/i.test(texto);
    const eAdiamento = /(agora|momento|depois|mais\s+tarde|amanh|aqui|esse\s+celular|outro\s+celular|apagu|perd|troquei|formatei)/i.test(texto);
    const soAntiga = /(10\s*dias|dias|recente|antig|velh|h[aá]\s+mais)/i.test(texto);
    if (naoTem && soAntiga && !eAdiamento) {
      const resp = "Sem problema! Mande uma mensagem agora para um parente (por exemplo: \"oi, tudo bem?\") e me envie o print dessa conversa 😊";
      const ja = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: resp, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } } });
      if (!ja) {
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, resp, instance).catch(() => ({ ok: false }));
        await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
      }
      return;
    }
    if (naoTem && !eAdiamento) {
      await perder(contact, etapa, "Suspeita de fraude", "disse que não tem conversa com parente", "auto_venda_perdida_sem_conversa_parente", instance, true);
      return;
    }
  }

  // Comerciante pedido de rede social/fachada responde que não tem (nem uma coisa nem outra): sem ponto fixo → Venda perdida.
  if (contact.docPedido === "redeSocial" && contact.tipoCliente === "comerciante" && saved.kind === "text" && texto && !respondeAoFollowUp) {
    const semNada = /^\s*(n[aã]o|nao)(\s+(tenho|uso|possuo|tem))?(\s+(nenhum[ao]?|nada|n[aã]o))?[\s.!]*$/i.test(texto) || /n[aã]o\s+tenho\s+(rede\s+social|instagram|fachada|nada)/i.test(texto) && /fachada|nada|nenhum/i.test(texto);
    if (semNada) {
      await perder(contact, etapa, "Sem ponto fixo", "comerciante sem rede social nem fachada", "auto_venda_perdida_sem_presenca", instance, true);
      return;
    }
  }

  // Mensagem repetida várias vezes pelo "cliente" (resposta automática de outro WhatsApp Business, robô): 3 ou mais iguais → Venda perdida (cancelou).
  // Cartão de contato ("📇 Contato enviado: …") reenviado não é robô: o cliente repete as referências até a IA aceitar.
  if (saved.kind === "text" && texto && texto.trim().length >= 15 && !/^\s*📇/.test(texto) && !/(humano|atendente|pessoa|algu[eé]m|falar\s+com)/i.test(texto)) {
    const repetidas = await prisma.message.count({ where: { contactId: contact.id, fromMe: false, kind: "text", body: saved.body, createdAt: { gte: new Date(Date.now() - 3 * 86400e3) } } });
    if (repetidas >= 3) {
      await perder(contact, etapa, "cancelou", "mensagem repetida " + repetidas + "x pelo contato (resposta automática/robô)", "auto_venda_perdida_mensagem_repetida", instance, true);
      return;
    }
  }

  // Cliente pergunta se pode mandar/escutar áudio: responde que sim e não segue o fluxo nessa mensagem.
  if (saved.kind === "text" && texto && /(pode|posso|d[aá]\s+pra|tem\s+como|aceita)[^.!?]{0,25}(escut|ouvir|mandar|enviar|gravar|falar)[^.!?]{0,15}[aá]udio|[aá]udio\s+(pode|serve|tudo\s+bem|[eé]\s+ok)|pode\s+ser\s+(por\s+|em\s+)?[aá]udio/i.test(texto)) {
    const resp = "Pode sim! Pode mandar áudio que eu escuto 😊";
    const { sendWhatsappText } = await import("@/lib/evolution");
    const r = await sendWhatsappText(contact.phone, resp, instance).catch(() => ({ ok: false }));
    await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    return;
  }

  // Cliente manda a chave Pix antes de terminar a documentação: guarda na ficha (chave e nome do titular) e segue o fluxo.
  if (saved.kind === "text" && texto) {
    const chaveRe = /([\w.+-]+@[\w-]+\.[\w.]+)|(\b\d{11}\b)|(\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}\b)|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;
    const m = texto.match(chaveRe);
    if (m && /pix|chave/i.test(texto) && !contact.pixChave) {
      await prisma.contact.update({ where: { id: contact.id }, data: { pixChave: m[0].trim() } }).catch(() => {});
      contact.pixChave = m[0].trim();
      logCampoIa(contact.id, "pixChave", m[0].trim());
    } else if (contact.pixChave && !contact.pixNomeCompleto && /^[A-Za-zÀ-ÿ'. ]{5,80}$/.test(texto.trim()) && texto.trim().split(/\s+/).length >= 2 && !contact.docPedido?.startsWith("endereco")) {
      const ant = await prisma.message.findFirst({ where: { contactId: contact.id, fromMe: false, id: { not: saved.id }, createdAt: { lt: saved.createdAt } }, orderBy: { createdAt: "desc" }, select: { body: true } });
      if (ant && chaveRe.test(String(ant.body || "")) && /pix|chave/i.test(String(ant.body || ""))) {
        await prisma.contact.update({ where: { id: contact.id }, data: { pixNomeCompleto: texto.trim() } }).catch(() => {});
        contact.pixNomeCompleto = texto.trim();
        logCampoIa(contact.id, "pixNomeCompleto", texto.trim());
      }
    }
    if (/posso\s+(mandar|enviar|passar)[^.!?]{0,15}(chave|pix)/i.test(texto)) {
      const resp = "Pode sim! Pode me enviar a chave Pix e o nome do titular que eu anoto. Vamos continuar a documentação primeiro 😊";
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, resp, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
      return;
    }
  }

  // Referências: cliente pergunta se pode ser mãe/irmã/familiar → pode.
  if (contact.docPedido === "referencias" && saved.kind === "text" && texto && /(pode\s+ser|serve|vale|pode)/i.test(texto) && /(m[aã]e|irm[aã]|pai|tio|tia|famil|amig|prim|filh|espos|marid|av[oó])/i.test(texto) && /\?|pode\s+ser|serve/i.test(texto)) {
    const resp = "Pode sim! Podem ser familiares ou amigos que te conhecem. Me envie o contato (nome e telefone) de cada um e também o contato do seu comércio 😊";
    const ja = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: resp, createdAt: { gte: new Date(Date.now() - 3 * 3600e3) } } });
    if (!ja) {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, resp, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    }
    return;
  }

  // Sem vínculo com o dono do comprovante → Venda perdida (sem documento).
  if (saved.kind === "text" && texto && /(n[aã]o\s+tenho\s+v[ií]nculo|sem\s+v[ií]nculo|n[aã]o\s+(tem|existe)\s+v[ií]nculo)/i.test(texto) && (contact.comprovanteDeTerceiro || contact.docPedido === "comprovanteResidencia" || contact.docPedido === "vinculoFamiliar")) {
    await perder(contact, etapa, "Sem documento", "sem vínculo com o titular do comprovante", "auto_venda_perdida_sem_documentacao", instance, true);
    return;
  }

  // Motorista sem rede social: segue o fluxo (marca o item) e a equipe confere.
  if (contact.docPedido === "redeSocial" && (contact.tipoCliente === "uber" || contact.tipoCliente === "motoboy") && saved.kind === "text" && texto && /^\s*(n[aã]o|nao)(\s+(tenho|uso|possuo|tem))?(\s+(rede\s+social|instagram|facebook|nenhum[a]?|nada))?[\s.!]*$/i.test(texto)) {
    await marcarChecklistDoc(contact.id, ["redeSocial"]).catch(() => {});
    const tit = "Motorista sem rede social — conferir";
    if (!(await prisma.task.count({ where: { contactId: contact.id, title: tit, done: false } }))) {
      await prisma.task.create({ data: { contactId: contact.id, title: tit, notes: "Cliente disse que não tem rede social; o item foi liberado para seguir o cadastro.", dueDate: new Date(), responsavel: await responsavelTarefasAuto(contact.responsavel) } }).catch(() => {});
    }
  }

  // Vídeo da tela do app: cliente diz que não consegue gravar a tela / precisa de outro celular → a equipe orienta (antes a IA só repetia o pedido).
  if (contact.docPedido === "videoApp" && texto && /(n[aã]o\s+(tem|tenho|consigo|sei|d[aá])[^.!?]{0,50}(grava|filmar|tela)|outro\s+celular|n[aã]o\s+tem\s+como\s+(filmar|gravar|fazer))/i.test(texto)) {
    const resp = "Entendi! Vou pedir para a nossa equipe te orientar sobre esse vídeo, tá bom? Já já retornamos.";
    const ja = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: resp, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } } });
    if (!ja) {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, resp, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } }).catch(() => {});
      const tit = "Cliente não consegue gravar o vídeo da tela do app — orientar";
      if (!(await prisma.task.count({ where: { contactId: contact.id, title: tit, done: false } }))) {
        await prisma.task.create({ data: { contactId: contact.id, title: tit, notes: String(texto).slice(0, 300), dueDate: new Date(), responsavel: await responsavelTarefasAuto(contact.responsavel) } }).catch(() => {});
      }
    }
    return;
  }

  // Comprovante: cliente só tem conta de internet / está esperando a conta chegar → vale internet, luz ou água (a mais recente).
  if (contact.docPedido === "comprovanteResidencia" && saved.kind === "text" && texto && /internet|\bnet\b|fibra|wi-?fi|conta\s+chegar|chegar\s+(no\s+)?e-?mail|s[oó]\s+tenho\s+d[eo]\s+(agosto|julho|setembro|m[eê]s)|do\s+meu\s+(cel|cll|celular|telefone)|conta\s+d[eo]\s+(celular|telefone)|(fatura|conta)\s+(do\s+|de\s+)?(telefone|celular|internet)|n[aã]o\s+tenho\s+(nenhum\s+|esses\s+tipos\s+de\s+)?comprovante|n[aã]o\s+tenho\s+(luz|[aá]gua|conta)/i.test(texto) && !/n[aã]o\s+(est[aá]|[eé]).{0,20}nome|nome\s+d[aeo]s?\s/i.test(texto)) {
    const resp = "Pode ser conta de luz, água, internet ou do celular, a mais recente que você tiver. Quando puder, me envie a foto ou o PDF 😊";
    const ja = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: resp, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } } });
    // Já dissemos que internet/celular vale e o cliente segue sem nenhuma conta → Venda perdida (sem documento).
    if (ja && /(n[aã]o\s+(tenho|pago|possuo)|nenhum|nada|\bn\s+tenho)/i.test(texto) && !/(internet|\bnet\b|cel|telefone|fibra)/i.test(texto)) {
      await perder(contact, etapa, "Sem documento", "não tem nenhum comprovante (nem luz, água, internet ou celular)", "auto_venda_perdida_sem_documentacao", instance, true);
      return;
    }
    if (!ja) {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, resp, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    }
    return;
  }

  // Comprovante "não é no meu nome" sem dizer de quem: pergunta no nome de quem está e se dá para comprovar o vínculo.
  if (contact.docPedido === "comprovanteResidencia" && saved.kind === "text" && texto && !contact.comprovanteDeTerceiro) {
    const ultNossa = await prisma.message.findFirst({ where: { contactId: contact.id, fromMe: true }, orderBy: { createdAt: "desc" }, select: { body: true } });
    const eresposta = String(ultNossa?.body || "") === PERGUNTA_QUEM;
    const naoMeuNome = /(n[aã]o\s+(est[aá]|[eé]|tenho|tem|sou|ta|tá)[^.!?]{0,40}\bnome)|(\bn\s*[eé]\s+(no\s+)?(me?u\s+|nomeu\s+)?nome)|(nome\s+n[aã]o\s+[eé]\s+(o\s+)?meu)/i.test(texto);
    const mencionaParente = FAMILIAR_RE.test(texto);
    const enviarIa = async (corpo) => {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, corpo, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: corpo, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    };
    if (eresposta && /^\s*(n[aã]o|nao|nenhum|n[aã]o\s+(tenho|consigo|d[aá]|tem))/i.test(texto) && !mencionaParente) {
      await perder(contact, etapa, "Sem documento", "não tem comprovante em nome de ninguém que possa comprovar vínculo", "auto_venda_perdida_sem_documentacao", instance, true);
      return;
    }
    if (naoMeuNome && !mencionaParente && !eresposta) {
      await enviarIa(PERGUNTA_QUEM);
      return;
    }
  }

  // Vínculo: casal sem certidão de casamento pergunta se serve a identidade do filho com os nomes dos pais → serve, pode seguir.
  if (contact.docPedido === "vinculoFamiliar" && saved.kind === "text" && texto && /(identidade|rg|documento|certid[aã]o)[^.!?]{0,40}(dele|dela|filh)|nomes?\s+(dos\s+)?(pais|nossos)|filia[cç][aã]o/i.test(texto) && /(pode|serve|vale|aceita)/i.test(texto) && /(filh|dele|dela|nossos\s+nomes|pais)/i.test(texto)) {
    const resp = "Pode sim! A identidade (RG) do seu filho com o nome de vocês na filiação serve para comprovar o vínculo. Pode me enviar a foto 😊";
    const ja = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: resp, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } } });
    if (!ja) {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, resp, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: resp, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    }
    return;
  }

  // CNPJ desativado/baixado/inapto equivale a não ter CNPJ → Venda perdida (Sem CNPJ).
  const cnpjInativoRe = /cnpj\s+(est[aá]\s+|ficou\s+|foi\s+)?(desativad|baix|inapt|cancelad|suspens|irregular)|cnpj[^.!?]{0,30}(n[aã]o\s+(est[aá]|t[aá]|ta|[eé])\s+(mais\s+)?ativ|inativ)/i;
  // No passo do CNPJ, "não tá ativo mais" / "inativo" (mesmo em mensagem separada de "meu CNPJ") também vale como CNPJ inativo: antes a IA respondia uma coisa e perdia o lead segundos depois (Juliana Amaral).
  const inativoCurto = /^\s*(n[aã]o\s+(est[aá]|t[aá]|ta)\s+(mais\s+)?ativ|inativ|j[aá]\s+(foi\s+)?baix)/i.test(String(texto || ""));
  let cnpjInativoSolto = false;
  if (inativoCurto && saved.kind === "text") {
    const antes = await prisma.message.findFirst({ where: { contactId: contact.id, fromMe: false, kind: "text", createdAt: { gt: new Date(Date.now() - 3 * 60000), lt: saved.createdAt || new Date() } }, orderBy: { createdAt: "desc" }, select: { body: true } });
    cnpjInativoSolto = !!(antes && /cnpj/i.test(antes.body || ""));
  }
  if (saved.kind === "text" && texto && (cnpjInativoRe.test(texto) || cnpjInativoSolto)) {
    await perder(contact, etapa, "Sem CNPJ", "CNPJ desativado/baixado", "auto_venda_perdida_sem_cnpj", instance, true);
    return;
  }

  // Pedimos o documento de vínculo e o cliente diz que não tem → Venda perdida (sem documentação).
  if (contact.docPedido === "vinculoFamiliar" && !contact.comprovanteDosPais && saved.kind === "text" && texto) {
    const naoTemDoc = /n[aã]o\s+(tenho|possuo|consigo|tem|existe)/i.test(texto) && !/(agora|momento|depois|mais\s+tarde|amanh|aqui|no\s+celular|em\s+casa)/i.test(texto);
    if (naoTemDoc) {
      await perder(contact, etapa, "Sem documento", "não tem o documento que comprova o vínculo", "auto_venda_perdida_sem_documentacao", instance, true);
      return;
    }
  }

  // Vídeo pendente e o cliente não consegue gravar agora → pergunta o melhor horário; quando ele responde, agenda a volta.
  if (contact.docPedido && contact.docPedido !== "referencias" && saved.kind === "text" && texto) {
    // Ignora os follow-ups automáticos ("?", "Vai querer dar segmento?"...) ao ver qual foi a última pergunta de verdade.
    const nossasRecentes = await prisma.message.findMany({ where: { contactId: contact.id, fromMe: true }, orderBy: { createdAt: "desc" }, take: 6, select: { body: true, createdAt: true } });
    const ultimoTexto = String(nossasRecentes.find((m) => ![ "?", FOLLOW_2, FOLLOW_3 ].includes(String(m.body || "").trim()))?.body || "");
    const enviarIa = async (corpo) => {
      const { sendWhatsappText } = await import("@/lib/evolution");
      const r = await sendWhatsappText(contact.phone, corpo, instance).catch(() => ({ ok: false }));
      await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: corpo, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
    };
    // Cliente mandou só um LINK (drive, youtube, galeria...) num passo de documento: não abrimos links, pedimos o arquivo direto no chat.
    if (texto && saved.kind === "text" && /^\s*https?:\/\/\S+\s*$/i.test(texto) && contact.docPedido && contact.docPedido !== "redeSocial" && contact.docPedido !== "concluido") {
      await enviarIa("Não consigo abrir links por aqui. Pode enviar o arquivo direto no chat (foto, print ou vídeo)? 😊");
      return;
    }
    const agendarRetorno = async (quando) => {
      const numero = await prisma.whatsappNumber.findFirst({ where: { instance } });
      const passo = [...PASSOS_DOC.uber, ...PASSOS_DOC.comerciante].find((p) => p.chave === contact.docPedido);
      if (numero) {
        await prisma.mensagemAgendada.create({ data: { contactId: contact.id, numeroId: numero.id, corpo: "Oi! Chegou o horário que combinamos 😊 Consegue enviar agora?" + NL + NL + "✅ " + (passo?.pedido || "o item pendente"), dataHora: quando } });
        await prisma.contact.update({ where: { id: contact.id }, data: { naoPerturbarAte: new Date(quando.getTime() - 60e3) } }).catch(() => {});
      }
      const hhmm = new Date(quando.getTime() - 3 * 3600e3);
      const hh = String(hhmm.getUTCHours()).padStart(2, "0") + ":" + String(hhmm.getUTCMinutes()).padStart(2, "0");
      const hoje = new Date(Date.now() - 3 * 3600e3).getUTCDate() === hhmm.getUTCDate();
      await enviarIa("Combinado! Te chamo " + (hoje ? "hoje" : "amanhã") + " às " + hh + " para continuarmos 😊");
      logCampoIa(contact.id, "retorno agendado", quando.toISOString());
    };
    if (ultimoTexto === PERGUNTA_HORARIO || ultimoTexto === PERGUNTA_HORARIO_V1 || ultimoTexto === PEDIR_HORARIO_DE_NOVO) {
      const quando = lerHorarioCombinado(texto);
      if (quando) {
        const numero = await prisma.whatsappNumber.findFirst({ where: { instance } });
        const passo = [...PASSOS_DOC.uber, ...PASSOS_DOC.comerciante].find((p) => p.chave === contact.docPedido);
        if (numero) {
          await prisma.mensagemAgendada.create({ data: { contactId: contact.id, numeroId: numero.id, corpo: "Oi! Chegou o horário que combinamos 😊 Consegue enviar agora?" + NL + NL + "✅ " + (passo?.pedido || "o item pendente"), dataHora: quando } });
          // Sem follow-up ("?") até a hora combinada.
          await prisma.contact.update({ where: { id: contact.id }, data: { naoPerturbarAte: new Date(quando.getTime() - 60e3) } }).catch(() => {});
        }
        const hhmm = new Date(quando.getTime() - 3 * 3600e3);
        const hh = String(hhmm.getUTCHours()).padStart(2, "0") + ":" + String(hhmm.getUTCMinutes()).padStart(2, "0");
        const hoje = new Date(Date.now() - 3 * 3600e3).getUTCDate() === hhmm.getUTCDate();
        await enviarIa("Combinado! Te chamo " + (hoje ? "hoje" : "amanhã") + " às " + hh + " para continuarmos 😊");
        logCampoIa(contact.id, "retorno agendado", quando.toISOString());
        return;
      }
      if (ultimoTexto === PERGUNTA_HORARIO || ultimoTexto === PERGUNTA_HORARIO_V1) {
        // O cliente costuma mandar a frase em 2 mensagens seguidas: se a pergunta saiu há menos de 3 min, espera a resposta dele em vez de repetir.
        const perguntaRecente = nossasRecentes.find((m) => String(m.body || "").trim() === ultimoTexto.trim());
        if (perguntaRecente?.createdAt && saved.createdAt && new Date(saved.createdAt).getTime() <= new Date(perguntaRecente.createdAt).getTime() + 15e3) return;
        await enviarIa(PEDIR_HORARIO_DE_NOVO);
        return;
      }
    } else if (NAO_AGORA_RE.test(texto) && !texto.includes("?") && !/di[aá]ri|semanal|quinzenal|mensal|desist|cancel|n[aã]o\s+quero/i.test(texto)) {
      // Já disse o horário na mesma frase ("só vou poder mandar às 15:00"): agenda direto, sem perguntar de novo.
      const jaDisse = /\d\s*(h|:|horas)|\b(meio[\s-]?dia|meia[\s-]?noite)\b|amanh[aã]\s+(cedo|de\s+manh[aã]|[aà]\s+tarde|[aà]\s+noite)/i.test(texto) ? lerHorarioCombinado(texto) : null;
      if (jaDisse) { await agendarRetorno(jaDisse); return; }
      await enviarIa(PERGUNTA_HORARIO);
      return;
    }
  }

  // Cliente mandou a LOCALIZAÇÃO do WhatsApp quando pedimos um endereço: vale como endereço (nome do local + rua, ou o link do mapa).
  if (saved.kind === "location" && (contact.docPedido === "enderecoComercial" || contact.docPedido === "enderecoResidencial")) {
    const end = String(saved.body || "").replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim() || ("Localização: " + (String(saved.body || "").match(/https?:\/\/\S+/) || [""])[0]);
    if (end.length >= 8) await preencherFicha(contact, contact.docPedido === "enderecoComercial" ? { endereco_comercial: end } : { endereco_residencial: end }).catch(() => {});
  }

  // Placa digitada: quando pedimos a placa aceita em qualquer lugar da mensagem; fora disso, só se a mensagem for a placa.
  if (!contact.placaVeiculo && texto) {
    const re = /(?<![A-Za-z0-9])([A-Za-z]{3}-?\d[A-Za-z0-9]\d{2})(?![A-Za-z0-9])/;
    const m = contact.docPedido === "placa" ? texto.match(re) : texto.trim().match(new RegExp("^" + re.source + "$"));
    if (m) await preencherFicha(contact, { placa: m[1] }).catch(() => {});
  }

  // Pedimos o nome e o tipo do comércio: a resposta (texto curto, não só número) é guardada como veio.
  if (contact.docPedido === "nomeTipoComercio" && !contact.comercioDescricao && saved.kind !== "image" && texto) {
    const t = texto.trim();
    if (t.length >= 3 && t.length <= 200 && /[A-Za-zÀ-ÿ]{3}/.test(t) && !/^[\d\s.\-\/]+$/.test(t)) await preencherFicha(contact, { comercio: t }).catch(() => {});
  }

  if (leitura) {
    // 3) Perfil que não atendemos → Venda perdida
    // Bike / a pé: não vai para Venda perdida — muda a condição (sem placa/veículo; pede o extrato de onde recebe as corridas).
    if (leitura.ocupacao === "sem_veiculo" && !contact.semVeiculo) {
      await prisma.contact.update({ where: { id: contact.id }, data: { semVeiculo: true } }).catch(() => {});
      contact.semVeiculo = true;
      logCampoIa(contact.id, "semVeiculo", "sim (bike/a pé)");
    }
    // Comprovante em nome de pessoa falecida → suspeita de fraude → Venda perdida.
    if ((contact.docPedido === "comprovanteResidencia" || contact.docPedido === "vinculoFamiliar" || contact.comprovanteDeTerceiro) && /(falecid[oa]|faleceu|j[aá]\s+morreu|[eé]\s+morto|morreu|[oó]bito|j[aá]\s+(partiu|se\s+foi))/i.test(String(texto || ""))) {
      await perder(contact, etapa, "Suspeita de fraude", "comprovante em nome de pessoa falecida", "auto_venda_perdida_falecido", instance, true);
      return;
    }
    // "Trabalho registrado", "carteira assinada", "sou CLT" → Venda perdida (CLT), mesmo que também venda algo por fora.
    const cltRe = /(trabalho|sou|estou|tenho)\s+(\w+\s+)?(registrad[oa]|carteira\s+assinada|clt)\b|(registrad[oa]|carteira\s+assinada)\s+(em|na|no)\b|(pra|para)\s+clt|era\s+(pra\s+)?clt|clt\s+(tmb|tamb[eé]m)/i;
    if (cltRe.test(String(texto || "")) && !/(n[aã]o\s+(sou|tenho|trabalho)|sem)\s+(\w+\s+)?(registr|carteira|clt)/i.test(String(texto || "")) && !/(uber|99|motorista|indrive)/i.test(String(texto || ""))) {
      await perder(contact, etapa, "CLT", "disse que trabalha registrado (CLT)", "auto_venda_perdida_perfil", instance, true);
      return;
    }
    // Atende a domicílio / na casa do cliente = sem ponto fixo → Venda perdida (não vale para motorista de app).
    const domicilioRe = /(trabalho|atendo|fa[cç]o|vendo)[^.!?]{0,25}(a\s+)?domic[ií]lio|(atendo|trabalho)\s+(na|nas|em)\s+casas?\s+d[oa]s?\s+(cliente|clientes|pessoas)|atendo\s+na\s+minha\s+casa|atendo\s+(no|na|em)\s+(cliente|casa|domic)|n[aã]o\s+tenho\s+(um\s+)?(com[eé]rcio|loja|ponto|estabelecimento|local)/i;
    if (!(contact.tipoCliente === "uber" || contact.tipoCliente === "motoboy") && domicilioRe.test(String(texto || "")) && !/(?<!n[aã]o\s)(tenho|meu)\s+(uma\s+|um\s+)?(\w+\s+){0,2}(loja|sal[aã]o|ponto\s+fixo|cnpj|com[eé]rcio)/i.test(String(texto || ""))) {
      await perder(contact, etapa, "Sem ponto fixo", "comerciante atende a domicílio (sem ponto fixo)", "auto_venda_perdida_ponto_fixo", instance, true);
      return;
    }
    // Veículo quebrado/na oficina na hora de mostrar o carro: suspeita de fraude → Venda perdida.
    const veiculoQuebradoRe = /(carro|moto|ve[ií]culo|autom[oó]vel)[^.!?]{0,50}(quebr|estrag|oficina|mec[aâ]nic|pane|parad[oa]|n[aã]o\s+(est[aá]|anda|liga|funciona))|(quebrou|estragou|pifou)[^.!?]{0,40}(carro|moto|ve[ií]culo)/i;
    if (leitura.veiculo_quebrado === true && veiculoQuebradoRe.test(String(texto || ""))) {
      await perder(contact, etapa, "Suspeita de fraude", "disse que o veículo está quebrado/na oficina", "auto_venda_perdida_veiculo_quebrado", instance, true);
      return;
    }
    const oc = leitura.ocupacao === "sem_veiculo" ? null : MOTIVO_POR_OCUPACAO[leitura.ocupacao];
    if (oc) {
      await perder(contact, etapa, oc[0], oc[1], "auto_venda_perdida_perfil", instance, (oc[0] === "CLT" && /clt|carteira\s+assinada/i.test(texto)) || (oc[0] === "Bike" && /(?<![A-Za-zÀ-ÿ])(bike|bicicleta|a\s+p[eé]|patinete)(?![A-Za-zÀ-ÿ])|n[aã]o\s+tenho\s+(carro|moto|ve[ií]culo)|sem\s+(carro|moto|ve[ií]culo)/i.test(texto)));
      return;
    }

    // 3b) Cliente não quer mais → Venda perdida (cancelou)
    // "Obrigado"/"valeu"/"ok obrigado" seco em resposta ao nosso "?" ou ao "só trabalhamos com pagamento
    // diário" = cliente encerrando (decidido aqui,
    // não pelo modelo, pra não errar com agradecimento normal).
    const agradeceuAoPonto = (["?", RESPOSTA_DIARIO, FOLLOW_2, FOLLOW_3].includes(ultimaNossaTexto.trim())) && /^(muito\s+)?(obrigad[oa]|brigad[oa]|valeu|ok,?\s*obrigad[oa])[\s.!]*$/i.test(texto.trim());
    // Resposta negativa ao nosso follow-up ("?", "Vai querer dar segmento?", "...capital de giro?") → cancelou.
    // Esta é a única perda que a IA faz sozinha (as demais só viram tarefa por enquanto).
    const ult = ultimaNossaTexto.trim();
    const aposFollowUp = ult === "?" || ult === FOLLOW_2 || ult === FOLLOW_3;
    const negativo = /^(n[aã]o|nao quero|n[aã]o,?\s*obrigad[oa]|agora n[aã]o|n[aã]o quero( mais)?|n[aã]o tenho interesse)[\s.!]*$/i.test(texto.trim()) || /^n[aã]o\b[^.!?\n]{0,25}\bobrigad[oa]\W*$/i.test(texto.trim());
    const desisteExplicito = /^(deixa\s+(quieto|pra\s+l[aá]|para\s+l[aá])|esquece|n[aã]o\s+quero\s+mais|desisti|desisto|pode\s+cancelar|n[aã]o\s+tenho\s+interesse)[\s.!]*$/i.test(texto.trim());
    // Recusou o pagamento diário ("diária não dá", "só recebo semanal") ou, depois de dizermos que é só diário,
    // respondeu com agradecimento/negativa → cancelou.
    const nossasRecentes = await prisma.message.findMany({ where: { contactId: contact.id, fromMe: true }, orderBy: { createdAt: "desc" }, take: 4, select: { body: true } });
    const falouDiario = nossasRecentes.some((m) => String(m.body || "").startsWith(RESPOSTA_DIARIO) || /somente com pagamento di[aá]rio/i.test(String(m.body || "")));
    const recusaDiario = /di[aá]ri[oa]\s+([eé]\s+)?(muito\s+)?(puxad|pesad|apertad)|di[aá]ri[oa]\s+(pra\s+mim\s+|p\/\s*mim\s+)?n[aã]o\s+(d[aá]|serve|rola|consigo)|n[aã]o\s+(consigo|posso|d[aá]|tenho\s+como)\s+(fazer\s+|pagar\s+|realizar\s+)?((na|no|a|o)\s+)?(pagamento\s+)?(di[aá]ri[oa]|todo\s+dia)|pagamento\s+di[aá]rio[^.!?]{0,25}n[aã]o\s+(consigo|posso|d[aá]|rola)|n[aã]o\s+(tem|existe|faz|fazem)\s+(pagamento\s+|o\s+)?(semanal|quinzenal|mensal)|s[oó]\s+(recebo\s+)?(semanal|quinzenal|mensal)/i.test(texto) ||
      (falouDiario && /^(muito\s+)?(obrigad[oa]|brigad[oa]|valeu|obg|ok,?\s*obrigad[oa]|n[aã]o|n[aã]o,?\s*obrigad[oa]|deixa\s+quieto|ent[aã]o\s+n[aã]o)[\s.!]*$/i.test(texto.trim()));
    // "desistiu" vindo só do modelo precisa de apoio no texto: antes, "Já mandei esse vídeo", "Apenas colegas" ou "quero renovar"
    // viravam "cancelou". Quem já está em Documentação (ou com item pendente) só cancela com palavra explícita de desistência.
    const cancelaExplicito = /(desist|cancel|n[aã]o quero( mais)?|n[aã]o tenho interesse|n[aã]o vou ter interesse|deixa (quieto|pra l[aá]|para l[aá])|esquece|n[aã]o vou (querer|continuar|prosseguir|pegar)|sem interesse)/i;
    const vocabRecusa = /(n[aã]o|nao|obrigad|deixa|desist|cancel|semanal|quinzenal|mensal|di[aá]ri|esquece|pr[oó]xima|sem interesse|puxado|pesado|caro|pouco)/i;
    const clienteExistente = /(renovar|renova[cç][aã]o|j[aá] paguei|quitei|quitar)/i.test(String(texto || ""));
    const emProgresso = etapa.name === "Documentação" || !!contact.docPedido;
    const perguntaSoDiario = /^\s*(e|[eé])\s+s[oó]\s+di[aá]ri|s[oó]\s+(tem\s+)?di[aá]ri[oa]\s*\?/i.test(String(texto || ""));
    const llmDesistiu = leitura.desistiu === true && !clienteExistente && !perguntaSoDiario && (emProgresso ? cancelaExplicito.test(String(texto || "")) : vocabRecusa.test(String(texto || "")));
    // Perguntamos "Motorista de app ou comerciante?" e a resposta foi "Não"/"Nenhum": não é perfil que atendemos → cancelou.
    const perguntouTipo = ultimaNossaTexto.trim().startsWith("Para continuar, me conte") || ultimaNossaTexto.trim().startsWith("Entendi! Só para eu te ajudar");
    const respondeuNenhum = perguntouTipo && /^(n[aã]o|nenhum|nem)(\s|$|[,.!])/i.test(String(texto || "").trim()) && !/(motorista|uber|99|app|comerc|loja|neg[oó]cio|vend|empres|clt|carteira)/i.test(String(texto || ""));
    // Frases de desistência no meio do texto ("muito obg mas não resolve meu problema", "resolvi não dar continuidade", "não irei prosseguir").
    const desisteFrase = /n[aã]o\s+(resolve|atende|serve)\s+(o\s+|pra\s+|para\s+)?(meu|minha|mim|nada)|n[aã]o\s+(quis|quero)\s+(mais\s+)?(seguir|continuar|prosseguir)|n[aã]o\s+(irei|vou)\s+(mais\s+)?(pro[sc]e?gu|continuar|seguir|dar\s+continuidade)|n[aã]o\s+(tenho|tem|tinha)\s+mais\s+interesse|resolvi\s+n[aã]o\s+(dar\s+continuidade|continuar|seguir|prosseguir)|n[aã]o\s+(vou|irei)\s+(querer|pegar)|consegui\s+(o\s+)?(dinheiro|empr[eé]stimo|cr[eé]dito|o\s+valor|em\s+outro|outro\s+lugar|resolver)|j[aá]\s+(consegui|resolvi)|muito\s+(exigente|burocr)|muita\s+(exig|documenta|burocra)|^\s*quero\s+n[aã]o|^\s*(pode\s+)?encerrar[\s.!]*$|ent[aã]o\s+deixa(\s+assim)?\s*$|deixa\s+(isso\s+)?quieto|deixa\s+(isso\s+)?pra\s+l[aá]|^\s*n[aã]o\s+d[aá](\s+(tudo\s+)?bem)?[\s.!]*$/i.test(String(texto || "")) && !/(agora|depois|mais\s+tarde|amanh)/i.test(String(texto || ""));
    // Desistência condicional ("preciso saber se o dinheiro cai hoje, senão não quero dar prosseguimento") é pergunta, não cancelamento.
    const desistenciaCondicional = /(sen[aã]o|se\s+n[aã]o)\s*,?\s*(eu\s+)?(n[aã]o\s+(quero|vou|vai)|desisto|cancelo)/i.test(String(texto || ''));
    if (!desistenciaCondicional && (llmDesistiu || agradeceuAoPonto || desisteExplicito || desisteFrase || recusaDiario || respondeuNenhum || (aposFollowUp && negativo))) {
      await perder(contact, etapa, recusaDiario ? "Não diário" : "cancelou", recusaDiario ? "cliente não consegue pagar diário" : "cliente não quer mais (desistiu)", recusaDiario ? "auto_venda_perdida_nao_diario" : "auto_venda_perdida_cancelou", instance, true);
      return;
    }

    // 4) Tipo de cliente → preenche o campo (o pedido do 1º documento sai depois, em perguntarProximo)
    // Ofício de comerciante dito sem a palavra "comerciante" ("sou manicure/cabeleireira", "tenho salão"): o leitor às vezes devolve só
    // "equipe analisa" e na 2ª resposta a IA ficava muda (Aleyne ficou 18h sem resposta). Aqui vira comerciante e o cadastro segue;
    // quem atende em domicílio/casa continua caindo em "Sem ponto fixo" pelas regras de evidência.
    const OFICIO_COMERCIANTE_RE = /(manicure|cabeleir|barbeir|esteticista|maquiador|sobrancelha|\bnail|\blash|sal[aã]o|confeit|doceir|costureir|lanchonete|padaria|a[cç]ougue|pet\s?shop|oficina|lava[\s-]?jato|restaurante|mercadinho|loja)/i;
    const tipoPorOficio = !leitura.tipo && !contact.tipoCliente && OFICIO_COMERCIANTE_RE.test(String(texto || "")) && !/(uber|99|motorista|aplicativo|\bapp\b)/i.test(String(texto || "")) ? "comerciante" : null;
    const tipo = leitura.tipo === "motorista" ? "uber" : leitura.tipo === "comerciante" ? "comerciante" : tipoPorOficio;
    const tipoAtual = contact.tipoCliente || null;
    const negaMotorista = /n[aã]o\s+sou\s+(uber|motorista|de\s+app)|n[aã]o\s+(trabalho|fa[cç]o)\s+(de|com)\s+(uber|app|corrida)/i.test(String(texto || ""));
    // Marcado como motorista no começo da conversa (ex.: respondeu "é só motorista?" e foi lido como "sou motorista"), mas agora descreve um negócio/ofício sem falar de app.
    const virouComerciante = !/motorista|uber|\b99\b|indriver|corrida|\bapp\b|aplicativo|moto\b|carro/i.test(String(texto || "")) && ["comprovanteResidencia", "fotoDocumento", "cpf", null, undefined].includes(contact.docPedido);
    if (tipo === "comerciante" && tipoAtual === "uber" && (negaMotorista || virouComerciante)) {
      await prisma.contact.update({ where: { id: contact.id }, data: { tipoCliente: "comerciante", docPedido: null } }).catch(() => {});
      contact.tipoCliente = "comerciante";
      contact.docPedido = null;
      logCampoIa(contact.id, "tipoCliente", "comerciante (corrigido: cliente disse que não é motorista)");
      await aplicarTagPorTipo(contact).catch((err) => console.error("[tag]", err.message));
    }
    if (tipo && !tipoAtual) {
      await prisma.contact.update({ where: { id: contact.id }, data: { tipoCliente: tipo } }).catch(() => {});
      contact.tipoCliente = tipo;
      logCampoIa(contact.id, "tipoCliente", tipo);
      await aplicarTagPorTipo(contact).catch((err) => console.error("[tag]", err.message));
    }

    // Comerciante sem CNPJ → Venda perdida
    if ((contact.tipoCliente === "comerciante" || tipo === "comerciante") && (leitura.tem_cnpj === false || /n[aã]o\s+(tenho|possuo|tem)\s+(um\s+|o\s+)?cnpj|(tenho|possuo)\s+cnpj\s+n[aã]o|cnpj\s+n[aã]o\s+(tenho|possuo)/i.test(String(texto || ""))) && !contact.cnpj) {
      await perder(contact, etapa, "Sem CNPJ", "comerciante sem CNPJ", "auto_venda_perdida_sem_cnpj", instance, true);
      return;
    }

    // Comprovante em nome dos PAIS: a filiação do RG/CNH do cliente já mostra o nome deles → não pede certidão,
    // só segue pedindo o documento e abre tarefa para a equipe conferir a filiação.
    const PAIS_RE = /(minha\s+m[aã]e|meu\s+pai|meus\s+pais|dos\s+meus\s+pais|da\s+minha\s+m[aã]e|do\s+meu\s+pai|nome\s+d[aeo]s?\s+(minha\s+|meu\s+|meus\s+)?(m[aã]e|pai|pais)|nome\s+deles|moro\s+com\s+(meus\s+|minha\s+)?(pais|m[aã]e|pai))/i;
    const OUTRO_PARENTE_RE = /(espos|marid|namorad|companheir|cunhad|sogr|tio|tia|irm[aã]|av[oó]|filh|prim)/i;
    // Vale em qualquer passo: o cliente costuma avisar "é no nome da minha mãe" logo depois de mandar o comprovante (o passo já avançou).
    const avisaNomeDosPais = /(compro|conta|luz|[aá]gua|internet)[^.!?]{0,40}(no\s+nome|em\s+nome)\s+d|(^|\s)[eé]\s+no\s+nome\s+d[aeo]s?\s+(minha\s+|meu\s+|meus\s+)?(m[aã]e|pai|pais)/i.test(String(texto || ""));
    if (!contact.comprovanteDosPais && (contact.docPedido === "comprovanteResidencia" || contact.docPedido === "vinculoFamiliar" || contact.comprovanteDeTerceiro || avisaNomeDosPais) && PAIS_RE.test(String(texto || "")) && !OUTRO_PARENTE_RE.test(String(texto || ""))) {
      await prisma.contact.update({ where: { id: contact.id }, data: { comprovanteDosPais: true, comprovanteDeTerceiro: true } }).catch(() => {});
      contact.comprovanteDosPais = true;
      contact.comprovanteDeTerceiro = true;
      logCampoIa(contact.id, "comprovanteDosPais", "sim (comprovante no nome dos pais — a filiação do RG/CNH comprova o vínculo)");
      const tit = "Conferir vínculo pelo RG/CNH (filiação)";
      if (!(await prisma.task.count({ where: { contactId: contact.id, title: tit, done: false } }))) {
        await prisma.task.create({ data: { contactId: contact.id, title: tit, notes: "Comprovante no nome dos pais: conferir se o nome na filiação do RG/CNH do cliente bate.", dueDate: new Date(), responsavel: await responsavelTarefasAuto(contact.responsavel) } }).catch(() => {});
      }
      const jaDissePais = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: RESPOSTA_PAIS, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } } });
      if (!jaDissePais) {
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, RESPOSTA_PAIS, instance).catch(() => ({ ok: false }));
        await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: RESPOSTA_PAIS, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
      }
    }

    // Comprovante em nome de familiar → pode, com documento que comprove o vínculo
    // Também pega por regra fixa (o modelo às vezes deixa passar "o comprovante é no nome da minha mãe" / "moro com meus pais").
    const familiarFixo = FAMILIAR_RE.test(String(texto || "")) && (/(compro|conta|luz|[aá]gua|fatura)[^.!?]{0,50}(no\s+nome|em\s+nome)\s+d[aoe]/i.test(String(texto || "")) || (contact.docPedido === "comprovanteResidencia" && /moro\s+com\s+(meus?\s+|minha\s+)?(pais|m[ãa]e|pai|sogr|av[óo]|tio|tia|irm)|no\s+nome\s+d[aoe]\s+(minha|meu|me)/i.test(String(texto || ""))));
    if (!contact.comprovanteDosPais && (leitura.comprovante_de_familiar === true || familiarFixo) && (/compro|conta|luz|[aá]gua|resid[eê]ncia|endere[cç]o/i.test(String(texto || "")) || contact.docPedido === "comprovanteResidencia") && FAMILIAR_RE.test(String(texto || ""))) {
      if (!contact.comprovanteDeTerceiro) {
        await prisma.contact.update({ where: { id: contact.id }, data: { comprovanteDeTerceiro: true } }).catch(() => {});
        contact.comprovanteDeTerceiro = true;
        logCampoIa(contact.id, "comprovanteDeTerceiro", "sim (comprovante em nome de familiar — exige documento de vínculo)");
      }
      const jaDisse = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: RESPOSTA_FAMILIAR, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } } });
      if (!jaDisse) {
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, RESPOSTA_FAMILIAR, instance).catch(() => ({ ok: false }));
        await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: RESPOSTA_FAMILIAR, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
      }
    }

    // Não tem o documento físico → pede foto de uma tela mostrando o documento digital
    if (leitura.sem_documento_fisico === true && (contact.docPedido === "fotoDocumento" || contact.docPedido === "selfieDocumento")) {
      const jaFalou = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: RESPOSTA_SEM_DOC_FISICO, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } } });
      if (!jaFalou) {
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, RESPOSTA_SEM_DOC_FISICO, instance).catch(() => ({ ok: false }));
        await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: RESPOSTA_SEM_DOC_FISICO, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
      }
    }

    // Dúvida do cliente (que as regras fixas acima não cobrem) → responde com a base de conhecimento;
    // se não souber, avisa que a equipe responde e cria uma tarefa para o responsável.
    const respondeuFixo = leitura.quer_pagamento_nao_diario === true || (leitura.pergunta_visita === true && /visit|v[aã]o\s+(at[eé]|na|no|em)|vai\s+(at[eé]|na|no|em)|ir\s+(at[eé]|na|no)|cobrador|aparece|aparecer|na\s+minha\s+(casa|porta)/i.test(String(texto || ""))) || (leitura.comprovante_de_familiar === true && (/compro|conta|luz|[aá]gua|resid[eê]ncia|endere[cç]o/i.test(String(texto || "")) || contact.docPedido === "comprovanteResidencia") && FAMILIAR_RE.test(String(texto || ""))) || leitura.sem_documento_fisico === true;
    const aberturaPadrao = /^(ol[aá]|oi|bom dia|boa tarde|boa noite)?[\s,!.]*(pode( me)? passar|posso (saber|ter)|quero (saber|mais)|gostaria de saber|mais) (mais )?informa[cç][oõã]/i.test(String(texto || "").trim());
    const pedeHumano = /v[eê]\s+a[ií]\s+com\s+a\s+equipe|falar\s+com\s+(um\s+|uma\s+)?(atendente|humano|algu[eé]m|pessoa)|chama\s+(algu[eé]m|a\s+equipe|o\s+respons[aá]vel)/i.test(String(texto || ""));
    const jaRespondeuDepois = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, enviadoPor: "IA", createdAt: { gt: saved.createdAt } } });
    if (leitura.pergunta === true && !respondeuFixo && !aberturaPadrao && !jaRespondeuDepois) {
      const e = await estadoDocumentacao(contact.id);
      const resposta = pedeHumano ? null : await responderDuvida({ contact, texto, apiKey, passoPedido: e?.proximo?.pedido });
      const corpo = resposta || FALLBACK_EQUIPE;
      const repetido = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: corpo, createdAt: { gte: new Date(Date.now() - (resposta ? 6 * 3600e3 : 30 * 60e3)) } } });
      if (!repetido) {
        contact._respondeuDuvida = true;
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, corpo, instance).catch(() => ({ ok: false }));
        await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: corpo, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
        if (!resposta) {
          await prisma.task.create({ data: { contactId: contact.id, title: "Cliente com dúvida — responder", notes: String(texto).slice(0, 300), dueDate: new Date(), responsavel: await responsavelTarefasAuto(contact.responsavel) } }).catch(() => {});
        }
      }
    }

    // Cliente quer pagamento semanal/quinzenal/mensal → resposta fixa (só diário).
    if (leitura.quer_pagamento_nao_diario === true) {
      const jaRespondeuDiario = await prisma.message.count({
        where: { contactId: contact.id, fromMe: true, body: RESPOSTA_DIARIO, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } },
      });
      if (!jaRespondeuDiario) {
        contact._respondeuDuvida = true;
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, RESPOSTA_DIARIO, instance).catch(() => ({ ok: false }));
        await prisma.message.create({
          data: { contactId: contact.id, enviadoPor: "IA", body: RESPOSTA_DIARIO, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance },
        });
      }
    }

    // Cliente perguntou sobre visita → resposta fixa (visita só se houver atraso).
    if (leitura.pergunta_visita === true && /visit|v[aã]o\s+(at[eé]|na|no|em)|vai\s+(at[eé]|na|no|em)|ir\s+(at[eé]|na|no)|cobrador|aparece|aparecer|na\s+minha\s+(casa|porta)/i.test(String(texto || ""))) {
      const jaRespondeu = await prisma.message.count({
        where: { contactId: contact.id, fromMe: true, body: RESPOSTA_VISITA, createdAt: { gte: new Date(Date.now() - 6 * 3600e3) } },
      });
      if (!jaRespondeu) {
        contact._respondeuDuvida = true;
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, RESPOSTA_VISITA, instance).catch(() => ({ ok: false }));
        await prisma.message.create({
          data: { contactId: contact.id, enviadoPor: "IA", body: RESPOSTA_VISITA, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance },
        });
      }
    }

    // 5) Comerciante sem ponto fixo → Venda perdida
    // Profissões que atendem na casa do cliente / na rua (pintor, pedreiro, faxineira, cuidadora...) não têm ponto fixo.
    // Mensagem com endereço (CEP/rua/avenida): é o cliente informando o comércio, nunca tratar como "sem ponto fixo".
    const dandoEndereco = /\d{5}-?\d{3}|(rua|avenida|av\.|travessa|estrada|alameda)/i.test(String(texto || ""));
    // Cliente AFIRMA que tem ponto físico ("a loja é física", "ponto próprio", "tenho loja"): nunca perde por "sem ponto fixo".
    const afirmaPonto = /(loja (é )?f[ií]sica|ponto pr[oó]prio|tenho (uma |um )?(\w+\s+){0,2}(loja|ponto|com[eé]rcio|sala|barbearia|sal[aã]o|oficina|estabelecimento|lanchonete|padaria)|\be\s+(sal[aã]o|loja|barbearia|oficina)\b|meu ponto|ponto fixo|[eé]\s+ponto\s+fixo)/i.test(String(texto || "")) && !/(n[aã]o|nao|sem)\s+(tenho\s+)?(uma\s+|um\s+)?(loja|ponto|com[eé]rcio|sal[aã]o|barbearia|oficina)/i.test(String(texto || ""));
    const semPontoPorOficio = /(pintor|pedreiro|eletricista|encanador|faxineir[ao]|diarist[ao]|cuidador[a]?|bab[áa]|jardineiro)/i.test(String(texto || ""));
    // "Moro aqui também / é o mesmo endereço" é o cliente dizendo que residência e comércio são o mesmo lugar, NÃO que
    // trabalha em casa sem ponto fixo. E quem já informou CNPJ + endereço do comércio tem comércio: nunca perde por isso.
    const mesmoEndereco = leitura.endereco_igual === true || /(mesmo|igual|moro (aqui|l[aá])|[ée] o mesmo)/i.test(String(texto || ""));
    const trabalhoEmCasaExplicito = /(trabalh\w*|atend\w*|vend\w*|fa[cç]o)[^.!?]{0,30}(em casa|de casa|na minha casa|na cozinha)/i.test(String(texto || ""));
    const jaTemComercio = !!(contact.cnpj && contact.enderecoComercial);
    const evidenciaSemPonto = /(em\s+cas+a|de\s+casa|na\s+(minha\s+)?casa|no\s+meu\s+(apartamento|ap)\b|apartamento|varanda|domic[ií]lio|ambulante|feira|porta\s+a\s+porta|sem\s+(loja|ponto|local|estabelecimento)|n[aã]o\s+tenho\s+(loja|ponto|com[eé]rcio|local|estabelecimento)|n[aã]o\s+trabalho\s+no\s+com[eé]rcio|online|internet|na\s+rua)/i.test(String(texto || ""));
    const porLeitor = (leitura.ponto_fixo === false || leitura.trabalha_em_casa === true) && evidenciaSemPonto && !(mesmoEndereco && !trabalhoEmCasaExplicito) && !jaTemComercio;
    const ehMotorista = contact.tipoCliente === "uber" || contact.tipoCliente === "motoboy";
    if (!ehMotorista && ((contact.tipoCliente === "comerciante" || tipo === "comerciante") && (porLeitor || semPontoPorOficio) || (!contact.tipoCliente && !tipo && semPontoPorOficio)) && !contact.comercioNaResidencia && !dandoEndereco && !afirmaPonto) {
      await perder(contact, etapa, "Sem ponto fixo", "comerciante sem ponto fixo", "auto_venda_perdida_ponto_fixo", instance, true);
      return;
    }

    // 5a) "O endereço é o mesmo da loja" → copia um para o outro
    if (leitura.endereco_igual === true) await aplicarEnderecoIgual(contact).catch(() => {});

    // 5b) Contatos de referência escritos no texto → seção "Contatos de referência"
    if (Array.isArray(leitura.contatos) && leitura.contatos.length) {
      await salvarReferencias(contact, leitura.contatos).catch((err) => console.error("[fluxoIa] referências:", err.message));
    }

    // 6) Mandou dados → Documentação + preenche a ficha
    // Só um dado concreto (CPF, CNPJ, endereço, razão social, placa, contatos) conta como "mandou
    // os dados" — nome sozinho não move o lead. Conferido aqui, sem confiar só na flag do modelo.
    const d = leitura.dados && typeof leitura.dados === "object" ? leitura.dados : {};
    // CPF digitado com dígitos que não fecham → avisa o cliente (antes a IA ficava em silêncio e "parava").
    const cpfDigitado = apenasDigitos(d.cpf);
    if (cpfDigitado.length === 11 && !validarCPF(cpfDigitado) && !contact.cpf) {
      const recente = await prisma.message.count({ where: { contactId: contact.id, fromMe: true, body: AVISO_CPF_INVALIDO, createdAt: { gt: saved.createdAt } } });
      if (!recente) {
        const { sendWhatsappText } = await import("@/lib/evolution");
        const r = await sendWhatsappText(contact.phone, AVISO_CPF_INVALIDO, instance).catch(() => ({ ok: false }));
        await prisma.message.create({ data: { contactId: contact.id, enviadoPor: "IA", body: AVISO_CPF_INVALIDO, kind: "text", fromMe: true, status: r.simulated ? "simulado" : r.ok ? "enviado" : "erro", instance } });
      }
    }
    const cnpjDigitado = apenasDigitos(d.cnpj);
    if (cnpjDigitado.length === 14 && !cnpjValido(cnpjDigitado) && !contact.cnpj) await avisarCnpjInvalido(contact, instance, saved);
    const temDadoConcreto = !!(d.cpf || d.cnpj || d.endereco_residencial || d.endereco_comercial || d.razao_social || d.placa)
      || (Array.isArray(leitura.contatos) && leitura.contatos.length > 0);
    if (temDadoConcreto && etapa.name !== "Documentação") await moveContactStage(contact.id, "Documentação", instance).catch(() => {});
    // A ficha é preenchida com o que vier (inclusive só o nome completo), sem mover o lead.
    if (leitura.dados && typeof leitura.dados === "object") await preencherFicha(contact, leitura.dados).catch(() => {});
  }

  // 7) Documento/foto/vídeo → Documentação + marca o passo do checklist e lê o documento
  const ehVideo = saved.kind === "document" && String(saved.mimeType || "").startsWith("video/");
  const ehMidia = ["image", "document"].includes(saved.kind);
  if (ehMidia) {
    if (etapa.name !== "Documentação") await moveContactStage(contact.id, "Documentação", instance).catch(() => {});
    await aplicarMidia(contact, saved, apiKey);
  }

  if (contact._semLeitura) return null;
  const depois = await estadoDocumentacao(contact.id);
  return { perguntar: true, retomar: !!contact._respondeuDuvida, jaEnviou: !!contact._jaEnviou, texto, categoria: contact._categoria || null, novasRefs: (await prisma.contatoReferencia.count({ where: { contactId: contact.id } }).catch(() => refsAntes)) - refsAntes, ehMidia, apiKey, mudou: !!depois && depois.feitos.size > antes };
}
