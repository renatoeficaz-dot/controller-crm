import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { lerCorpo, texto } from "@/lib/corpo";
import { getCurrentUser, veTodosLeads } from "@/lib/session";

// Lista tarefas (com filtros opcionais) — usado na aba "Tarefas" e no card do lead.
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const contactId = searchParams.get("contactId");
  const done = searchParams.get("done"); // "true" | "false" | null (todas)
  const tipoId = searchParams.get("tipoId");

  const where = {};
  if (contactId) where.contactId = contactId;
  if (done === "true") where.done = true;
  if (done === "false") where.done = false;
  if (tipoId) where.tipoId = tipoId.includes(",") ? { in: tipoId.split(",").filter(Boolean) } : tipoId;

  // Tarefa sem responsavel próprio segue implícito o responsável do LEAD (ver
  // comentário no schema) — filtrar só por task.responsavel escondia a
  // maioria das tarefas de cada pessoa, que nunca tiveram isso preenchido.
  const responsavel = searchParams.get("responsavel");
  if (responsavel) {
    where.OR = [{ responsavel }, { responsavel: null, contact: { responsavel } }];
  }

  // Quem não vê todos os leads só lista tarefas dos leads seus (ou atribuídas a ele). Antes a lista trazia nome e telefone de toda a
  // carteira — e ?contactId= abria as tarefas de qualquer cliente.
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!veTodosLeads(user)) where.AND = [{ OR: [{ responsavel: user.name }, { contact: { responsavel: user.name } }] }];

  const tasks = await prisma.task.findMany({
    where,
    orderBy: { dueDate: "asc" },
    include: {
      contact: { select: { id: true, name: true, phone: true, responsavel: true, ultimoPagamentoEm: true, stage: { select: { id: true, name: true } } } },
      tipo: { select: { id: true, name: true, color: true, emoji: true } },
    },
  });
  return NextResponse.json(tasks);
}

// Cria uma tarefa avulsa pra um lead (diferente das tarefas automáticas de cobrança,
// que nascem vinculadas a uma parcela).
export async function POST(req) {
  const body = await lerCorpo(req);
  // Título deixou de ser obrigatório (pedido: tela já sugere o tipo
  // escolhido como título antes de chegar aqui) — "Tarefa" é só a rede de
  // segurança pro caso de vir mesmo assim em branco (ex.: chamada direta à API).
  const title = texto(body.title) || "Tarefa";
  const contactId = body.contactId;
  if (!contactId) {
    return NextResponse.json({ error: "Informe o lead." }, { status: 400 });
  }
  const { negarSeNaoPodeVerContato } = await import("@/lib/contatoAcesso");
  const negado = await negarSeNaoPodeVerContato(String(contactId));
  if (negado) return negado; // criar tarefa em lead de outro vendedor
  // Repetição no período (ex.: das 13:00 às 17:00, a cada 60 min): cria uma
  // tarefa por horário, no mesmo dia, pro mesmo lead.
  const rep = body.repetir;
  // "Conferir pagamento" é sempre do gestor, qualquer que seja quem criou/escolheu o responsável.
  if (body.tipoId) {
    const tp = await prisma.taskType.findUnique({ where: { id: body.tipoId }, select: { name: true } }).catch(() => null);
    if (tp && /^conferir pagamento$/i.test(tp.name)) body.responsavel = "gestor";
  }
  // Tipo apagado derrubava a criação com erro 500; responsável fora da equipe criava tarefa que ninguém (além do admin) via.
  if (body.tipoId && !(await prisma.taskType.count({ where: { id: String(body.tipoId) } }))) return NextResponse.json({ error: "Tipo de tarefa não encontrado." }, { status: 400 });
  body.tipoId = body.tipoId ? String(body.tipoId) : null;
  body.responsavel = texto(body.responsavel) || null;
  if (body.responsavel && !(await prisma.user.count({ where: { name: body.responsavel } }))) return NextResponse.json({ error: "Responsável não encontrado na equipe." }, { status: 400 });
  if (rep && typeof body.dueDate === "string" && body.dueDate.length >= 10) {
    const passo = Math.floor(Number(rep.cadaMin));
    const dia = body.dueDate.slice(0, 10);
    const fim = new Date(`${dia}T${/^\d{2}:\d{2}$/.test(rep.ate || "") ? rep.ate : "00:00"}:00`);
    const inicio = new Date(body.dueDate);
    if (!(passo >= 5 && passo <= 720) || isNaN(fim) || isNaN(inicio) || fim < inicio) {
      return NextResponse.json({ error: "Período inválido: o horário final precisa ser depois do inicial e o intervalo de 5 min a 12 h." }, { status: 400 });
    }
    // Vários dias: repete o mesmo período todo dia até "ateData" (opcionalmente só segunda a sexta).
    const ultimoDia = /^\d{4}-\d{2}-\d{2}$/.test(rep.ateData || "") ? rep.ateData : dia;
    const horarios = [];
    const MS_DIA = 86400000;
    for (let off = 0; off <= 400; off++) {
      const ini = new Date(inicio.getTime() + off * MS_DIA);
      const fimDia = new Date(fim.getTime() + off * MS_DIA);
      const diaIso = `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, "0")}-${String(ini.getDate()).padStart(2, "0")}`;
      if (diaIso > ultimoDia) break;
      if (rep.soDiasUteis && [0, 6].includes(ini.getDay())) continue;
      for (let t = ini.getTime(); t <= fimDia.getTime(); t += passo * 60000) horarios.push(new Date(t));
    }
    if (horarios.length > 200) {
      return NextResponse.json({ error: `Isso criaria ${horarios.length} tarefas (máximo 200). Aumente o intervalo ou reduza o período.` }, { status: 400 });
    }
    if (!horarios.length) {
      return NextResponse.json({ error: "Nenhum dia útil no período escolhido." }, { status: 400 });
    }
    const dados = horarios.map((dueDate) => ({
      contactId,
      title,
      notes: texto(body.notes) || null,
      dueDate,
      tipoId: body.tipoId || null,
      responsavel: body.responsavel || null,
    }));
    await prisma.task.createMany({ data: dados });
    return NextResponse.json({ ok: true, criadas: dados.length });
  }
  const dueDate = body.dueDate ? new Date(body.dueDate) : new Date();
  if (Number.isNaN(dueDate.getTime())) return NextResponse.json({ error: "Data da tarefa inválida." }, { status: 400 });
  const task = await prisma.task.create({
    data: {
      contactId,
      title,
      notes: texto(body.notes) || null,
      dueDate,
      tipoId: body.tipoId || null,
      responsavel: body.responsavel || null,
    },
    include: {
      contact: { select: { id: true, name: true, phone: true, responsavel: true } },
      tipo: { select: { id: true, name: true, color: true, emoji: true } },
    },
  });
  return NextResponse.json(task);
}
