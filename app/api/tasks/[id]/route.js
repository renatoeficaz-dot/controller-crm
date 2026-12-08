import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { negarSeNaoPodeVerContato } from "@/lib/contatoAcesso";
import { lerCorpo, texto, ehNaoEncontrado, respostaNaoEncontrado } from "@/lib/corpo";

export async function PATCH(req, { params }) {
  try {
    const { id } = await params;
    // Sem isso dava pra mexer em tarefa de um lead de outra
    // pessoa so trocando o id na URL — a checagem no /api/contacts nao cobre
    // essa rota, porque aqui a chave e a da propria entidade.
    const _e = await prisma.task.findUnique({ where: { id }, select: { contactId: true } });
    if (!_e) return NextResponse.json({ error: "Tarefa não encontrada." }, { status: 404 });
    const negado = await negarSeNaoPodeVerContato(_e.contactId);
    if (negado) return negado;
    const body = await lerCorpo(req);
    const data = {};
    if ("title" in body) {
      // Título vazio deixava a tarefa sem nome nenhum na lista.
      data.title = texto(body.title).trim().slice(0, 300);
      if (!data.title) return NextResponse.json({ error: "Informe o título da tarefa." }, { status: 400 });
    }
    if ("notes" in body) data.notes = texto(body.notes) || null;
    // dueDate null virava 01/01/1970 (new Date(null)) e texto inválido derrubava a rota com 500.
    if ("dueDate" in body) {
      const d = body.dueDate ? new Date(body.dueDate) : null;
      if (!d || Number.isNaN(d.getTime())) return NextResponse.json({ error: "Data da tarefa inválida." }, { status: 400 });
      data.dueDate = d;
    }
    if ("done" in body) data.done = !!body.done;
    if ("tipoId" in body) {
      data.tipoId = texto(body.tipoId) || null;
      // Tipo apagado (id velho na tela) derrubava a gravação com erro 500.
      if (data.tipoId && !(await prisma.taskType.count({ where: { id: data.tipoId } }))) return NextResponse.json({ error: "Tipo de tarefa não encontrado." }, { status: 400 });
    }
    // Mover a tarefa para outro lead: só para um lead que a pessoa também pode ver (antes bastava mandar qualquer id).
    if ("contactId" in body && texto(body.contactId) && texto(body.contactId) !== _e.contactId) {
      const negadoDestino = await negarSeNaoPodeVerContato(texto(body.contactId));
      if (negadoDestino) return negadoDestino;
      data.contactId = texto(body.contactId);
      // Tarefa passada para outro lead não pode continuar presa à parcela do lead antigo: a baixa dele fechava esta tarefa.
      data.parcelaId = null;
    }
    if ("responsavel" in body) {
      data.responsavel = texto(body.responsavel) || null;
      // Nome que não é de ninguém da equipe deixava a tarefa sem dono (some da lista de todo mundo que não é admin).
      if (data.responsavel && !(await prisma.user.count({ where: { name: data.responsavel } }))) return NextResponse.json({ error: "Responsável não encontrado na equipe." }, { status: 400 });
    }
    const task = await prisma.task.update({
      where: { id },
      data,
      include: {
        contact: { select: { id: true, name: true, phone: true } },
        tipo: { select: { id: true, name: true, color: true, emoji: true } },
      },
    });
    return NextResponse.json(task);
  } catch (err) {
    // Registro do `where` não existe (link velho, dois cliques, id
    // chutado): é "não achei", não erro de servidor.
    if (ehNaoEncontrado(err)) return respostaNaoEncontrado();
    throw err;
  }
}

export async function DELETE(_req, { params }) {
  try {
    const { id } = await params;
    // Sem isso dava pra mexer em tarefa de um lead de outra
    // pessoa so trocando o id na URL — a checagem no /api/contacts nao cobre
    // essa rota, porque aqui a chave e a da propria entidade.
    const _e = await prisma.task.findUnique({ where: { id }, select: { contactId: true } });
    if (!_e) return NextResponse.json({ error: "Tarefa não encontrada." }, { status: 404 });
    const negado = await negarSeNaoPodeVerContato(_e.contactId);
    if (negado) return negado;
    await prisma.task.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch (err) {
    // Registro do `where` não existe (link velho, dois cliques, id
    // chutado): é "não achei", não erro de servidor.
    if (ehNaoEncontrado(err)) return respostaNaoEncontrado();
    throw err;
  }
}
