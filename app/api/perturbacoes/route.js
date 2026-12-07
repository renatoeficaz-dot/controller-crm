import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/session";
import { problemaDapiGeral } from "@/lib/perturbacao";

// Configurações → Perturbações: leads com o modo perturbação ligado e os encerrados nos últimos 7 dias.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (user.role !== "admin") return NextResponse.json({ error: "Só o administrador." }, { status: 403 });
  const desde = new Date(Date.now() - 7 * 86400e3);
  const contatos = await prisma.contact.findMany({
    where: { OR: [{ perturbacaoAtiva: true }, { perturbacaoFim: { gte: desde } }] },
    select: { id: true, name: true, phone: true, perturbacaoAtiva: true, perturbacaoInicio: true, perturbacaoPor: true, perturbacaoInstance: true, perturbacaoMsgId: true, perturbacaoUltLig: true, perturbacaoLigacoes: true, perturbacaoFim: true, perturbacaoMotivo: true, stage: { select: { name: true } } },
    orderBy: { perturbacaoInicio: "desc" },
    take: 300,
  });
  const msgIds = contatos.map((c) => c.perturbacaoMsgId).filter(Boolean);
  const msgs = new Map((await prisma.message.findMany({ where: { id: { in: msgIds } }, select: { id: true, status: true } })).map((m) => [m.id, m.status]));
  const numeros = new Map((await prisma.whatsappNumber.findMany({ select: { instance: true, label: true } })).map((n) => [n.instance, n.label]));
  const ligacoes = await prisma.hasosChamada.findMany({
    where: { contactId: { in: contatos.map((c) => c.id) }, provedor: "dapi", startedAt: { gte: new Date(Date.now() - 9 * 86400e3) } },
    select: { contactId: true, startedAt: true, durationSec: true, endedAt: true },
  });
  const lista = contatos.map((c) => {
    const ligs = ligacoes.filter((l) => l.contactId === c.id && c.perturbacaoInicio && l.startedAt >= c.perturbacaoInicio && (!c.perturbacaoFim || l.startedAt <= c.perturbacaoFim));
    return {
      id: c.id, nome: c.name, telefone: c.phone, etapa: c.stage?.name || null,
      ativa: c.perturbacaoAtiva, inicio: c.perturbacaoInicio, por: c.perturbacaoPor,
      numero: numeros.get(c.perturbacaoInstance) || c.perturbacaoInstance,
      msgStatus: msgs.get(c.perturbacaoMsgId) || null,
      ligacoes: c.perturbacaoLigacoes, atendidas: ligs.filter((l) => (l.durationSec || 0) > 0).length,
      ultima: c.perturbacaoUltLig, proxima: c.perturbacaoAtiva && c.perturbacaoUltLig ? new Date(c.perturbacaoUltLig.getTime() + 30 * 60e3) : null,
      fim: c.perturbacaoFim, motivo: c.perturbacaoMotivo,
    };
  });
  const aviso = lista.some((x) => x.ativa) ? await problemaDapiGeral() : null;
  return NextResponse.json({ aviso, lista });
}
