import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/session";
import { chaveDapi, dapiFetch, listaDeSessoes } from "@/lib/dapi";
import { instanciasDoUsuario } from "@/lib/hasos";

// Números (sessões) da conta D-API que ESTE usuário pode usar para ligar. Sem chave: { configurado: false } e o botão
// Ligar continua na Hasos/Wavoip.
export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  if (!(await chaveDapi())) return NextResponse.json({ configurado: false, sessoes: [] });
  const r = await dapiFetch("/api/v1/sessions?type=unofficial");
  if (!r.ok) return NextResponse.json({ configurado: true, erro: r.erro, sessoes: [] });
  return NextResponse.json({ configurado: true, sessoes: await instanciasDoUsuario(user, listaDeSessoes(r.data)) });
}
