import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { connectInstance, setWebhook } from "@/lib/evolution";
import { connectSessionWaha, fetchQrWaha, wahaSessionSlug } from "@/lib/waha";

// Monta a URL pública do app a partir dos headers da requisição (Traefik define
// host e x-forwarded-proto), para que o webhook funcione em http ou https sem config.
function appWebhookUrl(req, provider) {
  const proto = (req.headers.get("x-forwarded-proto") || "http").split(",")[0].trim();
  const host = req.headers.get("host");
  const path = provider === "waha" ? "/api/webhook/waha" : "/api/webhook/evolution";
  return host ? `${proto}://${host}${path}` : "";
}
// Com o token do webhook ligado, a URL entregue à Evolution/WAHA precisa levar ?t= — senão reconectar um número cortava a entrada de
// mensagens (o webhook passa a recusar quem chega sem token).
async function comToken(url) {
  if (!url) return url;
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" }, select: { webhookToken: true } });
  return cfg?.webhookToken ? `${url}?t=${encodeURIComponent(cfg.webhookToken)}` : url;
}

async function creds() {
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" } });
  return {
    base: cfg?.evolutionUrl || process.env.EVOLUTION_API_URL || "",
    apikey: cfg?.evolutionApiKey || process.env.EVOLUTION_API_KEY || "",
    wahaBase: cfg?.wahaUrl || "",
    wahaApikey: cfg?.wahaApiKey || "",
  };
}

// Conecta o número: cria/conecta a instância (Evolution) ou sessão (WAHA) e devolve o QR Code.
export async function POST(req, { params }) {
  const { id } = await params;
  const num = await prisma.whatsappNumber.findUnique({ where: { id } });
  if (!num) return NextResponse.json({ error: "Número não encontrado" }, { status: 404 });

  const { base, apikey, wahaBase, wahaApikey } = await creds();
  const webhookUrl = await comToken(appWebhookUrl(req, num.provider));
  const proxy = num.proxyServer ? { server: num.proxyServer, username: num.proxyUsername, password: num.proxyPassword } : null;

  if (num.provider === "waba") {
    // API oficial: não tem QR Code. "Conectar" confere o Phone Number ID + token na Meta e devolve o estado.
    const { infoNumeroWaba } = await import("@/lib/waba");
    const info = await infoNumeroWaba(num, { forcar: true });
    if (info.state === "open") return NextResponse.json({ connected: true, waba: true, info: { numero: info.display, nome: info.nome, qualidade: info.qualidade, plataforma: info.plataforma } });
    return NextResponse.json({ error: "WABA não conectado: " + (info.error || "a Meta não confirmou o número.") + " Confira o Phone Number ID e o token, ou use o Cadastro Integrado." }, { status: 502 });
  }

  if (num.provider === "dapi") {
    // D-API: o número é conectado (QR) no painel da D-API. "Conectar" aqui confere a sessão e aponta o webhook
    // (mensagens + ✓✓ + ligações) para o CRM.
    if (!num.dapiSessionId) return NextResponse.json({ error: "Informe o ID da sessão da D-API (ex.: cobranca-sp)." }, { status: 400 });
    const { stateDapi } = await import("@/lib/dapiMsg");
    const st = await stateDapi(num);
    if (st === "sem-chave") return NextResponse.json({ error: "A chave da D-API não está salva: cole em Configurações → IA (campo Chave de API — D-API) e clique em \"Testar chave\"." }, { status: 400 });
    if (st !== "open") return NextResponse.json({ error: "A sessão \"" + num.dapiSessionId + "\" não está conectada na D-API. Conecte pelo QR no painel da D-API e tente de novo." }, { status: 502 });
    const { configurarWebhookSessao } = await import("@/lib/dapi");
    const proto = (req.headers.get("x-forwarded-proto") || "https").split(",")[0].trim();
    const origem = (process.env.APP_URL || `${proto}://${req.headers.get("host")}`).replace(/\/$/, "");
    const w = await configurarWebhookSessao(num.dapiSessionId, origem, { mensagens: true });
    if (!w.ok) return NextResponse.json({ error: "Conectado, mas não consegui configurar o webhook na D-API: " + w.erro }, { status: 502 });
    return NextResponse.json({ connected: true });
  }

  if (num.provider === "waha") {
    // O WAHA só aceita [a-zA-Z0-9_-] no nome da sessão — `instance` é texto
    // livre digitado ao cadastrar o número (ex.: "Cobrança SC", com cedilha e
    // espaço), então dava erro 400 do WAHA ("Session name can only contain...")
    // ao tentar conectar. Corrige o valor salvo pra ficar consistente daqui pra
    // frente (mensagens/roteamento usam `instance` em vários lugares do app).
    const sessionName = wahaSessionSlug(num.instance);
    if (sessionName !== num.instance) {
      await prisma.whatsappNumber.update({ where: { id }, data: { instance: sessionName } });
      num.instance = sessionName;
    }
    const result = await connectSessionWaha(wahaBase, wahaApikey, sessionName, webhookUrl, proxy);
    if (result.error) return NextResponse.json({ error: result.error }, { status: 502 });
    if (result.connected) return NextResponse.json({ connected: true });
    // Sessão criada/iniciando — o QR só fica pronto depois que o status vira
    // SCAN_QR_CODE (leva 1-3s); tenta algumas vezes antes de desistir.
    let qr = null;
    for (let i = 0; i < 4 && !qr; i++) {
      if (i > 0) await new Promise((r) => setTimeout(r, 1200));
      qr = await fetchQrWaha(wahaBase, wahaApikey, sessionName);
    }
    return NextResponse.json(qr ? { qr } : { pending: true });
  }

  const result = await connectInstance(base, apikey, num.instance, proxy);
  if (result.error) return NextResponse.json({ error: result.error }, { status: 502 });

  // Aponta o webhook desta instância para o nosso app (best-effort: não bloqueia a
  // conexão se falhar). Assim as mensagens recebidas passam a entrar automaticamente.
  if (webhookUrl) {
    const hook = await setWebhook(base, apikey, num.instance, webhookUrl);
    result.webhook = hook.ok ? "configurado" : hook.error || "falhou";
  }
  return NextResponse.json(result); // { qr, code, webhook } ou { connected: true, webhook }
}
