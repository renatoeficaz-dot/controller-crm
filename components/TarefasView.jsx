"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import ContactModal from "./ContactModal";
import { useUndoDelete, UndoToast } from "./UndoToast";

function hojeStr() {
  return new Date().toLocaleDateString("en-CA");
}

// Soma/subtrai dias a uma data "YYYY-MM-DD" (local, sem drift de fuso)
function addDaysStr(str, n) {
  const d = new Date(str + "T00:00:00");
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
}

const EMPTY_FORM = { title: "", notes: "", contactId: "", tipoId: "", dueDate: hojeStr(), dueTime: "09:00", responsavel: "" };

// Dia (AAAA-MM-DD) da tarefa em horário de Brasília. O prazo vem em UTC: "30/10 21:00" é 31/10 00:00Z, e cortar a string
// jogava tarefas das 21h em diante na coluna do dia seguinte (não apareciam como Atrasadas/Hoje).
const diaBR = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });

export default function TarefasView() {
  const [tasks, setTasks] = useState([]);
  const [tipos, setTipos] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  // Tipo padrão = Cobrança (sem opção "Sem tipo").
  useEffect(() => {
    if (form.tipoId) return;
    const t = tipos.find((x) => /cobran/i.test(x.name));
    if (t) setForm((p) => (p.tipoId ? p : { ...p, tipoId: t.id }));
  }, [form.tipoId, tipos]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [fStatus, setFStatus] = useState("pendentes"); // pendentes | todas | concluidas
  const [fTipo, setFTipo] = useState([]); // vários tipos ao mesmo tempo
  const [fResponsavel, setFResponsavel] = useState(""); // "" = todos; nome do usuário = só as tarefas dele
  const [fPrazo, setFPrazo] = useState(""); // "" | atrasadas | hoje | avencer
  const [fOrdem, setFOrdem] = useState(""); // "" = por prazo | "pagAsc" | "pagDesc" (horário do último pagamento)
  const [fHoraDe, setFHoraDe] = useState(""); // horário da tarefa: de HH:MM
  const [fHoraAte, setFHoraAte] = useState(""); // ... até HH:MM
  // Filtros salvos (nome + combinação de filtros; um pode ser o padrão, aplicado ao abrir a tela). Ficam neste navegador.
  const CHAVE_FILTROS = "tarefas-filtros-salvos";
  const [salvos, setSalvos] = useState([]);
  const [nomeFiltro, setNomeFiltro] = useState("");
  useEffect(() => {
    try {
      const lista = JSON.parse(localStorage.getItem(CHAVE_FILTROS) || "[]");
      if (!Array.isArray(lista)) return;
      setSalvos(lista);
      const padrao = lista.find((x) => x.padrao);
      if (padrao) aplicarFiltroSalvo(padrao);
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Sem filtro padrão salvo, ao abrir a tela cada usuário já vê só as tarefas dele.
  useEffect(() => {
    let temPadrao = false;
    try { temPadrao = (JSON.parse(localStorage.getItem(CHAVE_FILTROS) || "[]") || []).some((x) => x.padrao); } catch {}
    if (temPadrao) return;
    fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)).then((u) => { if (u?.name) setFResponsavel((atual) => atual || u.name); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function gravarSalvos(lista) {
    setSalvos(lista);
    try { localStorage.setItem(CHAVE_FILTROS, JSON.stringify(lista)); } catch {}
  }
  function aplicarFiltroSalvo(x) {
    const f = x.f || {};
    setFStatus(f.fStatus || "pendentes");
    setFTipo(f.fTipo || []);
    setFResponsavel(f.fResponsavel || "");
    setFEtapas(f.fEtapas || []);
    setFPrazo(f.fPrazo || "");
    setFHoraDe(f.fHoraDe || "");
    setFHoraAte(f.fHoraAte || "");
    setFOrdem(f.fOrdem || "");
  }
  function salvarFiltroAtual() {
    const nome = nomeFiltro.trim();
    if (!nome) return;
    const f = { fStatus, fTipo, fResponsavel, fEtapas, fPrazo, fHoraDe, fHoraAte, fOrdem };
    gravarSalvos([...salvos.filter((x) => x.nome !== nome), { nome, f, padrao: salvos.find((x) => x.nome === nome)?.padrao || false }]);
    setNomeFiltro("");
  }
  // Ação em massa: "Selecionar" liga a seleção nos cards; a barra de baixo aplica a mudança em todas as marcadas.
  const [selecionando, setSelecionando] = useState(false);
  const [sel, setSel] = useState([]); // ids marcados
  const [massa, setMassa] = useState({ responsavel: "", tipoId: "", dia: "", hora: "" });
  const [aplicandoMassa, setAplicandoMassa] = useState(false);
  const [fEtapas, setFEtapas] = useState([]); // ids das etapas do funil do lead (vazio = todas)
  const [stagesList, setStagesList] = useState([]);
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [openContactId, setOpenContactId] = useState(null);
  const [draggingId, setDraggingId] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const [detailTask, setDetailTask] = useState(null); // tarefa aberta no modal de detalhes
  const [novaAberta, setNovaAberta] = useState(false); // modal de "Nova tarefa"
  const [visao, setVisao] = useState("pipeline"); // "pipeline" | "calendario" (item 114)
  const [mesCal, setMesCal] = useState(hojeStr().slice(0, 7)); // "YYYY-MM"
  const [diaSelecionado, setDiaSelecionado] = useState(null);
  const [draggingCalId, setDraggingCalId] = useState(null);
  const [overDia, setOverDia] = useState(null);
  const { pendente: exclusaoPendente, agendar: agendarExclusao, desfazer: desfazerExclusao } = useUndoDelete();

  const load = useCallback(async () => {
    const done = fStatus === "pendentes" ? "false" : fStatus === "concluidas" ? "true" : "";
    const q = new URLSearchParams();
    if (done) q.set("done", done);
    if (fTipo.length) q.set("tipoId", fTipo.join(","));
    if (fResponsavel) q.set("responsavel", fResponsavel);
    const data = await fetch(`/api/tasks?${q}`).then((r) => r.json()).catch(() => []);
    let lista = Array.isArray(data) ? data : [];
    if (fEtapas.length) lista = lista.filter((t) => fEtapas.includes(t.contact?.stage?.id));
    if (fHoraDe || fHoraAte) {
      lista = lista.filter((t) => {
        const hm = new Date(t.dueDate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Sao_Paulo" });
        return (!fHoraDe || hm >= fHoraDe) && (!fHoraAte || hm <= fHoraAte);
      });
    }
    if (fPrazo) {
      const h = hojeStr();
      lista = lista.filter((t) => {
        const d = diaBR(t.dueDate);
        if (fPrazo === "atrasadas") return !t.done && d < h;
        if (fPrazo === "hoje") return d === h;
        return d > h; // a vencer
      });
    }
    if (fOrdem) {
      // Horário do último pagamento do lead (só a hora do dia importa pra conferir em sequência); sem pagamento vai pro fim.
      const chave = (t) => {
        const v = t.contact?.ultimoPagamentoEm;
        return v ? new Date(v).getTime() : null;
      };
      lista = [...lista].sort((a, b) => {
        const x = chave(a), y = chave(b);
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return fOrdem === "pagAsc" ? x - y : y - x;
      });
    }
    setTasks(lista);
  }, [fStatus, fTipo, fResponsavel, fEtapas, fPrazo, fHoraDe, fHoraAte, fOrdem]);

  const [users, setUsers] = useState([]);
  const [modoFoco, setModoFoco] = useState(false);
  const [indiceFoco, setIndiceFoco] = useState(0);
  const [focoTaskId, setFocoTaskId] = useState(null); // tarefa do lead aberto a partir do modo foco

  const loadMeta = useCallback(async () => {
    const [tp, stages, us] = await Promise.all([
      fetch("/api/task-types").then((r) => r.json()).catch(() => []),
      fetch("/api/stages").then((r) => r.json()).catch(() => []),
      fetch("/api/users").then((r) => r.json()).catch(() => []),
    ]);
    setTipos(Array.isArray(tp) ? tp : []);
    setStagesList((Array.isArray(stages) ? stages : []).map((s) => ({ id: s.id, name: s.name, color: s.color })));
    const allContacts = (Array.isArray(stages) ? stages : []).flatMap((s) => s.contacts || []);
    setContacts(allContacts.map((c) => ({ id: c.id, name: c.name })));
    setUsers(Array.isArray(us) ? us : []);
  }, []);

  useEffect(() => { loadMeta(); }, [loadMeta]);
  useEffect(() => { load(); }, [load]);

  async function create(e) {
    e.preventDefault();
    setError("");
    if (!form.title.trim() || !form.contactId) {
      setError("Preencha o título e escolha o lead.");
      return;
    }
    setSaving(true);
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, dueDate: `${form.dueDate}T${form.dueTime || "09:00"}:00` }),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Erro ao salvar tarefa.");
      return;
    }
    setForm(EMPTY_FORM);
    setNovaAberta(false);
    load();
  }

  // Abre o modal de detalhes com uma cópia editável da tarefa clicada.
  function openDetail(t) {
    const d = new Date(t.dueDate);
    setDetailTask({
      id: t.id,
      title: t.title || "",
      notes: t.notes || "",
      contactId: t.contactId || "",
      contactName: t.contact?.name || "",
      tipoId: t.tipoId || "",
      // timeZone fixo: sem isso, editar uma tarefa perto da meia-noite num
      // aparelho com fuso diferente do Brasil mostrava (e ao salvar, gravava)
      // o dia ERRADO — o mesmo defeito que fazia o horário aparecer trocado.
      dueDate: d.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
      dueTime: d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }),
      done: t.done,
      responsavel: t.responsavel || "",
    });
  }

  async function saveDetailTask() {
    if (!detailTask) return;
    setSaving(true);
    const res = await fetch(`/api/tasks/${detailTask.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: detailTask.title,
        notes: detailTask.notes,
        tipoId: detailTask.tipoId,
        dueDate: `${detailTask.dueDate}T${detailTask.dueTime || "09:00"}:00`,
        done: detailTask.done,
        responsavel: detailTask.responsavel,
      }),
    });
    setSaving(false);
    if (!res.ok) return;
    setDetailTask(null);
    load();
  }

  const alternarSel = (id) => setSel((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  const sairSelecao = () => { setSelecionando(false); setSel([]); };

  // Aplica `corpo(tarefa)` (campos do PATCH) em cada tarefa marcada, uma por vez (o banco é SQLite).
  async function aplicarMassa(corpo, texto) {
    const alvo = tasks.filter((t) => sel.includes(t.id));
    if (!alvo.length) return;
    if (texto && !confirm(`${texto} (${alvo.length} tarefa${alvo.length > 1 ? "s" : ""})?`)) return;
    setAplicandoMassa(true);
    let falhas = 0;
    for (const t of alvo) {
      const r = await fetch(`/api/tasks/${t.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo(t)) }).catch(() => null);
      if (!r || !r.ok) falhas++;
    }
    setAplicandoMassa(false);
    if (falhas) alert(`${falhas} tarefa(s) não puderam ser alteradas.`);
    await load();
  }
  const diaBRDe = (t) => new Date(t.dueDate).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const horaBRDe = (t) => new Date(t.dueDate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Sao_Paulo" });
  async function excluirMassa() {
    const alvo = tasks.filter((t) => sel.includes(t.id));
    if (!alvo.length || !confirm(`Excluir ${alvo.length} tarefa${alvo.length > 1 ? "s" : ""}? Não dá para desfazer.`)) return;
    setAplicandoMassa(true);
    for (const t of alvo) await fetch(`/api/tasks/${t.id}`, { method: "DELETE" }).catch(() => null);
    setAplicandoMassa(false);
    setSel([]);
    await load();
  }

  async function toggleDone(t) {
    setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)));
    await fetch(`/api/tasks/${t.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done: !t.done }),
    });
    load();
  }

  function remove(id) {
    const t = tasks.find((x) => x.id === id);
    if (!t) return;
    setTasks((prev) => prev.filter((x) => x.id !== id));
    if (detailTask?.id === id) setDetailTask(null);
    agendarExclusao(`Tarefa "${t.title}"`, async () => {
      await fetch(`/api/tasks/${id}`, { method: "DELETE" });
    });
  }

  function desfazerRemove() {
    desfazerExclusao();
    load(); // a exclusão nunca chegou a rodar no servidor — só recarrega a lista
  }

  const hoje = hojeStr();
  const amanha = addDaysStr(hoje, 1);
  const depois = addDaysStr(hoje, 2);

  // Pipeline: cada tarefa cai numa coluna conforme a data de vencimento.
  const COLUNAS = useMemo(
    () => [
      { key: "atrasadas", label: "Atrasadas", color: "#ef4444", targetDate: addDaysStr(hoje, -1) },
      { key: "hoje", label: "Hoje", color: "#f59e0b", targetDate: hoje },
      { key: "amanha", label: "Amanhã", color: "#0284c7", targetDate: amanha },
      { key: "depois", label: "Depois de amanhã", color: "#7c3aed", targetDate: depois },
      { key: "futuras", label: "Futuras", color: "#64748b", targetDate: addDaysStr(depois, 1) },
    ],
    [hoje, amanha, depois]
  );

  function bucketOf(t) {
    const d = diaBR(t.dueDate);
    if (d < hoje) return "atrasadas";
    if (d === hoje) return "hoje";
    if (d === amanha) return "amanha";
    if (d === depois) return "depois";
    return "futuras";
  }

  const grouped = useMemo(() => {
    const g = { atrasadas: [], hoje: [], amanha: [], depois: [], futuras: [] };
    for (const t of tasks) g[bucketOf(t)].push(t);
    return g;
  }, [tasks, hoje, amanha, depois]);

  // Arrastar um card pra outra coluna reagenda a tarefa pra data daquela
  // coluna, preservando o horário original.
  async function moveTask(taskId, colKey) {
    const t = tasks.find((x) => x.id === taskId);
    const col = COLUNAS.find((c) => c.key === colKey);
    if (!t || !col || bucketOf(t) === colKey) return;
    const horario = new Date(t.dueDate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
    const novaData = `${col.targetDate}T${horario}:00`;
    setTasks((prev) => prev.map((x) => (x.id === taskId ? { ...x, dueDate: novaData } : x)));
    await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dueDate: novaData }),
    });
    load();
  }

  // Arrasta uma tarefa direto pra um DIA do calendário (item 115) — mesma
  // ideia do moveTask acima, mas mira uma data exata em vez de um "bucket".
  async function moveTaskToDay(taskId, diaStr) {
    const t = tasks.find((x) => x.id === taskId);
    if (!t) return;
    const horario = new Date(t.dueDate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
    const novaData = `${diaStr}T${horario}:00`;
    setTasks((prev) => prev.map((x) => (x.id === taskId ? { ...x, dueDate: novaData } : x)));
    await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dueDate: novaData }),
    });
    load();
  }

  // Dias do mês em grade, alinhados na coluna certa da semana.
  const diasDoMesCal = useMemo(() => {
    const [ano, mes] = mesCal.split("-").map(Number);
    const ultimo = new Date(ano, mes, 0).getDate();
    return Array.from({ length: ultimo }, (_, i) => `${mesCal}-${String(i + 1).padStart(2, "0")}`);
  }, [mesCal]);
  const primeiroDiaSemana = new Date(mesCal + "-01T00:00:00").getDay();
  const tasksPorDia = useMemo(() => {
    const m = new Map();
    for (const t of tasks) {
      const d = diaBR(t.dueDate);
      if (!m.has(d)) m.set(d, []);
      m.get(d).push(t);
    }
    return m;
  }, [tasks]);

  const filaFoco = useMemo(
    () => tasks.filter((t) => !t.done).sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate)),
    [tasks]
  );

  // Abriu o lead pelo modo foco e finalizou/adiou a tarefa lá dentro: passa sozinho para o card da próxima tarefa.
  // Passa para a próxima quando a tarefa aberta foi finalizada OU teve o horário mudado (adiar 1h, 1 dia, Segunda...).
  // Antes só passava se a nova data fosse outro dia: adiar algumas horas deixava a mesma ficha aberta e parecia que não adiou.
  const focoDueRef = useRef({ id: null, due: null });
  useEffect(() => {
    if (!modoFoco || !focoTaskId || !openContactId) return;
    const t = filaFoco.find((x) => x.id === focoTaskId);
    if (focoDueRef.current.id !== focoTaskId) {
      focoDueRef.current = { id: focoTaskId, due: t ? new Date(t.dueDate).getTime() : null };
      if (t) return;
    }
    if (t && new Date(t.dueDate).getTime() === focoDueRef.current.due) return; // nada mudou nesta tarefa
    let idx = Math.min(indiceFoco, filaFoco.length - 1);
    let prox = filaFoco[idx];
    if (prox && prox.id === focoTaskId) { idx = Math.min(idx + 1, filaFoco.length - 1); prox = filaFoco[idx]; }
    if (prox && prox.id !== focoTaskId && prox.contact?.id) {
      if (idx !== indiceFoco) setIndiceFoco(idx);
      setFocoTaskId(prox.id); setOpenContactId(prox.contact.id);
    } else { setFocoTaskId(null); setOpenContactId(null); }
  }, [filaFoco, focoTaskId, modoFoco, openContactId, indiceFoco]);

  const filtrosAtivos = (fStatus !== "pendentes" ? 1 : 0) + (fTipo.length ? 1 : 0) + (fResponsavel ? 1 : 0) + (fEtapas.length ? 1 : 0) + (fPrazo ? 1 : 0) + (fHoraDe || fHoraAte ? 1 : 0) + (fOrdem ? 1 : 0);

  // Modo foco: uma tarefa pendente por vez (as mais antigas primeiro), com ações grandes — mesmo jeito do modo foco das cobranças.
  if (modoFoco) {
    const fila = filaFoco;
    const t = fila[Math.min(indiceFoco, fila.length - 1)];
    if (!t) {
      return (
        <div className="flex-1 flex flex-col items-center justify-center p-6 gap-3">
          <p className="text-sm text-slate-400">Nenhuma tarefa pendente. 🎉</p>
          <button onClick={() => setModoFoco(false)} className="text-sm text-emerald-600">Voltar para a lista</button>
        </div>
      );
    }
    const tel = String(t.contact?.phone || "").replace(/\D/g, "");
    const dia = diaBR(t.dueDate);
    const atr = dia < hoje;
    const adiar = async (dias) => {
      const horario = new Date(t.dueDate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
      const novaData = `${addDaysStr(atr ? hoje : dia, dias)}T${horario}:00`;
      setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, dueDate: novaData } : x)));
      await fetch(`/api/tasks/${t.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dueDate: novaData }) });
      load();
    };
    return (
      <div className="flex-1 overflow-y-auto thin-scroll p-4 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <button onClick={() => setModoFoco(false)} className="text-sm text-slate-500">← Lista</button>
          <span className="text-xs text-slate-400">{Math.min(indiceFoco + 1, fila.length)} de {fila.length}</span>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-5 text-center">
          {t.tipo && (
            <span className="inline-block text-[11px] font-medium rounded-full px-2 py-0.5 text-white mb-2" style={{ backgroundColor: t.tipo.color }}>
              {t.tipo.emoji ? `${t.tipo.emoji} ` : ""}{t.tipo.name}
            </span>
          )}
          <p className="text-xl font-semibold text-slate-800">{t.title}</p>
          <p className="text-sm text-slate-500 mt-1">{t.contact?.name || "Sem lead"}{t.contact?.phone ? ` · ${t.contact.phone}` : ""}</p>
          <p className={`text-sm font-semibold mt-3 ${atr ? "text-red-600" : dia === hoje ? "text-amber-600" : "text-slate-500"}`}>
            {atr ? "Atrasada · " : dia === hoje ? "Hoje · " : ""}{new Date(t.dueDate).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })} {new Date(t.dueDate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}
          </p>
          {(t.responsavel || t.contact?.responsavel) && <p className="text-xs text-slate-400 mt-1">Responsável: {t.responsavel || t.contact?.responsavel}</p>}
          {t.notes && <p className="text-sm text-slate-600 mt-3 whitespace-pre-wrap text-left bg-slate-50 rounded-lg p-3">{t.notes}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {t.contact && <button onClick={() => { setFocoTaskId(t.id); setOpenContactId(t.contact.id); }} className="col-span-2 bg-sky-500 text-white rounded-xl py-4 font-medium hover:bg-sky-600 transition-colors">Abrir ficha</button>}
          <button onClick={() => toggleDone(t)} className="col-span-2 bg-emerald-500 text-white rounded-xl py-4 font-medium hover:bg-emerald-600 transition-colors">Concluir tarefa</button>
          {tel ? (
            <a href={`https://wa.me/${tel}`} target="_blank" rel="noreferrer" className="border border-slate-200 text-slate-600 rounded-xl py-4 text-center font-medium hover:bg-slate-50 transition-colors">WhatsApp</a>
          ) : <span className="border border-slate-100 text-slate-300 rounded-xl py-4 text-center font-medium">WhatsApp</span>}
          {tel ? (
            <a href={`tel:${tel}`} className="border border-slate-200 text-slate-600 rounded-xl py-4 text-center font-medium hover:bg-slate-50 transition-colors">Ligar</a>
          ) : <span className="border border-slate-100 text-slate-300 rounded-xl py-4 text-center font-medium">Ligar</span>}
          <button onClick={() => adiar(1)} className="border border-slate-200 text-slate-600 rounded-xl py-4 font-medium hover:bg-slate-50 transition-colors">Adiar 1 dia</button>
          <button onClick={() => adiar(2)} className="border border-slate-200 text-slate-600 rounded-xl py-4 font-medium hover:bg-slate-50 transition-colors">Adiar 2 dias</button>
        </div>
        <div className="flex items-center justify-between gap-3">
          <button onClick={() => setIndiceFoco((i) => Math.max(0, i - 1))} disabled={indiceFoco === 0} className="text-sm text-slate-500 disabled:opacity-40">← Anterior</button>
          <span className="flex gap-4">
            <button onClick={() => openDetail(t)} className="text-sm text-sky-600">Editar</button>
          </span>
          <button onClick={() => setIndiceFoco((i) => Math.min(i + 1, Math.max(0, fila.length - 1)))} className="text-sm text-slate-600 font-medium">Pular →</button>
        </div>
        {openContactId && (
          <>
            <ContactModal contactId={openContactId} onClose={() => { setOpenContactId(null); setFocoTaskId(null); }} onChanged={load} />
            {focoTaskId && (
              <button
                onClick={() => {
                  const prox = fila[Math.min(indiceFoco + 1, fila.length - 1)];
                  if (!prox || prox.id === t.id) { setOpenContactId(null); setFocoTaskId(null); return; }
                  setIndiceFoco((i) => Math.min(i + 1, fila.length - 1));
                  if (prox.contact?.id) { setFocoTaskId(prox.id); setOpenContactId(prox.contact.id); } else { setOpenContactId(null); setFocoTaskId(null); }
                }}
                className="fixed top-1 left-1/2 -translate-x-1/2 z-[95] bg-slate-800 text-white text-sm font-medium rounded-full px-5 py-2 shadow-lg hover:bg-slate-700"
              >
                Próxima tarefa → ({Math.min(indiceFoco + 1, fila.length)}/{fila.length})
              </button>
            )}
          </>
        )}
        {detailTask && (
          <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setDetailTask(null)}>
            <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
              <input value={detailTask.title} onChange={(e) => setDetailTask((d) => ({ ...d, title: e.target.value }))} className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm" />
              <div className="flex gap-2">
                <input type="date" value={detailTask.dueDate} onChange={(e) => setDetailTask((d) => ({ ...d, dueDate: e.target.value }))} className="flex-1 border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
                <input type="time" value={detailTask.dueTime} onChange={(e) => setDetailTask((d) => ({ ...d, dueTime: e.target.value }))} className="border border-slate-200 rounded-lg px-2 py-1.5 text-sm" />
              </div>
              <textarea value={detailTask.notes} onChange={(e) => setDetailTask((d) => ({ ...d, notes: e.target.value }))} rows={3} className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm" />
              <div className="flex gap-2 justify-end">
                <button onClick={() => setDetailTask(null)} className="text-sm text-slate-500 px-3">Cancelar</button>
                <button disabled={saving} onClick={saveDetailTask} className="text-sm bg-emerald-500 text-white rounded-lg px-4 py-1.5 disabled:opacity-50">Salvar</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto thin-scroll p-3 md:p-6 space-y-4 md:space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">Tarefas</h1>
          <p className="text-sm text-slate-500 mt-0.5">Tarefas manuais dos leads (além das cobranças automáticas de parcela).</p>
        </div>
        <button
          onClick={() => { setError(""); setNovaAberta(true); }}
          className="shrink-0 flex items-center gap-1.5 bg-emerald-500 text-white text-sm font-medium rounded-lg px-3.5 py-2 hover:bg-emerald-600 transition-colors"
        >
          + Incluir tarefa
        </button>
      </div>

      {novaAberta && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setNovaAberta(false)}>
          <form
            onSubmit={create}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[85vh] overflow-y-auto thin-scroll p-5 grid sm:grid-cols-2 gap-3"
          >
            <div className="flex items-center justify-between sm:col-span-2">
              <h2 className="font-semibold text-slate-800">Nova tarefa</h2>
              <button type="button" onClick={() => setNovaAberta(false)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>
            <label className="block sm:col-span-2">
              <span className="text-xs text-slate-400">Título</span>
              <input
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Ex.: Ligar pra confirmar endereço"
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Lead</span>
              <select
                value={form.contactId}
                onChange={(e) => setForm((f) => ({ ...f, contactId: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400"
              >
                <option value="">— Escolher lead —</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Tipo</span>
              <select
                value={form.tipoId}
                onChange={(e) => setForm((f) => ({ ...f, tipoId: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400"
              >
                {tipos.map((t) => (
                  <option key={t.id} value={t.id}>{t.emoji ? `${t.emoji} ` : ""}{t.name}</option>
                ))}
              </select>
            </label>
            <div className="flex gap-2">
              <label className="block flex-1">
                <span className="text-xs text-slate-400">Data</span>
                <input
                  type="date"
                  value={form.dueDate}
                  onChange={(e) => setForm((f) => ({ ...f, dueDate: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
                />
              </label>
              <label className="block w-28">
                <span className="text-xs text-slate-400">Horário</span>
                <input
                  type="time"
                  value={form.dueTime}
                  onChange={(e) => setForm((f) => ({ ...f, dueTime: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
                />
              </label>
            </div>
            <label className="block">
              <span className="text-xs text-slate-400">Responsável</span>
              <select
                value={form.responsavel}
                onChange={(e) => setForm((f) => ({ ...f, responsavel: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400"
              >
                <option value="">— Segue o responsável do lead —</option>
                {users.map((u) => (<option key={u.id} value={u.name}>{u.name}</option>))}
              </select>
            </label>
            <label className="block sm:col-span-2">
              <span className="text-xs text-slate-400">Observações (opcional)</span>
              <input
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Detalhes da tarefa…"
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
              />
            </label>
            {error && <p className="text-xs text-red-500 sm:col-span-2">{error}</p>}
            <div className="sm:col-span-2 flex gap-2">
              <button
                disabled={saving}
                className="flex-1 bg-emerald-500 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
              >
                {saving ? "Salvando…" : "Criar tarefa"}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => setFiltrosAbertos(true)}
          className={`flex items-center gap-1 text-xs rounded-full px-3.5 py-1.5 border transition-colors ${
            filtrosAtivos > 0 ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
          }`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-3.5 h-3.5">
            <path d="M4 6h16M7 12h10M10 18h4" strokeLinecap="round" />
          </svg>
          Filtros
          {filtrosAtivos > 0 && (
            <span className="bg-white/20 rounded-full w-4 h-4 flex items-center justify-center text-[10px] leading-none">{filtrosAtivos}</span>
          )}
        </button>
        <span className="text-xs text-slate-400">
          {fStatus === "pendentes" ? "Pendentes" : fStatus === "concluidas" ? "Finalizadas" : "Todas"}
        </span>
        <button
          onClick={() => (selecionando ? sairSelecao() : setSelecionando(true))}
          className={`ml-auto text-xs rounded-full px-3.5 py-1.5 border transition-colors shrink-0 ${selecionando ? "bg-emerald-500 text-white border-emerald-500" : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"}`}
        >
          {selecionando ? "Cancelar seleção" : "Selecionar"}
        </button>
        <button
          onClick={() => { setIndiceFoco(0); setModoFoco(true); }}
          className="text-xs rounded-full px-3.5 py-1.5 bg-slate-800 text-white hover:bg-slate-700 transition-colors shrink-0"
        >
          Modo foco
        </button>
        <div className="flex gap-1 bg-slate-100 rounded-lg p-0.5">
          {[{ k: "pipeline", l: "Pipeline" }, { k: "calendario", l: "Calendário" }].map((o) => (
            <button
              key={o.k}
              onClick={() => setVisao(o.k)}
              className={`text-xs px-3 py-1.5 rounded-md transition-colors ${visao === o.k ? "bg-white shadow-sm font-medium text-slate-700" : "text-slate-500"}`}
            >
              {o.l}
            </button>
          ))}
        </div>
      </div>

      {filtrosAbertos && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setFiltrosAbertos(false)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm max-h-[85vh] overflow-y-auto thin-scroll" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl">
              <h3 className="font-semibold text-slate-800">Filtros</h3>
              <div className="flex items-center gap-3">
                {filtrosAtivos > 0 && (
                  <button onClick={() => { setFStatus("pendentes"); setFTipo([]); setFResponsavel(""); setFEtapas([]); setFPrazo(""); setFHoraDe(""); setFHoraAte(""); setFOrdem(""); }} className="text-xs text-red-400 hover:text-red-600">Limpar tudo</button>
                )}
                <button onClick={() => setFiltrosAbertos(false)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
              </div>
            </div>
            <div className="px-5 pt-3 pb-3 border-b border-slate-100 space-y-2">
              <span className="text-xs text-slate-400">Filtros salvos</span>
              {salvos.length === 0 && <p className="text-[11px] text-slate-400">Nenhum ainda. Monte os filtros abaixo, dê um nome e salve.</p>}
              <div className="flex flex-wrap gap-1.5">
                {salvos.map((x) => (
                  <span key={x.nome} className="inline-flex items-center rounded-full border border-slate-200 bg-white text-xs text-slate-700 overflow-hidden">
                    <button type="button" title="Aplicar" onClick={() => aplicarFiltroSalvo(x)} className="pl-3 pr-1.5 py-1.5 hover:bg-slate-50">{x.nome}</button>
                    <button
                      type="button"
                      title={x.padrao ? "Padrão (abre com este filtro). Clique para tirar" : "Usar como padrão ao abrir a tela"}
                      onClick={() => gravarSalvos(salvos.map((y) => ({ ...y, padrao: y.nome === x.nome ? !y.padrao : false })))}
                      className={`px-1 py-1.5 ${x.padrao ? "text-amber-500" : "text-slate-300 hover:text-amber-500"}`}
                    >
                      ★
                    </button>
                    <button type="button" title="Excluir" onClick={() => gravarSalvos(salvos.filter((y) => y.nome !== x.nome))} className="pl-0.5 pr-2.5 py-1.5 text-slate-300 hover:text-red-500">×</button>
                  </span>
                ))}
              </div>
              <div className="flex gap-1.5">
                <input
                  value={nomeFiltro}
                  onChange={(e) => setNomeFiltro(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") salvarFiltroAtual(); }}
                  placeholder="Nome para salvar os filtros atuais"
                  className="min-w-0 flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 outline-none focus:border-emerald-400"
                />
                <button type="button" disabled={!nomeFiltro.trim()} onClick={salvarFiltroAtual} className="text-xs rounded-lg bg-emerald-600 text-white px-3 py-1.5 disabled:opacity-40">Salvar</button>
              </div>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <span className="text-xs text-slate-400">Situação</span>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {[["pendentes", "Pendentes"], ["concluidas", "Finalizadas"], ["todas", "Todas"]].map(([k, l]) => (
                    <button key={k} onClick={() => setFStatus(k)} className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${fStatus === k ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"}`}>{l}</button>
                  ))}
                </div>
              </div>
              <div>
                <span className="text-xs text-slate-400">Prazo</span>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {[["", "Todos"], ["atrasadas", "Atrasadas"], ["hoje", "De hoje"], ["avencer", "A vencer"]].map(([k, l]) => (
                    <button key={k || "todos"} onClick={() => setFPrazo(k)} className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${fPrazo === k ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"}`}>{l}</button>
                  ))}
                </div>
              </div>
              <div className="block">
                <span className="text-xs text-slate-400">Ordenar por</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {[["", "Prazo da tarefa"], ["pagAsc", "Último pagamento: mais antigo primeiro"], ["pagDesc", "Último pagamento: mais recente primeiro"]].map(([v, txt]) => (
                    <button key={v || "prazo"} type="button" onClick={() => setFOrdem(v)} className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${fOrdem === v ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"}`}>{txt}</button>
                  ))}
                </div>
              </div>
              <div className="block">
                <span className="text-xs text-slate-400">Horário da tarefa</span>
                <div className="mt-1.5 flex items-center gap-2 text-sm text-slate-500">
                  <span>de</span>
                  <input type="time" value={fHoraDe} onChange={(e) => setFHoraDe(e.target.value)} className="min-w-0 flex-1 border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400" />
                  <span>até</span>
                  <input type="time" value={fHoraAte} onChange={(e) => setFHoraAte(e.target.value)} className="min-w-0 flex-1 border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400" />
                </div>
              </div>
              <label className="block">
                <span className="text-xs text-slate-400">Tipo de tarefa</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  <button type="button" onClick={() => setFTipo([])} className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${fTipo.length === 0 ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"}`}>Todos os tipos</button>
                  {tipos.map((t) => {
                    const on = fTipo.includes(t.id);
                    return (
                      <button key={t.id} type="button" onClick={() => setFTipo((a) => (a.includes(t.id) ? a.filter((x) => x !== t.id) : [...a, t.id]))} className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${on ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"}`}>
                        {t.emoji ? `${t.emoji} ` : ""}{t.name}
                      </button>
                    );
                  })}
                </div>
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">Responsável</span>
                <select value={fResponsavel} onChange={(e) => setFResponsavel(e.target.value)} className="mt-1.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400">
                  <option value="">Todos os responsáveis</option>
                  {users.map((u) => (<option key={u.id} value={u.name}>{u.name}</option>))}
                </select>
              </label>
              <div>
                <span className="text-xs text-slate-400">Etapa do funil do lead</span>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {stagesList.map((st) => {
                    const on = fEtapas.includes(st.id);
                    return (
                      <button
                        key={st.id}
                        onClick={() => setFEtapas((l) => (on ? l.filter((i) => i !== st.id) : [...l, st.id]))}
                        className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${on ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"}`}
                      >
                        {st.name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <button onClick={() => setFiltrosAbertos(false)} className="w-full text-sm bg-emerald-500 text-white rounded-lg py-2 hover:bg-emerald-600">Ver tarefas</button>
            </div>
          </div>
        </div>
      )}

      {visao === "calendario" && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex items-center justify-between mb-3">
            <button
              onClick={() => { const [a, m] = mesCal.split("-").map(Number); const d = new Date(a, m - 2, 1); setMesCal(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); }}
              className="text-slate-400 hover:text-slate-600 px-2"
            >‹</button>
            <span className="text-sm font-semibold text-slate-700">
              {new Date(mesCal + "-01T00:00:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" })}
            </span>
            <button
              onClick={() => { const [a, m] = mesCal.split("-").map(Number); const d = new Date(a, m, 1); setMesCal(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`); }}
              className="text-slate-400 hover:text-slate-600 px-2"
            >›</button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-[10px] text-slate-400 text-center pb-1">
            {["D", "S", "T", "Q", "Q", "S", "S"].map((d, i) => <span key={i}>{d}</span>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: primeiroDiaSemana }).map((_, i) => <div key={"v" + i} />)}
            {diasDoMesCal.map((dia) => {
              const doDia = tasksPorDia.get(dia) || [];
              const ehHoje = dia === hojeStr();
              return (
                <div
                  key={dia}
                  onDragOver={(e) => { e.preventDefault(); setOverDia(dia); }}
                  onDragLeave={() => setOverDia((d) => (d === dia ? null : d))}
                  onDrop={(e) => { e.preventDefault(); if (draggingCalId) moveTaskToDay(draggingCalId, dia); setDraggingCalId(null); setOverDia(null); }}
                  onClick={() => setDiaSelecionado(dia)}
                  className={`min-h-[64px] rounded-lg border p-1 text-left cursor-pointer transition-colors ${
                    overDia === dia ? "border-emerald-400 bg-emerald-50" : ehHoje ? "border-emerald-300 bg-emerald-50/40" : "border-slate-100 hover:bg-slate-50"
                  }`}
                >
                  <span className={`text-[10px] ${ehHoje ? "font-bold text-emerald-700" : "text-slate-400"}`}>{Number(dia.slice(-2))}</span>
                  <div className="space-y-0.5 mt-0.5">
                    {doDia.slice(0, 2).map((t) => (
                      <div
                        key={t.id}
                        draggable
                        onDragStart={(e) => { e.stopPropagation(); setDraggingCalId(t.id); }}
                        onClick={(e) => { e.stopPropagation(); openDetail(t); }}
                        title={t.title}
                        className={`text-[9px] truncate rounded px-1 py-0.5 cursor-grab ${t.done ? "bg-slate-100 text-slate-400 line-through" : "bg-emerald-100 text-emerald-700"}`}
                      >
                        {t.title}
                      </div>
                    ))}
                    {doDia.length > 2 && <p className="text-[9px] text-slate-400">+{doDia.length - 2}</p>}
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-400 mt-3">Arraste uma tarefa pra outro dia pra reagendar.</p>
        </div>
      )}

      {/* Pipeline por data de vencimento — arraste um card pra reagendar. */}
      {visao === "pipeline" && (
      <div className="flex gap-3 overflow-x-auto thin-scroll pb-2">
        {COLUNAS.map((col) => {
          const lista = grouped[col.key] || [];
          const isOver = overCol === col.key;
          return (
            <div
              key={col.key}
              onDragOver={(e) => {
                e.preventDefault();
                setOverCol(col.key);
              }}
              onDragLeave={() => setOverCol((c) => (c === col.key ? null : c))}
              onDrop={() => {
                if (draggingId) moveTask(draggingId, col.key);
                setOverCol(null);
              }}
              className={`w-64 md:w-72 shrink-0 rounded-xl bg-slate-100/70 border transition-colors ${
                isOver ? "border-emerald-400 bg-emerald-50" : "border-slate-200"
              }`}
            >
              <div className="flex items-center gap-2 px-3 py-2.5 border-b border-slate-200">
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: col.color }} />
                <span className="font-medium text-sm text-slate-700">{col.label}</span>
                <span className="text-xs text-slate-400 bg-slate-200 rounded-full px-1.5">{lista.length}</span>
                {selecionando && lista.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const ids = lista.map((x) => x.id);
                      const todas = ids.every((i) => sel.includes(i));
                      setSel((a) => (todas ? a.filter((i) => !ids.includes(i)) : [...new Set([...a, ...ids])]));
                    }}
                    className="ml-auto text-[11px] text-emerald-600 hover:text-emerald-700"
                  >
                    {lista.every((x) => sel.includes(x.id)) ? "Desmarcar" : "Marcar todas"}
                  </button>
                )}
              </div>

              <div className="p-2 flex flex-col gap-2 min-h-[60px] max-h-[calc(100vh-320px)] overflow-y-auto thin-scroll">
                {lista.map((t) => {
                  const atrasada = !t.done && diaBR(t.dueDate) < hoje;
                  const venceHoje = !t.done && diaBR(t.dueDate) === hoje;
                  const corCard = atrasada
                    ? "border-red-300 bg-red-50 hover:bg-red-100/70"
                    : venceHoje
                    ? "border-amber-300 bg-amber-50 hover:bg-amber-100/70"
                    : "border-slate-200 bg-white hover:bg-slate-50";
                  return (
                    <div
                      key={t.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/plain", t.id);
                        e.dataTransfer.effectAllowed = "move";
                        setDraggingId(t.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setOverCol(null);
                      }}
                      onClick={() => (selecionando ? alternarSel(t.id) : openDetail(t))}
                      className={`group rounded-lg border p-2.5 cursor-pointer active:cursor-grabbing hover:shadow-sm transition-all ${corCard} ${selecionando && sel.includes(t.id) ? "ring-2 ring-emerald-500" : ""}`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          checked={selecionando ? sel.includes(t.id) : t.done}
                          onChange={(e) => { e.stopPropagation(); if (selecionando) alternarSel(t.id); else toggleDone(t); }}
                          onClick={(e) => e.stopPropagation()}
                          className="mt-0.5 accent-emerald-500 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className={`text-sm font-medium ${t.done ? "text-slate-400 line-through" : "text-slate-700"}`}>{t.title}</p>
                          <div className="flex items-center gap-1.5 flex-wrap mt-1">
                            {t.tipo && (
                              <span className="text-[10px] font-medium rounded-full px-1.5 py-0.5 text-white shrink-0" style={{ backgroundColor: t.tipo.color }}>
                                {t.tipo.emoji ? `${t.tipo.emoji} ` : ""}{t.tipo.name}
                              </span>
                            )}
                            {atrasada && (
                              <span className="text-[10px] font-medium rounded-full px-1.5 py-0.5 bg-red-600 text-white shrink-0">Atrasada</span>
                            )}
                            {venceHoje && (
                              <span className="text-[10px] font-medium rounded-full px-1.5 py-0.5 bg-amber-500 text-white shrink-0">Hoje</span>
                            )}
                            {(t.responsavel || t.contact?.responsavel) && (
                              <span className="text-[10px] font-medium rounded-full px-1.5 py-0.5 bg-slate-200 text-slate-600 shrink-0">
                                {t.responsavel || t.contact?.responsavel}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-400 mt-1">
                            {t.contact ? (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setOpenContactId(t.contact.id); }}
                                className="font-medium text-emerald-600 hover:text-emerald-700 hover:underline"
                              >
                                {t.contact.name || "Sem nome"}
                              </button>
                            ) : (
                              "—"
                            )}
                            {t.contact?.ultimoPagamentoEm && <span className="text-slate-500"> · pagou {new Date(t.contact.ultimoPagamentoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}</span>}
                            {" "}· {new Date(t.dueDate).toLocaleDateString("pt-BR")} {new Date(t.dueDate).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })}
                          </p>
                          {t.notes && <p className="text-xs text-slate-400 truncate">{t.notes}</p>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 justify-end mt-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button onClick={(e) => { e.stopPropagation(); remove(t.id); }} title="Excluir" className="text-xs text-red-400 hover:text-red-600">×</button>
                      </div>
                    </div>
                  );
                })}
                {lista.length === 0 && <p className="text-center text-xs text-slate-400 py-6">Nenhuma tarefa.</p>}
              </div>
            </div>
          );
        })}
      </div>
      )}

      {diaSelecionado && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setDiaSelecionado(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm max-h-[70vh] overflow-y-auto thin-scroll p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-slate-800">{new Date(diaSelecionado + "T00:00:00").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long" })}</h3>
              <button onClick={() => setDiaSelecionado(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>
            <ul className="space-y-1.5">
              {(tasksPorDia.get(diaSelecionado) || []).map((t) => (
                <li key={t.id} onClick={() => { setDiaSelecionado(null); openDetail(t); }} className={`text-sm rounded-lg px-3 py-2 cursor-pointer border border-slate-100 hover:bg-slate-50 ${t.done ? "text-slate-400 line-through" : "text-slate-700"}`}>
                  {t.title}
                </li>
              ))}
              {(tasksPorDia.get(diaSelecionado) || []).length === 0 && <p className="text-xs text-slate-400 py-2">Nenhuma tarefa nesse dia.</p>}
            </ul>
          </div>
        </div>
      )}

      {openContactId && (
        // z acima do modal de detalhes da tarefa, pra o card do lead abrir por cima dele
        <div className="relative z-[60]">
          <ContactModal
            contactId={openContactId}
            onClose={() => setOpenContactId(null)}
            onChanged={load}
          />
        </div>
      )}

      {/* Modal de detalhes/edição da tarefa — abre ao clicar num card */}
      {detailTask && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setDetailTask(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3.5 max-h-[88vh] overflow-y-auto thin-scroll" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-1">
              <h3 className="font-semibold text-slate-800">Detalhes da tarefa</h3>
              <button onClick={() => setDetailTask(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>
            <label className="block">
              <span className="text-xs text-slate-400">Título</span>
              <input
                value={detailTask.title}
                onChange={(e) => setDetailTask((d) => ({ ...d, title: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
              />
            </label>
            {detailTask.contactName && (
              <p className="text-xs text-slate-400">
                Lead:{" "}
                {detailTask.contactId ? (
                  <button
                    type="button"
                    onClick={() => setOpenContactId(detailTask.contactId)}
                    title="Abrir o card do lead"
                    className="font-medium text-emerald-600 hover:text-emerald-700 hover:underline"
                  >
                    {detailTask.contactName}
                  </button>
                ) : (
                  <span className="font-medium text-slate-600">{detailTask.contactName}</span>
                )}
              </p>
            )}
            <label className="block">
              <span className="text-xs text-slate-400">Tipo</span>
              <select
                value={detailTask.tipoId}
                onChange={(e) => setDetailTask((d) => ({ ...d, tipoId: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400"
              >
                <option value="">— Sem tipo —</option>
                {tipos.map((t) => (
                  <option key={t.id} value={t.id}>{t.emoji ? `${t.emoji} ` : ""}{t.name}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-slate-400">Atribuída a</span>
              <select
                value={detailTask.responsavel || ""}
                onChange={(e) => setDetailTask((d) => ({ ...d, responsavel: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400"
              >
                <option value="">— Segue o responsável do lead —</option>
                {users.map((u) => (<option key={u.id} value={u.name}>{u.name}</option>))}
              </select>
            </label>
            <div className="flex gap-2">
              <label className="block flex-1">
                <span className="text-xs text-slate-400">Data</span>
                <input
                  type="date"
                  value={detailTask.dueDate}
                  onChange={(e) => setDetailTask((d) => ({ ...d, dueDate: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
                />
              </label>
              <label className="block w-28">
                <span className="text-xs text-slate-400">Horário</span>
                <input
                  type="time"
                  value={detailTask.dueTime}
                  onChange={(e) => setDetailTask((d) => ({ ...d, dueTime: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
                />
              </label>
            </div>
            <label className="block">
              <span className="text-xs text-slate-400">Observações / descrição</span>
              <textarea
                value={detailTask.notes}
                onChange={(e) => setDetailTask((d) => ({ ...d, notes: e.target.value }))}
                rows={3}
                placeholder="Detalhes da tarefa…"
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 resize-none"
              />
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={detailTask.done}
                onChange={(e) => setDetailTask((d) => ({ ...d, done: e.target.checked }))}
                className="accent-emerald-500"
              />
              Concluída
            </label>
            <div className="flex gap-2 pt-1">
              <button
                onClick={saveDetailTask}
                disabled={saving}
                className="flex-1 bg-emerald-500 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
              >
                {saving ? "Salvando…" : "Salvar"}
              </button>
              <button
                onClick={() => { remove(detailTask.id); }}
                className="px-4 text-sm text-red-500 hover:text-red-600"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}

      {selecionando && sel.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-4xl bg-slate-900 text-white rounded-2xl shadow-2xl p-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <span className="font-semibold">{sel.length} selecionada{sel.length > 1 ? "s" : ""}</span>
          <div className="flex items-center gap-1">
            <select value={massa.responsavel} onChange={(e) => setMassa((m) => ({ ...m, responsavel: e.target.value }))} className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-white">
              <option value="">Responsável…</option>
              <option value="__lead__">Segue o responsável do lead</option>
              {users.map((u) => (<option key={u.id} value={u.name}>{u.name}</option>))}
            </select>
            <button disabled={!massa.responsavel || aplicandoMassa} onClick={() => aplicarMassa(() => ({ responsavel: massa.responsavel === "__lead__" ? null : massa.responsavel }))} className="rounded-lg bg-emerald-500 px-2.5 py-1.5 disabled:opacity-40">Aplicar</button>
          </div>
          <div className="flex items-center gap-1">
            <select value={massa.tipoId} onChange={(e) => setMassa((m) => ({ ...m, tipoId: e.target.value }))} className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-white">
              <option value="">Tipo…</option>
              <option value="__nenhum__">— Sem tipo —</option>
              {tipos.map((t) => (<option key={t.id} value={t.id}>{t.emoji ? `${t.emoji} ` : ""}{t.name}</option>))}
            </select>
            <button disabled={!massa.tipoId || aplicandoMassa} onClick={() => aplicarMassa(() => ({ tipoId: massa.tipoId === "__nenhum__" ? null : massa.tipoId }))} className="rounded-lg bg-emerald-500 px-2.5 py-1.5 disabled:opacity-40">Aplicar</button>
          </div>
          <div className="flex items-center gap-1">
            <input type="date" value={massa.dia} onChange={(e) => setMassa((m) => ({ ...m, dia: e.target.value }))} className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-white [color-scheme:dark]" />
            <button disabled={!massa.dia || aplicandoMassa} onClick={() => aplicarMassa((t) => ({ dueDate: `${massa.dia}T${horaBRDe(t)}:00` }))} className="rounded-lg bg-emerald-500 px-2.5 py-1.5 disabled:opacity-40">Mudar dia</button>
          </div>
          <div className="flex items-center gap-1">
            <input type="time" value={massa.hora} onChange={(e) => setMassa((m) => ({ ...m, hora: e.target.value }))} className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1.5 text-white [color-scheme:dark]" />
            <button disabled={!massa.hora || aplicandoMassa} onClick={() => aplicarMassa((t) => ({ dueDate: `${diaBRDe(t)}T${massa.hora}:00` }))} className="rounded-lg bg-emerald-500 px-2.5 py-1.5 disabled:opacity-40">Mudar horário</button>
          </div>
          <div className="flex items-center gap-1 ml-auto">
            <button disabled={aplicandoMassa} onClick={() => aplicarMassa(() => ({ done: true }), "Concluir")} className="rounded-lg border border-slate-600 px-2.5 py-1.5 hover:bg-slate-800 disabled:opacity-40">Concluir</button>
            <button disabled={aplicandoMassa} onClick={excluirMassa} className="rounded-lg border border-red-500 text-red-300 px-2.5 py-1.5 hover:bg-red-950 disabled:opacity-40">Excluir</button>
            <button onClick={() => setSel([])} className="rounded-lg px-2.5 py-1.5 text-slate-300 hover:text-white">Limpar</button>
          </div>
          {aplicandoMassa && <span className="text-slate-300">Aplicando…</span>}
        </div>
      )}

      <UndoToast pendente={exclusaoPendente} onDesfazer={desfazerRemove} />
    </div>
  );
}
