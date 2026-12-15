"use client";

import RenovacaoRapida from "./RenovacaoRapida";
import { fetchAvisando } from "@/lib/fetchAvisando";
import { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import ContactModal from "./ContactModal";
import MetasMini from "./MetasMini";
import ConsultaCpfModal from "./ConsultaCpfModal";
import Icone from "@/components/Icones";
import CampanhaMassaModal from "./CampanhaMassaModal";

// Iniciais para o avatar do contato
function initials(name) {
  return (name || "?")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");
}

// Data de hoje (local) como "YYYY-MM-DD"
function todayStr() {
  return new Date().toLocaleDateString("en-CA");
}
function ontemStr() {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toLocaleDateString("en-CA");
}
function inicioSemanaStr() {
  const d = new Date();
  const dow = (d.getDay() + 6) % 7; // 0 = segunda
  d.setDate(d.getDate() - dow);
  return d.toLocaleDateString("en-CA");
}
function inicioMesStr() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1).toLocaleDateString("en-CA");
}

const CORES_CARD = ["", "#fca5a5", "#fcd34d", "#86efac", "#93c5fd", "#d8b4fe"];

const money = (n) =>
  "R$ " + Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Tempo parado na etapa atual, formato curto "2d 5h 30m". Mostra no máximo as
// duas maiores unidades — "3d 7h" é o que interessa, o minuto ali é ruído.
// Cai no createdAt pros leads antigos, que entraram antes desse campo existir.
function tempoNaEtapa(contact) {
  const base = contact.entrouEtapaEm || contact.createdAt;
  if (!base) return null;
  const ms = Date.now() - new Date(base).getTime();
  if (ms < 0) return null;
  const min = Math.floor(ms / 60000);
  const d = Math.floor(min / 1440);
  const h = Math.floor((min % 1440) / 60);
  const m = min % 60;
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

// Dias parado na etapa atual (número puro, pra comparar no filtro de tempo).
function diasNaEtapa(contact) {
  const base = contact.entrouEtapaEm || contact.createdAt;
  if (!base) return 0;
  return (Date.now() - new Date(base).getTime()) / 86400000;
}

// Cor do tempo na etapa: quanto mais tempo parado, mais chama atenção.
function corTempo(contact) {
  const base = contact.entrouEtapaEm || contact.createdAt;
  if (!base) return "bg-slate-100 text-slate-500";
  const dias = (Date.now() - new Date(base).getTime()) / 86400000;
  if (dias >= 7) return "bg-red-50 text-red-600";
  if (dias >= 3) return "bg-amber-50 text-amber-600";
  return "bg-slate-100 text-slate-500";
}

// Soma das parcelas do ciclo atual que ainda não foram marcadas como pagas
// (o valor que falta receber desse lead).
function valorAReceber(contact) {
  const ciclo = contact.cicloAtual || 1;
  return (contact.parcelas || [])
    .filter((p) => (p.ciclo || 1) === ciclo && !p.paid && !p.renegociada)
    .reduce((sum, p) => sum + Math.max(0, p.amount - (p.valorPago || 0)), 0);
}

// Total já recebido do cliente (todas as parcelas pagas + pagamentos parciais) — usado na coluna Pago.
function valorRecebido(contact) {
  // amountPago 0 caía no "||" e virava o valor cheio; parcela quitada depois de um parcial mostrava só o parcial.
  return (contact.parcelas || []).reduce((sum, p) => sum + (p.paid ? (p.amountPago != null ? p.amountPago : p.amount || 0) : (p.valorPago || 0)), 0);
}

// Quantos dias a parcela mais atrasada do ciclo atual está vencida (0 se
// nenhuma estiver atrasada) — usado pra ordenar "mais tempo inadimplente".
function diasInadimplente(contact) {
  const ciclo = contact.cicloAtual || 1;
  const parcelas = (contact.parcelas || []).filter((p) => (p.ciclo || 1) === ciclo && !p.renegociada && !p.paid);
  if (!parcelas.length) return 0;
  const hoje = new Date(todayStr() + "T00:00:00.000Z");
  let maxDias = 0;
  for (const p of parcelas) {
    const dias = Math.floor((hoje - new Date(p.dueDate)) / 86400000);
    if (dias > maxDias) maxDias = dias;
  }
  return maxDias;
}

// Situação de cobrança do contato:
//  "atrasado" = tem parcela vencida e não baixada
//  "hoje"     = tem parcela que vence hoje e não baixada
//  "emdia"    = tem plano de parcelas, sem atraso nem vencimento hoje
//  "sem"      = não tem plano de parcelas (ainda não está em cobrança)
function situacaoContato(contact) {
  const ciclo = contact.cicloAtual || 1;
  // Só o plano ATUAL conta: parcela "renegociada" foi substituída por um
  // acordo (virou outras parcelas, deAcordo=true) e não é mais dívida em
  // aberto — sem esse filtro, um lead com acordo em dia aparecia "Atrasado"
  // pra sempre, porque as 10 parcelas antigas do ciclo continuavam vencidas
  // e nunca somem da lista (mesmo filtro que valorAReceber já usa).
  const parcelas = (contact.parcelas || []).filter((p) => (p.ciclo || 1) === ciclo && !p.renegociada);
  if (parcelas.length === 0) return "sem";
  const hoje = todayStr();
  let vencida = false;
  let hojeVence = false;
  for (const p of parcelas) {
    // Valor travado manualmente (trava de horário/alteração) não conta como
    // atraso pro card — mesmo critério de lib/finance.js parcelaAtrasada().
    if (p.paid || p.valorFixado) continue;
    const d = new Date(p.dueDate).toISOString().slice(0, 10); // UTC
    if (d < hoje) vencida = true;
    else if (d === hoje) hojeVence = true;
  }
  if (vencida) return "atrasado";
  if (hojeVence) return "hoje";
  return "emdia";
}

// "Sem pagar hoje": tem parcela em aberto no ciclo atual e NENHUM pagamento (total ou parcial) entrou hoje.
function semPagarHoje(c) {
  const ciclo = c.cicloAtual || 1;
  const ps = (c.parcelas || []).filter((p) => (p.ciclo || 1) === ciclo && !p.renegociada);
  if (!ps.some((p) => !p.paid)) return false;
  const hoje = todayStr();
  const dia = (v) => (v ? new Date(v).toLocaleDateString("en-CA") : null);
  return !(c.parcelas || []).some((p) => dia(p.paidAt) === hoje || dia(p.valorPagoEm) === hoje);
}

// Há quantos dias o cliente não paga nada (total ou parcial): dia do último pagamento até hoje. null = nunca pagou
// ou não tem parcela em aberto no ciclo atual.
function diasSemPagar(c) {
  const ciclo = c.cicloAtual || 1;
  const ps = (c.parcelas || []).filter((p) => (p.ciclo || 1) === ciclo && !p.renegociada);
  if (!ps.some((p) => !p.paid)) return null;
  const dia = (v) => (v ? new Date(v).toLocaleDateString("en-CA") : null);
  const datas = [];
  for (const p of c.parcelas || []) { datas.push(dia(p.paidAt), dia(p.valorPagoEm)); }
  datas.push(dia(c.ultimoPagamentoEm));
  const ultimo = datas.filter(Boolean).sort().pop();
  if (!ultimo) return null;
  return Math.round((new Date(todayStr() + "T00:00:00Z") - new Date(ultimo + "T00:00:00Z")) / 86400000);
}

// Há quantos dias (calendário de Brasília) foi a última mensagem da conversa, de qualquer lado. null = nunca houve.
function diasSemMensagem(c) {
  if (!c.ultimaMensagemEm) return null;
  const d = new Date(c.ultimaMensagemEm);
  if (isNaN(d)) return null;
  const fuso = { timeZone: "America/Sao_Paulo" };
  const dia = d.toLocaleDateString("en-CA", fuso);
  const hoje = new Date().toLocaleDateString("en-CA", fuso);
  return Math.round((new Date(hoje + "T00:00:00Z") - new Date(dia + "T00:00:00Z")) / 86400000);
}

// Situação das tarefas (pendentes) do contato:
//  "sem"      = nenhuma tarefa pendente cadastrada
//  "atrasada" = tem tarefa pendente com prazo já vencido
//  "hoje"     = tem tarefa pendente que vence hoje
//  "futura"   = só tem tarefas pendentes com prazo futuro
function statusTarefas(contact) {
  const tarefas = contact.tarefasPendentes || [];
  if (tarefas.length === 0) return "sem";
  const hoje = todayStr();
  let atrasada = false;
  let hojeVence = false;
  for (const t of tarefas) {
    const d = new Date(t.dueDate).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }); // prazo é um instante: dia em Brasília
    if (d < hoje) atrasada = true;
    else if (d === hoje) hojeVence = true;
  }
  if (atrasada) return "atrasada";
  if (hojeVence) return "hoje";
  return "futura";
}

// Estilo do card por situação
const CARD_STYLE = {
  atrasado: "border-red-400 bg-red-50 hover:border-red-500",
  hoje: "border-amber-400 bg-amber-50 hover:border-amber-500",
  base: "border-slate-200 bg-white hover:border-emerald-300",
};

// Opções de filtro (multi-seleção) por situação
const FILTRO_OPCOES = [
  { label: "Atrasados", sit: "atrasado", dot: "bg-red-500" },
  { label: "Vencem hoje", sit: "hoje", dot: "bg-amber-400" },
  { label: "Em dia", sit: "emdia", dot: "bg-emerald-500" },
  { label: "Sem pagar hoje", sit: "semhoje", dot: "bg-slate-500" },
];

export default function KanbanBoard() {
  const [stages, setStages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [dragging, setDragging] = useState(null); // { contactId, fromStageId }
  const [overStage, setOverStage] = useState(null);
  const [openId, setOpenId] = useState(null); // contato aberto no modal
  const [renovRapido, setRenovRapido] = useState(null); // {id, name} do card com a renovação rápida aberta
  // Colunas enormes (ex.: Venda perdida com milhares) travavam a tela: desenha em lotes (stageId -> quantos mostrar).
  const [limiteColuna, setLimiteColuna] = useState({});
  const [abrirTarefa, setAbrirTarefa] = useState(false); // abre o modal já com o formulário de nova tarefa
  const [cardMenuId, setCardMenuId] = useState(null); // contato com o menu (⋮) do card aberto
  const [cardMenuPos, setCardMenuPos] = useState(null); // { top, left } do menu — calculado do botão, renderizado via portal (evita ser cortado pelo scroll da coluna)
  const [moveSubmenuId, setMoveSubmenuId] = useState(null); // contato com o submenu "Mover para" aberto
  const [adding, setAdding] = useState(null); // stageId onde estou adicionando
  const [newName, setNewName] = useState("");
  const [souGestor, setSouGestor] = useState(false); // só o usuário "gestor" pode excluir clientes
  useEffect(() => {
    fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)).then((u) => setSouGestor(String(u?.login || "").toLowerCase() === "gestor")).catch(() => {});
  }, []);
  const [newPhone, setNewPhone] = useState("");
  const [notify, setNotify] = useState("");
  const [filtros, setFiltros] = useState([]); // situações selecionadas; vazio = todos
  const [busca, setBusca] = useState(""); // nome ou telefone
  const [ordem, setOrdem] = useState("recentes"); // "recentes" | "antigas" — ordenação dos cards por última mensagem
  const [respFiltro, setRespFiltro] = useState(""); // "" = todos; "__none__" = sem responsável
  const [usuarios, setUsuarios] = useState([]);
  const [tags, setTags] = useState([]);
  const [motivosPerda, setMotivosPerda] = useState([]);
  const [motivoPerdaPendente, setMotivoPerdaPendente] = useState(null); // { contactId, toStageId } | null
  const [motivoEscolhido, setMotivoEscolhido] = useState("");
  const [duplicadosDe, setDuplicadosDe] = useState(null); // { contact, lista } | null
  const [campanhaMassaAberta, setCampanhaMassaAberta] = useState(false);
  const [tagFiltro, setTagFiltro] = useState(""); // "" = todas; tagId = só leads com essa tag
  const [estadoFiltro, setEstadoFiltro] = useState(""); // "" = todos; UF = só leads desse estado
  const [generoFiltro, setGeneroFiltro] = useState(""); // "" = todos; "masculino" | "feminino"
  const [tipoClienteFiltro, setTipoClienteFiltro] = useState(""); // "" = todos; "motoboy" | "uber" | "comerciante"
  const [comportFiltro, setComportFiltro] = useState(""); // "" = todos; "90" = 90 a 100, "80" = 80 a 89 ... "0" = 0 a 9; "sem" = sem nota (score comportamental, lib/scoreComportamental.js)
  const [renovacaoFiltro, setRenovacaoFiltro] = useState(""); // "" = todos; "sim" = cicloAtual > 1; "nao" = 1º ciclo
  const [filtrosAbertos, setFiltrosAbertos] = useState(false); // modal com todos os filtros
  const [consultaCpfAberta, setConsultaCpfAberta] = useState(false);
  const [tarefaFiltro, setTarefaFiltro] = useState(""); // "" = todas; "sem" | "atrasada" | "hoje" | "futura"
  const [etapaMulti, setEtapaMulti] = useState(false); // botão "Seleção múltipla" dos chips de etapa
  const [etapaFiltro, setEtapaFiltro] = useState([]); // stageIds selecionados; vazio = todas as colunas
  const [semPagarFiltro, setSemPagarFiltro] = useState(""); // "" = todos; "1".."7" = exatamente N dias sem pagar; "8" = mais de 7
  const [semMsgFiltro, setSemMsgFiltro] = useState(""); // "" = todos; "1" | "2" | "3" | "5" | "7" | "15" | "30" = pelo menos N dias sem troca de mensagem; "nunca"
  const [tempoFiltro, setTempoFiltro] = useState(""); // "" = todos; "3" | "7" | "15" | "30" = pelo menos N dias parado na etapa
  const [etapaDeFiltro, setEtapaDeFiltro] = useState(""); // "" = sem teto; "AAAA-MM-DD" = entrou na etapa atual a partir dessa data
  const [etapaAteFiltro, setEtapaAteFiltro] = useState(""); // "" = sem teto; "AAAA-MM-DD" = entrou na etapa atual até essa data
  const [criadoDeFiltro, setCriadoDeFiltro] = useState(""); // "" = sem teto; "AAAA-MM-DD" = lead criado a partir dessa data
  const [criadoAteFiltro, setCriadoAteFiltro] = useState(""); // "" = sem teto; "AAAA-MM-DD" = lead criado até essa data
  const [bulkAction, setBulkAction] = useState(""); // "", stage, responsavel, unit, delete
  const [bulkValue, setBulkValue] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);

  function toggleFiltro(sit) {
    setFiltros((prev) =>
      prev.includes(sit) ? prev.filter((s) => s !== sit) : [...prev, sit]
    );
  }

  function flash(msg) {
    setNotify(msg);
    setTimeout(() => setNotify(""), 4000);
  }

  const buscaRef = useRef("");
  const antigasRef = useRef({}); // stageId -> leads antigos carregados sob demanda
  const [carregandoAntigas, setCarregandoAntigas] = useState(null);
  const primeiraBusca = useRef(true);
  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const termo = buscaRef.current.trim();
      const res = await fetch(termo ? `/api/stages?busca=${encodeURIComponent(termo)}` : "/api/stages");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      // Leads antigos já carregados em "Carregar mais" continuam na coluna depois de cada atualização.
      const emOutraColuna = new Set(data.flatMap((st) => (st.cortada ? [] : st.contacts.map((c) => c.id))));
      setStages(
        data.map((st) => {
          const extra = st.cortada ? (antigasRef.current[st.id] || []) : [];
          if (!extra.length) return st;
          const ja = new Set(st.contacts.map((c) => c.id));
          return { ...st, contacts: [...st.contacts, ...extra.filter((c) => !ja.has(c.id) && !emOutraColuna.has(c.id))] };
        })
      );
    } catch {
      // Sem isso, uma falha de rede/sessão deixava a tela presa em
      // "Carregando funil…" pra sempre, sem nenhum aviso ou jeito de tentar de novo.
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function carregarAntigas(stageId) {
    setCarregandoAntigas(stageId);
    try {
      const res = await fetch("/api/stages?antigas=1");
      if (!res.ok) throw new Error();
      const data = await res.json();
      const novos = data.find((st) => st.id === stageId)?.contacts || [];
      antigasRef.current = { ...antigasRef.current, [stageId]: novos };
      setStages((prev) => prev.map((st) => (st.id === stageId ? { ...st, contacts: [...st.contacts, ...novos.filter((n) => !st.contacts.some((c) => c.id === n.id))] } : st)));
      setLimiteColuna((l) => ({ ...l, [stageId]: (l[stageId] || 60) + novos.length }));
    } catch {
      flash("Não foi possível carregar os leads antigos.");
    }
    setCarregandoAntigas(null);
  }

  // A busca roda no servidor: colunas enormes (Venda perdida) só trazem os mais recentes, e a busca acha os demais.
  useEffect(() => {
    buscaRef.current = busca;
    if (primeiraBusca.current) { primeiraBusca.current = false; return; }
    const t = setTimeout(load, 350);
    return () => clearTimeout(t);
  }, [busca, load]);

  // O funil só carregava uma vez ao abrir a página — sem isso, um card movido
  // por outra pessoa (outro cobrador, outra aba) ficava "grudado" na coluna
  // antiga até alguém recarregar a página manualmente. Atualiza sozinho de
  // tempos em tempos e sempre que a aba volta a ficar em primeiro plano —
  // pula enquanto um card está sendo arrastado, pra não interromper o drag.
  useEffect(() => {
    const id = setInterval(() => {
      if (!dragging) load();
    }, 30000);
    return () => clearInterval(id);
  }, [load, dragging]);

  useEffect(() => {
    function aoFocar() {
      if (document.visibilityState === "visible" && !dragging) load();
    }
    document.addEventListener("visibilitychange", aoFocar);
    window.addEventListener("focus", aoFocar);
    return () => {
      document.removeEventListener("visibilitychange", aoFocar);
      window.removeEventListener("focus", aoFocar);
    };
  }, [load, dragging]);

  useEffect(() => {
    fetch("/api/users").then((r) => r.json()).then((d) => setUsuarios(Array.isArray(d) ? d : [])).catch(() => {});
    fetch("/api/tags").then((r) => r.json()).then((d) => setTags(Array.isArray(d) ? d : [])).catch(() => {});
    fetch("/api/motivos-perda").then((r) => r.json()).then((d) => setMotivosPerda(Array.isArray(d) ? d : [])).catch(() => {});
  }, []);

  async function moveContact(contactId, toStageId, forcar = false, motivoPerda = null) {
    // Atualização otimista
    setStages((prev) => {
      let moved;
      const cleaned = prev.map((s) => ({
        ...s,
        contacts: s.contacts.filter((c) => {
          if (c.id === contactId) {
            moved = c;
            return false;
          }
          return true;
        }),
      }));
      return cleaned.map((s) =>
        s.id === toStageId && moved ? { ...s, contacts: [...s.contacts, moved] } : s
      );
    });

    const res = await fetch(`/api/contacts/${contactId}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stageId: toStageId, forcar, motivoPerda }),
    });

    // Se o backend recusar (ex.: regra do capital, CPF que já deu calote),
    // reverte recarregando. Bloqueios com "forçar" perguntam se quer insistir
    // — só admin de fato passa no servidor, então é seguro oferecer pra todos.
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if ((data.bloqueioCpf || data.escalonamentoExcedido) && !forcar) {
        if (confirm(`${data.error}\n\nForçar mesmo assim? (só administrador consegue)`)) {
          return moveContact(contactId, toStageId, true, motivoPerda);
        }
      } else if (data.precisaMotivoPerda) {
        setMotivoPerdaPendente({ contactId, toStageId });
      } else {
        flash(data.error || "Não foi possível mover o contato.");
      }
      load();
    }
  }

  async function toggleFixado(c) {
    setStages((prev) => prev.map((s) => ({ ...s, contacts: s.contacts.map((x) => (x.id === c.id ? { ...x, fixado: !c.fixado } : x)) })));
    const _r = await fetchAvisando(`/api/contacts/${c.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fixado: !c.fixado }),
    }, "salvar");
    load();
  }

  async function setCorCard(c, cor) {
    setStages((prev) => prev.map((s) => ({ ...s, contacts: s.contacts.map((x) => (x.id === c.id ? { ...x, corCard: cor } : x)) })));
    const _r = await fetchAvisando(`/api/contacts/${c.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ corCard: cor || null }),
    }, "salvar");
    if (!_r) load(); // falhou: o card volta para a cor gravada de verdade
  }

  async function abrirDuplicados(c) {
    const lista = await fetch(`/api/contacts/${c.id}/duplicados`).then((r) => r.json()).catch(() => []);
    setDuplicadosDe({ contact: c, lista: Array.isArray(lista) ? lista : [] }); // erro da API ({ error }) quebrava o modal
  }

  async function mesclar(principalId, outroId) {
    if (!confirm("Mesclar esses dois cadastros? O que já foi conversa/parcela/tarefa do outro passa pra este, e o duplicado é apagado.")) return;
    const res = await fetch(`/api/contacts/${principalId}/mesclar`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ comId: outroId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { flash(data.error || "Falha ao mesclar."); return; }
    setDuplicadosDe(null);
    load();
  }

  async function removeContact(contactId) {
    if (!confirm("Excluir este contato?")) return;
    setCardMenuId(null);
    let res = await fetch(`/api/contacts/${contactId}`, { method: "DELETE" });
    if (res.status === 409) {
      const d = await res.json().catch(() => ({}));
      if (!d.temParcelasAbertas || !confirm(`${d.error}\n\nExcluir mesmo assim?`)) return;
      res = await fetch(`/api/contacts/${contactId}?force=1`, { method: "DELETE" });
    }
    if (!res.ok) { const d = await res.json().catch(() => ({})); flash(d.error || "Não foi possível excluir."); return; }
    load();
  }

  function onDrop(toStageId) {
    if (dragging && dragging.fromStageId !== toStageId) {
      const contact = stages
        .flatMap((s) => s.contacts)
        .find((c) => c.id === dragging.contactId);
      const target = stages.find((s) => s.id === toStageId);

      // Trava: só pode ir para "Liberação pagamento" com Valor do capital preenchido
      if (target?.name === "Liberação pagamento" && !contact?.valorCapital) {
        flash("Preencha o Valor do capital antes de mover para Liberação pagamento.");
        setDragging(null);
        setOverStage(null);
        return;
      }

      moveContact(dragging.contactId, toStageId);
    }
    setDragging(null);
    setOverStage(null);
  }

  async function createContact(stageId) {
    if (!newName.trim()) return;
    const res = await fetch("/api/contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName, phone: newPhone, stageId }),
    });
    const data = await res.json().catch(() => ({}));
    setNewName("");
    setNewPhone("");
    setAdding(null);
    if (data.existing) {
      flash(`Esse telefone já é o lead "${data.contact.name}" — abrindo o card existente em vez de duplicar.`);
      setOpenId(data.contact.id);
    }
    load();
  }

  // UFs presentes na base (pra só mostrar no seletor o que existe de fato).
  const estadosDisponiveis = Array.from(
    new Set(stages.flatMap((s) => s.contacts.map((c) => c.estado).filter(Boolean)))
  ).sort();

  // Um lead passa pelo filtro atual (situação + responsável + região + busca)?
  function passaFiltro(c) {
    if (etapaFiltro.length && !etapaFiltro.includes(c.stageId)) return false;
    if (filtros.length && !filtros.includes(situacaoContato(c)) && !(filtros.includes("semhoje") && semPagarHoje(c))) return false;
    if (respFiltro === "__none__" && c.responsavel) return false;
    if (respFiltro && respFiltro !== "__none__" && c.responsavel !== respFiltro) return false;
    if (tagFiltro && !(c.tags || []).some((t) => t.id === tagFiltro)) return false;
    if (estadoFiltro && c.estado !== estadoFiltro) return false;
    if (generoFiltro && c.genero !== generoFiltro) return false;
    if (tipoClienteFiltro && c.tipoCliente !== tipoClienteFiltro) return false;
    if (comportFiltro) {
      const sc = c.scoreComportamental;
      if (comportFiltro === "sem") { if (sc != null) return false; }
      else {
        const ini = Number(comportFiltro);
        if (sc == null || sc < ini || sc > (ini === 90 ? 100 : ini + 9)) return false;
      }
    }
    if (renovacaoFiltro === "sim" && (c.cicloAtual || 1) <= 1) return false;
    if (renovacaoFiltro === "nao" && (c.cicloAtual || 1) > 1) return false;
    if (tarefaFiltro && statusTarefas(c) !== tarefaFiltro) return false;
    if (semPagarFiltro) {
      const d = diasSemPagar(c);
      if (d == null) return false;
      if (semPagarFiltro === "8" ? d <= 7 : d !== Number(semPagarFiltro)) return false;
    }
    if (tempoFiltro && diasNaEtapa(c) < Number(tempoFiltro)) return false;
    if (semMsgFiltro) {
      const d = diasSemMensagem(c);
      if (semMsgFiltro === "nunca" ? d != null : d == null || d < Number(semMsgFiltro)) return false;
    }
    if (etapaDeFiltro || etapaAteFiltro) {
      const base = c.entrouEtapaEm || c.createdAt;
      if (!base) return false;
      const entrou = new Date(base).toLocaleDateString("en-CA"); // AAAA-MM-DD local
      if (etapaDeFiltro && entrou < etapaDeFiltro) return false;
      if (etapaAteFiltro && entrou > etapaAteFiltro) return false;
    }
    if (c.createdAt) {
      const criado = new Date(c.createdAt).toLocaleDateString("en-CA"); // AAAA-MM-DD local
      if (criadoDeFiltro && criado < criadoDeFiltro) return false;
      if (criadoAteFiltro && criado > criadoAteFiltro) return false;
    } else if (criadoDeFiltro || criadoAteFiltro) {
      return false;
    }
    if (busca.trim()) {
      const termo = busca.trim().toLowerCase();
      const nomeBate = (c.name || "").toLowerCase().includes(termo);
      // Telefone: compara só os dígitos, pra achar mesmo se a busca ou o
      // número cadastrado tiver espaço/traço/parênteses/DDI diferente.
      const digitosTermo = termo.replace(/\D/g, "");
      const telefoneBate = digitosTermo && (c.phone || "").replace(/\D/g, "").includes(digitosTermo);
      if (!nomeBate && !telefoneBate) return false;
    }
    return true;
  }

  // Todos os leads visíveis no filtro (somando todas as colunas)
  const leadsFiltrados = stages.flatMap((s) => s.contacts.filter(passaFiltro));

  // Duplicados (item 4/60): calculado no que já está carregado, sem API extra
  // — mesmo telefone ou mesmo CPF preenchido em cadastros diferentes.
  const duplicadosCount = (() => {
    const todos = stages.flatMap((s) => s.contacts);
    const porChave = new Map();
    const conta = (chave, id) => {
      if (!chave) return;
      if (!porChave.has(chave)) porChave.set(chave, new Set());
      porChave.get(chave).add(id);
    };
    for (const c of todos) { conta(c.phone, c.id); conta(c.cpf, c.id); }
    const out = {};
    for (const c of todos) {
      const porTelefone = c.phone ? (porChave.get(c.phone)?.size || 1) - 1 : 0;
      const porCpf = c.cpf ? (porChave.get(c.cpf)?.size || 1) - 1 : 0;
      const n = Math.max(porTelefone, porCpf);
      if (n > 0) out[c.id] = n;
    }
    return out;
  })();

  // Aplica a ação escolhida a TODOS os leads do filtro.
  async function aplicarEmMassa() {
    const ids = leadsFiltrados.map((c) => c.id);
    if (!bulkAction || ids.length === 0) return;
    if (bulkAction === "stage" && !bulkValue) {
      flash("Escolha a coluna de destino.");
      return;
    }
    const labelAcao = {
      stage: "mover de coluna",
      responsavel: "trocar o responsável",
      delete: "EXCLUIR",
    }[bulkAction];
    if (!confirm(`Confirmar: ${labelAcao} de ${ids.length} lead(s) do filtro?`)) return;
    // Venda perdida em massa precisa do motivo, igual a mover um card só (o servidor recusa sem ele).
    let motivoPerda;
    if (bulkAction === "stage" && stages.find((s) => s.id === bulkValue)?.name === "Venda perdida") {
      const opcoes = (motivosPerda || []).map((m) => m.nome).filter(Boolean);
      motivoPerda = (prompt(`Motivo da perda${opcoes.length ? ` (${opcoes.join(", ")})` : ""}:`) || "").trim();
      if (!motivoPerda) return;
    }

    setBulkBusy(true);
    const res = await fetch("/api/contacts/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, action: bulkAction, value: bulkValue || null, motivoPerda }),
    }).catch(() => null);
    setBulkBusy(false);
    // Sem conexão o fetch lançava e o botão ficava travado em "processando".
    if (!res) { flash("Sem conexão com o servidor: nada foi alterado."); return; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      flash(data.error || "Falha na ação em massa.");
      return;
    }
    if (data.skipped) {
      // Mostra o motivo real de cada lead que ficou (antes dizia sempre "sem Valor do capital", mesmo quando era outra coisa).
      const motivos = Object.entries(data.motivos || {}).map(([m, n]) => `${n}: ${m}`).join(" · ");
      flash(`${data.moved} movido(s); ${data.skipped} não foram${motivos ? ` — ${motivos}` : " (já estavam na coluna ou faltava Valor do capital/Pix)"}.`);
    }
    setBulkAction("");
    setBulkValue("");
    load();
  }

  if (loading) {
    return <div className="p-6 text-slate-400">Carregando funil…</div>;
  }

  if (loadError) {
    return (
      <div className="p-6 text-slate-500">
        <p className="mb-2">Não foi possível carregar o funil.</p>
        <button
          onClick={() => { setLoading(true); load(); }}
          className="text-sm bg-emerald-500 text-white rounded-lg px-3 py-1.5 hover:bg-emerald-600"
        >
          Tentar de novo
        </button>
      </div>
    );
  }

  const totalContatos = stages.reduce((s, st) => s + st.contacts.length, 0);
  const filtrosAtivosCount =
    filtros.length +
    (respFiltro ? 1 : 0) +
    (tagFiltro ? 1 : 0) +
    (estadoFiltro ? 1 : 0) +
    (generoFiltro ? 1 : 0) +
    (tipoClienteFiltro ? 1 : 0) +
    (renovacaoFiltro ? 1 : 0) +
    (comportFiltro ? 1 : 0) +
    (tarefaFiltro ? 1 : 0) +
    etapaFiltro.length +
    (tempoFiltro ? 1 : 0) +
    (semMsgFiltro ? 1 : 0) +
    (semPagarFiltro ? 1 : 0) +
    (criadoDeFiltro ? 1 : 0) +
    (criadoAteFiltro ? 1 : 0) +
    (etapaDeFiltro ? 1 : 0) +
    (etapaAteFiltro ? 1 : 0);

  return (
    <>
      {/* Título, busca, filtros e ações — tudo numa linha só, pra sobrar mais altura pro funil. */}
      <div className="flex items-center gap-2 px-3 md:px-4 pt-3 flex-wrap">
        <div className="mr-1 shrink-0">
          <h1 className="font-semibold text-slate-800 text-sm md:text-base">Funil de contatos</h1>
          <p className="text-xs text-slate-400 hidden lg:block">Arraste os cartões entre as colunas. Clique para abrir o chat.</p>
        </div>
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome ou telefone…"
          className="flex-1 min-w-[160px] max-w-xs text-sm border border-slate-200 rounded-lg px-3 py-1.5 outline-none focus:border-emerald-400"
        />
        <button
          onClick={() => setFiltrosAbertos(true)}
          className={`flex items-center gap-1.5 text-xs rounded-full px-3.5 py-1.5 border transition-colors shrink-0 ${
            filtrosAtivosCount > 0
              ? "bg-slate-800 text-white border-slate-800"
              : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
          }`}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-3.5 h-3.5">
            <path d="M4 6h16M7 12h10M10 18h4" strokeLinecap="round" />
          </svg>
          Filtros
          {filtrosAtivosCount > 0 && (
            <span className="bg-white/20 rounded-full w-4 h-4 flex items-center justify-center text-[10px] leading-none">
              {filtrosAtivosCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setConsultaCpfAberta(true)}
          className="flex items-center gap-1.5 text-xs rounded-full px-3.5 py-1.5 border bg-white text-slate-600 border-slate-200 hover:border-slate-300 transition-colors shrink-0"
        >
          <Icone nome="lupa" className="w-3.5 h-3.5" /> Consultar CPF
        </button>

        <MetasMini />

        {/* Ações em massa sobre os leads do filtro — na mesma linha, pra não gastar altura extra */}
        <select
          value={bulkAction}
          onChange={(e) => { setBulkAction(e.target.value); setBulkValue(""); }}
          className="text-xs rounded-full px-3 py-1.5 border bg-white border-slate-200 text-slate-600 outline-none focus:border-emerald-400 shrink-0"
        >
          <option value="">Em massa: escolher ação</option>
          <option value="stage">Mover de coluna</option>
          <option value="responsavel">Trocar responsável</option>
          {souGestor && <option value="delete">Excluir</option>}
        </select>
        {bulkAction === "stage" && (
          <select
            value={bulkValue}
            onChange={(e) => setBulkValue(e.target.value)}
            className="text-xs rounded-full px-3 py-1.5 border bg-white border-slate-200 text-slate-600 outline-none focus:border-emerald-400 shrink-0"
          >
            <option value="">— coluna destino —</option>
            {stages.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        )}
        {bulkAction === "responsavel" && (
          <select
            value={bulkValue}
            onChange={(e) => setBulkValue(e.target.value)}
            className="text-xs rounded-full px-3 py-1.5 border bg-white border-slate-200 text-slate-600 outline-none focus:border-emerald-400 shrink-0"
          >
            <option value="">— Sem responsável —</option>
            {usuarios.map((u) => (
              <option key={u.id} value={u.name}>{u.name}</option>
            ))}
          </select>
        )}
        {bulkAction && (
          <button
            onClick={aplicarEmMassa}
            disabled={bulkBusy || leadsFiltrados.length === 0}
            className={`text-xs rounded-full px-3 py-1.5 text-white transition-colors disabled:opacity-50 shrink-0 ${
              bulkAction === "delete" ? "bg-red-500 hover:bg-red-600" : "bg-emerald-500 hover:bg-emerald-600"
            }`}
          >
            {bulkBusy ? "Aplicando…" : `Aplicar a ${leadsFiltrados.length} lead(s)`}
          </button>
        )}

        <button
          onClick={() => setCampanhaMassaAberta(true)}
          disabled={leadsFiltrados.length === 0}
          title="Envio em massa pra quem está no filtro atual, com espaçamento entre mensagens"
          className="flex items-center gap-1 text-xs rounded-full px-3 py-1.5 border bg-white border-slate-200 text-slate-600 hover:border-slate-300 disabled:opacity-50 shrink-0"
        >
          <Icone nome="chat" className="w-3.5 h-3.5" /> Campanha ({leadsFiltrados.length})
        </button>

        {filtrosAtivosCount > 0 && (
          <span className="ml-auto text-xs font-medium text-slate-600 bg-slate-100 rounded-full px-3 py-1.5 shrink-0" title="Quantidade de clientes que aparecem com os filtros atuais">
            {leadsFiltrados.length} {leadsFiltrados.length === 1 ? "cliente" : "clientes"}
          </span>
        )}

        <button
          onClick={() => setAdding(stages[0]?.id)}
          disabled={!stages[0]}
          className={`${filtrosAtivosCount > 0 ? "" : "ml-auto "}flex items-center gap-1.5 bg-emerald-500 text-white text-sm font-medium rounded-lg px-3.5 py-2 hover:bg-emerald-600 disabled:opacity-50 transition-colors shrink-0`}
        >
          + Novo contato
        </button>
      </div>

      {notify && (
        <div className="mx-4 mt-2 flex items-center gap-1.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-700 text-sm px-3 py-2">
          <Icone nome="alerta" className="w-4 h-4 shrink-0" /> {notify}
        </div>
      )}

      {filtrosAbertos && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setFiltrosAbertos(false)}>
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[85vh] overflow-y-auto thin-scroll"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl">
              <h3 className="font-semibold text-slate-800">Filtros</h3>
              <div className="flex items-center gap-3">
                {filtrosAtivosCount > 0 && (
                  <button
                    onClick={() => {
                      setFiltros([]); setRespFiltro(""); setTagFiltro(""); setEstadoFiltro("");
                      setGeneroFiltro(""); setTipoClienteFiltro(""); setRenovacaoFiltro(""); setComportFiltro(""); setTarefaFiltro("");
                      setEtapaFiltro([]); setTempoFiltro(""); setSemPagarFiltro(""); setSemMsgFiltro("");
                      setCriadoDeFiltro(""); setCriadoAteFiltro("");
                      setEtapaDeFiltro(""); setEtapaAteFiltro("");
                    }}
                    className="text-xs text-red-400 hover:text-red-600"
                  >
                    Limpar tudo
                  </button>
                )}
                <button onClick={() => setFiltrosAbertos(false)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
              </div>
            </div>

            <div className="p-5 space-y-4">
              {/* Situação de cobrança (multi-seleção) */}
              <div>
                <span className="text-xs text-slate-400">Situação</span>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <button
                    onClick={() => setFiltros([])}
                    className={`text-xs rounded-full px-3 py-1 border transition-colors ${
                      filtros.length === 0
                        ? "bg-slate-800 text-white border-slate-800"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    Todos
                  </button>
                  {FILTRO_OPCOES.map(({ label, sit, dot }) => {
                    const active = filtros.includes(sit);
                    return (
                      <button
                        key={sit}
                        onClick={() => toggleFiltro(sit)}
                        className={`flex items-center gap-1.5 text-xs rounded-full px-3 py-1 border transition-colors ${
                          active
                            ? "bg-slate-800 text-white border-slate-800"
                            : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        <span className={`w-2 h-2 rounded-full ${dot}`} />
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs text-slate-400">Responsável</span>
                <select
                  value={respFiltro}
                  onChange={(e) => setRespFiltro(e.target.value)}
                  className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="">Todos</option>
                  {usuarios.map((u) => (
                    <option key={u.id} value={u.name}>{u.name}</option>
                  ))}
                  <option value="__none__">Sem responsável</option>
                </select>
              </label>

              {tags.length > 0 && (
                <label className="block">
                  <span className="text-xs text-slate-400">Tag</span>
                  <select
                    value={tagFiltro}
                    onChange={(e) => setTagFiltro(e.target.value)}
                    className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                  >
                    <option value="">Todas</option>
                    {tags.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </label>
              )}

              {estadosDisponiveis.length > 0 && (
                <label className="block">
                  <span className="text-xs text-slate-400">Região</span>
                  <select
                    value={estadoFiltro}
                    onChange={(e) => setEstadoFiltro(e.target.value)}
                    className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                  >
                    <option value="">Todas</option>
                    {estadosDisponiveis.map((uf) => (
                      <option key={uf} value={uf}>{uf}</option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block">
                <span className="text-xs text-slate-400">Gênero</span>
                <select
                  value={generoFiltro}
                  onChange={(e) => setGeneroFiltro(e.target.value)}
                  className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="">Todos</option>
                  <option value="masculino">Masculino</option>
                  <option value="feminino">Feminino</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs text-slate-400">Tipo de cliente</span>
                <select
                  value={tipoClienteFiltro}
                  onChange={(e) => setTipoClienteFiltro(e.target.value)}
                  className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="">Todos</option>
                  <option value="motoboy">Motoboy</option>
                  <option value="uber">Uber</option>
                  <option value="comerciante">Comerciante</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs text-slate-400">Renovação</span>
                <select
                  value={renovacaoFiltro}
                  onChange={(e) => setRenovacaoFiltro(e.target.value)}
                  className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="">Todos</option>
                  <option value="sim">Renovação (2º ciclo ou mais)</option>
                  <option value="nao">1º empréstimo</option>
                </select>
              </label>

              <label className="block col-span-2">
                <span className="text-xs text-slate-400">Pontuação de pagamento (0 a 100)</span>
                <select
                  value={comportFiltro}
                  onChange={(e) => setComportFiltro(e.target.value)}
                  className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="">Todos</option>
                  {[90, 80, 70, 60, 50, 40, 30, 20, 10, 0].map((n) => (
                    <option key={n} value={String(n)}>{n === 90 ? "90 a 100" : `${n} a ${n + 9}`}</option>
                  ))}
                  <option value="sem">Sem nota (sem histórico)</option>
                </select>
              </label>
              </div>

              <div>
                <span className="text-xs text-slate-400">Data de criação</span>
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <input
                    type="date"
                    value={criadoDeFiltro}
                    onChange={(e) => setCriadoDeFiltro(e.target.value)}
                    className="w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                  />
                  <input
                    type="date"
                    value={criadoAteFiltro}
                    onChange={(e) => setCriadoAteFiltro(e.target.value)}
                    className="w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <button
                    type="button"
                    onClick={() => { setCriadoDeFiltro(todayStr()); setCriadoAteFiltro(todayStr()); }}
                    className="text-xs rounded-full px-3 py-1 border bg-white text-slate-600 border-slate-200 hover:border-slate-300 transition-colors"
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => { setCriadoDeFiltro(ontemStr()); setCriadoAteFiltro(ontemStr()); }}
                    className="text-xs rounded-full px-3 py-1 border bg-white text-slate-600 border-slate-200 hover:border-slate-300 transition-colors"
                  >
                    Ontem
                  </button>
                  <button
                    type="button"
                    onClick={() => { setCriadoDeFiltro(inicioSemanaStr()); setCriadoAteFiltro(todayStr()); }}
                    className="text-xs rounded-full px-3 py-1 border bg-white text-slate-600 border-slate-200 hover:border-slate-300 transition-colors"
                  >
                    Esta semana
                  </button>
                  <button
                    type="button"
                    onClick={() => { setCriadoDeFiltro(inicioMesStr()); setCriadoAteFiltro(todayStr()); }}
                    className="text-xs rounded-full px-3 py-1 border bg-white text-slate-600 border-slate-200 hover:border-slate-300 transition-colors"
                  >
                    Este mês
                  </button>
                </div>
              </div>

              <label className="block">
                <span className="text-xs text-slate-400">Tarefas</span>
                <select
                  value={tarefaFiltro}
                  onChange={(e) => setTarefaFiltro(e.target.value)}
                  className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="">Todas</option>
                  <option value="sem">Sem tarefas</option>
                  <option value="atrasada">Atrasadas</option>
                  <option value="hoje">De hoje</option>
                  <option value="futura">A vencer</option>
                </select>
              </label>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-400">Etapa</span>
                  <button
                    type="button"
                    onClick={() => { setEtapaMulti((v) => !v); if (etapaMulti) setEtapaFiltro((prev) => prev.slice(0, 1)); }}
                    className={`text-[11px] rounded-full px-2.5 py-0.5 border transition-colors ${
                      etapaMulti ? "bg-emerald-50 text-emerald-700 border-emerald-300" : "bg-white text-slate-500 border-slate-200 hover:border-slate-300"
                    }`}
                    title="Ligado: cada clique soma uma etapa. Desligado: cada clique escolhe só aquela etapa."
                  >
                    {etapaMulti ? "☑ Seleção múltipla" : "☐ Seleção múltipla"}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  <button
                    onClick={() => setEtapaFiltro([])}
                    className={`text-xs rounded-full px-3 py-1 border transition-colors ${
                      etapaFiltro.length === 0
                        ? "bg-slate-800 text-white border-slate-800"
                        : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                    }`}
                  >
                    Todas
                  </button>
                  {stages.map((s) => {
                    const active = etapaFiltro.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        onClick={() =>
                          setEtapaFiltro((prev) =>
                            etapaMulti
                              ? (prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id])
                              : (prev.length === 1 && prev[0] === s.id ? [] : [s.id])
                          )
                        }
                        className={`text-xs rounded-full px-3 py-1 border transition-colors ${
                          active
                            ? "bg-slate-800 text-white border-slate-800"
                            : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        {s.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="text-xs text-slate-400">Dias sem pagar nada</span>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {[["", "Todos"], ["1", "1 dia"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"], ["6", "6"], ["7", "7"], ["8", "+7"]].map(([v, t]) => (
                    <button key={v || "todos"} type="button" onClick={() => setSemPagarFiltro(v)} className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${semPagarFiltro === v ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"}`}>{t}</button>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-xs text-slate-400">Dias sem troca de mensagem (nem nossa, nem do cliente)</span>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {[["", "Todos"], ["1", "1+ dia"], ["2", "2+"], ["3", "3+"], ["5", "5+"], ["7", "7+"], ["15", "15+"], ["30", "30+"], ["nunca", "Nunca conversou"]].map(([v, t]) => (
                    <button key={v || "todos"} type="button" onClick={() => setSemMsgFiltro(v)} className={`text-xs rounded-full px-3 py-1.5 border transition-colors ${semMsgFiltro === v ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200 hover:border-slate-400"}`}>{t}</button>
                  ))}
                </div>
              </div>

              <label className="block">
                <span className="text-xs text-slate-400">Tempo parado na etapa</span>
                <select
                  value={tempoFiltro}
                  onChange={(e) => setTempoFiltro(e.target.value)}
                  className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="">Qualquer tempo</option>
                  <option value="3">Pelo menos 3 dias</option>
                  <option value="7">Pelo menos 7 dias</option>
                  <option value="15">Pelo menos 15 dias</option>
                  <option value="30">Pelo menos 30 dias</option>
                </select>
              </label>

              <div>
                <span className="text-xs text-slate-400">Entrou na etapa atual entre</span>
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <input
                    type="date"
                    value={etapaDeFiltro}
                    onChange={(e) => setEtapaDeFiltro(e.target.value)}
                    className="w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                  />
                  <input
                    type="date"
                    value={etapaAteFiltro}
                    onChange={(e) => setEtapaAteFiltro(e.target.value)}
                    className="w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                  />
                </div>
              </div>

              <label className="block">
                <span className="text-xs text-slate-400">Ordenar</span>
                <select
                  value={ordem}
                  onChange={(e) => setOrdem(e.target.value)}
                  className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="recentes">Mais recentes</option>
                  <option value="antigas">Mais antigas</option>
                  <option value="inadimplencia">Mais tempo inadimplente</option>
                  <option value="tempo_etapa">Mais tempo parado na etapa</option>
                  <option value="tempo_etapa_menos">Menos tempo parado na etapa</option>
                  <option value="etiqueta">Etiqueta (A-Z)</option>
                  <option value="regiao">Região / Estado (A-Z)</option>
                </select>
              </label>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-x-auto thin-scroll p-2 md:p-4">
        <div className="flex gap-3 md:gap-4 h-full items-start">
          {stages.map((stage) => {
            const isOver = overStage === stage.id;
            const visiveis = stage.contacts.filter(passaFiltro).sort((a, b) => {
              if (ordem === "inadimplencia") return diasInadimplente(b) - diasInadimplente(a);
              if (ordem === "tempo_etapa") return diasNaEtapa(b) - diasNaEtapa(a);
              if (ordem === "tempo_etapa_menos") return diasNaEtapa(a) - diasNaEtapa(b);
              // Sem etiqueta/estado vai pro fim da lista, não pro topo (string
              // vazia ordenaria antes de qualquer letra em localeCompare).
              if (ordem === "etiqueta") {
                const ta = a.tags?.[0]?.name || "";
                const tb = b.tags?.[0]?.name || "";
                if (!ta && !tb) return 0;
                if (!ta) return 1;
                if (!tb) return -1;
                return ta.localeCompare(tb, "pt-BR");
              }
              if (ordem === "regiao") {
                const ea = a.estado || "";
                const eb = b.estado || "";
                if (!ea && !eb) return 0;
                if (!ea) return 1;
                if (!eb) return -1;
                return ea.localeCompare(eb, "pt-BR");
              }
              const da = new Date(a.lastMessageAt || 0);
              const db = new Date(b.lastMessageAt || 0);
              return ordem === "recentes" ? db - da : da - db;
            });
            // Soma do que ainda falta receber (parcelas do ciclo atual não baixadas)
            // e contagem de atrasados/vencem hoje entre os leads visíveis nesta
            // coluna. Em Cravo o cliente já é considerado calote, mas o valor em
            // aberto ainda importa pra saber quanto tem represado ali.
            const mostraTotal = stage.name === "Recebimento" || stage.name === "Cravo" || stage.name === "Renovação";
            const totalAReceber = mostraTotal
              ? visiveis.reduce((sum, c) => sum + valorAReceber(c), 0)
              : 0;
            const totalRecebido = stage.name === "Pago" ? visiveis.reduce((sum, c) => sum + valorRecebido(c), 0) : 0;
            const qtdAtrasados =
              stage.name === "Recebimento" || stage.name === "Renovação"
                ? visiveis.filter((c) => situacaoContato(c) === "atrasado").length
                : 0;
            const qtdHoje =
              stage.name === "Recebimento" || stage.name === "Renovação"
                ? visiveis.filter((c) => situacaoContato(c) === "hoje").length
                : 0;
            return (
              <div
                key={stage.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  setOverStage(stage.id);
                }}
                onDragLeave={() => setOverStage((s) => (s === stage.id ? null : s))}
                onDrop={() => onDrop(stage.id)}
                className={`w-64 md:w-72 shrink-0 rounded-xl bg-slate-100/70 border transition-colors ${
                  isOver ? "border-emerald-400 bg-emerald-50" : "border-slate-200"
                }`}
              >
                {/* Cabeçalho da coluna */}
                <div className="flex flex-col gap-0.5 px-3 py-2.5 border-b border-slate-200">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ background: stage.color }}
                      />
                      <span className="font-medium text-sm text-slate-700">{stage.name}</span>
                      <span className="text-xs text-slate-400 bg-slate-200 rounded-full px-1.5">
                        {/* Coluna cortada (Venda perdida etc.) só tem parte dos leads carregada: com filtro/busca o
                            total do servidor não vale — mostra os que passam no filtro, com "+" se ainda há antigos. */}
                        {stage.cortada && !filtrosAtivosCount && !busca.trim()
                          ? stage.totalContatos
                          : `${visiveis.length}${stage.cortada && stage.totalContatos > stage.contacts.length ? "+" : ""}`}
                      </span>
                      {stage.acumulada && (
                        <span className="text-[10px] font-semibold text-amber-700 bg-amber-100 rounded-full px-1.5 py-0.5" title="Essa coluna passou do limite configurado">
                          acumulando
                        </span>
                      )}
                    </div>
                  </div>
                  {stage.name === "Liberação pagamento" && (
                    <div className="pl-[18px]">
                      <p className="text-xs text-sky-700 font-medium" title="Soma do Valor do capital dos cards desta coluna (respeita os filtros)">
                        A liberar: {money(visiveis.reduce((s, c) => s + (Number(c.valorCapital) || 0), 0))}
                      </p>
                    </div>
                  )}
                  {stage.name === "Pago" && (
                    <div className="pl-[18px]">
                      <p className="text-xs text-emerald-700 font-medium">Recebido: {money(totalRecebido)}</p>
                    </div>
                  )}
                  {mostraTotal && (
                    <div className="flex items-center gap-2 pl-[18px]">
                      <p className="text-xs text-emerald-700 font-medium">
                        A receber: {money(totalAReceber)}
                      </p>
                      {qtdAtrasados > 0 && (
                        <span className="text-[11px] text-red-600 font-medium">
                          {qtdAtrasados} atrasado{qtdAtrasados > 1 ? "s" : ""}
                        </span>
                      )}
                      {qtdHoje > 0 && (
                        <span className="text-[11px] text-amber-600 font-medium">
                          {qtdHoje} hoje
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {/* Cartões */}
                <div className="p-2 flex flex-col gap-2 min-h-[60px] max-h-[calc(100vh-220px)] overflow-y-auto thin-scroll">
                  {visiveis.slice(0, limiteColuna[stage.id] || 60).map((c) => {
                    const sit = situacaoContato(c);
                    const style = CARD_STYLE[sit] || CARD_STYLE.base;
                    // Lead em Recebimento sem nenhuma tarefa cadastrada — provavelmente
                    // o plano de cobrança não gerou as tarefas diárias; precisa de atenção.
                    const semTarefa = stage.name === "Recebimento" && (c.tasksCount || 0) === 0;
                    return (
                      <div
                        key={c.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", c.id);
                          e.dataTransfer.effectAllowed = "move";
                          setDragging({ contactId: c.id, fromStageId: stage.id });
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOverStage(null);
                        }}
                        onClick={() => setOpenId(c.id)}
                        title={semTarefa ? "Lead em Recebimento sem nenhuma tarefa cadastrada" : undefined}
                        className={`group relative rounded-lg border p-3 cursor-grab hover:shadow-sm transition-all active:cursor-grabbing ${style} ${
                          semTarefa ? "ring-2 ring-red-600" : ""
                        }`}
                        style={c.corCard ? { borderLeftWidth: 4, borderLeftColor: c.corCard } : undefined}
                      >
                        {c.fixado && (
                          <span className="absolute -top-1.5 -left-1.5 w-4 h-4 rounded-full bg-slate-700 text-white flex items-center justify-center shadow" title="Fixado no topo">
                            <Icone nome="check" className="w-2 h-2" />
                          </span>
                        )}
                        <div className="flex items-center gap-2.5">
                          <div className="relative w-8 h-8 shrink-0 rounded-full bg-emerald-100 text-emerald-700 text-xs font-semibold flex items-center justify-center">
                            {initials(c.name)}
                            {c.unreadCount > 0 && (
                              <span
                                title={`${c.unreadCount} mensagem${c.unreadCount === 1 ? "" : "s"} não lida${c.unreadCount === 1 ? "" : "s"}`}
                                className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] leading-4 text-center font-medium border-2 border-white"
                              >
                                {c.unreadCount > 99 ? "99+" : c.unreadCount}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-slate-800 truncate">{c.name}</p>
                          </div>
                          {c.semRespostaSLA && (
                            <span className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-orange-500 text-white" title="O cliente falou por último e ninguém respondeu dentro do prazo (Configurações → Operação)">
                              Sem resposta
                            </span>
                          )}
                          {semTarefa && (
                            <span className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-red-600 text-white">
                              Sem tarefa
                            </span>
                          )}
                          {!semTarefa && (sit === "atrasado" || sit === "hoje") && (
                            <span
                              className={`ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                                sit === "atrasado" ? "bg-red-500 text-white" : "bg-amber-400 text-white"
                              }`}
                            >
                              {sit === "atrasado" ? "Atrasado" : "Vence hoje"}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const r = e.currentTarget.getBoundingClientRect();
                              setMoveSubmenuId(null);
                              if (cardMenuId === c.id) {
                                setCardMenuId(null);
                              } else {
                                setCardMenuPos({ top: r.bottom + 4, left: Math.max(8, r.right - 176) });
                                setCardMenuId(c.id);
                              }
                            }}
                            className={`shrink-0 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded px-1 ${(semTarefa || sit === "atrasado" || sit === "hoje") ? "" : "ml-auto"}`}
                          >
                            ⋮
                          </button>
                        </div>

                        {/* Renderizado via portal (fora da coluna, que tem overflow-y-auto e
                            cortava esse menu — "Mover para" simplesmente não aparecia). */}
                        {cardMenuId === c.id && cardMenuPos && createPortal(
                          <>
                            <div className="fixed inset-0 z-30" onClick={() => { setCardMenuId(null); setMoveSubmenuId(null); }} />
                            <div
                              className="fixed z-40 bg-white border border-slate-200 rounded-xl shadow-lg py-1 w-44 text-sm max-h-64 overflow-y-auto thin-scroll"
                              style={{ top: cardMenuPos.top, left: cardMenuPos.left }}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <button onClick={() => { setCardMenuId(null); setAbrirTarefa(false); setOpenId(c.id); }} className="w-full text-left px-3 py-1.5 text-slate-600 hover:bg-slate-50">
                                Abrir
                              </button>
                              <button
                                onClick={() => setMoveSubmenuId((m) => (m === c.id ? null : c.id))}
                                className="w-full flex items-center justify-between px-3 py-1.5 text-slate-600 hover:bg-slate-50"
                              >
                                Mover para <span className="text-slate-300">{moveSubmenuId === c.id ? "︿" : "›"}</span>
                              </button>
                              {moveSubmenuId === c.id && (
                                <div className="bg-slate-50 border-y border-slate-100 py-1">
                                  {stages.filter((s) => s.id !== stage.id).map((s) => (
                                    <button
                                      key={s.id}
                                      onClick={() => { setCardMenuId(null); setMoveSubmenuId(null); moveContact(c.id, s.id); }}
                                      className="w-full text-left pl-6 pr-3 py-1.5 text-slate-600 hover:bg-slate-100 truncate"
                                    >
                                      {s.name}
                                    </button>
                                  ))}
                                </div>
                              )}
                              <button
                                onClick={() => { setCardMenuId(null); setAbrirTarefa(true); setOpenId(c.id); }}
                                className="w-full text-left px-3 py-1.5 text-slate-600 hover:bg-slate-50"
                              >
                                Criar tarefa
                              </button>
                              <button
                                onClick={() => { setCardMenuId(null); setRenovRapido({ id: c.id, name: c.name }); }}
                                className="w-full text-left px-3 py-1.5 text-slate-600 hover:bg-slate-50"
                              >
                                Renovação rápida
                              </button>
                              <button
                                onClick={() => { setCardMenuId(null); toggleFixado(c); }}
                                className="w-full text-left px-3 py-1.5 text-slate-600 hover:bg-slate-50"
                              >
                                {c.fixado ? "Desfixar do topo" : "Fixar no topo"}
                              </button>
                              <div className="px-3 py-1.5 flex items-center gap-1">
                                {CORES_CARD.map((cor) => (
                                  <button
                                    key={cor || "sem"}
                                    onClick={() => { setCardMenuId(null); setCorCard(c, cor); }}
                                    title={cor || "Sem cor"}
                                    className={`w-4 h-4 rounded-full border ${c.corCard === cor ? "ring-2 ring-offset-1 ring-slate-400" : "border-slate-200"}`}
                                    style={{ background: cor || "#fff" }}
                                  />
                                ))}
                              </div>
                              {duplicadosCount[c.id] > 0 && (
                                <button
                                  onClick={() => { setCardMenuId(null); abrirDuplicados(c); }}
                                  className="w-full text-left px-3 py-1.5 text-amber-600 hover:bg-amber-50"
                                >
                                  Possível duplicado ({duplicadosCount[c.id]})
                                </button>
                              )}
                              {souGestor && (
                                <button onClick={() => removeContact(c.id)} className="w-full text-left px-3 py-1.5 text-red-500 hover:bg-slate-50">
                                  Excluir
                                </button>
                              )}
                            </div>
                          </>,
                          document.body
                        )}
                        {stage.name === "Liberação pagamento" && Number(c.valorCapital) > 0 && (
                          <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700 bg-sky-50 border border-sky-200 rounded-md px-1.5 py-0.5" title="Valor do capital a liberar">
                            Liberar {money(Number(c.valorCapital))}
                          </div>
                        )}
                        {(c.tags || []).length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1.5">
                            {c.tags.map((t) => (
                              <span
                                key={t.id}
                                className="text-[10px] font-medium rounded-full px-1.5 py-0.5 text-white"
                                style={{ backgroundColor: t.color }}
                              >
                                {t.name}
                              </span>
                            ))}
                          </div>
                        )}
                        {c.phone && (
                          <p className="mt-2 text-xs text-slate-500 flex items-center gap-1">
                            <span className="text-emerald-500">●</span> {c.phone}
                            <span className="ml-auto flex items-center gap-1 shrink-0">
                              {c.genero && (
                                <span
                                  className={`text-[10px] font-medium rounded-full px-1.5 py-0.5 ${
                                    c.genero === "feminino" ? "bg-pink-50 text-pink-500" : "bg-sky-50 text-sky-600"
                                  }`}
                                  title={c.genero === "feminino" ? "Feminino" : "Masculino"}
                                >
                                  <Icone nome={c.genero === "feminino" ? "genero-f" : "genero-m"} className="w-2.5 h-2.5" />
                                </span>
                              )}
                              {tempoNaEtapa(c) && (
                                <span
                                  className={`flex items-center gap-0.5 text-[10px] font-medium rounded-full px-1.5 py-0.5 ${corTempo(c)}`}
                                  title={`Nesta etapa há ${tempoNaEtapa(c)}${c.entrouEtapaEm ? "" : " (contado desde a criação do lead)"}`}
                                >
                                  <Icone nome="relogio" className="w-2.5 h-2.5" /> {tempoNaEtapa(c)}
                                </span>
                              )}
                              {c.estado && (
                                <span className="flex items-center gap-0.5 text-[10px] font-medium bg-slate-100 text-slate-500 rounded-full px-1.5 py-0.5">
                                  <Icone nome="local" className="w-2.5 h-2.5" /> {c.estado}
                                </span>
                              )}
                              {c.tipoCliente && (
                                <span
                                  className="flex items-center justify-center w-4 h-4 text-[9px] font-bold bg-indigo-100 text-indigo-600 rounded-full shrink-0"
                                  title={{ uber: "Uber", motoboy: "Motoboy", comerciante: "Comerciante" }[c.tipoCliente] || c.tipoCliente}
                                >
                                  {{ uber: "U", motoboy: "M", comerciante: "C" }[c.tipoCliente] || "?"}
                                </span>
                              )}
                              {c.scoreComportamental != null && (
                                <span
                                  className={`px-1 h-4 flex items-center text-[9px] font-bold rounded shrink-0 ${c.scoreComportamental >= 70 ? "bg-emerald-100 text-emerald-700" : c.scoreComportamental >= 45 ? "bg-amber-100 text-amber-700" : "bg-red-100 text-red-700"}`}
                                  title={`Pontuação de pagamento: ${c.scoreComportamental}/100`}
                                >
                                  {c.scoreComportamental}
                                </span>
                              )}
                            </span>
                          </p>
                        )}
                        {(stage.name === "Recebimento" || stage.name === "Renovação") && (
                          <p className="mt-1 text-xs font-medium text-emerald-700">
                            A receber: {money(valorAReceber(c))}
                          </p>
                        )}
                      </div>
                    );
                  })}
                  {stage.cortada && stage.totalContatos > stage.contacts.length && (
                    <button
                      type="button"
                      onClick={() => carregarAntigas(stage.id)}
                      disabled={carregandoAntigas === stage.id}
                      className="text-xs text-slate-500 hover:bg-white rounded-lg py-2 border border-dashed border-slate-200 disabled:opacity-60"
                    >
                      {carregandoAntigas === stage.id ? "Carregando…" : `Carregar mais (${stage.totalContatos - stage.contacts.length} antigos)`}
                    </button>
                  )}
                  {visiveis.length > (limiteColuna[stage.id] || 60) && (
                    <button
                      type="button"
                      onClick={() => setLimiteColuna((l) => ({ ...l, [stage.id]: (l[stage.id] || 60) + 60 }))}
                      className="text-xs text-emerald-600 hover:bg-white rounded-lg py-2 border border-dashed border-slate-200"
                    >
                      Mostrar mais ({visiveis.length - (limiteColuna[stage.id] || 60)} restantes)
                    </button>
                  )}

                  {/* Form rápido de novo contato */}
                  {adding === stage.id ? (
                    <div className="bg-white rounded-lg border border-emerald-300 p-2 flex flex-col gap-2">
                      <input
                        autoFocus
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="Nome"
                        className="text-sm border border-slate-200 rounded px-2 py-1 outline-none focus:border-emerald-400"
                      />
                      <input
                        value={newPhone}
                        onChange={(e) => setNewPhone(e.target.value)}
                        placeholder="WhatsApp (5511...)"
                        className="text-sm border border-slate-200 rounded px-2 py-1 outline-none focus:border-emerald-400"
                      />
                      <div className="flex gap-2">
                        <button
                          onClick={() => createContact(stage.id)}
                          className="flex-1 bg-emerald-500 text-white text-sm rounded px-2 py-1 hover:bg-emerald-600"
                        >
                          Adicionar
                        </button>
                        <button
                          onClick={() => {
                            setAdding(null);
                            setNewName("");
                            setNewPhone("");
                          }}
                          className="text-slate-400 text-sm px-2 hover:text-slate-600"
                        >
                          Cancelar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      onClick={() => setAdding(stage.id)}
                      className="text-sm text-slate-400 hover:text-emerald-600 hover:bg-white rounded-lg py-1.5 transition-colors"
                    >
                      + Adicionar contato
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Rodapé com total (as colunas/cards já respeitam o filtro atual) */}
      <div className="flex items-center justify-end px-3 md:px-4 py-2 border-t border-slate-100 text-xs text-slate-500 shrink-0">
        Total de contatos: <span className="font-medium text-slate-700 ml-1">{totalContatos}</span>
      </div>


      {/* Motivo estruturado ao mover pra "Venda perdida" (item 13) — o backend
          recusa a mudança de etapa sem isso, então precisa desse passo. */}
      {campanhaMassaAberta && (
        <CampanhaMassaModal contactIds={leadsFiltrados.map((c) => c.id)} onClose={() => setCampanhaMassaAberta(false)} />
      )}

      {duplicadosDe && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setDuplicadosDe(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 mb-1">Possíveis cadastros duplicados</h3>
            <p className="text-xs text-slate-400 mb-3">Mesmo telefone ou CPF que "{duplicadosDe.contact.name}".</p>
            <ul className="divide-y divide-slate-50 max-h-64 overflow-y-auto thin-scroll">
              {duplicadosDe.lista.map((d) => (
                <li key={d.id} className="flex items-center justify-between py-2">
                  <div className="min-w-0">
                    <p className="text-sm text-slate-700 truncate">{d.name}</p>
                    <p className="text-[11px] text-slate-400">{d.phone || "sem telefone"} · {d.stage?.name}</p>
                  </div>
                  <button
                    onClick={() => mesclar(duplicadosDe.contact.id, d.id)}
                    className="shrink-0 text-xs bg-slate-800 text-white rounded-lg px-2.5 py-1 hover:bg-slate-700"
                  >
                    Mesclar aqui
                  </button>
                </li>
              ))}
              {duplicadosDe.lista.length === 0 && <li className="text-xs text-slate-400 py-2">Nenhum outro encontrado.</li>}
            </ul>
            <button onClick={() => setDuplicadosDe(null)} className="mt-3 text-sm text-slate-500">Fechar</button>
          </div>
        </div>
      )}

      {motivoPerdaPendente && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => { setMotivoPerdaPendente(null); setMotivoEscolhido(""); }}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 mb-1">Por que essa venda foi perdida?</h3>
            <p className="text-xs text-slate-400 mb-3">Ajuda a entender o padrão de quem não fecha.</p>
            {motivosPerda.length === 0 ? (
              <p className="text-xs text-amber-600 bg-amber-50 rounded-lg p-2.5">
                Nenhum motivo cadastrado ainda — cadastre em Configurações → Motivos de perda.
              </p>
            ) : (
              <select
                value={motivoEscolhido}
                onChange={(e) => setMotivoEscolhido(e.target.value)}
                className="w-full text-sm border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-emerald-400 mb-3"
              >
                <option value="">— Escolha o motivo —</option>
                {motivosPerda.map((m) => (<option key={m.id} value={m.nome}>{m.nome}</option>))}
              </select>
            )}
            <div className="flex gap-2 justify-end">
              <button onClick={() => { setMotivoPerdaPendente(null); setMotivoEscolhido(""); }} className="text-sm text-slate-500 px-3 py-1.5">Cancelar</button>
              <button
                disabled={!motivoEscolhido}
                onClick={() => {
                  const { contactId, toStageId } = motivoPerdaPendente;
                  setMotivoPerdaPendente(null);
                  moveContact(contactId, toStageId, false, motivoEscolhido);
                  setMotivoEscolhido("");
                }}
                className="text-sm bg-slate-800 text-white rounded-lg px-3.5 py-1.5 disabled:opacity-40"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}

      {renovRapido && (
        <RenovacaoRapida contactId={renovRapido.id} nome={renovRapido.name} onClose={() => setRenovRapido(null)} onDone={load} />
      )}

      {openId && (
        <ContactModal
          contactId={openId}
          abrirNovaTarefa={abrirTarefa}
          onClose={() => { setOpenId(null); setAbrirTarefa(false); }}
          onChanged={load}
        />
      )}

      {consultaCpfAberta && (
        <ConsultaCpfModal
          onClose={() => setConsultaCpfAberta(false)}
          onAbrirContato={(id) => {
            setConsultaCpfAberta(false);
            setOpenId(id);
          }}
        />
      )}
    </>
  );
}
