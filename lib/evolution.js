// Cliente da Evolution API (WhatsApp).
// As credenciais (URL + API Key) vêm da tela Configurações → Números (banco);
// a instância usada para ENVIAR é a do primeiro número conectado.
// Fallback opcional por variáveis de ambiente: EVOLUTION_API_URL / _API_KEY / _INSTANCE.
import { prisma } from "@/lib/prisma";

// Resolve as credenciais de envio: URL + API Key do banco (config) e a instância
// a usar. Se `instance` for passado (ex.: a instância da conversa), usa ele direto;
// senão cai pro primeiro número conectado (comportamento antigo, só como último recurso).
async function getEvolutionCreds(instance) {
  const cfg = await prisma.config
    .findUnique({ where: { id: "singleton" } })
    .catch(() => null);
  const base = (cfg?.evolutionUrl || process.env.EVOLUTION_API_URL || "").replace(/\/$/, "");
  const apikey = cfg?.evolutionApiKey || process.env.EVOLUTION_API_KEY || "";
  if (!instance) {
    const first = await prisma.whatsappNumber
      // Sem número informado, o envio vai pela Evolution: só serve um número que É da Evolution (um da D-API/WAHA aqui
      // mandava o nome da sessão para a Evolution e o envio falhava).
      .findFirst({ where: { provider: "evolution" }, orderBy: { createdAt: "asc" } })
      .catch(() => null);
    instance = first?.instance || process.env.EVOLUTION_INSTANCE || "";
  }
  return { base, apikey, instance, ok: Boolean(base && apikey && instance) };
}

// Cada número escolhe seu provedor (Evolution ou WAHA) — usado pelas funções
// de envio pra despachar pro cliente certo sem o resto do código precisar saber.
// Sem instância informada, assume "evolution" (comportamento de sempre).
async function getProviderForInstance(instance) {
  if (!instance) return "evolution";
  const numero = await prisma.whatsappNumber.findFirst({ where: { instance }, select: { provider: true } }).catch(() => null);
  return numero?.provider || "evolution";
}

// Mostra "digitando…" pro contato no WhatsApp — usado enquanto a IA processa
// uma resposta demorada, pra o cliente não achar que travou.
export async function sendPresence(phone, instanceHint, presence = "composing") {
  const number = onlyDigits(phone);
  if (!number) return;
  // WAHA ainda não tem um endpoint de presença tão direto — só cosmético
  // (indicador "digitando…"), pula sem quebrar o envio da mensagem em si.
  { const prov = await getProviderForInstance(instanceHint); if (prov === "waha" || prov === "waba" || prov === "dapi") return; }
  const { base, apikey, instance, ok } = await getEvolutionCreds(instanceHint);
  if (!ok) return;
  try {
    await fetch(`${base}/chat/sendPresence/${instance}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({ number, presence, delay: 60000 }),
    });
  } catch {
    // best-effort — não bloqueia o fluxo se a Evolution não suportar/falhar
  }
}

// Manda a confirmação de leitura (double-check azul) pro cliente no WhatsApp
// das mensagens que acabaram de ser abertas aqui dentro (Chat ou ficha do
// contato). Best-effort: se o provedor recusar/falhar, a mensagem já ficou
// marcada como lida no NOSSO banco de qualquer forma — isso só espelha pro
// lado do cliente.
export async function markMessagesAsRead(phone, waMessageIds, instanceHint) {
  if (!waMessageIds?.length) return;
  if ((await getProviderForInstance(instanceHint)) === "waba") {
    const { markMessagesAsReadWaba } = await import("@/lib/waba");
    return markMessagesAsReadWaba(waMessageIds, instanceHint);
  }
  if ((await getProviderForInstance(instanceHint)) === "dapi") return;
  if ((await getProviderForInstance(instanceHint)) === "waha") {
    const { markMessagesAsReadWaha } = await import("@/lib/waha");
    return markMessagesAsReadWaha(phone, instanceHint);
  }
  const number = onlyDigits(phone);
  if (!number) return;
  const { base, apikey, instance, ok } = await getEvolutionCreds(instanceHint);
  if (!ok) return;
  try {
    await fetch(`${base}/chat/markMessageAsRead/${instance}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({
        readMessages: waMessageIds.map((id) => ({ remoteJid: `${number}@s.whatsapp.net`, fromMe: false, id })),
      }),
    });
  } catch {
    // best-effort
  }
}

// Descobre por qual instância (número) a conversa com esse contato está rolando,
// olhando a mensagem mais recente com instância registrada (enviada ou recebida).
// null = não achou (cai pro fallback do primeiro número conectado).
export async function resolveInstanceForContact(contactId) {
  // Número fixado no card ("Cobrando por") tem prioridade sobre a última conversa.
  const fixo = await prisma.contact.findUnique({ where: { id: contactId }, select: { numeroCobranca: true } }).catch(() => null);
  if (fixo?.numeroCobranca && (await prisma.whatsappNumber.findFirst({ where: { instance: fixo.numeroCobranca }, select: { id: true } }).catch(() => null))) return fixo.numeroCobranca;
  const last = await prisma.message.findFirst({
    where: { contactId, instance: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { instance: true },
  });
  return last?.instance || null;
}

// Indica se o envio está configurado (URL + API Key + uma instância conectada).
export async function evolutionConfigured() {
  return (await getEvolutionCreds()).ok;
}

// O WhatsApp passou a entregar algumas mensagens identificadas por "@lid"
// (Linked ID — identificador privado interno) em vez do telefone. Tratar o
// @lid como telefone cria um CONTATO FANTASMA (a mesma conversa vira dois
// cards quando a mensagem chega pelas duas formas).
//
// Preferimos SEMPRE o telefone real: o JID principal, depois os campos
// alternativos do gateway. Mas nunca devolvemos null quando so ha @lid —
// descartar a mensagem faria PERDER LEAD (pior que duplicar). Nesse caso
// usamos o proprio @lid como identificador e avisamos no log.
const ehLid = (v) => String(v || "").includes("@lid");
export function telefoneDeJid(jid, alternativos = []) {
  for (const cand of [jid, ...alternativos]) {
    if (!cand || ehLid(cand)) continue;
    const d = onlyDigits(String(cand).split("@")[0]);
    if (d) return d;
  }
  const fallback = onlyDigits(String(jid || "").split("@")[0]);
  if (fallback) console.warn("[telefoneDeJid] so veio @lid, usando como id:", jid);
  return fallback || null;
}

// true quando telefoneDeJid só teve @lid pra usar (nenhum candidato tinha
// telefone real) — o "número" devolvido nesse caso são os dígitos do @lid,
// que NÃO é discável: não dá pra mandar mensagem, IA nunca vai conseguir
// responder, e a conversa parece "travada" sem motivo aparente pra quem olha
// depois. Achamos 4 leads assim vasculhando conversas dos últimos 20 dias,
// todos criados nos minutos seguintes a uma queda/reconexão do WhatsApp.
export function apenasLid(jid, alternativos = []) {
  return [jid, ...alternativos].every((cand) => !cand || ehLid(cand));
}

// Mantém só os dígitos: +55 (11) 99999-9999 -> 5511999999999
export function onlyDigits(phone) {
  return (phone || "").replace(/\D/g, "");
}

// Corrige a digitação de um telefone BR (tira espaço/traço/parênteses, completa
// o DDI 55 se faltar) e valida o formato — retorna só dígitos (12 ou 13, com
// DDI) ou null se não bater com um celular/fixo BR válido. Roda no servidor
// (nas rotas que salvam contato do cobrador) além da validação do formulário —
// garante que nunca é possível salvar/mandar um vCard com telefone quebrado,
// não importa por onde o dado chegue.
export function normalizeBrPhone(raw) {
  let digits = (raw || "").replace(/\D/g, "");
  if (!digits) return null;
  if (!digits.startsWith("55") || digits.length < 12) {
    // sem DDI (ex.: "11948528114", 11 dígitos) — completa com 55
    if (digits.length === 10 || digits.length === 11) digits = "55" + digits;
  }
  return digits.length === 12 || digits.length === 13 ? digits : null;
}

// Formata pro padrão que a Evolution espera no campo phoneNumber de um contato
// (ex.: "+55 11 9 8765-4321") — sem isso o vCard chega sem o telefone visível.
function formatPhoneDisplay(phone) {
  const d = onlyDigits(phone);
  if (!d) return phone || "";
  const rest = d.startsWith("55") && d.length >= 12 ? d.slice(2) : d;
  const cc = "55";
  const ddd = rest.slice(0, 2);
  const local = rest.slice(2);
  if (local.length === 9) return `+${cc} ${ddd} ${local[0]} ${local.slice(1, 5)}-${local.slice(5)}`;
  if (local.length === 8) return `+${cc} ${ddd} ${local.slice(0, 4)}-${local.slice(4)}`;
  return `+${d}`; // formato desconhecido — melhor que nada
}

// Envia uma mensagem de texto pelo WhatsApp.
// `instance` (opcional): força o número de envio (ex.: o mesmo que recebeu a
// conversa) — sem isso, cai no primeiro número conectado.
// Retorna { ok, simulated, data, error }
// Mensagens automáticas dos números de COBRANÇA nunca levam emoji: tira emojis e símbolos pictográficos do texto antes de enviar.
export function semEmoji(texto) {
  return String(texto ?? "")
    .replace(/[\p{Extended_Pictographic}\u200d\ufe0f\u20e3]/gu, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +\n/g, "\n")
    .trim();
}

export async function sendWhatsappText(phone, text, instanceHint) {
  const number = normalizeBrPhone(phone) || onlyDigits(phone); // telefone salvo sem 55 não chega ao WhatsApp (exists:false)
  if (!number) return { ok: false, error: "Contato sem telefone." };
  // Texto vazio ou "null"/"undefined" (resposta do modelo que virou string) nunca vai para o cliente.
  if (/^\s*(null|undefined|none)?\s*$/i.test(String(text ?? ""))) return { ok: false, error: "Texto vazio." };

  // Trava de segurança do Pix: nunca envia chave Pix diferente da cadastrada (ver lib/guardaPix.js).
  const { verificarTextoPix } = await import("@/lib/guardaPix");
  const guarda = await verificarTextoPix(text);
  if (!guarda.ok) {
    console.error(`[guardaPix] envio BLOQUEADO para ${number}: ${guarda.motivo}`);
    return { ok: false, error: "Envio bloqueado: " + guarda.motivo };
  }

  if ((await getProviderForInstance(instanceHint)) === "waba") {
    const { sendWhatsappTextWaba } = await import("@/lib/waba");
    return sendWhatsappTextWaba(phone, text, instanceHint);
  }

  if ((await getProviderForInstance(instanceHint)) === "dapi") {
    const { sendWhatsappTextDapi } = await import("@/lib/dapiMsg");
    return sendWhatsappTextDapi(phone, text, instanceHint);
  }

  if ((await getProviderForInstance(instanceHint)) === "waha") {
    const { sendWhatsappTextWaha } = await import("@/lib/waha");
    return sendWhatsappTextWaha(phone, text, instanceHint);
  }

  const { base, apikey, instance, ok } = await getEvolutionCreds(instanceHint);
  // Sem credenciais/instância => modo simulado (a mensagem é salva mas não sai).
  if (!ok) return { ok: true, simulated: true };

  try {
    const res = await fetch(`${base}/message/sendText/${instance}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({ number, text }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data?.message || `Evolution respondeu ${res.status}`, data };
    }
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Envia mídia (imagem / documento) pelo WhatsApp.
// mediatype: "image" | "video" | "document"
export async function sendWhatsappMedia(phone, { base64, mimetype, fileName, caption, mediatype }, instanceHint) {
  const number = normalizeBrPhone(phone) || onlyDigits(phone); // telefone salvo sem 55 não chega ao WhatsApp (exists:false)
  if (!number) return { ok: false, error: "Contato sem telefone." };

  if ((await getProviderForInstance(instanceHint)) === "waba") {
    const { sendWhatsappMediaWaba } = await import("@/lib/waba");
    return sendWhatsappMediaWaba(phone, { base64, mimetype, fileName, caption, mediatype }, instanceHint);
  }

  if ((await getProviderForInstance(instanceHint)) === "dapi") {
    const { sendWhatsappMediaDapi } = await import("@/lib/dapiMsg");
    return sendWhatsappMediaDapi(phone, { base64, mimetype, fileName, caption, mediatype }, instanceHint);
  }

  if ((await getProviderForInstance(instanceHint)) === "waha") {
    const { sendWhatsappMediaWaha } = await import("@/lib/waha");
    return sendWhatsappMediaWaha(phone, { base64, mimetype, fileName, caption, mediatype }, instanceHint);
  }

  const { base, apikey, instance, ok } = await getEvolutionCreds(instanceHint);
  if (!ok) return { ok: true, simulated: true };
  try {
    const res = await fetch(`${base}/message/sendMedia/${instance}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({ number, mediatype, mimetype, media: base64, fileName, caption }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data?.message || `Evolution respondeu ${res.status}`, data };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Envia áudio de voz (PTT) pelo WhatsApp.
export async function sendWhatsappAudio(phone, base64, instanceHint) {
  const number = normalizeBrPhone(phone) || onlyDigits(phone); // telefone salvo sem 55 não chega ao WhatsApp (exists:false)
  if (!number) return { ok: false, error: "Contato sem telefone." };

  if ((await getProviderForInstance(instanceHint)) === "waba") {
    const { sendWhatsappAudioWaba } = await import("@/lib/waba");
    return sendWhatsappAudioWaba(phone, base64, instanceHint);
  }

  if ((await getProviderForInstance(instanceHint)) === "dapi") {
    const { sendWhatsappAudioDapi } = await import("@/lib/dapiMsg");
    return sendWhatsappAudioDapi(phone, base64, instanceHint);
  }

  if ((await getProviderForInstance(instanceHint)) === "waha") {
    const { sendWhatsappAudioWaha } = await import("@/lib/waha");
    return sendWhatsappAudioWaha(phone, base64, instanceHint);
  }

  const { base, apikey, instance, ok } = await getEvolutionCreds(instanceHint);
  if (!ok) return { ok: true, simulated: true };
  try {
    const res = await fetch(`${base}/message/sendWhatsAppAudio/${instance}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({ number, audio: base64 }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data?.message || `Evolution respondeu ${res.status}`, data };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Cria/conecta uma instância e devolve o QR Code (base64) para parear no WhatsApp.
export async function connectInstance(base, apikey, instanceName, proxy) {
  if (!base || !apikey) return { error: "Configure a URL e a API Key da Evolution." };
  base = base.replace(/\/$/, "");
  const headers = { "Content-Type": "application/json", apikey };

  const proxyFields = {};
  if (proxy?.server) {
    const [proxyHost, proxyPort] = proxy.server.split(":");
    Object.assign(proxyFields, {
      proxyHost,
      proxyPort,
      proxyProtocol: "http",
      proxyUsername: proxy.username || undefined,
      proxyPassword: proxy.password || undefined,
    });
  }

  try {
    // 1) tenta criar a instância já pedindo o QR
    let res = await fetch(`${base}/instance/create`, {
      method: "POST",
      headers,
      body: JSON.stringify({ instanceName, qrcode: true, integration: "WHATSAPP-BAILEYS", ...proxyFields }),
    });
    let data = await res.json().catch(() => ({}));
    if (res.ok) {
      const qr = data?.qrcode?.base64 || data?.base64;
      if (qr) return { qr, code: data?.qrcode?.code || data?.code };
    }

    // 2) já existe -> pega o QR pelo connect
    res = await fetch(`${base}/instance/connect/${instanceName}`, { method: "GET", headers });
    data = await res.json().catch(() => ({}));
    if (res.ok) {
      const qr = data?.base64 || data?.qrcode?.base64;
      if (qr) return { qr, code: data?.code || data?.pairingCode };
      return { connected: true, raw: data }; // sem QR normalmente = já conectado
    }
    return { error: data?.message || data?.error || `Evolution respondeu ${res.status}` };
  } catch (err) {
    return { error: err.message };
  }
}

// Desconecta (logout) a instância do WhatsApp — a instância continua cadastrada
// na Evolution (pode reconectar depois via QR), só encerra a sessão do aparelho.
export async function disconnectInstance(base, apikey, instanceName) {
  if (!base || !apikey || !instanceName) return { ok: false, error: "Parâmetros incompletos." };
  base = base.replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/instance/logout/${instanceName}`, {
      method: "DELETE",
      headers: { apikey },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data?.message || `Evolution respondeu ${res.status}`, data };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Configura o webhook da instância para entregar as mensagens recebidas no nosso app.
// webhookUrl deve apontar para <app>/api/webhook/evolution (evento messages.upsert).
export async function setWebhook(base, apikey, instanceName, webhookUrl) {
  if (!base || !apikey || !instanceName || !webhookUrl) {
    return { ok: false, error: "Parâmetros do webhook incompletos." };
  }
  base = base.replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/webhook/set/${instanceName}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({
        webhook: {
          enabled: true,
          url: webhookUrl,
          webhookByEvents: false,
          webhookBase64: false,
          // MESSAGES_UPDATE traz as confirmações de entrega/leitura (✓✓) das
          // mensagens que a gente manda — sem isso o status nunca sai de "enviado".
          events: ["MESSAGES_UPSERT", "MESSAGES_UPDATE"],
        },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data?.message || `Evolution respondeu ${res.status}`, data };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Testa se URL + API Key configurados realmente falam com um servidor Evolution
// válido (usado pelo botão "Testar conexão" em Configurações → Números).
export async function testEvolutionConnection(base, apikey) {
  if (!base || !apikey) return { ok: false, error: "Preencha a URL e a API Key." };
  base = base.replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/instance/fetchInstances`, { headers: { apikey } });
    if (res.status === 401 || res.status === 403) return { ok: false, error: "API Key inválida." };
    if (!res.ok) return { ok: false, error: `Servidor respondeu ${res.status}.` };
    const data = await res.json().catch(() => null);
    return { ok: true, totalInstances: Array.isArray(data) ? data.length : undefined };
  } catch (err) {
    return { ok: false, error: "Não foi possível conectar: " + err.message };
  }
}

// Estado da conexão: "open" (conectado) | "connecting" | "close"
export async function instanceState(base, apikey, instanceName) {
  if (!base || !apikey) return "unknown";
  base = base.replace(/\/$/, "");
  try {
    const res = await fetch(`${base}/instance/connectionState/${instanceName}`, {
      headers: { apikey },
    });
    const data = await res.json().catch(() => ({}));
    return data?.instance?.state || data?.state || "unknown";
  } catch {
    return "unknown";
  }
}

// Envia um contato (vCard) pelo WhatsApp.
export async function sendWhatsappContact(phone, { name, contactPhone }, instanceHint) {
  const number = normalizeBrPhone(phone) || onlyDigits(phone); // telefone salvo sem 55 não chega ao WhatsApp (exists:false)
  if (!number) return { ok: false, error: "Contato sem telefone." };

  if ((await getProviderForInstance(instanceHint)) === "waba") {
    const { sendWhatsappContactWaba } = await import("@/lib/waba");
    return sendWhatsappContactWaba(phone, { name, contactPhone }, instanceHint);
  }

  if ((await getProviderForInstance(instanceHint)) === "dapi") {
    const { sendWhatsappContactDapi } = await import("@/lib/dapiMsg");
    return sendWhatsappContactDapi(phone, { name, contactPhone }, instanceHint);
  }

  if ((await getProviderForInstance(instanceHint)) === "waha") {
    const { sendWhatsappContactWaha } = await import("@/lib/waha");
    return sendWhatsappContactWaha(phone, { name, contactPhone }, instanceHint);
  }

  const { base, apikey, instance, ok } = await getEvolutionCreds(instanceHint);
  if (!ok) return { ok: true, simulated: true };

  const contactNumber = onlyDigits(contactPhone);
  try {
    const res = await fetch(`${base}/message/sendContact/${instance}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({
        number,
        contact: [{ fullName: name, wuid: contactNumber + "@s.whatsapp.net", phoneNumber: formatPhoneDisplay(contactPhone) }],
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data?.message || `Evolution respondeu ${res.status}`, data };
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// Extrai o texto de um payload de mensagem recebida (messages.upsert da Evolution)
export function extractIncomingText(message) {
  if (!message) return "";
  return message.conversation || message.extendedTextMessage?.text || "";
}

// Detecta mídia recebida e mapeia para o "kind" usado no CRM (audio | image | document).
// Retorna { kind, mimetype, caption, fileName } ou null se não for mídia.
export function detectIncomingMedia(message) {
  if (!message) return null;
  if (message.audioMessage)
    return { kind: "audio", mimetype: message.audioMessage.mimetype || "audio/ogg", caption: "" };
  if (message.imageMessage)
    return { kind: "image", mimetype: message.imageMessage.mimetype || "image/jpeg", caption: message.imageMessage.caption || "" };
  if (message.stickerMessage)
    return { kind: "image", mimetype: message.stickerMessage.mimetype || "image/webp", caption: "" };
  if (message.videoMessage)
    return { kind: "document", mimetype: message.videoMessage.mimetype || "video/mp4", caption: message.videoMessage.caption || "" };
  if (message.documentMessage)
    return { kind: "document", mimetype: message.documentMessage.mimetype || "application/octet-stream", caption: message.documentMessage.caption || "", fileName: message.documentMessage.fileName };
  // Algumas versões embrulham o documento com legenda
  const dm = message.documentWithCaptionMessage?.message?.documentMessage;
  if (dm)
    return { kind: "document", mimetype: dm.mimetype || "application/octet-stream", caption: dm.caption || "", fileName: dm.fileName };
  return null;
}

// Lê nome (FN) e telefone (TEL) de um texto vCard (formato padrão que o
// WhatsApp usa pra "Contato" enviado). Best-effort: vCard mal formado ou sem
// os dois campos retorna null em vez de quebrar o resto do fluxo.
export function parseVcard(vcard, displayName) {
  // Vem do CLIENTE (mensagem de WhatsApp) — nunca confia no tamanho. Sem esse
  // teto, um vCard com um campo FN gigante virava um ContatoReferencia.nome
  // gigante gravado direto no banco, sem passar pela validação da rota normal.
  if (!vcard || vcard.length > 20000) return null;
  // iPhone prefixa as linhas com "item1." (ex.: "item1.TEL;waid=5575...:+55 75 9826-8342"),
  // por isso o prefixo opcional — sem ele o telefone nunca era achado e a mensagem era
  // descartada em silêncio. "waid" traz o número só com dígitos (mais confiável).
  const fnMatch = vcard.match(/^(?:[\w-]+\.)?FN[^:]*:(.+)$/m);
  const nMatch = vcard.match(/^(?:[\w-]+\.)?N[^:]*:(.*)$/m);
  const nomeN = nMatch?.[1] ? nMatch[1].split(";").slice(0, 2).reverse().map((x) => x.trim()).filter(Boolean).join(" ") : "";
  const nome = (fnMatch?.[1]?.trim() || nomeN || String(displayName || "").trim()).slice(0, 200);
  let telefone = null;
  for (const m of vcard.matchAll(/^(?:[\w-]+\.)?TEL([^:\r\n]*):(.+)$/gm)) {
    const waid = m[1].match(/waid=(\d+)/i)?.[1];
    telefone = normalizeBrPhone(waid || m[2] || "");
    if (telefone) break;
  }
  if (!nome || !telefone) return null;
  return { nome, telefone };
}

// Contato(s) do WhatsApp enviados na mensagem (ex.: cliente compartilha o
// contato de um parente/vizinho como referência) — Baileys manda um único
// contactMessage ou vários dentro de contactsArrayMessage.
export function extractIncomingContacts(message) {
  if (!message) return [];
  const vcards = [];
  if (message.contactMessage?.vcard) vcards.push([message.contactMessage.vcard, message.contactMessage.displayName]);
  if (Array.isArray(message.contactsArrayMessage?.contacts)) {
    for (const c of message.contactsArrayMessage.contacts) {
      if (c?.vcard) vcards.push([c.vcard, c.displayName]);
    }
  }
  return vcards.map(([v, nome]) => parseVcard(v, nome)).filter(Boolean);
}

// Quando há cartão de contato mas NÃO deu pra ler o telefone, ainda assim a mensagem
// precisa aparecer na conversa (antes era descartada sem nenhum aviso).
export function textoContatoIlegivel(message) {
  if (!message) return "";
  const nomes = [];
  if (message.contactMessage) nomes.push(message.contactMessage.displayName || "sem nome");
  for (const c of message.contactsArrayMessage?.contacts || []) nomes.push(c?.displayName || "sem nome");
  return nomes.length ? `📇 Contato enviado (não consegui ler o telefone): ${nomes.join(", ")}` : "";
}

// Localização (📍) não é um "arquivo" pra baixar — vem com lat/long direto no payload.
// Retorna { url, label } com um link do Google Maps, ou null se não for localização.
export function extractIncomingLocation(message) {
  const loc = message?.locationMessage || message?.liveLocationMessage;
  if (!loc || loc.degreesLatitude == null || loc.degreesLongitude == null) return null;
  const { degreesLatitude: lat, degreesLongitude: lng, name, address } = loc;
  const label = [name, address].filter(Boolean).join(" — ");
  return { url: `https://www.google.com/maps?q=${lat},${lng}`, label };
}

// Normaliza um payload de webhook da Evolution (evento "messages.update") —
// as confirmações de entrega/leitura (✓✓) das mensagens que a gente manda.
// `data` vem ora como objeto único, ora como array (varia por versão), e o
// status ora como número (enum do Baileys: SERVER_ACK=2, DELIVERY_ACK=3,
// READ=4, PLAYED=5), ora como string — trata os dois formatos. Devolve uma
// lista porque um único webhook pode trazer várias atualizações de uma vez.
export function extractAcksEvolution(payload) {
  const itens = Array.isArray(payload?.data) ? payload.data : [payload?.data].filter(Boolean);
  const out = [];
  for (const item of itens) {
    const waMessageId = item?.key?.id || item?.keyId || null;
    if (!waMessageId) continue;
    const bruto = item?.update?.status ?? item?.status;
    let status = null;
    if (typeof bruto === "number") {
      if (bruto === 3) status = "entregue";
      else if (bruto >= 4) status = "lido";
    } else if (typeof bruto === "string") {
      const s = bruto.toUpperCase();
      if (s === "DELIVERY_ACK" || s === "DELIVERED") status = "entregue";
      else if (s === "READ" || s === "PLAYED") status = "lido";
    }
    if (status) out.push({ waMessageId, status });
  }
  return out;
}

// Tira o id da mensagem (pra casar depois com os eventos de ack/status de
// entrega e leitura) da resposta de um envio — Evolution devolve
// { key: { id } }, WAHA devolve { id: "..." } ou { id: { _serialized } }
// dependendo da versão. Best-effort: se o formato mudar, só não casa o ack
// depois (a mensagem continua enviando normalmente).
export function extractSentMessageId(data) {
  if (!data) return null;
  if (typeof data.key?.id === "string") return data.key.id;
  if (typeof data.id === "string") return data.id;
  if (typeof data.id?._serialized === "string") return data.id._serialized;
  return null;
}

// Baixa o conteúdo (base64) de uma mídia recebida, usando a config do banco.
// Retorna { base64, mimetype, fileName } ou null se não conseguir.
export async function fetchIncomingMediaBase64(instance, key) {
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" } }).catch(() => null);
  const base = (cfg?.evolutionUrl || process.env.EVOLUTION_API_URL || "").replace(/\/$/, "");
  const apikey = cfg?.evolutionApiKey || process.env.EVOLUTION_API_KEY || "";
  if (!base || !apikey || !instance || !key) return null;
  try {
    // Sem timeout, uma Evolution lenta/travada deixava a requisição do webhook
    // pendurada esperando pra sempre — e o webhook é chamado a cada mensagem
    // recebida, então isso ia empilhando conexões penduradas no servidor.
    const res = await fetch(`${base}/chat/getBase64FromMediaMessage/${instance}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey },
      body: JSON.stringify({ message: { key }, convertToMp4: false }),
      signal: AbortSignal.timeout(20_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data?.base64) return null;
    return { base64: data.base64, mimetype: data.mimetype, fileName: data.fileName };
  } catch {
    return null;
  }
}
