import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { chaveDapi, dapiFetch, listaDeSessoes, configurarWebhookSessao } from "@/lib/dapi";

// Admin: testa a chave da D-API, lista os números e aponta o webhook de chamadas de cada um para o CRM.
//   GET  → { ok, sessoes } (teste da chave)
//   POST → configura o webhook de todas as sessões
async function base(req) {
  const user = await getCurrentUser();
  if (!user) return { erro: NextResponse.json({ error: "Não autenticado" }, { status: 401 }) };
  if (user.role !== "admin") return { erro: NextResponse.json({ error: "Só o administrador." }, { status: 403 }) };
  if (!(await chaveDapi())) return { erro: NextResponse.json({ ok: false, error: "Salve a chave da D-API primeiro." }) };
  const r = await dapiFetch("/api/v1/sessions?type=unofficial");
  if (!r.ok) return { erro: NextResponse.json({ ok: false, error: r.erro }) };
  return { sessoes: listaDeSessoes(r.data) };
}

export async function GET(req) {
  const b = await base(req);
  if (b.erro) return b.erro;
  return NextResponse.json({ ok: true, sessoes: b.sessoes });
}

export async function POST(req) {
  const b = await base(req);
  if (b.erro) return b.erro;
  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  const origem = (process.env.APP_URL || `${proto}://${host}`).replace(/\/$/, "");
  const resultado = [];
  const { prisma } = await import("@/lib/prisma");
  const deMensagens = new Set((await prisma.whatsappNumber.findMany({ where: { provider: "dapi" }, select: { dapiSessionId: true } })).map((n) => n.dapiSessionId));
  for (const s of b.sessoes) {
    const r = await configurarWebhookSessao(s.id, origem, { mensagens: deMensagens.has(s.id) });
    resultado.push({ id: s.id, phone: s.phone, ok: r.ok, erro: r.ok ? null : r.erro });
  }
  return NextResponse.json({ ok: resultado.every((x) => x.ok), sessoes: resultado });
}
