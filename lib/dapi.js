import crypto from "node:crypto";
import { prisma } from "@/lib/prisma";

// D-API (https://d-api.cloud): ligação pelo WhatsApp. A chave (header Authorization, sem "Bearer") fica só no servidor —
// o navegador recebe apenas o callId + wsUrl de UMA ligação (token próprio da chamada, morre quando ela termina).
// Docs: https://docs.d-api.cloud/whatsapp/ligacoes/webrtc.md
const BASE = "https://api.d-api.cloud";

export async function chaveDapi() {
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" }, select: { dapiApiKey: true } });
  return (cfg?.dapiApiKey || "").trim();
}

export async function dapiFetch(path, { method = "GET", body } = {}) {
  const chave = await chaveDapi();
  if (!chave) return { ok: false, status: 0, erro: "Chave da D-API não configurada." };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(BASE + path, {
      method,
      headers: { Authorization: chave, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || data?.success === false) {
      const msg = data?.error || data?.message || `D-API respondeu ${res.status}.`;
      return { ok: false, status: res.status, erro: traduzErro(msg, res.status), data };
    }
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: 0, erro: "D-API fora do ar." };
  } finally {
    clearTimeout(t);
  }
}

function traduzErro(msg, status) {
  const m = String(msg || "");
  if (status === 401 || /invalid api key/i.test(m)) return "Chave da D-API inválida (use a de Minha Conta → Perfil → Chave de API).";
  if (status === 429) return "Muitas ligações seguidas (limite da D-API: 10 por minuto). Espere um pouco.";
  if (/already in progress/i.test(m)) return "Esse número já está em outra ligação (1 ligação por vez por número).";
  if (status === 503) return "Ligação indisponível na D-API agora. Tente de novo em instantes.";
  return m;
}

// Normaliza GET /api/v1/sessions para o mesmo formato usado pela Hasos: { id, phone, nome, status: "CONNECTED" | ... }.
export function listaDeSessoes(data) {
  const arr = Array.isArray(data?.sessions) ? data.sessions : Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return arr
    .filter((x) => String(x.connectionType || x.type || "unofficial") !== "cloud_api")
    .map((x) => ({
      id: String(x.sessionId || x.id || ""), // ex.: "cobranca-sp"
      phone: x.phoneNumber || x.authData?.phone || x.phone || x.pairPhone || null,
      nome: x.name || x.label || null,
      status: String(x.status || "").toUpperCase(),
    }))
    .filter((x) => x.id);
}

// Segredo do caminho do webhook (a D-API não assina as chamadas do webhook — a própria doc recomenda URL secreta).
export async function segredoWebhookDapi() {
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" }, select: { dapiWebhookSegredo: true } });
  if (cfg?.dapiWebhookSegredo) return cfg.dapiWebhookSegredo;
  const novo = crypto.randomBytes(24).toString("hex");
  await prisma.config.update({ where: { id: "singleton" }, data: { dapiWebhookSegredo: novo } });
  return novo;
}

const EVENTOS_CHAMADA = ["call.offer", "call.accepted", "call.rejected", "call.ringing", "call.connected", "call.ended", "call.not_answered"];

// Aponta o webhook de chamadas de UMA sessão para o CRM (só eventos de ligação; mensagens continuam pela Evolution/WAHA).
// `mensagens`: o número usa a D-API também para as conversas (provider "dapi") — liga mensagens recebidas e ✓✓.
export async function configurarWebhookSessao(sessionId, baseUrl, { mensagens = false } = {}) {
  const segredo = await segredoWebhookDapi();
  const url = `${baseUrl.replace(/\/$/, "")}/api/webhook/dapi/${segredo}`;
  const id = encodeURIComponent(sessionId);
  const a = await dapiFetch(`/api/v1/sessions/${id}/webhook`, { method: "POST", body: { webhookUrl: url } });
  if (!a.ok) return a;
  const lista = mensagens ? [...EVENTOS_CHAMADA, "messages.received", "message.delivered", "message.read"] : EVENTOS_CHAMADA;
  // URL também em cada evento: só com a URL da sessão a D-API parou de repassar (08/12), e voltou com ela por evento.
  const events = Object.fromEntries(lista.map((e) => [e, { enabled: true, webhookUrl: url }]));
  return dapiFetch(`/api/v1/sessions/${id}/webhook-config`, { method: "POST", body: { enabled: true, type: "single", events } });
}
