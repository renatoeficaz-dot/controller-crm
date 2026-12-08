import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { instanceState } from "@/lib/evolution";
import { sessionStateWaha } from "@/lib/waha";

// Estado da conexão do número (para saber quando o QR foi escaneado)
export async function GET(_req, { params }) {
  const { id } = await params;
  const num = await prisma.whatsappNumber.findUnique({ where: { id } });
  if (!num) return NextResponse.json({ error: "Número não encontrado" }, { status: 404 });

  const cfg = await prisma.config.findUnique({ where: { id: "singleton" } });
  let state;
  if (num.provider === "waba") {
    const { stateWaba } = await import("@/lib/waba");
    state = await stateWaba(num);
  } else if (num.provider === "dapi") {
    const { stateDapi } = await import("@/lib/dapiMsg");
    state = await stateDapi(num);
    if (state === "sem-chave") state = "close";
  } else if (num.provider === "waha") {
    state = await sessionStateWaha(cfg?.wahaUrl || "", cfg?.wahaApiKey || "", num.instance);
  } else {
    const base = cfg?.evolutionUrl || process.env.EVOLUTION_API_URL || "";
    const apikey = cfg?.evolutionApiKey || process.env.EVOLUTION_API_KEY || "";
    state = await instanceState(base, apikey, num.instance);
  }
  return NextResponse.json({ state });
}
