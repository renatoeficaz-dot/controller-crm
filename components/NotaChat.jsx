"use client";

import { useEffect, useState } from "react";

// Bloco de notas da conversa: a equipe escreve um lembrete sobre o cliente e pode
// fixar no topo do chat (fica visível para todos que abrirem a conversa).
export default function NotaChat({ contactId }) {
  const [nota, setNota] = useState(null);
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState("");
  const [fixar, setFixar] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [expandida, setExpandida] = useState(false);

  useEffect(() => {
    let cancel = false;
    setNota(null); setEditando(false); setExpandida(false);
    if (!contactId) return;
    fetch(`/api/contacts/${contactId}/nota-chat`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancel) setNota(d); })
      .catch(() => {});
    return () => { cancel = true; };
  }, [contactId]);

  async function salvar(body) {
    setSalvando(true);
    const r = await fetch(`/api/contacts/${contactId}/nota-chat`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setSalvando(false);
    if (!r?.ok) { alert((await r?.json().catch(() => null))?.error || "Não foi possível salvar a nota."); return false; }
    setNota(await r.json());
    return true;
  }

  function abrirEditor() {
    setTexto(nota?.notaChat || "");
    setFixar(nota?.notaChat ? !!nota.notaChatFixada : true);
    setEditando(true);
  }

  if (!contactId) return null;
  const tem = !!nota?.notaChat;
  const quem = nota?.notaChatPor ? ` · ${nota.notaChatPor}` : "";
  const quando = nota?.notaChatEm ? new Date(nota.notaChatEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }).replace(",", "") : "";

  if (editando) {
    return (
      <div className="mx-3 mt-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5 shrink-0">
        <p className="text-[11px] font-semibold text-amber-800 mb-1">📝 Bloco de notas da conversa</p>
        <textarea
          autoFocus
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          rows={3}
          maxLength={5000}
          placeholder="Ex.: cliente bloqueou o outro número, só falar por este…"
          className="w-full text-sm border border-amber-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-amber-400 resize-y"
        />
        <div className="flex items-center gap-2 mt-1.5 flex-wrap">
          <label className="flex items-center gap-1 text-[11px] text-amber-800 mr-auto cursor-pointer">
            <input type="checkbox" checked={fixar} onChange={(e) => setFixar(e.target.checked)} /> Fixar no topo da conversa
          </label>
          {tem && (
            <button type="button" disabled={salvando} onClick={async () => { if (confirm("Apagar a nota desta conversa?") && await salvar({ texto: "" })) setEditando(false); }} className="text-[11px] text-red-500 hover:text-red-600">Apagar</button>
          )}
          <button type="button" onClick={() => setEditando(false)} className="text-[11px] px-2 py-1 rounded border border-slate-200 bg-white text-slate-600">Cancelar</button>
          <button type="button" disabled={salvando} onClick={async () => { if (await salvar({ texto, fixada: fixar })) setEditando(false); }} className="text-[11px] px-2 py-1 rounded bg-amber-500 text-white font-semibold hover:bg-amber-600 disabled:opacity-50">
            {salvando ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </div>
    );
  }

  if (tem && nota.notaChatFixada) {
    return (
      <div className="mx-3 mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 shrink-0">
        <div className="flex items-start gap-2">
          <span className="text-sm leading-5 shrink-0" title="Nota fixada">📌</span>
          <p onClick={() => setExpandida((v) => !v)} className={`text-sm text-slate-800 whitespace-pre-wrap break-words flex-1 min-w-0 cursor-pointer ${expandida ? "" : "line-clamp-2"}`} title={expandida ? "Recolher" : "Ver a nota inteira"}>
            {nota.notaChat}
          </p>
          <div className="flex flex-col items-end gap-0.5 shrink-0">
            <button type="button" onClick={abrirEditor} className="text-[11px] text-amber-700 hover:text-amber-900">Editar</button>
            <button type="button" disabled={salvando} onClick={() => salvar({ fixada: false })} className="text-[11px] text-slate-400 hover:text-slate-600">Desafixar</button>
          </div>
        </div>
        {quando && <p className="text-[10px] text-amber-700/70 mt-0.5 pl-6">{quando}{quem}</p>}
      </div>
    );
  }

  return (
    <div className="flex justify-end px-3 pt-1.5 shrink-0">
      <button type="button" onClick={abrirEditor} className="text-[11px] text-slate-400 hover:text-amber-600 rounded px-1.5 py-0.5 hover:bg-amber-50" title={tem ? "Ver/editar a nota desta conversa" : "Escrever uma nota sobre esta conversa"}>
        📝 {tem ? "Nota (não fixada)" : "Bloco de notas"}
      </button>
    </div>
  );
}
