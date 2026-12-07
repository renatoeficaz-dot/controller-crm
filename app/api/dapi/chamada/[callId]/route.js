import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/session";
import { lerCorpo, texto } from "@/lib/corpo";
import { aplicarEventoChamada } from "@/lib/dapiChamadas";

// O navegador avisa o que viu na ligação (atendeu, terminou, gravação pronta). Serve de reserva para o webhook:
// mesmo sem webhook configurado o relatório fica com duração e gravação. Só quem fez a ligação atualiza.
export async function POST(req, { params }) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const { callId } = await params;
  const c = await prisma.hasosChamada.findUnique({ where: { id: "dapi:" + String(callId).slice(0, 120) }, select: { id: true, userId: true } });
  if (!c || c.userId !== user.id) return NextResponse.json({ error: "Ligação não encontrada." }, { status: 404 });
  const body = await lerCorpo(req);
  const tipo = texto(body.tipo).slice(0, 40);
  const url = texto(body.gravacaoUrl).slice(0, 1000);
  await aplicarEventoChamada(String(callId), tipo, { reason: texto(body.motivo).slice(0, 60) || null, gravacaoUrl: /^https:\/\//.test(url) ? url : null });
  return NextResponse.json({ ok: true });
}
