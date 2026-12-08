"use client";

import { useEffect, useState } from "react";

// Botão "Perturbar" do card do lead (ver lib/perturbacao.js): manda "?" pelo número com mais conversa e, com o ✓✓,
// liga pela D-API a cada 30 min (seg–sáb, 8h–20h) até o lead responder no WhatsApp.
const hora = (d) => (d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "") : "");

// Como mostrar cada ligação no balão: atendeu (com duração), não atendeu, recusou ou falhou ao ligar.
function statusLig(l) {
  const st = String(l.status || "").toLowerCase();
  const mot = String(l.motivo || "").toLowerCase();
  const dur = l.duracao ? ` · ${Math.floor(l.duracao / 60)}:${String(l.duracao % 60).padStart(2, "0")}` : "";
  if (st === "falhou") return { texto: `Não ligou${l.motivo ? ` (${l.motivo})` : ""}`, cor: "text-red-600" };
  if (l.duracao > 0 || /accept|answer|atend|connected/.test(st + mot)) return { texto: `Atendeu${dur}`, cor: "text-emerald-600" };
  if (/reject|recus|declin|busy|ocupad/.test(st + mot)) return { texto: "Recusou", cor: "text-orange-600" };
  if (/calling|ringing|chamando/.test(st)) return { texto: "Chamando…", cor: "text-slate-500" };
  return { texto: "Não atendeu", cor: "text-slate-500" };
}

export default function ModoPerturbacao({ contactId }) {
  const [s, setS] = useState(null);
  const [aberto, setAberto] = useState(false);
  const [carregando, setCarregando] = useState(false);

  async function carregar() {
    const d = await fetch(`/api/contacts/${contactId}/perturbacao`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    setS(d);
  }
  useEffect(() => {
    if (!contactId) return undefined;
    carregar();
    const t = setInterval(carregar, 60000);
    return () => clearInterval(t);
  }, [contactId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function alternar(ativar) {
    if (ativar && !confirm("Ligar o modo perturbação?\n\nA IA manda \"?\" pelo número com mais conversa e, quando chegar o ✓✓, liga a cada 30 min (seg–sáb, 8h–20h) até o lead responder no WhatsApp.")) return;
    setCarregando(true);
    const r = await fetch(`/api/contacts/${contactId}/perturbacao`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ativar }) })
      .then(async (x) => ({ ok: x.ok, d: await x.json().catch(() => null) })).catch(() => ({ ok: false, d: null }));
    setCarregando(false);
    if (!r.ok) { alert(r.d?.error || "Não foi possível."); return; }
    if (r.d?.semDapi) alert(`O "?" foi enviado pelo ${r.d.numero}, mas as ligações ainda não podem começar: ${r.d.motivoDapi}. Assim que isso for resolvido, elas começam sozinhas (não precisa ligar de novo).`);
    setS(r.d?.situacao || null);
    setAberto(ativar);
  }

  if (!contactId || !s) return null;
  const ativo = s.perturbacaoAtiva;
  const etapa = !ativo ? null
    : !["entregue", "lido"].includes(s.msgStatus) ? `"?" enviado pelo ${s.numeroLabel} — esperando o ✓✓`
    : s.perturbacaoLigacoes === 0 ? "✓✓ recebido — primeira ligação no próximo ciclo (até 5 min)"
    : `${s.perturbacaoLigacoes} ligação(ões) · última ${hora(s.perturbacaoUltLig)} · próxima ~${hora(s.proximaLigacao)}`;

  return (
    <span className="relative inline-flex shrink-0">
      <button
        type="button"
        disabled={carregando}
        onClick={() => (ativo ? setAberto((v) => !v) : alternar(true))}
        title={ativo ? "Modo perturbação ligado — clique para ver/desligar" : "Modo perturbação: \"?\" + ligação a cada 30 min até o lead responder"}
        className={`flex shrink-0 items-center gap-1 text-xs font-medium rounded-full px-2.5 py-1 border disabled:opacity-50 ${ativo ? "bg-orange-500 border-orange-500 text-white animate-pulse" : "border-slate-200 text-slate-500 hover:bg-orange-50 hover:border-orange-300 hover:text-orange-700"}`}
      >
        📣 {carregando ? "…" : ativo ? "Perturbando" : "Perturbar"}
      </button>
      {aberto && ativo && (
        <span className="absolute right-0 top-full mt-1 z-50 w-72 rounded-xl border border-orange-200 bg-white shadow-xl p-3 text-xs text-slate-600">
          <span className="block font-semibold text-orange-700 mb-1">Modo perturbação ligado</span>
          <span className="block">{etapa}</span>
          {s.avisoDapi && <span className="block mt-1 text-red-600">⚠ Ligações paradas: {s.avisoDapi}.</span>}
          <span className="block mt-2 font-semibold text-slate-700">Ligações nesta perturbação ({s.ligacoes?.length || 0})</span>
          {s.ligacoes?.length ? (
            <span className="block max-h-40 overflow-y-auto mt-1 divide-y divide-slate-100">
              {s.ligacoes.map((l, i) => (
                <span key={i} className="flex justify-between gap-2 py-1">
                  <span className="shrink-0 text-slate-500">{hora(l.em)}</span>
                  <span className={`text-right ${statusLig(l).cor}`}>{statusLig(l).texto}</span>
                </span>
              ))}
            </span>
          ) : (
            <span className="block text-slate-400 mt-0.5">Nenhuma ligação ainda.</span>
          )}
          <span className="block text-[11px] text-slate-400 mt-1">Desde {hora(s.perturbacaoInicio)}{s.perturbacaoPor ? ` · por ${s.perturbacaoPor}` : ""}. Para sozinho quando o lead responder (ou em 48h).</span>
          <button type="button" onClick={() => alternar(false)} className="mt-2 w-full rounded-lg bg-slate-800 text-white py-1.5 hover:bg-slate-700">Desligar</button>
        </span>
      )}
      {!ativo && s.perturbacaoMotivo && s.perturbacaoFim && Date.now() - new Date(s.perturbacaoFim).getTime() < 24 * 3600e3 && (
        <span className="sr-only">Último: {s.perturbacaoMotivo}</span>
      )}
    </span>
  );
}
