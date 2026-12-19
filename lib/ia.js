import { responsavelTarefasAuto } from "@/lib/responsavelTarefas";
import { prisma } from "@/lib/prisma";
import { ufFromPhone } from "@/lib/ddd";
import { dentroDoHorarioComercial } from "@/lib/horarioComercial";

// minúsculo e sem acento, pra comparar nomes de etapa sem depender de acentuação exata
function normalizeStageName(name) {
  return (name || "").trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ");
}

// Registra no feed de atividade do lead que a IA preencheu um campo sozinha
// (usuario: null é como o feed distingue "IA" de um humano). Fogo-e-esquece:
// nunca deve derrubar a resposta da IA por causa de log.
export async function logCampoIa(contactId, campo, valor) {
  const { registrarAuditoria } = await import("@/lib/auditoria");
  registrarAuditoria({
    usuario: null,
    acao: "editar_campo",
    entidade: "Contact",
    entidadeId: contactId,
    detalhe: `${campo}: preenchido pela IA como "${valor}"`,
  }).catch(() => {});
}

// Modelo único de texto da IA (conversa e tarefas pequenas). Leitura de imagem
// continua em outro modelo (visão).
export const MODELO_TEXTO = "Qwen/Qwen3-235B-A22B-Instruct-2507";

export async function getIaConfig() {
  return prisma.config.findUnique({ where: { id: "singleton" } }).catch(() => null);
}

const UFS_VALIDAS = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG",
  "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

// Detecta se o cliente mencionou onde mora (cidade/estado) na mensagem, usando
// um modelo BARATO de texto — só roda enquanto o lead ainda não tem estado
// identificado, pra não gastar toa em toda mensagem depois de já ter achado.
export async function detectarEstadoConversa(texto, apiKey) {
  if (!apiKey || !texto?.trim() || texto.length > 500) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODELO_TEXTO,
        messages: [
          {
            role: "user",
            content:
              `Mensagem de um cliente de empréstimo: "${texto}"\n\n` +
              `Essa mensagem menciona claramente uma cidade, bairro ou estado brasileiro onde o cliente mora? ` +
              `Se sim, responda APENAS com a sigla do estado (2 letras maiúsculas). Se a mensagem não tiver ` +
              `NENHUMA menção de local, ou se você não tiver certeza, responda APENAS "nenhum" — nunca chute ` +
              `um estado. Não escreva mais nada.\n\n` +
              // Exemplos curtos, sem nenhuma pista de local, que o modelo estava
              // "chutando" um estado mesmo assim (achado real: "Olá! Posso saber
              // mais?" virou "SP" do nada) — reforça com exemplo idêntico ao
              // padrão que falhava, não só a regra em texto.
              `Exemplos:\n` +
              `"Olá! Posso saber mais?" -> nenhum\n` +
              `"Oi, gostaria de mais informações." -> nenhum\n` +
              `"Bom dia, quero fazer um empréstimo" -> nenhum\n` +
              `"Moro em Salvador, preciso de 300 reais" -> BA\n` +
              `"Sou de Belo Horizonte" -> MG`,
          },
        ],
        max_tokens: 5,
        temperature: 0,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim().toUpperCase().replace(/[^A-Z]/g, "");
    return UFS_VALIDAS.has(raw) ? raw : null;
  } catch {
    return null;
  }
}

// Lê a resposta do cliente sobre se ele é motorista de aplicativo, motoboy ou
// comerciante — determina qual checklist de documentos o prompt do agente vai
// seguir (comerciante pede foto/vídeo do estabelecimento em vez de perfil do
// app/veículo). Mesmo padrão do detectarEstadoConversa: só roda quando o
// contato ainda não tem tipoCliente definido.
export async function detectarTipoCliente(texto, apiKey) {
  if (!apiKey || !texto?.trim() || texto.length > 500) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODELO_TEXTO,
        messages: [
          {
            role: "user",
            content:
              `Mensagem de um cliente de empréstimo: "${texto}"\n\n` +
              `Essa mensagem diz claramente qual é a ocupação ATUAL do cliente: motorista de aplicativo ` +
              `(Uber/99/carro ou moto de app), motoboy/entregador, ou dono de comércio/estabelecimento ` +
              `(loja, mercadinho, salão, oficina etc.)? Considere só o que ele diz que FAZ HOJE — ignore ` +
              `menções a empregos/veículos antigos, coisas que ele já fez no passado, ou coisas que outra ` +
              `pessoa (não ele) faz. Se a mensagem mencionar mais de uma ocupação ao mesmo tempo, ou não ` +
              `deixar claro qual é a atual, responda "nenhum" — nunca chute.\n` +
              `Responda APENAS uma destas palavras: "uber" (motorista de aplicativo, carro ou moto), "motoboy" (entregador que não é claramente de app), ` +
              `"comerciante" (dono de estabelecimento), ou "nenhum" se não estiver claro. Não escreva mais nada.`,
          },
        ],
        max_tokens: 5,
        temperature: 0,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim().toLowerCase().replace(/[^a-z]/g, "");
    return ["uber", "motoboy", "comerciante"].includes(raw) ? raw : null;
  } catch {
    return null;
  }
}

// Extrai um horário ("HH:MM") de uma mensagem em que o cliente respondeu qual
// o melhor horário pro recebimento diário (ex.: "as 9 da manhã", "meio dia",
// "umas 14h"). Só roda quando a IA já perguntou isso (contact.tipoCliente
// não-uber e ainda sem horarioRecebimento) — ver contexto em respondWithIa.
export async function detectarHorarioRecebimento(texto, apiKey) {
  if (!apiKey || !texto?.trim() || texto.length > 200) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODELO_TEXTO,
        messages: [
          {
            role: "user",
            content:
              `Mensagem de um cliente respondendo qual o melhor horário do dia pra ele: "${texto}"\n\n` +
              `Essa mensagem informa um horário específico? Se sim, responda APENAS no formato 24h "HH:MM" (ex.: "09:00", "14:30"). ` +
              `Se não informar um horário claro, responda apenas "nenhum". Não escreva mais nada.`,
          },
        ],
        max_tokens: 8,
        temperature: 0,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim();
    const m = raw.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
    if (!m) return null;
    return `${m[1].padStart(2, "0")}:${m[2]}`;
  } catch {
    return null;
  }
}

// Lê a resposta do cliente sobre o horário que ele escolheu pra vídeo chamada
// com o cobrador (fluxo de agendamento em lib/videoChamadaCobrador.js) — texto
// livre ("as 15h", "pode ser 14:30", "só depois das 16"), não formulário.
// null quando a mensagem não menciona um horário claro.
export async function detectarHorarioEscolhido(texto, apiKey) {
  if (!apiKey || !texto?.trim() || texto.length > 300) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODELO_TEXTO,
        messages: [
          {
            role: "user",
            content:
              `Mensagem de um cliente escolhendo o horário de uma vídeo chamada: "${texto}"\n\n` +
              `Essa mensagem indica claramente um horário (ex.: "as 15h", "pode ser 14:30", "as 16 horas")? ` +
              `Se sim, responda APENAS o horário no formato HH:MM em 24h (ex.: 15:00). Se não houver um horário ` +
              `claro, responda exatamente "nenhum". Não escreva mais nada.`,
          },
        ],
        max_tokens: 10,
        temperature: 0,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim();
    const m = raw.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return { horas: h, minutos: min };
  } catch {
    return null;
  }
}

// Detecta se o cliente disse que trabalha registrado, com carteira assinada
// (CLT) — esse produto é pra quem trabalha por conta própria (motoboy, Uber,
// comerciante...), então CLT não se qualifica. Só dispara em menção clara e
// direta (ex.: "eu tenho carteira assinada", "sou CLT", "trabalho registrado")
// — não em qualquer menção solta de "emprego" ou "trabalho", que não prova nada.
export async function detectarClt(texto, apiKey) {
  if (!apiKey || !texto?.trim() || texto.length > 500) return false;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODELO_TEXTO,
        messages: [
          {
            role: "user",
            content:
              `Mensagem de um cliente de empréstimo: "${texto}"\n\n` +
              `Essa mensagem afirma CLARA e DIRETAMENTE que o cliente trabalha registrado, com carteira assinada ` +
              `(CLT)? Só responda "sim" se for uma afirmação explícita disso (ex.: "sou CLT", "tenho carteira ` +
              `assinada", "trabalho registrado", "sou funcionário registrado"). NÃO responda "sim" só porque a ` +
              `mensagem menciona trabalho, emprego ou empresa de forma genérica — isso não prova CLT. ` +
              `Responda APENAS "sim" ou "não". Não escreva mais nada.`,
          },
        ],
        max_tokens: 5,
        temperature: 0,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim().toLowerCase();
    return raw.startsWith("sim");
  } catch {
    return false;
  }
}

// Nome parece mesmo um nome próprio de pessoa? Filtra ANTES de gastar uma
// chamada de IA — pushName do WhatsApp vira frequentemente ".", "..", só
// emoji, iniciais soltas ("E R", "L") ou apelido/frase ("Deus no Comando🙏"),
// e a IA às vezes "chuta" um gênero mesmo assim em vez de responder
// indefinido. Regras puramente locais, sem custo:
//  - precisa ter pelo menos 2 letras latinas de verdade (não conta emoji/dígito)
//  - a maior parte dos caracteres precisa ser letra (corta ".", "🙏🏽" etc.)
//  - não pode ser só iniciais soltas separadas por espaço/ponto ("E R", "L. M.")
//    — cuidado pra não pegar nomes curtos de verdade tipo "Ana", "Rui", "Ivo"
export function pareceNomeDePessoa(nome) {
  const n = (nome || "").trim();
  if (!n) return false;
  const letras = (n.match(/\p{L}/gu) || []).length;
  if (letras < 2) return false;
  if (letras / n.length < 0.6) return false;
  const palavras = n.split(/\s+/).filter(Boolean);
  if (palavras.every((w) => w.replace(/\.$/, "").length <= 1)) return false;
  return true;
}

// Detecta o gênero do lead pelo nome (pushName do WhatsApp ou nome cadastrado),
// usando o mesmo modelo BARATO de texto. Roda uma vez só, quando o lead é
// criado — nomes genéricos ("cliente", números, emoji, iniciais soltas,
// apelidos/frases tipo "Deus no Comando🙏") nem chegam a chamar a IA.
export async function detectarGeneroPorNome(nome, apiKey) {
  if (!apiKey || !nome?.trim() || !pareceNomeDePessoa(nome)) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: MODELO_TEXTO,
        messages: [
          {
            role: "user",
            content:
              `Nome de um cliente brasileiro de empréstimo: "${nome}"\n\n` +
              `Isso é um PRIMEIRO NOME PRÓPRIO de pessoa física brasileira — não uma frase, apelido motivacional, ` +
              `sigla, iniciais, nome de empresa, palavrão ou emoji? Seja rigoroso: só responda masculino/feminino ` +
              `se tiver bastante certeza de que é mesmo um primeiro nome brasileiro comum. ` +
              `Responda APENAS uma palavra: "masculino", "feminino" ou "indefinido" (se tiver qualquer dúvida). Não escreva mais nada.`,
          },
        ],
        max_tokens: 5,
        temperature: 0,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim().toLowerCase().replace(/[^a-zãéíóú]/g, "");
    return raw === "masculino" || raw === "feminino" ? raw : null;
  } catch {
    return null;
  }
}

// Analisa uma imagem/documento recebido do lead com um modelo de visão,
// pra dar pra IA de texto um contexto sobre se o arquivo parece correto
// (tipo certo, legível) antes dela decidir a resposta. Não é prova contra
// fraude — só pega erros grosseiros (documento errado, ilegível, cortado).
export async function analyzeDocumentImage(base64, mimetype, caption, apiKey) {
  if (!apiKey || !base64) return null;
  const prompt =
    `Você é um verificador de documentos para um empréstimo pessoal. Analise esta imagem e responda em português, em no máximo 4 linhas:\n` +
    `1. Que tipo de documento parece ser (CNH, comprovante de residência, selfie com documento, print de rede social, documento do veículo, contrato de locação, foto do carro com placa, etc.) ou diga que não reconhece.\n` +
    `2. Se está legível (não borrado, não cortado, informação visível).\n` +
    `3. Só aponte suspeita de edição/adulteração se for muito óbvio — não invente sem motivo.\n` +
    `4. Se for um documento de identificação com nome de pessoa visível (CNH, RG, comprovante de residência, contrato), adicione uma última linha EXATAMENTE no formato "NOME_DETECTADO: Nome Completo" com o nome completo que aparece no documento. Se não houver nome legível, escreva "NOME_DETECTADO: nenhum".` +
    (caption ? `\nLegenda enviada pelo cliente: "${caption}"` : "");

  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: `data:${mimetype};base64,${base64}` } },
            ],
          },
        ],
        max_tokens: 200,
      }),
    });
    const data = await res.json().catch(() => null);
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

// Detecta o gênero do lead a partir de uma foto de documento (RG/CNH — pelo
// campo "Sexo" quando visível — ou pela selfie/foto da pessoa). Mais confiável
// que só o nome, então essa detecção pode sobrescrever o que veio do nome.
export async function detectarGeneroPorDocumento(base64, mimetype, apiKey) {
  if (!apiKey || !base64) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  `Essa imagem é um documento de identificação (RG, CNH, CPF) ou uma foto/selfie de uma pessoa? ` +
                  `Baseado no campo "Sexo"/"Sex" do documento (se estiver visível) ou na aparência da pessoa na foto, qual o gênero dela? ` +
                  `Responda APENAS uma palavra: "masculino", "feminino" ou "indefinido" (se a imagem não mostrar pessoa nem documento, ou não der pra saber). Não escreva mais nada.`,
              },
              { type: "image_url", image_url: { url: `data:${mimetype};base64,${base64}` } },
            ],
          },
        ],
        max_tokens: 5,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim().toLowerCase().replace(/[^a-zãéíóú]/g, "");
    return raw === "masculino" || raw === "feminino" ? raw : null;
  } catch {
    return null;
  }
}

// Extrai o CPF de uma foto de documento (RG, CNH, CPF) — só quando o número
// aparece legível e no formato certo (11 dígitos), pra evitar preencher com
// lixo (nº de registro, CNH, etc. que a IA confunda com CPF).
export async function detectarCpfPorDocumento(base64, mimetype, apiKey) {
  if (!apiKey || !base64) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  `Essa imagem é um documento de identificação (RG, CNH ou CPF)? Se sim e o número do CPF estiver ` +
                  `legível (11 dígitos, formato 000.000.000-00 ou similar), responda APENAS os 11 dígitos, sem pontos ` +
                  `nem traço (ex.: 12345678900). Se não achar CPF legível, responda exatamente "nenhum". Não escreva mais nada.`,
              },
              { type: "image_url", image_url: { url: `data:${mimetype};base64,${base64}` } },
            ],
          },
        ],
        max_tokens: 20,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").replace(/\D/g, "");
    return raw.length === 11 ? raw : null;
  } catch {
    return null;
  }
}

// Extrai o endereço de um comprovante de residência (conta de luz/água/
// telefone/internet, extrato com endereço, etc.) — só preenche quando o
// endereço aparece legível; se não for esse tipo de documento, ou não achar
// endereço legível, retorna null.
export async function detectarEnderecoPorDocumento(base64, mimetype, apiKey) {
  if (!apiKey || !base64) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  `Essa imagem é um comprovante de residência (conta de luz, água, telefone, internet, extrato ` +
                  `bancário com endereço, ou similar), mesmo que seja um print de tela de celular/site/PDF? Se sim e o endereço estiver legível, responda APENAS o ` +
                  `endereço completo exatamente como aparece (rua, número, complemento se houver, bairro, cidade, ` +
                  `UF, CEP se houver). Se não for esse tipo de documento, ou o endereço não estiver legível, ` +
                  `responda exatamente "nenhum". Não escreva mais nada.`,
              },
              { type: "image_url", image_url: { url: `data:${mimetype};base64,${base64}` } },
            ],
          },
        ],
        temperature: 0,
        max_tokens: 120,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim();
    if (!raw || raw.toLowerCase() === "nenhum" || raw.length < 8) return null;
    return raw;
  } catch {
    return null;
  }
}

// Lê o horário mostrado na barra de status do celular num print (screenshot)
// enviado pelo cliente — usado pra flagrar print velho reaproveitado (o
// cliente manda uma captura antiga como se fosse de agora). Só responde
// quando a imagem claramente É um screenshot de celular com relógio visível
// no topo; qualquer outra coisa (foto, documento, print sem hora visível)
// retorna null, pra não acusar fraude sem base.
export async function detectarHorarioPrint(base64, mimetype, apiKey) {
  if (!apiKey || !base64) return null;
  try {
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: "meta-llama/Llama-4-Maverick-17B-128E-Instruct-FP8",
        messages: [
          {
            role: "user",
            content: [
              {
                type: "text",
                text:
                  `Essa imagem é um print/screenshot de tela de celular, com o relógio da barra de status ` +
                  `visível no topo (canto superior esquerdo ou centro)? Se sim, responda APENAS o horário ` +
                  `exatamente como aparece, no formato HH:MM em 24h (ex.: 14:37). Se não for um screenshot de ` +
                  `celular, ou a hora não estiver visível/legível, responda exatamente "nenhum". Não escreva mais nada.`,
              },
              { type: "image_url", image_url: { url: `data:${mimetype};base64,${base64}` } },
            ],
          },
        ],
        max_tokens: 10,
      }),
    });
    const data = await res.json().catch(() => null);
    const raw = (data?.choices?.[0]?.message?.content || "").trim();
    const m = raw.match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]), min = Number(m[2]);
    if (h > 23 || min > 59) return null;
    return { horas: h, minutos: min };
  } catch {
    return null;
  }
}

// Agente de IA vinculado a uma instância (número) da Evolution, ou null se
// nenhum agente estiver atribuído a esse número (IA desligada por lá).
export async function getAgentForInstance(instance) {
  if (!instance) return null;
  const num = await prisma.whatsappNumber.findFirst({
    where: { instance },
    include: { agent: { include: { stopAtStage: true } } },
  });
  return num?.agent || null;
}

// true se o agente deve ficar em silêncio nesta etapa (ela ou qualquer uma
// depois dela na ordem do funil) — atendimento passou a ser humano.
// Etapas que ficam no FIM do quadro (order alto) só por posição visual, mas
// que NÃO são avanço no funil — são "estacionamentos" dentro do próprio fluxo
// da IA. Sem essa exceção, a regra "order >= stopAtStage.order" calava a IA
// justamente com quem ela mesma mandou esperar: o lead escrevia e ninguém
// respondia (em produção, 86 leads em "Aguardando Cobrador" nessa situação,
// enquanto o contexto montado logo abaixo manda a IA responder em uma linha).
const ETAPAS_DE_ESPERA = new Set(["aguardando cobrador"]);

export function agentShouldStayQuiet(agent, contactStage) {
  if (!agent?.stopAtStage || !contactStage) return false;
  if (ETAPAS_DE_ESPERA.has(normalizeStageName(contactStage.name))) return false;
  return contactStage.order >= agent.stopAtStage.order;
}

// Monta a lista de "tools" (function calling) que esse agente pode usar,
// conforme as funções habilitadas nele. undefined = nenhuma função ligada.
function buildTools(agent) {
  const tools = [];
  if (agent.toolSendContact) {
    tools.push({
      type: "function",
      function: {
        name: "send_contact",
        description: "Envia o cartão de contato (vCard) configurado para este agente. Use quando o cliente pedir um contato, indicação ou número de outra pessoa/setor.",
        parameters: { type: "object", properties: {}, required: [] },
      },
    });
  }
  if (agent.toolSendTemplate) {
    tools.push({
      type: "function",
      function: {
        name: "send_template",
        description: "Envia uma mensagem pronta cadastrada no sistema (pode ser texto, imagem, áudio pré-gravado ou documento) pelo título exato dela.",
        parameters: {
          type: "object",
          properties: { title: { type: "string", description: "Título exato da mensagem pronta a enviar" } },
          required: ["title"],
        },
      },
    });
  }
  if (agent.toolMoveStage) {
    tools.push({
      type: "function",
      function: {
        name: "move_stage",
        description: "Move o lead/cliente atual para outra etapa do funil (Kanban) pelo nome exato da etapa. Só pode mover até \"Análise\" (inclusive) — dali em diante o funil é controlado manualmente por um humano.",
        parameters: {
          type: "object",
          properties: { stage_name: { type: "string", description: "Nome exato da etapa de destino" } },
          required: ["stage_name"],
        },
      },
    });
  }
  if (agent.toolSaveCadastro) {
    tools.push({
      type: "function",
      function: {
        name: "save_cadastro",
        description:
          "Grava na ficha do cliente os dados cadastrais que ELE ESCREVEU em texto na conversa (ficha cadastral: nome, CPF, endereço, contatos, e conforme o tipo, dados do veículo ou da empresa). Chame assim que o cliente informar qualquer um desses dados — pode chamar várias vezes, só passe os campos que o cliente acabou de dizer. NÃO é análise de documento nem confirmação de nada — só transcreve o que a pessoa escreveu.",
        parameters: {
          type: "object",
          properties: {
            nome_completo: { type: "string", description: "Nome completo que o cliente escreveu" },
            cpf: { type: "string", description: "CPF que o cliente escreveu" },
            endereco: { type: "string", description: "Endereço residencial que o cliente escreveu" },
            telefone_parente: { type: "string", description: "Número de telefone de um FAMILIAR do cliente (referência obrigatoriamente parente)" },
            nome_parente: { type: "string", description: "Nome completo do familiar do telefone_parente" },
            telefone_contato: { type: "string", description: "Número de telefone de outra referência (não precisa ser família)" },
            nome_contato: { type: "string", description: "Nome completo da pessoa do telefone_contato" },
            email_app: { type: "string", description: "E-mail do aplicativo (motorista/motoboy)" },
            placa_veiculo: { type: "string", description: "Placa do veículo, só no nome do próprio cliente (motorista/motoboy)" },
            cnpj: { type: "string", description: "CNPJ (só comerciante)" },
            razao_social: { type: "string", description: "Razão social (só comerciante)" },
            endereco_comercial: { type: "string", description: "Endereço comercial completo (só comerciante)" },
          },
          required: [],
        },
      },
    });
  }
  return tools.length ? tools : undefined;
}

// Chama a DeepInfra (API compatível com OpenAI) para gerar a resposta do agente.
// Retorna { content, toolCalls } — content pode ser null se o modelo só chamou
// função(ões); toolCalls é um array (pode ser vazio) no formato do OpenAI.
// Uma falha aqui (timeout, instabilidade do provedor, 5xx passageiro) fazia
// respondWithIa desistir na hora e retornar sem mandar nada — o cliente ficava
// sem resposta e NENHUM registro sobrava no banco pra saber que aquilo
// aconteceu (achamos casos assim vasculhando conversas manualmente: dias de
// silêncio total numa conversa ativa, sem nenhuma pista do motivo). Uma
// segunda tentativa, com um pequeno atraso, resolve a maioria desses casos
// transitórios sem precisar de retry mais sofisticado — DeepInfra é instável
// o bastante pra isso valer a pena, mas raro o bastante pra não precisar de
// mais que uma segunda chance.
export async function askIa(history, agent, apiKey, opts = {}) {
  if (!agent || !apiKey) return null;

  const model = agent.textModel || MODELO_TEXTO;
  const messages = [];
  if (agent.prompt) messages.push({ role: "system", content: agent.prompt });
  messages.push(...history);
  const tools = opts.noTools ? undefined : buildTools(agent);

  async function tentar() {
    const body = { model, messages, temperature: 0.6, max_tokens: 400 };
    if (tools) body.tools = tools;
    const res = await fetch("https://api.deepinfra.com/v1/openai/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`DeepInfra respondeu ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
    }
    const msg = data?.choices?.[0]?.message;
    if (!msg) throw new Error("DeepInfra sem choices[0].message na resposta");
    return { content: msg.content?.trim() || null, toolCalls: msg.tool_calls || [] };
  }

  try {
    return await tentar();
  } catch (err) {
    console.error("[IA texto] falhou na 1ª tentativa:", err.message, "— tentando de novo em 2s");
    await new Promise((r) => setTimeout(r, 2000));
    try {
      return await tentar();
    } catch (err2) {
      console.error("[IA texto] falhou de novo, desistindo:", err2.message);
      return null;
    }
  }
}

// Executa as funções que a IA decidiu chamar. Retorna um resumo do que foi
// feito (usado só pra log — as próprias funções já mandam mensagem ao cliente
// quando fizer sentido, como enviar contato/template).
// Rede de segurança: a IA às vezes aceita a palavra do cliente ("enviado")
// sem nunca ter recebido um arquivo de verdade. Exige um mínimo de
// imagens/documentos reais recebidos nesta conversa antes de liberar o
// contato do cobrador — não prova que são os documentos certos, mas barra
// o caso claro de "não anexou nada".
export async function hasReceivedRealDocuments(contactId, minCount = 3) {
  const count = await prisma.message.count({
    where: { contactId, fromMe: false, kind: { in: ["image", "document"] } },
  });
  return count >= minCount;
}

// Rede de segurança: a IA às vezes libera o cobrador (ou move pra "Liberação
// pagamento") logo depois dos documentos iniciais, sem esperar o vídeo de
// compromisso e a localização em tempo real (pedidos juntos, no mesmo passo).
// Exige os dois terem chegado nesta conversa antes.
export async function hasReceivedVideoAndLocation(contactId) {
  const video = await prisma.message.findFirst({
    where: { contactId, fromMe: false, kind: "document", mimeType: { startsWith: "video/" } },
  });
  const location = await prisma.message.findFirst({ where: { contactId, fromMe: false, kind: "location" } });
  return Boolean(video && location);
}

export async function executeToolCalls(toolCalls, contact, agent, instance) {
  const { sendWhatsappContact, normalizeBrPhone } = await import("@/lib/evolution");
  const results = [];

  for (const call of toolCalls || []) {
    const name = call?.function?.name;
    let args = {};
    try { args = JSON.parse(call.function.arguments || "{}"); } catch { /* args inválidos, segue vazio */ }

    try {
      if (name === "send_contact" && agent.toolSendContact) {
        // Evita duplicar: modelos às vezes chamam a mesma função 2x na mesma resposta.
        const already = await prisma.message.findFirst({ where: { contactId: contact.id, kind: "contact" } });
        if (already) {
          results.push({ id: call.id, name, ok: true, note: "já enviado antes, não repetiu" });
          continue;
        }
        if (!(await hasReceivedRealDocuments(contact.id))) {
          results.push({
            id: call.id, name, ok: false,
            error: "Não pode enviar o contato do cobrador ainda: o cliente não anexou nenhum documento de verdade nesta conversa (só texto). Peça pra reenviar os documentos como arquivo/foto de verdade antes de prosseguir.",
          });
          continue;
        }
        if (!(await hasReceivedVideoAndLocation(contact.id))) {
          results.push({
            id: call.id, name, ok: false,
            error: "Não pode enviar o contato do cobrador ainda: ainda falta o vídeo de compromisso e/ou a localização em tempo real do cliente. Peça esses itens antes de prosseguir.",
          });
          continue;
        }
        const normalizedAgentPhone = normalizeBrPhone(agent.toolContactPhone);
        if (!agent.toolContactName || !normalizedAgentPhone) {
          results.push({ id: call.id, name, error: "Contato não configurado no agente" });
          continue;
        }
        const result = await sendWhatsappContact(
          contact.phone,
          { name: agent.toolContactName, contactPhone: normalizedAgentPhone },
          instance
        );
        await prisma.message.create({
          data: {
            enviadoPor: "IA",
            contactId: contact.id,
            body: `Contato: ${agent.toolContactName} (${normalizedAgentPhone})`,
            kind: "contact",
            fromMe: true,
            // Antes gravava "enviado" mesmo quando result.ok era false — um envio
            // que falhou de verdade (WhatsApp desconectado, número inválido...)
            // ficava registrado como se tivesse ido, e ninguém via o erro em
            // lugar nenhum. "erro" aqui também acende o selo "falhou" no chat
            // (ver ChatView.jsx).
            status: result.simulated ? "simulado" : result.ok ? "enviado" : "erro",
            instance,
          },
        });
        // O envio do contato do cobrador É o gatilho de "Análise" — só faz
        // sentido mudar a etapa se o envio realmente saiu.
        if (result.ok) await moveContactStage(contact.id, "Análise", instance).catch(() => {});
        results.push({ id: call.id, name, ok: !!result.ok, error: result.ok ? undefined : result.error });
      } else if (name === "send_template" && agent.toolSendTemplate) {
        // Idem: se o template é do tipo contato e já mandamos um contato nessa
        // conversa, não repete (evita duplicar o cartão do cobrador).
        const tplPreview = await prisma.messageTemplate.findFirst({ where: { title: { equals: args.title } } });
        if (tplPreview?.mediaType === "contact") {
          const already = await prisma.message.findFirst({ where: { contactId: contact.id, kind: "contact" } });
          if (already) {
            results.push({ id: call.id, name, ok: true, title: args.title, note: "já enviado antes, não repetiu" });
            continue;
          }
          if (!(await hasReceivedRealDocuments(contact.id))) {
            results.push({
              id: call.id, name, ok: false, title: args.title,
              error: "Não pode enviar o contato do cobrador ainda: o cliente não anexou nenhum documento de verdade nesta conversa (só texto). Peça pra reenviar os documentos como arquivo/foto de verdade antes de prosseguir.",
            });
            continue;
          }
          if (!(await hasReceivedVideoAndLocation(contact.id))) {
            results.push({
              id: call.id, name, ok: false, title: args.title,
              error: "Não pode enviar o contato do cobrador ainda: ainda falta o vídeo de compromisso e/ou a localização em tempo real do cliente. Peça esses itens antes de prosseguir.",
            });
            continue;
          }
        }
        const ok = await sendTemplateByTitle(args.title, contact, instance);
        // O envio do contato do cobrador É o gatilho de "Análise" — não depende
        // da IA lembrar de chamar move_stage numa segunda função separada.
        if (ok && tplPreview?.mediaType === "contact") {
          await moveContactStage(contact.id, "Análise", instance).catch(() => {});
        }
        results.push({ id: call.id, name, ok, title: args.title });
      } else if (name === "move_stage" && agent.toolMoveStage) {
        const allStages = await prisma.stage.findMany();
        const targetStage = allStages.find((s) => normalizeStageName(s.name) === normalizeStageName(args.stage_name));
        const analiseStage = allStages.find((s) => normalizeStageName(s.name) === "analise");

        // A IA só decide o funil até "Análise" (inclusive) — dali em diante
        // (Liberação pagamento, Recebimento, Cravo, Venda perdida...) é
        // decisão humana, feita manualmente no Kanban.
        if (targetStage && analiseStage && targetStage.order > analiseStage.order) {
          results.push({
            id: call.id, name, ok: false,
            error: `Não mude para "${targetStage.name}": a partir de "Análise" o funil passa a ser controlado manualmente por um humano. Continue o atendimento normalmente sem mudar a etapa.`,
          });
          continue;
        }

        // "Análise" agora é disparado automaticamente pelo sistema no momento
        // em que o contato do cobrador é enviado de verdade (ver send_contact/
        // send_template acima) — não é mais uma etapa que a IA escolhe sozinha
        // (ela às vezes confirmava "interesse" do cliente e já movia pra lá
        // sem nenhum documento ter chegado). Chamada manual pra "Análise" só é
        // aceita se o contato do cobrador já tiver sido enviado nesta conversa.
        if (normalizeStageName(args.stage_name).includes("analise")) {
          const hasContact = await prisma.message.findFirst({ where: { contactId: contact.id, kind: "contact" } });
          if (!hasContact) {
            results.push({
              id: call.id, name, ok: false,
              error: "Não mude para \"Análise\" manualmente — essa etapa muda sozinha assim que você enviar o contato do cobrador (send_template). Continue o atendimento normalmente.",
            });
            continue;
          }
        }
        const ok = await moveContactStage(contact.id, args.stage_name, instance);
        results.push({ id: call.id, name, ok, stage: args.stage_name });
      } else if (name === "save_cadastro" && agent.toolSaveCadastro) {
        const data = {};
        const campos = [];
        // Só sobrescreve nome se o atual ainda parece um placeholder (número de
        // telefone, ou um nome de perfil do WhatsApp tipo "Eu"/"Oi" que não é
        // nome completo de verdade) — pra não apagar uma correção manual feita
        // depois.
        if (args.nome_completo && !pareceNomeReal(contact.name)) {
          data.name = String(args.nome_completo).slice(0, 500);
          campos.push("nome");
        }
        if (args.cpf) { data.cpf = String(args.cpf).slice(0, 50); campos.push("cpf"); }
        if (args.endereco) { data.endereco = String(args.endereco).slice(0, 500); campos.push("endereco"); }
        if (args.telefone_parente) { data.telefoneParente = String(args.telefone_parente).slice(0, 30); campos.push("telefoneParente"); }
        if (args.nome_parente) { data.nomeParente = String(args.nome_parente).slice(0, 200); campos.push("nomeParente"); }
        if (args.telefone_contato) { data.telefoneContato = String(args.telefone_contato).slice(0, 30); campos.push("telefoneContato"); }
        if (args.nome_contato) { data.nomeContato = String(args.nome_contato).slice(0, 200); campos.push("nomeContato"); }
        if (args.email_app) { data.emailApp = String(args.email_app).slice(0, 200); campos.push("emailApp"); }
        if (args.placa_veiculo) { data.placaVeiculo = String(args.placa_veiculo).slice(0, 20); campos.push("placaVeiculo"); }
        if (args.cnpj) { data.cnpj = String(args.cnpj).slice(0, 50); campos.push("cnpj"); }
        if (args.razao_social) { data.razaoSocial = String(args.razao_social).slice(0, 200); campos.push("razaoSocial"); }
        if (args.endereco_comercial) { data.enderecoComercial = String(args.endereco_comercial).slice(0, 500); campos.push("enderecoComercial"); }
        if (Object.keys(data).length) {
          await prisma.contact.update({ where: { id: contact.id }, data });
          Object.assign(contact, data);
          if (data.cpf) import("@/lib/puxadas").then((m) => m.agendarPuxada(contact.id)).catch(() => {});
          for (const c of campos) logCampoIa(contact.id, c, data[c === "nome" ? "name" : c]);
        }
        results.push({ id: call.id, name, ok: true, salvos: campos });
      } else {
        results.push({ id: call.id, name, error: "Função não habilitada" });
      }
    } catch (err) {
      results.push({ id: call.id, name, error: err.message });
    }
  }
  return results;
}

export async function sendTemplateByTitle(title, contact, instance) {
  if (!title) return false;
  const tpl = await prisma.messageTemplate.findFirst({ where: { title: { equals: title } } });
  if (!tpl) return false;

  const { sendWhatsappText, sendWhatsappMedia, sendWhatsappAudio, sendWhatsappContact, normalizeBrPhone } = await import("@/lib/evolution");
  const { readMediaAsBase64 } = await import("@/lib/mediaStorage");
  const { interpolarVariaveis } = await import("@/lib/variaveis");
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" } });
  const bodyFinal = interpolarVariaveis(tpl.body, contact, { cfg });
  let result;
  let kind = "text";
  if (tpl.mediaType === "contact") {
    // Nunca manda o cartão do cobrador sem um telefone válido/salvável — sem
    // isso o contato chega no WhatsApp do cliente sem número pra salvar.
    const normalizedPhone = normalizeBrPhone(tpl.contactPhone);
    if (!tpl.contactName || !normalizedPhone) {
      console.error(`[sendTemplateByTitle] template "${title}" com contactName/contactPhone inválido — envio bloqueado.`);
      return false;
    }
    result = await sendWhatsappContact(contact.phone, { name: tpl.contactName, contactPhone: normalizedPhone }, instance);
    kind = "contact";
  } else if (tpl.mediaType === "audio") {
    result = await sendWhatsappAudio(contact.phone, await readMediaAsBase64(tpl.mediaUrl), instance);
    kind = "audio";
  } else if (tpl.mediaType === "image" || tpl.mediaType === "document") {
    result = await sendWhatsappMedia(contact.phone, {
      base64: await readMediaAsBase64(tpl.mediaUrl), mimetype: tpl.mediaMimetype, fileName: tpl.mediaFileName,
      caption: bodyFinal, mediatype: tpl.mediaType,
    }, instance);
    kind = tpl.mediaType;
  } else {
    result = await sendWhatsappText(contact.phone, bodyFinal, instance);
  }

  // Antes, falhar aqui (`!result.ok`) retornava false sem gravar nada — quem
  // chama esta função em geral só faz `.catch(() => {})` (ignora até o retorno
  // `false`), então um template importante (ex.: "Suspeita de Fraude", o
  // cartão do cobrador) podia falhar no envio sem deixar nenhum rastro:
  // nem mensagem no chat, nem status de erro, nada. Grava sempre, com "erro"
  // quando falha de verdade — isso também acende o selo "falhou" no chat.
  //
  // Guarda só o caminho do arquivo (reaproveita o mesmo /uploads/... do
  // template) em vez de duplicar o base64 inteiro numa mensagem nova a cada
  // envio — é o que fazia o banco crescer sem parar.
  await prisma.message.create({
    data: {
      enviadoPor: "Automático",
      contactId: contact.id,
      body: tpl.mediaType === "contact" ? `Contato: ${tpl.contactName} (${tpl.contactPhone})` : bodyFinal,
      kind,
      mediaUrl: tpl.mediaType !== "contact" ? tpl.mediaUrl : null,
      mimeType: tpl.mediaMimetype || null,
      fileName: tpl.mediaFileName || null,
      fromMe: true,
      status: result.simulated ? "simulado" : result.ok ? "enviado" : "erro",
      instance,
    },
  });
  return !!result.ok;
}

// Move automaticamente pra "Venda perdida" (sem esperar reação humana) e
const IA_PODE_PERDER = false;
// registra o motivo/auditoria — usado pelas detecções automáticas da IA
// (print com horário divergente, CLT...). `extra` são campos adicionais pra
// gravar junto no Contact (ex.: o checklist de divergência de print).
export async function autoMoverVendaPerdida({ contact, currentStage, motivo, acaoAuditoria, detalheAuditoria, extra, forcar }) {
  // Temporário (pedido do Renato): a IA NÃO move para "Venda perdida"; só avisa a equipe para analisar.
  if (!IA_PODE_PERDER && !forcar) {
    const titulo = "IA sugere Venda perdida (" + motivo + ") — analisar";
    const aberta = await prisma.task.count({ where: { contactId: contact.id, title: titulo, done: false } }).catch(() => 0);
    if (!aberta) {
      await prisma.task.create({ data: { contactId: contact.id, title: titulo, notes: detalheAuditoria || "", dueDate: new Date(), responsavel: await responsavelTarefasAuto(contact.responsavel) } }).catch(() => {});
    }
    return false;
  }
  const vendaPerdida = await prisma.stage.findFirst({ where: { name: "Venda perdida" } });
  if (!vendaPerdida) return false;
  const last = await prisma.contact.findFirst({ where: { stageId: vendaPerdida.id }, orderBy: { order: "desc" } });
  await prisma.contact.update({
    where: { id: contact.id },
    data: {
      ...extra,
      iaPausada: true,
      stageId: vendaPerdida.id,
      order: (last?.order ?? -1) + 1,
      entrouEtapaEm: new Date(),
      motivoPerda: motivo,
      perdidoEm: new Date(),
    },
  });
  await prisma.etapaLog.create({
    data: { contactId: contact.id, deEtapa: currentStage?.name || null, paraEtapa: "Venda perdida", usuario: null, motivo },
  }).catch(() => {});
  const { registrarAuditoria } = await import("@/lib/auditoria");
  registrarAuditoria({ acao: acaoAuditoria, entidade: "Contact", entidadeId: contact.id, detalhe: detalheAuditoria });
  return true;
}

// Quando a IA manda o lead pra "Venda perdida", o histórico da conversa é apagado do CRM (pedido do Renato) — só as mensagens;
// o cadastro, os campos e a auditoria ficam. Chamar DEPOIS da mensagem do motivo (que também some do chat do CRM).
export async function limparChatDoLead(contactId) {
  try {
    const r = await prisma.message.deleteMany({ where: { contactId } });
    await prisma.mensagemAgendada.deleteMany({ where: { contactId, enviado: false } }).catch(() => {});
    const { registrarAuditoria } = await import("@/lib/auditoria");
    registrarAuditoria({ acao: "chat_limpo_venda_perdida", entidade: "Contact", entidadeId: contactId, detalhe: `Chat limpo ao ir para Venda perdida (${r.count} mensagens apagadas)` });
    return r.count;
  } catch (e) {
    console.error("[limparChatDoLead]", e?.message || e);
    return 0;
  }
}

// Rede de segurança: manda o contato do cobrador sozinho quando a IA esqueceu
// de chamar send_template. Só age com segurança quando há exatamente 1
// template do tipo "contato" cadastrado — com vários estados, quem escolhe
// certo é a IA (aqui não temos como saber a região sem repetir a lógica dela).
export async function autoSendCobradorContact(contact, instance) {
  const contatos = await prisma.messageTemplate.findMany({ where: { mediaType: "contact" } });
  if (contatos.length === 0) return false;
  // Resolve pelo estado (mesma prioridade usada no contexto da IA: o que o
  // cliente disse de verdade > DDD do telefone) — com só 1 cadastrado, manda
  // ele direto; com vários, precisa bater o estado.
  if (contatos.length === 1) return sendTemplateByTitle(contatos[0].title, contact, instance);
  const uf = contact.estado || ufFromPhone(contact.phone);
  const tpl = uf && contatos.find((t) => t.title.trim().toUpperCase() === `COBRADOR ${uf}`);
  if (!tpl) return false;
  return sendTemplateByTitle(tpl.title, contact, instance);
}

export async function moveContactStage(contactId, stageName, instance) {
  if (!stageName) return false;
  // Interruptor geral da IA: com ele ligado NENHUMA movimentação automática de etapa acontece
  // (só mover à mão no Kanban).
  const pausa = await prisma.config.findUnique({ where: { id: "singleton" }, select: { iaGlobalPausada: true } }).catch(() => null);
  if (pausa?.iaGlobalPausada) return false;
  // Match normalizado (minúsculas, sem acento) — a IA às vezes manda o nome da
  // etapa com casing/acentuação diferente do cadastrado, e o `equals` exato
  // falhava em silêncio nesses casos (lead ficava travado na etapa errada).
  const stages = await prisma.stage.findMany();
  const target = normalizeStageName(stageName);
  const stage = stages.find((s) => normalizeStageName(s.name) === target);
  if (!stage) {
    console.error(`[IA move_stage] etapa não encontrada: "${stageName}"`);
    return false;
  }
  const contact = await prisma.contact.findUnique({ where: { id: contactId }, include: { stage: true } });
  const jaEstavaNaEtapa = contact?.stageId === stage.id;
  const etapaAnteriorNome = contact?.stageId && !jaEstavaNaEtapa ? (await prisma.stage.findUnique({ where: { id: contact.stageId }, select: { name: true } }).catch(() => null))?.name : null;
  const last = await prisma.contact.findFirst({ where: { stageId: stage.id }, orderBy: { order: "desc" } });
  const data = { stageId: stage.id, order: (last?.order ?? -1) + 1 };
  // Cronômetro da etapa. Sem isso, TODA mudança feita pela IA (e pelas
  // automações que passam por aqui) deixava entrouEtapaEm nulo — e a régua de
  // lead parado (lib/autoVendaPerdida.js) filtra por esse campo, então ela
  // pulava 100% desses leads em silêncio. O Kanban mostrava "6d parado"
  // (ele cai pro createdAt quando o campo é nulo) mas nada nunca agia.
  if (!jaEstavaNaEtapa) data.entrouEtapaEm = new Date();
  // Ao entrar em "Análise", já preenche o valor do capital com o limite inicial
  // padrão (R$300) — evita ter que preencher manualmente depois.
  if (stage.name === "Análise") data.valorCapital = 300;
  // Mesma automação de app/api/contacts/[id]/move/route.js: etapa com
  // responsável automático configurado atribui o lead a ele. Essa função é o
  // caminho que a MAIORIA dos leads usa pra entrar em "Análise" de verdade —
  // é a IA quem move sozinha assim que manda o contato do cobrador (o prompt
  // dela explicitamente diz pra nunca chamar a troca de etapa manual aqui).
  // Sem isso, só quem arrastava o card manualmente no Kanban recebia o
  // responsável automático — praticamente NENHUM lead que entrava em
  // "Análise" pela automação normal ficava atribuído a ninguém, e cobrador
  // sem "ver todos os leads" (ex.: Arthur) nunca via esses leads em lugar
  // nenhum, mesmo sendo o responsável configurado da etapa.
  //
  // SÓ atribui se ainda não tem responsável — mesmo motivo do move/route.js:
  // autoResponsavel é o dono PADRÃO de quem chega sem ninguém cuidando, não
  // uma ordem pra tomar o lead de quem já cuida dele.
  const podeAtribuir = !contact?.responsavel || (stage.reatribuir && stage.autoResponsavel && contact?.responsavel !== stage.autoResponsavel);
  if (!jaEstavaNaEtapa && podeAtribuir && (await dentroDoHorarioComercial())) {
    if (stage.autoResponsavel) {
      data.responsavel = stage.autoResponsavel;
    } else if (stage.distribuicaoPool) {
      const { escolherPorCarga } = await import("@/lib/distribuicao");
      const escolhido = await escolherPorCarga(stage.distribuicaoPool);
      if (escolhido) data.responsavel = escolhido;
    }
  }
  // Ao entrar em "Cravo" (perda/inadimplência), a IA para automaticamente —
  // esse lead passa a ser tratado manualmente.
  if (stage.name === "Cravo" && !jaEstavaNaEtapa) data.iaPausada = true;
  if (stage.name === "Recebimento" && !jaEstavaNaEtapa && !contact?.entrouRecebimentoEm) {
    data.entrouRecebimentoEm = new Date();
  }
  await prisma.contact.update({ where: { id: contactId }, data });
  // Histórico da troca (usuario: null = feito pela IA) — alimenta o feed de
  // atividade no chat. Só as trocas manuais registravam isso antes, então as
  // mudanças automáticas apareciam do nada, sem nada explicando.
  if (!jaEstavaNaEtapa) {
    await prisma.etapaLog.create({
      data: { contactId, deEtapa: contact?.stage?.name || null, paraEtapa: stage.name, usuario: null },
    }).catch(() => {});
  }
  // Mesmos lembretes do movimento manual (app/api/contacts/[id]/move/route.js): sem isso, o lead que a IA
  // manda para "Análise" ficava sem a tarefa de puxada.
  if (!jaEstavaNaEtapa && stage.name === "Análise") {
    const { criarTarefaPuxada } = await import("@/lib/tarefaPuxada");
    await criarTarefaPuxada(contactId).catch(() => {});
    // Catta: descobre o dono dos telefones de referência (em segundo plano; falha nunca atrapalha a movimentação).
    import("@/lib/catta").then((m) => m.consultarDonosDoContato(contactId)).catch(() => {});
    import("@/lib/cnpja").then(async (m) => { await m.consultarCnpjDoContato(contactId); await m.perderSeEnderecoDivergente(contactId); }).catch(() => {});
  }
  if (!jaEstavaNaEtapa && stage.name === "Vídeo chamada") {
    const { criarTarefaVideoChamada } = await import("@/lib/tarefaVideoChamada");
    await criarTarefaVideoChamada(contactId).catch(() => {});
    const { enviarCobradorVideoChamada } = await import("@/lib/tarefaVideoChamada");
    await enviarCobradorVideoChamada(contactId).catch(() => {});
  }
  if (stage.name === "Recebimento" && !jaEstavaNaEtapa && contact) {
    // Voltando do Cravo (cliente recuperado): segue o recebimento antigo, sem aviso de "valor enviado" e sem saída de capital.
    if (etapaAnteriorNome !== "Cravo") {
      await sendRecebimentoNotice(contact, instance).catch(() => {});
      const { lancarLiberacaoCapital } = await import("@/lib/cobranca");
      await lancarLiberacaoCapital({ ...contact, ...data }).catch(() => {});
    }
    const { criarTarefaCobrancaRecebimento } = await import("@/lib/tarefaCobrancaRecebimento");
    await criarTarefaCobrancaRecebimento(contactId).catch(() => {});
  }
  return true;
}

// Mensagem fixa (não gerada pela IA, para garantir confiabilidade) enviada
// sempre que um lead entra na etapa "Recebimento", avisando que o cobrador
// da região assumiu a cobrança a partir do dia seguinte.
export async function sendRecebimentoNotice(contact, instanceHint) {
  // Renovação (2º ciclo em diante): o cliente já conhece o cobrador — só "O valor foi enviado para a conta. Amanhã começa o pagamento." ("Segunda" no sábado), pelo número de cobrança da conversa.
  if ((contact.cicloAtual || 1) > 1) return enviarAvisoRenovacao(contact);
  const { sendWhatsappText, resolveInstanceForContact } = await import("@/lib/evolution");
  const text = "Olá o valor foi enviado, passamos o empréstimo para o cobrador da sua região, a partir de agora ele é o responsável do recebimento e começa a receber a partir de amanhã!";
  // Esse aviso tem que sair sempre pelo número de Vendas (o que atende a IA
  // comercial) — nunca pelo número de cobrança, mesmo que tenha sido o último
  // usado na conversa (ex.: cliente falou com o cobrador antes de receber o
  // valor). O número de Vendas é o único com um agente de IA atribuído.
  // Número de vendas = o configurado em Configurações → IA (mensagem inicial → instância). Antes só procurava um número com agente
  // atribuído; como nenhum tem, caía no último número usado na conversa (o de cobrança) e o aviso saía por ele.
  const numeroVendas = await prisma.whatsappNumber.findFirst({ where: { agentId: { not: null } } });
  const { instanciaDaIa } = await import("@/lib/instanciaIa");
  const instance = (await instanciaDaIa(numeroVendas?.instance)) || instanceHint || (await resolveInstanceForContact(contact.id));
  const result = await sendWhatsappText(contact.phone, text, instance);
  // Antes, uma falha aqui (WhatsApp desconectado, etc.) só retornava false pro
  // chamador — que descarta o retorno (`.catch(() => {})` só pega exceção, não
  // "false") — e nada ficava gravado. O cliente entrava em "Recebimento" sem
  // NUNCA saber que o cobrador assumiu, e nenhum atendente via que esse aviso
  // (que não é gerado pela IA, é fixo — deveria ser confiável) tinha falhado.
  await prisma.message.create({
    data: {
      enviadoPor: "Automático",
      contactId: contact.id,
      body: text,
      kind: "text",
      fromMe: true,
      status: result.simulated ? "simulado" : result.ok ? "enviado" : "erro",
      instance,
    },
  });
  // Primeiro empréstimo cuja conversa é pelo número Cobrança SP: manda também o aviso "valor liberado SP" por ele.
  if ((contact.cicloAtual || 1) <= 1) await enviarValorLiberadoSP(contact).catch(() => {});
  return !!result.ok;
}

export async function enviarAvisoRenovacao(contact) {
  const numeros = await prisma.whatsappNumber.findMany({ where: { label: { startsWith: "Cobrança" } }, select: { instance: true } });
  const instancias = numeros.map((n) => n.instance).filter(Boolean);
  if (!instancias.length) return false;
  // Número de cobrança com a conversa mais recente deste cliente; sem conversa por nenhum, não manda.
  const ultima = await prisma.message.findFirst({ where: { contactId: contact.id, instance: { in: instancias } }, orderBy: { createdAt: "desc" }, select: { instance: true } });
  if (!ultima) return false;
  const { sendWhatsappText } = await import("@/lib/evolution");
  // Sábado (horário de Brasília) não tem cobrança no domingo: a próxima é segunda.
  const sabado = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" }).format(new Date()) === "Sat";
  // Texto pedido pelo Renato em 13/11/2026.
  const text = `O valor foi enviado para a conta.
${sabado ? "Segunda" : "Amanhã"} começa o pagamento.`;
  const result = await sendWhatsappText(contact.phone, text, ultima.instance);
  await prisma.message.create({
    data: { enviadoPor: "Automático", contactId: contact.id, body: text, kind: "text", fromMe: true, status: result.simulated ? "simulado" : result.ok ? "enviado" : "erro", instance: ultima.instance },
  });
  return !!result.ok;
}

export async function enviarValorLiberadoSP(contact) {
  const num = await prisma.whatsappNumber.findFirst({ where: { label: "Cobrança SP" } });
  if (!num?.instance) return false;
  const conversa = await prisma.message.findFirst({ where: { contactId: contact.id, instance: num.instance }, select: { id: true } });
  if (!conversa) return false;
  return sendTemplateByTitle("valor liberado SP", contact, num.instance);
}

// Converte texto em áudio (TTS). O provedor é escolhido por agente
// (agent.ttsProvider: "deepinfra" | "fishaudio" | "elevenlabs").
// `cfg` é o Config completo (tem os 3 tokens possíveis).
// Retorna { base64, mimetype } ou null se não configurado/falhar.
export async function synthesizeSpeech(text, agent, cfg) {
  if (!agent || !text?.trim()) return null;
  const provider = agent.ttsProvider || "deepinfra";
  if (provider === "fishaudio") return synthesizeFishAudio(text, agent, cfg?.fishAudioApiKey);
  if (provider === "elevenlabs") return synthesizeElevenLabs(text, agent, cfg?.elevenLabsApiKey);
  return synthesizeDeepInfra(text, agent, cfg?.deepinfraApiKey);
}

async function synthesizeDeepInfra(text, agent, apiKey) {
  if (!apiKey) return null;
  const model = agent?.ttsModel || "ResembleAI/chatterbox-turbo";
  try {
    const body = { text };
    // A voz por nome (af_bella etc.) só existe no Kokoro — outros modelos ignoram/erram com isso.
    if (agent?.ttsVoice && model === "hexgrad/Kokoro-82M") body.voice = agent.ttsVoice;
    const res = await fetch(`https://api.deepinfra.com/v1/inference/${model}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.audio) {
      if (!res.ok) console.error("[TTS DeepInfra] falhou:", res.status, JSON.stringify(data).slice(0, 300));
      return null;
    }
    // audio vem como "data:audio/wav;base64,XXXX"
    const match = /^data:([^;]+);base64,(.+)$/s.exec(data.audio);
    if (!match) return null;
    return { mimetype: match[1], base64: match[2] };
  } catch (err) {
    console.error("[TTS DeepInfra] erro:", err.message);
    return null;
  }
}

// Fish Audio: https://api.fish.audio/v1/tts — devolve os bytes do áudio direto (não JSON).
async function synthesizeFishAudio(text, agent, apiKey) {
  if (!apiKey) return null;
  try {
    const body = { text, format: "wav" };
    if (agent?.ttsVoice) body.reference_id = agent.ttsVoice;
    const res = await fetch("https://api.fish.audio/v1/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.error("[TTS Fish Audio] falhou:", res.status, errBody.slice(0, 300));
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) return null;
    return { mimetype: "audio/wav", base64: buf.toString("base64") };
  } catch (err) {
    console.error("[TTS Fish Audio] erro:", err.message);
    return null;
  }
}

// ElevenLabs: https://api.elevenlabs.io/v1/text-to-speech/{voice_id} — devolve os bytes do áudio direto.
async function synthesizeElevenLabs(text, agent, apiKey) {
  if (!apiKey || !agent?.ttsVoice) return null; // voice_id é obrigatório aqui
  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${agent.ttsVoice}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "xi-api-key": apiKey },
      body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.error("[TTS ElevenLabs] falhou:", res.status, errBody.slice(0, 300));
      return null;
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) return null;
    return { mimetype: "audio/mpeg", base64: buf.toString("base64") };
  } catch (err) {
    console.error("[TTS ElevenLabs] erro:", err.message);
    return null;
  }
}

// Transcreve um áudio recebido (base64) usando Whisper na DeepInfra, pra IA
// conseguir "entender" o que o cliente falou. Retorna o texto ou null se falhar.
export async function transcribeAudio(base64, mimetype, apiKey) {
  if (!apiKey || !base64) return null;

  try {
    const bytes = Buffer.from(base64, "base64");
    const blob = new Blob([bytes], { type: mimetype || "audio/ogg" });
    const form = new FormData();
    form.append("audio", blob, "audio.ogg");
    form.append("language", "pt"); // sem isso o modelo às vezes "adivinha" outro idioma (apareceu islandês)

    const res = await fetch("https://api.deepinfra.com/v1/inference/openai/whisper-large-v3-turbo", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return null;
    return data?.text?.trim() || null;
  } catch {
    return null;
  }
}

// true se o texto parece uma lista/checklist (várias linhas com ✅, número
// ou marcador) — nesses casos manda o texto além do áudio, pra não obrigar
// o cliente a decorar uma lista só de ouvido.
function isListLike(text) {
  const lines = (text || "").split("\n");
  const listLines = lines.filter((l) => /^\s*(✅|[-*•]|\d+[.)])\s/.test(l));
  return listLines.length >= 2;
}

// "Eu", "Oi" e outros nomes de perfil do WhatsApp (pushName) passavam como
// "nome real" só porque não eram um placeholder numérico — a ficha era
// considerada completa e o lead avançava sozinho pra Análise com um nome
// inútil no cadastro. "Nome completo" pedido no prompt implica pelo menos
// duas palavras (nome + sobrenome); exigir isso barra tanto o placeholder
// numérico quanto qualquer apelido/interjeição de uma palavra só.
function pareceNomeReal(nome) {
  const t = (nome || "").trim();
  if (!t) return false;
  if (/^[\d\s()+-]+$/.test(t)) return false;
  return t.split(/\s+/).filter(Boolean).length >= 2;
}

// Todos os campos da ficha cadastral (conforme o tipo do cliente) já foram
// salvos? Usada tanto pro gatilho no início da conversa (mensagem avulsa
// depois da ficha já ter sido completada antes) quanto logo depois de rodar
// as tool calls da rodada atual (pra pegar o EXATO turno em que o último
// campo chega — ver comentário em respondWithIa).
function fichaCadastralCompleta(contact) {
  const camposComuns = ["name", "cpf", "endereco", "telefoneParente", "nomeParente", "telefoneContato", "nomeContato"];
  const nomeReal = pareceNomeReal(contact.name);
  const camposPorTipo = {
    uber: [...camposComuns, "emailApp", "placaVeiculo"],
    motoboy: [...camposComuns, "emailApp", "placaVeiculo"],
    comerciante: [...camposComuns, "razaoSocial", "cnpj", "enderecoComercial"],
  };
  const camposNecessarios = camposPorTipo[contact.tipoCliente];
  return !!(
    camposNecessarios &&
    nomeReal &&
    camposNecessarios.every((c) => (c === "name" ? nomeReal : !!contact[c]?.trim?.()))
  );
}

// Move o lead pra "Análise" (se ainda não estiver lá ou além) sem mandar
// nenhuma mensagem — é o "só coleta, não fala mais nada" pedido pelo Renato.
async function avancarParaAnaliseEmSilencio(contact, currentStage, instance) {
  const stages = await prisma.stage.findMany();
  const analiseStage = stages.find((s) => normalizeStageName(s.name) === "analise");
  const aindaAntesDaAnalise = !analiseStage || (currentStage?.order ?? 0) < analiseStage.order;
  if (analiseStage && aindaAntesDaAnalise) {
    await moveContactStage(contact.id, analiseStage.name, instance).catch(() => {});
  }
}

// Algum campo da ficha (além do tipo) já foi salvo? Usado pra saber se a
// coleta de verdade já começou (o cliente já respondeu pelo menos um dado),
// não só que ele confirmou o tipo — pedido: mover pra "Documentação" assim
// que a pessoa começar a mandar os dados, não só quando terminar.
function fichaColetaIniciada(contact) {
  const campos = [
    "cpf", "endereco", "telefoneParente", "nomeParente", "telefoneContato", "nomeContato",
    "emailApp", "placaVeiculo", "cnpj", "razaoSocial", "enderecoComercial",
  ];
  return campos.some((c) => !!contact[c]?.trim?.());
}

// Move o lead pra "Documentação" (se ainda não estiver lá ou além) assim que
// o primeiro dado da ficha chega — mesma lógica silenciosa da Análise, só
// que dispara mais cedo, pra equipe ver que a coleta já começou.
async function avancarParaDocumentacaoEmSilencio(contact, currentStage, instance) {
  const stages = await prisma.stage.findMany();
  const documentacaoStage = stages.find((s) => normalizeStageName(s.name) === "documentacao");
  const aindaAntesDaDocumentacao = !documentacaoStage || (currentStage?.order ?? 0) < documentacaoStage.order;
  if (documentacaoStage && aindaAntesDaDocumentacao) {
    await moveContactStage(contact.id, documentacaoStage.name, instance).catch(() => {});
  }
}

// Gera e envia a resposta da IA usando o histórico recente da conversa.
// - Só roda se o número (instância) que recebeu a mensagem tiver um agente atribuído.
// - Se a mensagem recebida for um áudio, transcreve (Whisper) pra IA entender.
// - O formato da resposta (texto ou áudio) segue o modo do agente:
//   "espelho" (acompanha o que o cliente mandou), "texto" ou "audio" (sempre).
export async function respondWithIa(contact, incomingMsg, instance, incomingAudio) {
  // Atendimento manual: humano assumiu essa conversa, a IA fica calada até
  // ser religada de novo (botão no chat/popup do lead).
  if (contact.iaPausada) return;

  // Interruptor geral (Config.iaGlobalPausada) — desliga a IA pra TODO
  // MUNDO de uma vez (nem responde, nem move etapa sozinha), sem precisar
  // mexer na config de cada agente. "Por enquanto é tudo manual."
  const cfgGlobal = await prisma.config.findUnique({ where: { id: "singleton" }, select: { iaGlobalPausada: true } });
  if (cfgGlobal?.iaGlobalPausada) return;
  // Fornecedor: contato pessoal (não é cliente), a IA não responde nem move.
  if (contact.stageId && (await prisma.stage.findUnique({ where: { id: contact.stageId }, select: { name: true } }))?.name === "Fornecedor") return;

  // Capturado ANTES de qualquer detecção mexer em contact.tipoCliente nesta
  // mesma chamada — precisa saber se o tipo já era conhecido DESDE ANTES
  // desta mensagem (coleta em andamento) ou se é esta mensagem que revela o
  // tipo pela primeira vez (nesse caso a resposta com a lista de dados AINDA
  // deve ser mandada). Ver uso mais abaixo, depois do loop de function calling.
  const tipoJaEraConhecidoAntes = !!contact.tipoCliente;

  const { sendWhatsappText, sendWhatsappAudio, sendPresence } = await import("@/lib/evolution");
  const { readMediaAsBase64, saveMediaBase64 } = await import("@/lib/mediaStorage");
  const { pdfPrimeiraPaginaComoImagem } = await import("@/lib/pdfPreview");

  const cfg = await getIaConfig();
  if (!cfg?.deepinfraApiKey) return;

  // Cada número escolhe seu próprio agente — sem agente atribuído, sem resposta.
  const agent = await getAgentForInstance(instance);
  if (!agent) return;
  const apiKey = cfg.deepinfraApiKey;

  // A partir da etapa configurada (ex.: "Liberação pagamento"), o atendimento
  // vira 100% humano — a IA para de responder esse lead.
  const currentStage = await prisma.stage.findUnique({ where: { id: contact.stageId } });
  if (agentShouldStayQuiet(agent, currentStage)) return;

  let userText = incomingMsg.body || "";
  const incomingWasAudio = incomingMsg.kind === "audio";

  // Transcreve o áudio recebido (se houver) pra IA saber o que o cliente falou
  if (incomingWasAudio && incomingAudio) {
    const transcript = await transcribeAudio(incomingAudio.base64, incomingAudio.mimetype, apiKey);
    if (!transcript) return; // não deu pra entender o áudio — não responde às cegas
    userText = transcript;
    // guarda a transcrição no histórico (aparece como legenda do áudio no chat)
    await prisma.message.update({ where: { id: incomingMsg.id }, data: { body: transcript } });
  }

  // Cliente CLT (carteira assinada) não se qualifica pro produto — se ele
  // disser isso claramente, encerra sozinho, sem esperar reação humana
  // (mesmo padrão da detecção de print com horário divergente).
  if (userText.trim() && (await detectarClt(userText, apiKey))) {
    const moveuClt = await autoMoverVendaPerdida({
      contact,
      currentStage,
      motivo: "CLT",
      acaoAuditoria: "auto_venda_perdida_clt",
      detalheAuditoria: `${contact.name}: disse na conversa que é CLT (carteira assinada) — movido para "Venda perdida" (CLT)`,
    });
    if (moveuClt) await limparChatDoLead(contact.id);
    return;
  }

  // Enquanto o lead não tem estado identificado, tenta descobrir pelo que ele
  // conta na conversa (modelo barato, não bloqueia a resposta principal).
  if (!contact.estado && userText.trim()) {
    detectarEstadoConversa(userText, apiKey)
      .then((uf) => {
        if (uf) {
          logCampoIa(contact.id, "estado", uf);
          return prisma.contact.update({ where: { id: contact.id }, data: { estado: uf } });
        }
      })
      .catch(() => {});
  }

  // Tipo do cliente (uber / motoboy / comerciante) — define QUAL checklist de
  // documentos a IA vai seguir, então precisa estar resolvido ANTES de montar
  // o contexto (diferente do estado, que só é usado lá no fim pra escolher o
  // cobrador). Por isso é await, e não fire-and-forget.
  if (!contact.tipoCliente && userText.trim()) {
    const tipo = await detectarTipoCliente(userText, apiKey).catch(() => null);
    if (tipo) {
      await prisma.contact.update({ where: { id: contact.id }, data: { tipoCliente: tipo } }).catch(() => {});
      contact.tipoCliente = tipo;
      logCampoIa(contact.id, "tipoCliente", tipo);
    }
  }

  // Horário de recebimento (só faz sentido pra quem não é uber) — a IA já
  // perguntou isso no contexto acima quando ainda não tinha; assim que o
  // cliente responder com um horário, preenche sozinha. Fire-and-forget: não
  // precisa bloquear a resposta principal, diferente do tipo de cliente.
  if (contact.tipoCliente && contact.tipoCliente !== "uber" && !contact.horarioRecebimento && userText.trim()) {
    detectarHorarioRecebimento(userText, apiKey)
      .then((horario) => {
        if (horario) {
          logCampoIa(contact.id, "horarioRecebimento", horario);
          return prisma.contact.update({ where: { id: contact.id }, data: { horarioRecebimento: horario } });
        }
      })
      .catch(() => {});
  }

  // Documento/imagem recebido: analisa com modelo de visão pra IA saber se o
  // arquivo parece o documento certo e legível, antes de decidir a resposta.
  const isImageDoc =
    incomingMsg.kind === "image" ||
    (incomingMsg.kind === "document" && (incomingMsg.mimeType || "").startsWith("image/"));
  const isPdfDoc = incomingMsg.kind === "document" && incomingMsg.mimeType === "application/pdf";
  let docAnalysis = null;
  let docBase64 = null;
  let docMimetype = incomingMsg.mimeType;
  if (isImageDoc && incomingMsg.mediaUrl) {
    docBase64 = await readMediaAsBase64(incomingMsg.mediaUrl);
  } else if (isPdfDoc && incomingMsg.mediaUrl) {
    // CNH digital, comprovante de residência, extrato bancário — muita gente
    // manda como PDF, não foto. Sem converter a 1ª página em imagem, esses
    // documentos passavam batido pela análise de visão inteira (CPF, gênero,
    // nome, endereço), sem ninguém perceber — só ficavam salvos sem serem lidos.
    const pdfBase64 = await readMediaAsBase64(incomingMsg.mediaUrl);
    if (pdfBase64) {
      const convertido = await pdfPrimeiraPaginaComoImagem(pdfBase64);
      if (convertido) {
        docBase64 = convertido.base64;
        docMimetype = convertido.mimetype;
      }
    }
  }
  // As duas análises de visão abaixo (tipo de documento e horário do print)
  // não dependem uma da outra — rodavam em série (await, await), então cada
  // foto recebida esperava duas chamadas de IA de visão seguidas antes da IA
  // sequer começar a montar a resposta de texto (mais uma terceira chamada).
  // Em conjunto, esse atraso acumulado é o que fazia a IA "demorar" ou
  // parecer que não reconheceu a foto — o cliente mandava de novo achando
  // que não tinha ido. Rodando em paralelo, o tempo de espera cai quase pela
  // metade.
  const [docAnalysisResult, horarioPrintResult] = await Promise.all([
    docBase64 ? analyzeDocumentImage(docBase64, docMimetype, incomingMsg.body, apiKey).catch(() => null) : Promise.resolve(null),
    docBase64 && isImageDoc ? detectarHorarioPrint(docBase64, docMimetype, apiKey).catch(() => null) : Promise.resolve(null),
  ]);
  docAnalysis = docAnalysisResult;

  // Print com relógio visível: se o horário mostrado destoa em mais de 5min do
  // horário real de envio, é print velho reaproveitado — suspeita de fraude.
  // Marca o checklist, para a IA de vez e joga o lead direto pra "Venda
  // perdida", sem esperar reação humana (o cobrador não fica com o lead na
  // mão achando que ainda está em atendimento).
  // Só faz sentido em imagem de verdade — um PDF convertido nunca vai ser
  // print de tela de celular, então nem gasta a chamada de visão à toa.
  if (docBase64 && isImageDoc) {
    const horarioPrint = horarioPrintResult;
    if (horarioPrint) {
      // Servidor roda em horário de Brasília (mesma convenção usada em
      // lib/finance.js) — o relógio do print também mostra hora local do
      // cliente, então dá pra comparar direto sem conversão de fuso.
      const envio = new Date(incomingMsg.createdAt);
      const minutosEnvio = envio.getHours() * 60 + envio.getMinutes();
      const minutosPrint = horarioPrint.horas * 60 + horarioPrint.minutos;
      let diff = Math.abs(minutosEnvio - minutosPrint);
      diff = Math.min(diff, 1440 - diff); // trata virada de dia (23:58 vs 00:02)

      if (diff > 5) {
        const moveu = await autoMoverVendaPerdida({
          contact,
          currentStage,
          motivo: "Suspeita de fraude",
          acaoAuditoria: "auto_venda_perdida_print",
          detalheAuditoria: `${contact.name}: print mostrava ${String(horarioPrint.horas).padStart(2, "0")}:${String(horarioPrint.minutos).padStart(2, "0")}, enviado às ${envio.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} (${diff}min de diferença) — movido para "Venda perdida" (Suspeita de fraude)`,
          extra: { checklistDivergenciaPrint: true },
        });
        if (moveu) {
          // Mensagem vinculada ao motivo "Suspeita de fraude" em Configurações
          // → Motivos de perda — mesma regra que vale pra qualquer move manual
          // pra Venda perdida (ver app/api/contacts/[id]/move).
          const motivoCfg = await prisma.motivoPerda.findUnique({ where: { nome: "Suspeita de fraude" }, include: { template: true } });
          if (motivoCfg?.template) {
            await sendTemplateByTitle(motivoCfg.template.title, contact, instance).catch(() => {});
          }
          await limparChatDoLead(contact.id);
          return;
        }
      }
    }
  }

  // Nome do lead ainda é só o telefone/pushName do WhatsApp (placeholder)?
  // Se o documento revelou o nome completo de verdade, atualiza o cadastro
  // sozinho — evita ficar com uma lista de leads só com número de telefone.
  if (docAnalysis) {
    const nomeMatch = docAnalysis.match(/NOME_DETECTADO:\s*(.+)/i);
    const nomeDetectado = nomeMatch?.[1]?.trim();
    const nomeAtualPareceGenerico = /^[\d\s()+-]+$/.test((contact.name || "").trim()) || !contact.name?.trim();
    if (nomeDetectado && nomeDetectado.toLowerCase() !== "nenhum" && nomeDetectado.length >= 4 && nomeAtualPareceGenerico) {
      await prisma.contact.update({ where: { id: contact.id }, data: { name: nomeDetectado } }).catch(() => {});
      contact.name = nomeDetectado;
      logCampoIa(contact.id, "name", nomeDetectado);
    }
  }

  // Ficha cadastral já estava completa ANTES desta mensagem (ex.: cliente
  // manda uma mensagem avulsa depois do processo já ter sido concluído numa
  // troca anterior) — move pra "Análise" (se ainda não estiver) e encerra em
  // silêncio, sem gastar uma chamada de IA à toa. O caso em que o ÚLTIMO
  // campo chega NESTA mensagem é tratado depois das tool calls, mais abaixo
  // (é só nesse ponto que o dado mais recente já foi salvo).
  if (!contact.valorCapital && fichaCadastralCompleta(contact)) {
    await avancarParaAnaliseEmSilencio(contact, currentStage, instance);
    return;
  }
  // Ficha ainda incompleta antes desta mensagem, mas o tipo do cliente já
  // era conhecido DESDE ANTES (não é esta mensagem que revela o tipo pela
  // primeira vez): a partir daqui a IA só coleta, não "conversa" mais sobre
  // os dados (ver logo depois do loop de function calling, mais abaixo).
  const jaEstavaColetandoFicha = tipoJaEraConhecidoAntes && !contact.valorCapital;

  // Gênero pelo documento (campo "Sexo" do RG/CNH ou pela foto) — mais
  // confiável que só o nome, então roda e pode corrigir o que veio de lá.
  // Não bloqueia a resposta principal.
  if (docBase64) {
    detectarGeneroPorDocumento(docBase64, docMimetype, apiKey)
      .then((g) => {
        if (g) {
          logCampoIa(contact.id, "genero", g);
          return prisma.contact.update({ where: { id: contact.id }, data: { genero: g } });
        }
      })
      .catch(() => {});
  }

  // CPF pelo documento — só preenche se o lead ainda não tem um cadastrado
  // (não sobrescreve correção manual feita depois).
  if (docBase64 && !contact.cpf) {
    detectarCpfPorDocumento(docBase64, docMimetype, apiKey)
      .then((cpf) => {
        if (cpf) {
          logCampoIa(contact.id, "cpf", cpf);
          return prisma.contact.update({ where: { id: contact.id }, data: { cpf } }).then(() => import("@/lib/puxadas")).then((m) => m.agendarPuxada(contact.id));
        }
      })
      .catch(() => {});
  }

  // Endereço pelo comprovante de residência — mesma lógica do CPF: só
  // preenche se ainda estiver vazio.
  if (docBase64 && !contact.endereco) {
    detectarEnderecoPorDocumento(docBase64, docMimetype, apiKey)
      .then((endereco) => {
        if (endereco) {
          logCampoIa(contact.id, "endereco", endereco);
          return prisma.contact.update({ where: { id: contact.id }, data: { endereco } });
        }
      })
      .catch(() => {});
  }

  // Documento sem legenda (ex.: CNH em PDF, contrato de locação) não tem texto
  // nem análise de visão (essa só roda pra imagem) — mas ainda é um anexo de
  // verdade, então a IA precisa responder mesmo assim (confirmar recebimento e
  // pedir o próximo item). Só corta se não veio NADA de verdade (nem texto,
  // nem mídia, nem localização).
  const hasMedia = ["image", "document", "location"].includes(incomingMsg.kind);
  if (!userText.trim() && !docAnalysis && !hasMedia) return;

  // Mostra "digitando…" pro cliente enquanto a IA processa — modelos maiores (70B)
  // podem levar dezenas de segundos, isso evita parecer que travou.
  sendPresence(contact.phone, instance).catch(() => {});

  const recentMessages = await prisma.message.findMany({
    where: { contactId: contact.id, id: { not: incomingMsg.id } },
    orderBy: { createdAt: "desc" },
    take: 12,
  });
  const history = recentMessages
    .reverse()
    .map((m) => ({ role: m.fromMe ? "assistant" : "user", content: m.body || "" }))
    .filter((m) => m.content.trim());

  // Qual ficha cadastral seguir (motorista/motoboy ou comerciante) — sem
  // isso a IA teria que adivinhar (ou perguntar de novo) a cada mensagem.
  const TIPO_CLIENTE_INFO = {
    uber: 'Tipo de cliente: MOTORISTA DE APLICATIVO. Siga a ficha "Motorista de aplicativo (inclui motoboy)" do seu prompt. NÃO pergunte de novo qual é o tipo dele.',
    motoboy: 'Tipo de cliente: MOTOBOY/ENTREGADOR. Siga a ficha "Motorista de aplicativo (inclui motoboy)" do seu prompt. NÃO pergunte de novo qual é o tipo dele.',
    comerciante: 'Tipo de cliente: COMERCIANTE. Siga a ficha "Comerciante" do seu prompt. NÃO pergunte de novo qual é o tipo dele.',
  };
  history.unshift({
    role: "system",
    content:
      TIPO_CLIENTE_INFO[contact.tipoCliente] ||
      "Tipo de cliente ainda NÃO identificado (motorista de aplicativo/motoboy ou comerciante). Se você ainda não perguntou nesta conversa, pergunte agora — é o que define qual ficha cadastral seguir.",
  });

  // Cliente não-uber (motoboy/comerciante) tem horário de recebimento
  // próprio (diferente do limite geral de 10h) — o lembrete diário dele
  // dispara 1h antes desse horário específico, então precisa ser perguntado.
  if (contact.tipoCliente && contact.tipoCliente !== "uber") {
    history.unshift({
      role: "system",
      content: contact.horarioRecebimento
        ? `Horário de recebimento cadastrado: ${contact.horarioRecebimento}. NÃO pergunte de novo.`
        : 'Horário de recebimento ainda NÃO cadastrado. Em algum momento natural da conversa (depois de confirmar o tipo de cliente, antes ou durante a coleta da ficha cadastral), pergunte: "Qual o melhor horário pra você pro recebimento diário?" — é o horário em que a cobrança vai te lembrar todo dia, 1h antes dele. Assim que o cliente responder com um horário, NÃO pergunte de novo.',
    });
  }

  const isVideoMsg = incomingMsg.kind === "document" && (incomingMsg.mimeType || "").startsWith("video/");
  const isOtherDoc = incomingMsg.kind === "document" && !isVideoMsg;
  const placeholderPorTipo =
    incomingMsg.kind === "image" ? "[Enviou uma foto/imagem]"
    : isVideoMsg ? "[Enviou um VÍDEO]"
    : isOtherDoc ? "[Enviou um documento/arquivo]"
    : incomingMsg.kind === "location" ? "[Compartilhou a localização]"
    : "[Enviou um anexo]";
  history.push({ role: "user", content: userText || placeholderPorTipo });
  if (docAnalysis) {
    history.push({
      role: "system",
      content:
        `Análise automática do arquivo que o cliente acabou de enviar: ${docAnalysis}\n` +
        `Se a análise indicar que o documento está errado, ilegível ou incompleto, avise o cliente e peça pra reenviar corretamente. Se estiver ok, siga o fluxo normalmente.`,
    });
  }

  // Loop de function calling: a IA pode chamar uma função, ver o resultado e
  // decidir chamar outra (ex.: enviar o contato do cobrador E mudar a etapa)
  // antes de dar a resposta final em texto. Limite de rodadas evita loop infinito.
  let reply = null;
  const messages = history;
  for (let round = 0; round < 5; round++) {
    const result_ia = await askIa(messages, agent, apiKey);
    if (!result_ia) return;

    if (!result_ia.toolCalls?.length) {
      reply = result_ia.content;
      break;
    }

    const toolResults = await executeToolCalls(result_ia.toolCalls, contact, agent, instance).catch((err) => {
      console.error("[IA function calling] erro ao executar:", err.message);
      return [];
    });

    // Alimenta a próxima rodada com o que foi chamado + o resultado, no formato OpenAI
    messages.push({
      role: "assistant",
      content: result_ia.content || null,
      tool_calls: result_ia.toolCalls,
    });
    for (const call of result_ia.toolCalls) {
      const res = toolResults.find((r) => r.id === call.id) || { ok: false };
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(res) });
    }

    if (result_ia.content) {
      reply = result_ia.content;
      break;
    }
    // sem conteúdo ainda — deixa rodar mais uma vez pra ver se a IA quer chamar outra função
  }

  // Ficha cadastral: assim que o tipo do cliente já era conhecido ANTES
  // desta mensagem, a IA só coleta — não confirma nem comenta cada dado
  // recebido (pedido explícito do Renato: "não é pra ela ficar falando com
  // cada uma... ela só rece(be) os dados sem confirmar"). As chamadas de
  // save_cadastro desta rodada já rodaram (executeToolCalls acima), então dá
  // pra checar AQUI, no MESMO turno, se essa mensagem trouxe o último campo
  // que faltava — se sim, avança pra "Análise" em silêncio; senão, descarta
  // qualquer texto que o modelo tenha gerado (confirmação, resumo, "faltou
  // só isso") e não manda nada. Isso também substitui o fallback antigo que
  // forçava uma mensagem de "confirme o que foi feito" quando a IA tentava
  // ficar calada — aqui, calada é o comportamento certo, não uma falha.
  // Checa PRIMEIRO se a ficha ficou completa nesta rodada — independe de
  // jaEstavaColetandoFicha: se o cliente mandar o tipo E todos os dados numa
  // única mensagem (acontece bastante quando alguém cola tudo de uma vez), o
  // tipo é "aprendido" nesta mesma mensagem, então o gatilho abaixo (que só
  // olha se o tipo já era conhecido ANTES) nunca pegava esse caso — a IA
  // extraía tudo via save_cadastro mas ainda mandava a confirmação/resumo
  // que gerou por conta própria. Vale pra qualquer mensagem, sempre silencioso.
  if (fichaCadastralCompleta(contact)) {
    await avancarParaAnaliseEmSilencio(contact, currentStage, instance);
    return;
  }
  // Já chegou pelo menos um dado da ficha (mas ainda não todos) — sinaliza
  // pro time que a coleta começou, movendo pra "Documentação" (pedido:
  // "quando a pessoa começa mandar os dados é pra IA enviar pra
  // documentação"). Continua silenciosa, só muda a coluna.
  if (fichaColetaIniciada(contact)) {
    await avancarParaDocumentacaoEmSilencio(contact, currentStage, instance);
  }
  if (jaEstavaColetandoFicha) return;

  if (!reply) return; // não chamou função nenhuma e não sobrou texto pra responder — encerra aqui

  // "Em conversa" só depois que o CLIENTE responde à saudação da IA — mandar
  // a primeira mensagem sozinha (a saudação automática) não conta como
  // conversa de verdade ainda. Conta quantas mensagens do cliente já chegaram
  // nesta conversa: 1 = é a primeira mensagem dele (a que disparou a
  // saudação agora) — fica em "Novo"; 2+ = ele já respondeu de volta, aí sim
  // move. Busca o estágio ATUAL de novo (não reaproveita `currentStage` do
  // topo da função) porque esta mesma requisição do webhook pode já ter
  // movido o lead antes de chamar respondWithIa — ex.: primeira mensagem do
  // cliente já vier com documento e mover pra "Documentação" primeiro; sem
  // isso essa etapa avançada seria revertida pra "Em conversa".
  const totalMensagensCliente = await prisma.message.count({ where: { contactId: contact.id, fromMe: false } });
  if (totalMensagensCliente > 1) {
    const freshContact = await prisma.contact.findUnique({ where: { id: contact.id }, include: { stage: true } });
    const emConversa = await prisma.stage.findFirst({ where: { name: "Em conversa" } });
    if (emConversa && freshContact?.stage && freshContact.stage.order < emConversa.order) {
      await moveContactStage(contact.id, "Em conversa", instance).catch(() => {});
    }
  }

  // Rede de segurança: a IA às vezes CONFIRMA em texto que os documentos estão
  // corretos/aprovados mesmo sem ter recebido nenhum arquivo real na conversa
  // (o cliente só disse "enviado" por texto). Troca a resposta por um aviso
  // pedindo o anexo de verdade, em vez de deixar a confirmação falsa passar.
  const pareceConfirmarDocumentos = /aprovad|confirm\w*\s+(a\s+)?documenta[cç][ãa]o|documenta[cç][ãa]o\s+(est[áa]\s+)?(completa|correta|em ordem|certa|confirmada)/i.test(reply);
  if (pareceConfirmarDocumentos && !(await hasReceivedRealDocuments(contact.id))) {
    reply = "Ainda não recebi nenhum documento de verdade nesta conversa — preciso que você anexe os documentos como foto ou arquivo (não só escrever que enviou) pra eu poder confirmar e continuar.";
  }

  // Rede de segurança extra: se a resposta MENCIONA o cobrador (ex.: a mensagem
  // fixa de handoff) mas a função de enviar contato nunca rodou de verdade
  // nessa conversa, manda o contato agora — a IA às vezes só narra essa frase
  // sem chamar a função, mesmo depois de perguntada diretamente sobre o contato.
  if (/cobrador/i.test(reply)) {
    const hasContact = await prisma.message.findFirst({ where: { contactId: contact.id, kind: "contact" } });
    if (!hasContact && (await hasReceivedRealDocuments(contact.id)) && (await hasReceivedVideoAndLocation(contact.id))) {
      await autoSendCobradorContact(contact, instance).catch(() => {});
    }
  }

  const modo = agent.modoResposta || "espelho";
  const responderPorAudio = modo === "audio" || (modo === "espelho" && incomingWasAudio);

  if (responderPorAudio) {
    const audio = await synthesizeSpeech(reply, agent, cfg);
    if (audio) {
      const result = await sendWhatsappAudio(contact.phone, audio.base64, instance);
      const mediaUrl = await saveMediaBase64(audio.base64, audio.mimetype, null);
      await prisma.message.create({
        data: {
          enviadoPor: "IA",
          contactId: contact.id,
          body: reply,
          kind: "audio",
          mediaUrl,
          mimeType: audio.mimetype,
          fromMe: true,
          // "erro" (não "enviado") quando result.ok é false — sem isso, uma
          // resposta que falhou de verdade (WhatsApp desconectado, número
          // inválido...) ficava registrada como entregue, sem nenhum aviso
          // pro atendente e sem o cliente ter recebido nada de fato.
          status: result.simulated ? "simulado" : result.ok ? "enviado" : "erro",
          instance,
        },
      });
      // Listas/checklists (documentos, passos numerados etc.) são difíceis de
      // acompanhar só de ouvido — manda o texto também, mesmo no modo áudio.
      if (isListLike(reply)) {
        const textResult = await sendWhatsappText(contact.phone, reply, instance);
        await prisma.message.create({
          data: {
            enviadoPor: "IA",
            contactId: contact.id,
            body: reply,
            fromMe: true,
            status: textResult.simulated ? "simulado" : textResult.ok ? "enviado" : "erro",
            kind: "text",
            instance,
          },
        });
      }
      return;
    }
    // síntese falhou — segue pro fallback de texto abaixo
  }

  const result = await sendWhatsappText(contact.phone, reply, instance);
  // Esta é a resposta principal da IA (texto livre) — a mais frequente de
  // todas. Sem checar result.ok, uma falha real de envio (WhatsApp
  // desconectado, limite de taxa do provedor, número mudou...) virava
  // silenciosamente um registro de "enviado": o cliente nunca recebia nada,
  // a conversa parecia normal no Chat, e não tinha como saber sem investigar
  // mensagem por mensagem no banco.
  await prisma.message.create({
    data: {
      enviadoPor: "IA",
      contactId: contact.id,
      body: reply,
      fromMe: true,
      status: result.simulated ? "simulado" : result.ok ? "enviado" : "erro",
      kind: "text",
      instance,
    },
  });
}
