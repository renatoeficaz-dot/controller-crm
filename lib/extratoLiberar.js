import { prisma } from "@/lib/prisma";

// Lançamento apagado (estorno de baixa, exclusão) que estava casado com um movimento do extrato: o movimento ficava "conciliado"
// apontando para um lançamento que não existe mais — o Pix sumia da tela de Conciliação e ninguém conferia de novo.
// Aqui ele volta para "pendente" (ou só perde o id, quando era um casamento por soma e ainda sobram outros lançamentos).
export async function liberarExtratoDosLancamentos(ids) {
  const lista = (ids || []).filter(Boolean);
  if (!lista.length) return 0;
  const movs = await prisma.extratoMovimento.findMany({
    where: { OR: [{ lancamentoId: { in: lista } }, ...lista.map((id) => ({ lancamentoIds: { contains: id } }))] },
    select: { id: true, lancamentoId: true, lancamentoIds: true, observacao: true },
  });
  for (const m of movs) {
    const restantes = String(m.lancamentoIds || "").split(",").filter((x) => x && !lista.includes(x));
    if (restantes.length && m.lancamentoIds) {
      await prisma.extratoMovimento.update({ where: { id: m.id }, data: { lancamentoId: restantes[0], lancamentoIds: restantes.length > 1 ? restantes.join(",") : null } }).catch(() => {});
    } else {
      await prisma.extratoMovimento.update({ where: { id: m.id }, data: { status: "pendente", lancamentoId: null, lancamentoIds: null, resolvidoEm: null, resolvidoPor: null, observacao: ("Voltou para conferir: o lançamento casado foi apagado. " + (m.observacao || "")).slice(0, 500) } }).catch(() => {});
    }
  }
  return movs.length;
}
