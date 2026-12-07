import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { negarSeNaoPodeVerContato } from "@/lib/contatoAcesso";
import { lerCorpo } from "@/lib/corpo";
import { ativarPerturbacao, desligarPerturbacao, situacaoPerturbacao } from "@/lib/perturbacao";

// Modo perturbação do lead (ver lib/perturbacao.js). GET = situação; POST { ativar: true|false }.
export async function GET(_req, { params }) {
  const { id } = await params;
  const negado = await negarSeNaoPodeVerContato(id);
  if (negado) return negado;
  return NextResponse.json(await situacaoPerturbacao(id));
}

export async function POST(req, { params }) {
  const { id } = await params;
  const negado = await negarSeNaoPodeVerContato(id);
  if (negado) return negado;
  const user = await getCurrentUser();
  const body = await lerCorpo(req);
  if (body.ativar === true) {
    const r = await ativarPerturbacao(id, user);
    if (!r.ok) return NextResponse.json({ error: r.erro }, { status: 400 });
    return NextResponse.json({ ...r, situacao: await situacaoPerturbacao(id) });
  }
  await desligarPerturbacao(id, `desligado por ${user?.name || "usuário"}`, user?.name || null);
  return NextResponse.json({ ok: true, situacao: await situacaoPerturbacao(id) });
}
