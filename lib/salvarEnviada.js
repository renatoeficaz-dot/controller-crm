import { prisma } from "@/lib/prisma";
import { extractSentMessageId } from "@/lib/evolution";

// Grava uma mensagem automática já com o id do WhatsApp — sem ele o ✓✓ (entregue/lido) nunca casa e fica só ✓.
// Se o "eco" do próprio envio chegou antes pelo webhook (mesmo id), atualiza essa linha em vez de estourar a gravação.
export async function salvarEnviada(data, result) {
  const waMessageId = result && !result.simulated && result.ok ? extractSentMessageId(result.data) : null;
  try {
    return await prisma.message.create({ data: { ...data, waMessageId: waMessageId || null } });
  } catch (e) {
    if (e?.code === "P2002" && waMessageId) {
      const { contactId, ...resto } = data;
      return prisma.message.update({ where: { waMessageId }, data: resto });
    }
    throw e;
  }
}
