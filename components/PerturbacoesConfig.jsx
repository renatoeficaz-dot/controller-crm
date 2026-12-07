"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";

const ContactModal = dynamic(() => import("@/components/ContactModal"), { ssr: false });

// Configurações → Perturbações: quem está com o modo perturbação ligado (e os encerrados nos últimos 7 dias).
const hora = (d) => (d ? new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "") : "—");
const fone = (p) => {
  const d = String(p || "").replace(/\D/g, "").replace(/^55/, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : p || "";
};
function situacao(x) {
  if (!x.ativa) return { txt: x.motivo ? `Encerrado: ${x.motivo}` : "Encerrado", cor: "text-slate-400" };
  if (!["entregue", "lido"].includes(x.msgStatus)) return { txt: 'Esperando o ✓✓ do "?"', cor: "text-amber-600" };
  if (!x.ligacoes) return { txt: "✓✓ recebido — 1ª ligação no próximo ciclo", cor: "text-orange-600" };
  return { txt: `Ligando · próxima ~${hora(x.proxima)}`, cor: "text-orange-600" };
}

export default function PerturbacoesConfig() {
  const [dados, setDados] = useState(null);
  const [aberto, setAberto] = useState(null);
  const [mostrarEncerrados, setMostrarEncerrados] = useState(false);

  const carregar = useCallback(() => {
    fetch("/api/perturbacoes", { cache: "no-store" }).then((r) => r.json()).then(setDados).catch(() => setDados({ lista: [], erro: true }));
  }, []);
  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 60000);
    return () => clearInterval(t);
  }, [carregar]);

  async function desligar(id) {
    if (!confirm("Desligar o modo perturbação deste lead?")) return;
    await fetch(`/api/contacts/${id}/perturbacao`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ativar: false }) }).catch(() => {});
    carregar();
  }

  const lista = dados?.lista || [];
  const ativas = lista.filter((x) => x.ativa);
  const encerradas = lista.filter((x) => !x.ativa);
  const visiveis = mostrarEncerrados ? lista : ativas;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-800">Perturbações</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Leads com o modo perturbação: "?" pelo número com mais conversa e, com o ✓✓, ligação pela D-API a cada 30 min (seg–sáb, 8h–20h) até o lead responder. Para sozinho em 48h.
          </p>
        </div>
        <div className="flex gap-2 text-xs">
          <span className="rounded-full bg-orange-50 text-orange-700 border border-orange-200 px-2.5 py-1 font-medium">{ativas.length} ativa(s)</span>
          <span className="rounded-full bg-slate-50 text-slate-500 border border-slate-200 px-2.5 py-1">{encerradas.length} encerrada(s) em 7 dias</span>
        </div>
      </div>

      {dados?.aviso && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">⚠ Ligações paradas: {dados.aviso}.</p>}
      {!dados && <p className="text-sm text-slate-400">Carregando…</p>}

      {dados && (
        <>
          <label className="flex items-center gap-2 text-xs text-slate-500">
            <input type="checkbox" checked={mostrarEncerrados} onChange={(e) => setMostrarEncerrados(e.target.checked)} /> Mostrar também as encerradas (7 dias)
          </label>
          {visiveis.length === 0 ? (
            <p className="text-sm text-slate-400">Nenhuma perturbação {mostrarEncerrados ? "nos últimos 7 dias" : "ativa agora"}.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-sm min-w-[820px]">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr>
                    <th className="py-2 px-3 text-left font-medium">Lead</th>
                    <th className="py-2 px-3 text-left font-medium">Situação</th>
                    <th className="py-2 px-3 text-left font-medium">Número</th>
                    <th className="py-2 px-3 text-right font-medium">Ligações</th>
                    <th className="py-2 px-3 text-left font-medium">Última</th>
                    <th className="py-2 px-3 text-left font-medium">Desde / por</th>
                    <th className="py-2 px-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {visiveis.map((x) => {
                    const s = situacao(x);
                    return (
                      <tr key={x.id} className="border-t border-slate-100">
                        <td className="py-2 px-3">
                          <button type="button" onClick={() => setAberto(x.id)} className="text-left text-slate-800 hover:text-emerald-700 font-medium">{x.nome}</button>
                          <span className="block text-[11px] text-slate-400">{fone(x.telefone)}{x.etapa ? ` · ${x.etapa}` : ""}</span>
                        </td>
                        <td className={`py-2 px-3 text-xs ${s.cor}`}>{s.txt}{!x.ativa && x.fim ? <span className="block text-[11px] text-slate-400">{hora(x.fim)}</span> : null}</td>
                        <td className="py-2 px-3 text-xs text-slate-600">{x.numero}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-700">{x.ligacoes}{x.atendidas ? <span className="text-[11px] text-emerald-600"> ({x.atendidas} atendida{x.atendidas > 1 ? "s" : ""})</span> : null}</td>
                        <td className="py-2 px-3 text-xs text-slate-600">{hora(x.ultima)}</td>
                        <td className="py-2 px-3 text-xs text-slate-500">{hora(x.inicio)}{x.por ? <span className="block text-[11px] text-slate-400">{x.por}</span> : null}</td>
                        <td className="py-2 px-3 text-right">
                          {x.ativa && <button type="button" onClick={() => desligar(x.id)} className="text-xs rounded-lg border border-slate-200 px-2.5 py-1 text-slate-600 hover:bg-slate-50">Desligar</button>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {aberto && <ContactModal contactId={aberto} onClose={() => { setAberto(null); carregar(); }} />}
    </div>
  );
}
