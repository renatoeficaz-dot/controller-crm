import { prisma } from "@/lib/prisma";
import { responsavelTarefasAuto } from "@/lib/responsavelTarefas";

// Ao entrar em "Recebimento" nasce uma tarefa de Cobrança (para o gestor) no dia seguinte
// às 18:00 (Brasília). Se o cliente pagar ANTES desse horário (baixa registrada pela IA ou pela equipe), a tarefa é adiada
// para o dia seguinte, também às 18:00 — não faz sentido cobrar quem acabou de pagar.
const MARCA = "[auto-recebimento]";
const HORA_UTC = 21; // 18:00 em Brasília (UTC-3)

// 18:00 de Brasília, `dias` dias depois do dia (de Brasília) da data informada.
function as18(base, dias) {
  const br = new Date(base.getTime() - 3 * 3600e3);
  return new Date(Date.UTC(br.getUTCFullYear(), br.getUTCMonth(), br.getUTCDate() + dias, HORA_UTC, 0, 0));
}

export async function criarTarefaCobrancaRecebimento(contactId) {
  // Chegou em Recebimento = o capital já foi liberado: a tarefa "Liberar pagamento" que ficou aberta é finalizada sozinha (Renato, 12/12).
  await prisma.task.updateMany({
    where: { contactId, done: false, OR: [{ title: { startsWith: "Liberar pagamento" } }, { tipo: { name: "Liberar pagamento" } }] },
    data: { done: true },
  }).catch(() => {});
  const existe = await prisma.task.findFirst({ where: { contactId, done: false, notes: { contains: MARCA } }, select: { id: true } });
  if (existe) return null;
  const tipo = await prisma.taskType.findFirst({ where: { name: { contains: "Cobran" } } });
  return prisma.task.create({
    data: {
      contactId,
      title: "Cobrança",
      notes: MARCA,
      dueDate: as18(new Date(), 1),
      // Cobrança é do gestor (Renato, 12/12); antes ia para o dono das tarefas automáticas (Arthur).
      responsavel: (await prisma.user.findFirst({ where: { name: "gestor" }, select: { name: true } }))?.name || await responsavelTarefasAuto(null),
      tipoId: tipo?.id || null,
    },
  });
}

// Chamado quando uma baixa é registrada. Cliente que pagou certinho (nenhuma parcela do ciclo vencida até hoje ficou em aberto)
// não precisa ser cobrado hoje: TODA tarefa de cobrança em aberto dele com data até o fim de hoje (inclusive a já vencida, a manual e
// a das 17:00) vai para o dia seguinte, no mesmo horário (domingo pula para segunda). Quem quitou hoje uma parcela inteira também
// é adiado, mesmo com outras atrasadas; pagamento parcial que não fecha nenhuma parcela e deixa atraso não adia nada. A automática ainda futura (amanhã 18:00) também anda um dia, como antes.
export async function adiarTarefaCobrancaRecebimento(contactId) {
  const c = await prisma.contact.findUnique({ where: { id: contactId }, select: { cicloAtual: true } });
  if (!c) return 0;
  const diaBr = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const fimHoje = new Date(`${diaBr}T23:59:59.999-03:00`);
  // Parcelas guardam o vencimento como meia-noite UTC do dia: vencida até hoje = dueDate <= hoje 00:00 UTC.
  const hojeUTC = new Date(`${diaBr}T00:00:00.000Z`);
  // Adia se o cliente quitou HOJE pelo menos uma parcela inteira do ciclo, mesmo que ainda tenha outras atrasadas (decisão do Renato,
  // 11/12: "pagou uma hoje, devia ter adiado para amanhã"). Só um pagamento parcial, que não fecha nenhuma parcela, não adia.
  const inicioHoje = new Date(`${diaBr}T00:00:00.000-03:00`);
  const pagasHoje = await prisma.parcela.count({ where: { contactId, ciclo: c.cicloAtual || 1, paid: true, paidAt: { gte: inicioHoje } } });
  // Pagou hoje quase uma parcela inteira (ex.: Daiane, R$ 37 numa parcela de R$ 37,50 — Renato, 17/12): conta como "pagou uma hoje".
  let quaseUma = false;
  if (pagasHoje === 0) {
    const [hojeLanc, menor] = await Promise.all([
      prisma.lancamento.aggregate({ where: { contactId, type: "entrada", parcelaId: { not: null }, createdAt: { gte: inicioHoje } }, _sum: { amount: true } }),
      prisma.parcela.findFirst({ where: { contactId, ciclo: c.cicloAtual || 1, renegociada: false }, orderBy: { amount: "asc" }, select: { amount: true } }),
    ]);
    quaseUma = !!menor && (hojeLanc._sum.amount || 0) >= menor.amount * 0.9;
  }
  if (pagasHoje === 0 && !quaseUma) {
    const devendo = await prisma.parcela.count({ where: { contactId, ciclo: c.cicloAtual || 1, paid: false, renegociada: false, dueDate: { lte: hojeUTC } } });
    if (devendo > 0) return 0;
  }
  const { pularDomingo } = await import("@/lib/finance");
  const tarefas = await prisma.task.findMany({
    where: {
      contactId, done: false,
      OR: [{ notes: { contains: MARCA } }, { title: { contains: "Cobran" } }, { tipo: { name: { contains: "Cobran" } } }],
    },
  });
  let n = 0;
  for (const t of tarefas) {
    let nova;
    if (t.dueDate <= fimHoje) {
      // Mesmo horário (de Brasília), no dia seguinte a HOJE (tarefa atrasada de dias atrás também vem para amanhã).
      const hm = new Date(t.dueDate.getTime() - 3 * 3600e3);
      const amanha = new Date(`${diaBr}T00:00:00.000Z`);
      amanha.setUTCDate(amanha.getUTCDate() + 1);
      const dia = pularDomingo(amanha);
      nova = new Date(Date.UTC(dia.getUTCFullYear(), dia.getUTCMonth(), dia.getUTCDate(), hm.getUTCHours() + 3, hm.getUTCMinutes()));
    } else if ((t.notes || "").includes(MARCA)) {
      nova = as18(t.dueDate, 1);
    } else continue;
    await prisma.task.update({ where: { id: t.id }, data: { dueDate: nova } });
    n++;
  }
  return n;
}
