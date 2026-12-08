import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { sendWhatsappText, sendWhatsappMedia, sendWhatsappAudio, sendWhatsappContact, resolveInstanceForContact, extractSentMessageId } from "@/lib/evolution";
import { getCurrentUser, mensagensWhere } from "@/lib/session";
import { readMediaAsBase64 } from "@/lib/mediaStorage";
import { negarSeNaoPodeVerContato } from "@/lib/contatoAcesso";
import { lerCorpo } from "@/lib/corpo";

// Lista mensagens do contato (conforme os WhatsApp que o usuário pode ver).
// Não traz o campo mediaUrl (base64) — mídia é carregada sob demanda via
// /api/messages/[id]/media, pra não pesar o payload em conversas com áudio/imagem.
// ?desde=<ISO> devolve só o que chegou DEPOIS daquele instante.
//
// O chat recarrega a cada 4s e, sem isso, rebaixava a conversa inteira toda
// vez: numa conversa de 437 mensagens sao 180KB por carregamento, 15x por
// minuto = 2,6 MB/min por usuario (~1,2 GB num dia de trabalho). Com o
// parametro, a recarga normal traz só as novas — quase sempre zero.
//
// O cliente ainda faz uma recarga COMPLETA de tempos em tempos, porque
// mensagem existente pode mudar depois de criada (apagada, readAt) e busca
// incremental sozinha nunca veria essa alteracao.
export async function GET(req, { params }) {
  const { id } = await params;
  const negado = await negarSeNaoPodeVerContato(id);
  if (negado) return negado;
  const user = await getCurrentUser();
  const extra = mensagensWhere(user);

  const desdeParam = new URL(req.url).searchParams.get("desde");
  const desde = desdeParam ? new Date(desdeParam) : null;
  const filtroDesde = desde && !isNaN(desde) ? { createdAt: { gt: desde } } : {};

  const messages = await prisma.message.findMany({
    where: { contactId: id, ...(extra || {}), ...filtroDesde },
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      contactId: true,
      body: true,
      kind: true,
      enviadoPor: true,
      mimeType: true,
      fileName: true,
      fromMe: true,
      status: true,
      instance: true,
      readAt: true,
      apagada: true,
      createdAt: true,
    },
  });
  return NextResponse.json(messages);
}

// Envia mensagem pelo WhatsApp (Evolution API) e salva no histórico
// Aceita:
//   { body } — texto simples
//   { mediaType: "image"|"audio"|"document", mediaUrl, mediaMimetype, mediaFileName, body } — mídia
//     (mediaUrl é o caminho /uploads/... de uma mensagem pronta — resolvido pra
//     base64 aqui só pra mandar pra Evolution, sem duplicar o arquivo no banco)
//   { mediaType: "contact", contactName, contactPhone } — contato vCard
export async function POST(req, { params }) {
  const { id } = await params;
  const negado = await negarSeNaoPodeVerContato(id);
  if (negado) return negado;
  const payload = await lerCorpo(req);
  const { mediaType, mediaUrl: mediaUrlIn, mediaMimetype, mediaFileName, contactName, contactPhone } = payload;
  const body = payload.body || "";

  const user = await getCurrentUser().catch(() => null);
  const contact = await prisma.contact.findUnique({ where: { id } });
  if (!contact) return NextResponse.json({ error: "Contato não encontrado" }, { status: 404 });

  // Por padrão responde pelo mesmo número (instância) por onde a conversa está
  // rolando — sem isso, cai sempre no primeiro número conectado, podendo sair
  // por um WhatsApp diferente do que o cliente está falando. O usuário pode
  // escolher outro número no seletor do chat (payload.instance).
  const instanceHint = payload.instance || (await resolveInstanceForContact(id));
  // Número que não existe (removido, nome errado) ia direto para a Evolution com um nome qualquer e falhava sem explicar.
  if (payload.instance && !(await prisma.whatsappNumber.findFirst({ where: { instance: String(payload.instance) }, select: { id: true } }))) {
    return NextResponse.json({ error: "Esse número de WhatsApp não existe mais. Escolha outro em \"Enviar por\"." }, { status: 400 });
  }

  let result;
  let kind = "text";
  let mimeType = null;
  let fileName = null;
  let mediaUrl = null;

  if (mediaType === "contact") {
    if (!contactName || !contactPhone) {
      return NextResponse.json({ error: "Nome e telefone do contato são obrigatórios." }, { status: 400 });
    }
    result = await sendWhatsappContact(contact.phone, { name: contactName, contactPhone }, instanceHint);
    kind = "contact";
  } else if (mediaType === "audio") {
    const base64 = await readMediaAsBase64(mediaUrlIn);
    if (!base64) return NextResponse.json({ error: "Arquivo ausente." }, { status: 400 });
    result = await sendWhatsappAudio(contact.phone, base64, instanceHint);
    kind = "audio";
    mimeType = mediaMimetype || "audio/ogg";
    mediaUrl = mediaUrlIn;
  } else if (mediaType === "image" || mediaType === "document") {
    const base64 = await readMediaAsBase64(mediaUrlIn);
    if (!base64) return NextResponse.json({ error: "Arquivo ausente." }, { status: 400 });
    result = await sendWhatsappMedia(contact.phone, {
      base64,
      mimetype: mediaMimetype,
      fileName: mediaFileName,
      caption: body,
      mediatype: mediaType,
    }, instanceHint);
    kind = mediaType;
    mimeType = mediaMimetype || null;
    fileName = mediaFileName || null;
    mediaUrl = mediaUrlIn;
  } else {
    if (!body.trim()) return NextResponse.json({ error: "Mensagem vazia" }, { status: 400 });
    result = await sendWhatsappText(contact.phone, body, instanceHint);
  }

  const displayBody = mediaType === "contact"
    ? `Contato: ${contactName} (${contactPhone})`
    : body;

  // Item 172/173: antes, um envio que falhava simplesmente sumia — nada ficava
  // gravado, então não dava pra saber depois que a mensagem nunca saiu (nem pra
  // detectar um padrão de bloqueio). Agora a falha também vira registro, só que
  // com status "falhou" em vez de silenciosamente descartada.
  if (!result.ok) {
    const falhada = await prisma.message.create({
      data: {
        enviadoPor: (user?.name || null),
        contactId: id,
        body: displayBody,
        kind,
        mediaUrl,
        mimeType,
        fileName,
        fromMe: true,
        status: "falhou",
        instance: instanceHint || null,
      },
    });
    return NextResponse.json({ error: result.error, message: falhada }, { status: 502 });
  }

  // Guarda o id que o provedor devolveu (quando dá pra achar) pra depois casar
  // com os webhooks de "entregue"/"lido" (ver lib/webhookCommon.js) — sem
  // isso o ✓✓ nunca teria como saber a qual mensagem nossa cada ack se refere.
  const waMessageId = result.simulated ? null : extractSentMessageId(result.data);

  // Conversa fechada volta pra lista quando uma pessoa manda mensagem pro cliente.
  await prisma.contact.updateMany({ where: { id, chatArquivado: true }, data: { chatArquivado: false, chatVoltaEm: null } }).catch(() => {});

  const dadosMsg = {
    enviadoPor: (user?.name || null),
    contactId: id,
    body: displayBody,
    kind,
    mediaUrl,
    mimeType,
    fileName,
    fromMe: true,
    status: result.simulated ? "simulado" : "enviado",
    instance: instanceHint || null,
    waMessageId,
  };
  // O eco do provedor (webhook "enviada pelo celular") pode chegar ANTES desta gravação com o mesmo id: a chave única derrubava a
  // rota com erro 500 depois de a mensagem já ter saído — a pessoa via "falhou", mandava de novo e o cliente recebia duas vezes.
  const message = await prisma.message.create({ data: dadosMsg }).catch(async (err) => {
    if (err?.code !== "P2002" || !waMessageId) throw err;
    const { status, ...resto } = dadosMsg;
    return prisma.message.update({ where: { waMessageId }, data: { ...resto, waMessageId: undefined } });
  });

  return NextResponse.json({ message, simulated: !!result.simulated });
}
