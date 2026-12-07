"use client";

import { useEffect, useState } from "react";
import Secao from "@/components/SecaoColapsavel";

// Ligações pela Hasos por dia (feitas, atendidas, tempo falado, recebidas), por número e por colaborador.
// Em Relatórios recebe o período do filtro (ini/fim); em Configurações escolhe o período aqui mesmo.
const hojeBR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const menosDias = (s, n) => new Date(new Date(s + "T12:00:00Z").getTime() - n * 86400e3).toISOString().slice(0, 10);
const diaCurto = (s) => {
  const d = new Date(s + "T12:00:00Z");
  const sem = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][d.getUTCDay()];
  return `${sem} ${s.slice(8, 10)}/${s.slice(5, 7)}`;
};
const tempo = (seg) => {
  if (!seg) return "—";
  const h = Math.floor(seg / 3600), m = Math.floor((seg % 3600) / 60), s = seg % 60;
  return h ? `${h}h${String(m).padStart(2, "0")}` : m ? `${m}min${s ? ` ${s}s` : ""}` : `${s}s`;
};

const PERIODOS = [
  { k: "7", rotulo: "7 dias" },
  { k: "30", rotulo: "30 dias" },
  { k: "mes", rotulo: "Este mês" },
];

export default function LigacoesHasos({ ini: iniProp, fim: fimProp, titulo = "Ligações pelo WhatsApp (por dia)", aberta = false }) {
  const proprio = !iniProp || !fimProp;
  const [periodo, setPeriodo] = useState("30");
  const hoje = hojeBR();
  const ini = proprio ? (periodo === "mes" ? hoje.slice(0, 8) + "01" : menosDias(hoje, Number(periodo) - 1)) : iniProp;
  const fim = proprio ? hoje : fimProp;

  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState("");
  const [carregando, setCarregando] = useState(false);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    fetch(`/api/relatorios/ligacoes-hasos?${new URLSearchParams({ ini, fim })}`)
      .then(async (r) => ({ ok: r.ok, d: await r.json().catch(() => null) }))
      .then(({ ok, d }) => {
        if (!vivo) return;
        if (!ok) { setErro(d?.error || "Não foi possível carregar as ligações."); setDados(null); return; } // sem os números do período anterior
        setErro(""); setDados(d);
      })
      .catch(() => vivo && setErro("Não foi possível carregar as ligações."))
      .finally(() => vivo && setCarregando(false));
    return () => { vivo = false; };
  }, [ini, fim]);

  const t = dados?.total;
  const dias = dados?.dias || [];
  const max = Math.max(1, ...dias.map((d) => Math.max(d.feitas, d.recebidas)));

  return (
    <Secao titulo={titulo} aberta={aberta}>
      <div className="flex flex-col gap-4">
        {proprio && (
          <div className="flex gap-1.5 flex-wrap">
            {PERIODOS.map((p) => (
              <button
                key={p.k}
                type="button"
                onClick={() => setPeriodo(p.k)}
                className={`px-3 py-1.5 rounded-lg text-xs border ${periodo === p.k ? "bg-brand text-white border-brand" : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"}`}
              >
                {p.rotulo}
              </button>
            ))}
          </div>
        )}

        {erro && <p className="text-sm text-red-500">{erro}</p>}
        {dados?.erroSync && <p className="text-xs text-amber-600">Não consegui atualizar com a Hasos agora ({dados.erroSync}). Mostrando o que já estava salvo.</p>}
        {!dados && !erro && <p className="text-sm text-slate-400">Carregando…</p>}

        {t && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Card rotulo="Ligações feitas" valor={t.feitas} sub={`${(dias.filter((d) => d.feitas > 0).length ? t.feitas / dias.filter((d) => d.feitas > 0).length : 0).toFixed(1).replace(".", ",")} por dia com ligação`} cor="text-brand" />
              <Card rotulo="Atendidas (com conversa)" valor={t.atendidas} sub={t.feitas ? `${Math.round((t.atendidas / t.feitas) * 100)}% das feitas` : "—"} cor="text-accent" />
              <Card rotulo="Tempo falado" valor={tempo(t.segundos)} sub="nas ligações feitas" />
              <Card rotulo="Recebidas" valor={t.recebidas} sub={t.falhas ? `${t.falhas} clique(s) em Ligar que falharam` : "ligações de clientes"} />
            </div>

            {dias.length === 0 ? (
              <p className="text-sm text-slate-400">Nenhuma ligação neste período.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full text-sm min-w-[620px]">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="py-2 px-3 text-left font-medium">Dia</th>
                      <th className="py-2 px-3 text-right font-medium">Feitas</th>
                      <th className="py-2 px-3 text-right font-medium">Atendidas</th>
                      <th className="py-2 px-3 text-right font-medium">Tempo falado</th>
                      <th className="py-2 px-3 text-right font-medium">Recebidas</th>
                      <th className="py-2 px-3 text-left font-medium w-[34%]"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {dias.map((d) => (
                      <tr key={d.dia} className="border-t border-slate-100">
                        <td className="py-2 px-3 text-slate-700 whitespace-nowrap">{diaCurto(d.dia)}{d.dia === hoje ? " (hoje)" : ""}</td>
                        <td className="py-2 px-3 text-right tabular-nums font-semibold text-brand">{d.feitas}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-accent">{d.atendidas}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-600">{tempo(d.segundos)}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-600">{d.recebidas}{d.falhas ? <span className="text-red-500 text-xs"> · {d.falhas} falha(s)</span> : null}</td>
                        <td className="py-2 px-3">
                          <div className="flex flex-col gap-1">
                            <div className="h-2 rounded-full bg-brand" style={{ width: `${(d.feitas / max) * 100}%`, minWidth: d.feitas ? 4 : 0 }} />
                            <div className="h-2 rounded-full bg-slate-300" style={{ width: `${(d.recebidas / max) * 100}%`, minWidth: d.recebidas ? 4 : 0 }} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {(dados.usuarios.length > 0 || dados.numeros.length > 0) && (
              <div className="grid sm:grid-cols-2 gap-3">
                {dados.usuarios.length > 0 && (
                  <Lista titulo="Feitas por colaborador" itens={dados.usuarios.map((u) => ({ nome: u.nome, valor: `${u.feitas} feitas · ${u.atendidas} atendidas · ${tempo(u.segundos)}${u.falhas ? ` · ${u.falhas} falha(s)` : ""}` }))} />
                )}
                {dados.numeros.length > 0 && (
                  <Lista titulo="Por número" itens={dados.numeros.map((n) => ({ nome: n.nome, valor: `${n.feitas} feitas · ${n.recebidas} recebidas` }))} />
                )}
              </div>
            )}

            <RegistroLigacoes ligacoes={dados.ligacoes || []} />

            <p className="text-[11px] text-slate-400">
              Barra roxa = feitas, cinza = recebidas. "Atendidas" = a ligação teve conversa (mais de 0s).
              {dados.historicoDesde ? ` Histórico salvo desde ${dados.historicoDesde.split("-").reverse().join("/")}.` : ""} {carregando ? "Atualizando…" : ""}
            </p>
          </>
        )}
      </div>
    </Secao>
  );
}

function Card({ rotulo, valor, sub, cor = "text-slate-800" }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-[11px] text-slate-500">{rotulo}</p>
      <p className={`text-xl font-semibold tabular-nums ${cor}`}>{valor}</p>
      <p className="text-[11px] text-slate-400">{sub}</p>
    </div>
  );
}

function Lista({ titulo, itens }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-xs font-medium text-slate-600 mb-2">{titulo}</p>
      <ul className="flex flex-col gap-1.5">
        {itens.map((i, k) => (
          <li key={k} className="flex justify-between gap-3 text-sm">
            <span className="text-slate-700 truncate">{i.nome}</span>
            <span className="text-slate-500 tabular-nums whitespace-nowrap text-xs">{i.valor}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const quandoBR = (d) => new Date(d).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "");
const foneBR = (p) => {
  const d = String(p || "").replace(/\D/g, "").replace(/^55/, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : p || "—";
};
const COR_RESULTADO = { atendida: "text-emerald-600", "não atendida": "text-slate-400", recusada: "text-red-500", "em andamento": "text-amber-600" };

// Registro ligação por ligação: quando, quem ligou, cliente, por qual número, resultado, duração e gravação (D-API).
function RegistroLigacoes({ ligacoes }) {
  const [filtro, setFiltro] = useState("");
  const [limite, setLimite] = useState(50);
  if (!ligacoes.length) return null;
  const f = filtro.trim().toLowerCase();
  const lista = f ? ligacoes.filter((l) => [l.contato, l.quem, l.telefone, l.numero, l.resultado].some((v) => String(v || "").toLowerCase().includes(f))) : ligacoes;
  return (
    <div className="rounded-xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100">
        <p className="text-xs font-medium text-slate-600">Registro das ligações ({ligacoes.length}{ligacoes.length >= 300 ? "+, mais recentes" : ""})</p>
        <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar cliente, colaborador, telefone…" className="text-xs border border-slate-200 rounded-lg px-2 py-1 w-56 outline-none focus:border-slate-400" />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[760px]">
          <thead className="bg-slate-50 text-xs text-slate-500">
            <tr>
              <th className="py-2 px-3 text-left font-medium">Quando</th>
              <th className="py-2 px-3 text-left font-medium">Cliente</th>
              <th className="py-2 px-3 text-left font-medium">Quem ligou</th>
              <th className="py-2 px-3 text-left font-medium">Por qual número</th>
              <th className="py-2 px-3 text-left font-medium">Resultado</th>
              <th className="py-2 px-3 text-right font-medium">Duração</th>
              <th className="py-2 px-3 text-left font-medium">Gravação</th>
            </tr>
          </thead>
          <tbody>
            {lista.slice(0, limite).map((l) => (
              <tr key={l.id} className="border-t border-slate-100 align-middle">
                <td className="py-2 px-3 whitespace-nowrap text-slate-600">{quandoBR(l.quando)}{l.direcao === "recebida" ? <span className="ml-1 text-[10px] text-slate-400">recebida</span> : null}</td>
                <td className="py-2 px-3"><span className="block text-slate-800 truncate max-w-[180px]">{l.contato || "—"}</span><span className="block text-[11px] text-slate-400">{foneBR(l.telefone)}</span></td>
                <td className="py-2 px-3 text-slate-600">{l.quem || (l.direcao === "recebida" ? "—" : "Não identificado")}</td>
                <td className="py-2 px-3 text-slate-600 text-xs">{l.numero}</td>
                <td className={`py-2 px-3 text-xs font-medium ${COR_RESULTADO[l.resultado] || "text-slate-500"}`}>{l.resultado}</td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-600">{l.segundos ? tempo(l.segundos) : "—"}</td>
                <td className="py-2 px-3">{l.gravacao ? <audio controls preload="none" src={l.gravacao} className="h-8 w-52" /> : <span className="text-[11px] text-slate-300">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {lista.length > limite && (
        <button type="button" onClick={() => setLimite((n) => n + 100)} className="w-full text-xs text-emerald-600 hover:text-emerald-700 py-2 border-t border-slate-100">Ver mais ({lista.length - limite})</button>
      )}
    </div>
  );
}
