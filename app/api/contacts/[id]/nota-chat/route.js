import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { negarSeNaoPodeVerContato } from "@/lib/contatoAcesso";
import { lerCorpo, texto } from "@/lib/corpo";

// Bloco de notas da conversa (fixável no topo do chat).
const SEL = { notaChat: true, notaChatFixada: true, notaChatEm: true, notaChatPor: true };

export async function GET(_req, { params }) {
  const { id } = await params;
  const negado = await negarSeNaoPodeVerContato(id);
  if (negado) return negado;
  const c = await prisma.contact.findUnique({ where: { id }, select: SEL });
  if (!c) return NextResponse.json({ error: "Contato não encontrado." }, { status: 404 });
  return NextResponse.json(c);
}

export async function PUT(req, { params }) {
  const { id } = await params;
  const negado = await negarSeNaoPodeVerContato(id);
  if (negado) return negado;
  const user = await getCurrentUser();
  const body = await lerCorpo(req);
  const data = {};
  if ("texto" in body) {
    const t = texto(body.texto) || "";
    if (t.length > 5000) return NextResponse.json({ error: "Nota muito longa (máx. 5000 caracteres)." }, { status: 400 });
    data.notaChat = t.trim() || null;
    data.notaChatEm = new Date();
    data.notaChatPor = user?.name || null;
    if (!data.notaChat) data.notaChatFixada = false;
  }
  if ("fixada" in body) {
    // Só fixa nota que tem texto (a salva agora ou a que já estava gravada): antes dava para fixar uma nota vazia no topo do chat.
    const temTexto = "notaChat" in data ? !!data.notaChat : !!(await prisma.contact.findUnique({ where: { id }, select: { notaChat: true } }))?.notaChat;
    data.notaChatFixada = body.fixada === true && temTexto;
  }
  const c = await prisma.contact.update({ where: { id }, data, select: SEL }).catch(() => null);
  if (!c) return NextResponse.json({ error: "Contato não encontrado." }, { status: 404 });
  return NextResponse.json(c);
}
