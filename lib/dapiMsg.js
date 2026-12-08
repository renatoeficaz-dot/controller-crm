// Mensagens pela D-API (provider "dapi" do número). O número guarda o id da sessão em WhatsappNumber.dapiSessionId e
// mantém o `instance` antigo (as mensagens antigas e a visibilidade por usuário continuam valendo).
// Docs: https://docs.d-api.cloud/whatsapp/webhooks/messages-received.md
import { prisma } from "@/lib/prisma";
import { dapiFetch, chaveDapi } from "@/lib/dapi";
import { onlyDigits, normalizeBrPhone, parseVcard, telefoneDeJid, apenasLid } from "@/lib/evolution";

export async function sessaoDoNumero(instance) {
  const n = await prisma.whatsappNumber.findFirst({ where: { instance }, select: { dapiSessionId: true } });
  return n?.dapiSessionId || null;
}
// Caminho inverso (webhook): sessão da D-API → instance do número no CRM.
export async function instanceDaSessao(sessionId) {
  const n = await prisma.whatsappNumber.findFirst({ where: { provider: "dapi", dapiSessionId: sessionId }, select: { instance: true } });
  return n?.instance || null;
}

const para = (phone) => normalizeBrPhone(phone) || onlyDigits(phone);

async function enviar(path, instance, corpo) {
  const sessionId = await sessaoDoNumero(instance);
  if (!sessionId) return { ok: false, error: "Número sem sessão da D-API configurada." };
  const r = await dapiFetch(path, { method: "POST", body: { sessionId, ...corpo } });
  if (!r.ok) return { ok: false, error: r.erro, data: r.data };
  // Formato da resposta do envio não está na doc: guarda o id onde extractSentMessageId procura (key.id / id).
  const d = r.data || {};
  const id = d.messageId || d.id || d.key?.id || d.data?.messageId || d.data?.id || d.data?.key?.id || d.message?.id || null;
  // Sempre string: id numérico ficava fora do extractSentMessageId e o ✓✓ nunca casava com a mensagem.
  return { ok: true, data: id != null && typeof id !== "object" ? { ...d, key: undefined, id: String(id) } : d };
}

export const sendWhatsappTextDapi = (phone, text, instance) => enviar("/api/v1/messages/send/text", instance, { to: para(phone), text });

export function sendWhatsappMediaDapi(phone, { base64, mimetype, fileName, caption, mediatype }, instance) {
  const data = base64 && !String(base64).startsWith("data:") ? `data:${mimetype || "application/octet-stream"};base64,${base64}` : base64;
  if (mediatype === "image") return enviar("/api/v1/messages/send/image", instance, { to: para(phone), image: data, caption: caption || undefined });
  if (mediatype === "video") return enviar("/api/v1/messages/send/video", instance, { to: para(phone), video: data, caption: caption || undefined });
  return enviar("/api/v1/messages/send/document", instance, { to: para(phone), document: data, mimetype: mimetype || undefined, fileName: fileName || "arquivo", caption: caption || undefined });
}

export function sendWhatsappAudioDapi(phone, base64, instance) {
  const data = String(base64).startsWith("data:") ? base64 : `data:audio/ogg; codecs=opus;base64,${base64}`;
  return enviar("/api/v1/messages/send/audio", instance, { to: para(phone), audio: data, ptt: true });
}

export function sendWhatsappContactDapi(phone, { name, contactPhone }, instance) {
  // Sem endpoint de vCard confirmado na doc: manda como texto, que sempre chega.
  const n = para(contactPhone);
  return sendWhatsappTextDapi(phone, `${name}\n+${n}`, instance);
}

// message.delivered / message.read → { waMessageId, status } (o status vem no nome do evento).
export function extractAckDapi(payload) {
  const ev = String(payload?.event || "");
  const status = ev === "message.delivered" ? "entregue" : ev === "message.read" ? "lido" : null;
  return { waMessageId: payload?.data?.message_id || null, status };
}

// messages.received → mesmo formato que processIncomingMessage entende.
export function extractIncomingFromDapi(payload) {
  const d = payload?.data || {};
  const fromMe = Boolean(d.fromMe);
  const lado = fromMe ? d.to : d.from;
  const remoteJid = String(lado?.jid || "");
  const isGroup = Boolean(d.is_group) || remoteJid.endsWith("@g.us");
  const lidCandidatos = [lado?.lid, d.participant].filter(Boolean);
  const number = telefoneDeJid(remoteJid || lado?.lid || "", lidCandidatos);
  const numeroEhLid = apenasLid(remoteJid || lado?.lid || "", lidCandidatos);
  const tipo = String(d.type || "");
  const md = d.media_data || {};
  let media = null;
  if (["image", "audio", "video", "document", "sticker", "ptt"].includes(tipo) && (d.media_url || md.url)) {
    const mt = String(md.mimetype || "");
    const kind = tipo === "ptt" || mt.startsWith("audio/") ? "audio" : tipo === "image" || mt.startsWith("image/") ? "image" : tipo === "video" ? "video" : tipo === "sticker" ? "image" : "document";
    // O link pode vir em media_url ou dentro de media_data.url: antes só media_url era baixado e a mídia chegava vazia.
    media = { kind, mimetype: mt, caption: md.caption || "", fileName: md.file_name || md.fileName || null, url: d.media_url || md.url || null };
  }
  const text = media ? md.caption || d.body || "" : ["text", "extended_text", "conversation", "edited_message"].includes(tipo) || !tipo ? d.message || d.body || "" : d.body || "";
  let location = null;
  const loc = d.location || d.location_data;
  if (loc && (loc.latitude || loc.degreesLatitude)) {
    const lat = loc.latitude ?? loc.degreesLatitude, lng = loc.longitude ?? loc.degreesLongitude;
    location = { url: `https://www.google.com/maps?q=${lat},${lng}`, label: loc.name || loc.address || "" };
  }
  let contacts = [];
  if (d.vcard) contacts = [parseVcard(d.vcard, d.display_name)].filter(Boolean);
  return {
    fromMe, isGroup, number, numeroEhLid,
    pushName: fromMe ? "" : d.from_name || d.from?.name || "",
    text: tipo === "edited_message" ? "" : text,
    media, location, contacts,
    waMessageId: d.id || null,
    editada: tipo === "edited_message",
  };
}

const MAX_MIDIA = 32 * 1024 * 1024;
// Baixa a mídia pelo link estável da D-API (302 para um link temporário).
export async function fetchIncomingMediaBase64Dapi(url) {
  if (!url || !/^https:\/\/media\.d-api\.cloud\//.test(url)) return null;
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(30000) });
    if (!res.ok) return null;
    // Teto de 32 MB: um arquivo enorme carregado inteiro na memória derrubava o servidor.
    if (Number(res.headers.get("content-length") || 0) > MAX_MIDIA) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_MIDIA) return null;
    return { base64: buf.toString("base64"), mimetype: res.headers.get("content-type") || undefined };
  } catch {
    return null;
  }
}

// Estado no formato da Evolution ("open" = conectado), para o aviso de conexão e Configurações → Números.
export async function stateDapi(num) {
  if (!num?.dapiSessionId) return "close";
  if (!(await chaveDapi())) return "sem-chave";
  const r = await dapiFetch(`/api/v1/sessions/${encodeURIComponent(num.dapiSessionId)}`);
  if (!r.ok) return r.status === 404 ? "close" : "unknown";
  const s = r.data?.session || r.data?.data || r.data || {};
  const st = String(s.status || "").toLowerCase();
  return st === "connected" ? "open" : st ? "close" : "unknown";
}
