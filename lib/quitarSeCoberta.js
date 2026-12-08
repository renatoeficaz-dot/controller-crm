import { prisma } from "@/lib/prisma";
import { moverParaPagoSeQuitado } from "@/lib/cicloQuitado";

// Depois que o VALOR de uma parcela muda (desconto, valor travado), o que o cliente já pagou em parciais pode cobrir o novo valor.
// Antes a parcela ficava "em aberto" mesmo paga (ex.: R$ 55 pagos numa parcela que virou R$ 54) e continuava na cobrança.
// Aqui ela vira paga com o que já entrou — nenhum lançamento novo: o dinheiro já está no caixa pelas parciais.
export async function quitarSeCoberta(parcelaId, usuario = null) {
  const p = await prisma.parcela.findUnique({ where: { id: parcelaId }, select: { id: true, contactId: true, amount: true, valorPago: true, paid: true, renegociada: true, valorPagoEm: true } });
  if (!p || p.paid || p.renegociada || !(p.valorPago > 0) || p.valorPago < p.amount - 0.01) return false;
  await prisma.parcela.update({ where: { id: p.id }, data: { paid: true, paidAt: p.valorPagoEm || new Date(), amountPago: p.valorPago } });
  await prisma.task.updateMany({ where: { parcelaId: p.id }, data: { done: true } }).catch(() => {});
  await moverParaPagoSeQuitado(p.contactId, usuario).catch(() => {});
  return true;
}
