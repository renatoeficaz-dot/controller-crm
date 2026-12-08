import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { getCurrentUser, isAdmin } from "@/lib/session";
import { lerCorpo } from "@/lib/corpo";

const hojeUTC = () => new Date(new Date().toLocaleDateString("en-CA") + "T00:00:00.000Z");

export async function GET(req) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });

  const sp = new URL(req.url).searchParams;
  const pedido = sp.get("usuario");
  const usuario = isAdmin(user) ? pedido : user.name;

  const lista = await prisma.prestacaoContas.findMany({
    where: usuario ? { usuario } : {},
    orderBy: { dia: "desc" },
    take: 60,
  });
  return NextResponse.json(lista);
}

// Um registro por pessoa por dia — reenviar no mesmo dia atualiza (upsert).
export async function POST(req) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado." }, { status: 401 });

  const { visitas, recebidoDinheiro, recebidoPix, observacao } = await lerCorpo(req);
  const dia = hojeUTC();
  // "abc" virava NaN (erro 500 no banco) e número negativo era aceito.
  const num = (v) => (v == null || v === "" ? null : Number(String(v).replace(",", ".")));
  const data = { visitas: num(visitas), recebidoDinheiro: num(recebidoDinheiro), recebidoPix: num(recebidoPix), observacao: observacao ? String(observacao).slice(0, 2000) : null };
  for (const k of ["visitas", "recebidoDinheiro", "recebidoPix"]) {
    if (data[k] != null && (!Number.isFinite(data[k]) || data[k] < 0)) return NextResponse.json({ error: "Valor inválido." }, { status: 400 });
  }
  if (data.visitas != null) data.visitas = Math.round(data.visitas);

  const registro = await prisma.prestacaoContas.upsert({
    where: { usuario_dia: { usuario: user.name, dia } },
    update: data,
    create: { usuario: user.name, dia, ...data },
  });
  return NextResponse.json(registro);
}
