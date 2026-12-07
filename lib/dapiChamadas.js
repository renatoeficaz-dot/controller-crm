import { prisma } from "@/lib/prisma";

// Atualiza a ligação da D-API (tabela HasosChamada, id "dapi:<callId>") conforme o evento — vindo do webhook ou do navegador.
// Tipos: ringing | connected/accepted | ended | not_answered | rejected (com ou sem prefixo "call.").
// Enquanto a ligação está em curso, `sincronizadaEm` guarda a hora em que foi atendida (para calcular o tempo falado).
export async function aplicarEventoChamada(callId, tipo, { reason = null, gravacaoUrl = null } = {}) {
  const id = "dapi:" + callId;
  const c = await prisma.hasosChamada.findUnique({ where: { id } });
  if (!c) return false;
  const data = {};
  const agora = new Date();
  const t = String(tipo || "").replace(/^call\./, "");
  if (!c.endedAt) {
    if (t === "ringing" && c.status !== "active") data.status = "ringing";
    else if ((t === "connected" || t === "accepted") && c.status !== "active") {
      data.status = "active";
      data.sincronizadaEm = agora;
    } else if (t === "ended" || t === "not_answered" || t === "rejected") {
      const atendeu = c.status === "active";
      data.endedAt = agora;
      data.status = t;
      data.endReason = reason || (t === "not_answered" ? "no_answer" : t === "rejected" ? "rejected" : null);
      data.durationSec = atendeu ? Math.max(0, Math.round((agora - c.sincronizadaEm) / 1000)) : 0;
    }
  }
  if (gravacaoUrl && !c.gravacaoUrl) data.gravacaoUrl = gravacaoUrl;
  if (!Object.keys(data).length) return true;
  await prisma.hasosChamada.update({ where: { id }, data }).catch(() => {});
  return true;
}
