"use client";
import { numeroMaisUsado } from "@/lib/numeroMaisUsado";

import LigarHasos from "./LigarHasos";
import ModoPerturbacao from "./ModoPerturbacao";
import { fetchAvisando } from "@/lib/fetchAvisando";
import { pressLongo } from "./pressLongo";
import RenovacaoRapida from "./RenovacaoRapida";
import TarefaBarra from "./TarefaBarra";
import NotaChat from "./NotaChat";
import CalculadoraRapida from "./CalculadoraRapida";
import { rolarAteOFim } from "@/lib/rolar";
import { CHECKLIST_DOC } from "@/lib/checklistDoc";
import { memo, useEffect, useRef, useState, useCallback, useMemo } from "react";
import { resumoCobranca, valorParcelaAtual, parcelaAtrasada, gerarParcelas, NUM_PARCELAS, NUM_PARCELAS_15X, HONORARIOS_15X } from "@/lib/finance";
import { limiteEscalonado } from "@/lib/escalonamento";
import { validarCPF } from "@/lib/cpf";
import { UFS_BR } from "@/lib/ddd";
import MediaBubble, { MediaLightbox } from "./MediaBubble";
import CobrancaLead from "./CobrancaLead";
import ReferenciasContato from "./ReferenciasContato";
import CnpjCard from "./CnpjCard";
import MarcadorConferencia from "./MarcadorConferencia";
import PuxadasContato from "./PuxadasContato";
import Icone from "@/components/Icones";
import PixModal from "./PixModal";
import DocumentosPopup from "./DocumentosPopup";
import PuxadaAnexo from "./PuxadaAnexo";
import TimelineLead from "./TimelineLead";
import AgendarMensagemModal from "./AgendarMensagemModal";
import VideoChamadaCall from "./VideoChamadaCall";
import AcordoModal from "./AcordoModal";
import TarefaAtalhos, { tarefaPadrao, diaBR } from "./TarefaAtalhos";

// Linha do chat memoizada: digitar na caixa de mensagem re-renderiza o modal inteiro, mas as linhas (que não mudam) são puladas.
const LinhaTimeline = memo(function LinhaTimeline({ item, numbers, onEnviarCampo }) {
  return item.tipo === "atividade" ? (
              <p
                                className="self-center max-w-[90%] text-center text-[11px] text-slate-500 bg-slate-200/70 rounded-full px-3 py-1"
              >
                <span className="font-semibold">{item.ativ.usuario || "IA"}</span>
                {" "}
                {item.ativ.tipo === "etapa" ? item.ativ.detalhe : `alterou — ${item.ativ.detalhe}`}
                {" "}
                <span className="text-slate-400">· {fmtTime(item.ativ.createdAt)}</span>
              </p>
  ) : (
              <div
                                className={`group flex items-center gap-1 ${item.msg.fromMe ? "self-end justify-end" : "self-start justify-start"}`}
              >
                {(item.msg.body || "").trim() && (
                  <span className={`shrink-0 opacity-0 group-hover:opacity-100 transition-opacity ${item.msg.fromMe ? "order-first" : ""}`}>
                    <button
                      type="button"
                      title="Mandar pra um campo do lead"
                      onClick={() => onEnviarCampo(item.msg)}
                      className="w-6 h-6 flex items-center justify-center rounded-full text-slate-400 hover:text-emerald-600 hover:bg-slate-100 text-base leading-none"
                    >
                      ⋮
                    </button>
                  </span>
                )}
                <div
                  {...((item.msg.body || "").trim() ? pressLongo(() => onEnviarCampo(item.msg)) : {})}
                  className={`max-w-[80%] rounded-lg px-3 py-2 text-sm [-webkit-touch-callout:none] select-none md:select-text ${
                    item.msg.fromMe
                      ? "bg-emerald-500 text-white"
                      : "bg-white border border-slate-200 text-slate-700"
                  }`}
                >
                {item.msg.instance && numbers.length > 1 && (
                  <p className={`flex items-center gap-1 text-[10px] mb-0.5 ${item.msg.fromMe ? "text-emerald-100" : "text-slate-400"}`}>
                    <Icone nome="celular" className="w-2.5 h-2.5" /> {numberLabel(item.msg.instance, numbers)}
                  </p>
                )}
                {(item.msg.kind === "audio" || item.msg.kind === "image" || item.msg.kind === "document" || item.msg.kind === "location") && (
                  <MediaBubble message={item.msg} />
                )}
                {item.msg.kind !== "location" && item.msg.body && (
                  <p className="whitespace-pre-wrap break-words mt-1">{item.msg.body}</p>
                )}
                <span
                  className={`block text-[10px] mt-1 ${
                    item.msg.fromMe ? "text-emerald-100" : "text-slate-400"
                  }`}
                >
                  {fmtTime(item.msg.createdAt)}
                  {item.msg.fromMe && item.msg.status === "simulado" ? " • simulado" : ""}
                  {item.msg.fromMe && (item.msg.status === "falhou" || item.msg.status === "erro") ? " • falhou ao enviar" : ""}
                  {item.msg.fromMe && !["simulado", "falhou", "erro"].includes(item.msg.status) && (
                    <>
                      {" "}
                      <TicksEnvio status={item.msg.status} />
                    </>
                  )}
                  {item.msg.fromMe && item.msg.enviadoPor && (
                    <span className="inline-flex items-center gap-0.5 align-middle" title="Quem enviou">
                      {" · "}<Icone nome={["IA", "Automático", "Agendada"].includes(item.msg.enviadoPor) ? "robo" : item.msg.enviadoPor === "Celular" ? "celular" : "pessoa"} className="w-2.5 h-2.5" /> {item.msg.enviadoPor}
                    </span>
                  )}
                </span>
                </div>
              </div>
              );
});

function fmtTime(iso) {
  const d = new Date(iso);
  const data = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  return `${data} ${hora}`;
}

// ✓ enviado, ✓✓ cinza entregue, ✓✓ azul lido — igual ao WhatsApp e ao mesmo
// componente do components/ChatView.jsx (esse painel de dentro da ficha do
// lead tem a própria renderização de mensagem, separada do /chat).
function TicksEnvio({ status }) {
  if (status === "lido") return <span className="text-sky-300" title="Lido">✓✓</span>;
  if (status === "entregue") return <span title="Entregue">✓✓</span>;
  return <span title="Enviado">✓</span>;
}

const money = (n) =>
  "R$ " + Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" }) : "—";

// Dia da semana + data + hora em que o lead entrou no funil — usado nos
// relatórios pra cruzar inadimplência/recebimento com o dia de criação.
function fmtCriacao(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const diaSemana = d.toLocaleDateString("pt-BR", { weekday: "long" });
  const data = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
  const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
  return `${diaSemana.charAt(0).toUpperCase()}${diaSemana.slice(1)}, ${data} às ${hora}`;
}

function numberLabel(instance, numbers) {
  if (!instance) return null;
  const n = numbers.find((x) => x.instance === instance);
  return n ? n.label : instance;
}

// DateTime ISO -> "YYYY-MM-DD" (para <input type=date>)
const toDateInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : "");

// Telefone para copiar sem o 55 do Brasil (só DDD + número).
const semDdi = (v) => { const d = String(v || "").replace(/\D/g, ""); return d.length > 11 && d.startsWith("55") ? d.slice(2) : d; };

// Dia seguinte ao vencimento da última parcela do ciclo (pula domingo, que não tem cobrança) — "jogar para depois da última".
function depoisDaUltima(parcelas, ignorarId) {
  const datas = (parcelas || []).filter((p) => p.id !== ignorarId).map((p) => String(p.dueDate).slice(0, 10)).sort();
  if (!datas.length) return null;
  const d = new Date(datas[datas.length - 1] + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  if (d.getUTCDay() === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

// `embutido`: usado dentro do Chat — mostra só a coluna de dados (igual à do Kanban), sem o overlay e sem a coluna do WhatsApp.
export default function ContactModal({ contactId, onClose, onChanged, abrirNovaTarefa = false, embutido = false }) {
  const [contact, setContact] = useState(null);
  const [minim, setMinim] = useState({}); // bloco -> minimizado (sem chave = padrão pela etapa)
  // Contatos de referência (item 73) só podem ser editados por admin — quem
  // não é admin só vê/copia, não cadastra nem apaga (decisão consciente do
  // Renato: são dados sensíveis de terceiros, não do próprio lead).
  const [usuarioAtual, setUsuarioAtual] = useState(null);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => (r.ok ? r.json() : null)).then(setUsuarioAtual).catch(() => {});
  }, []);
  const isAdmin = usuarioAtual?.role === "admin";
  const [messages, setMessages] = useState([]);
  const [atividade, setAtividade] = useState([]);
  const [parcelas, setParcelas] = useState([]);
  // Item 173: 3 envios seguidos falhando (sem sucesso nem resposta entre eles)
  // é o único sinal indireto que o WhatsApp dá de que o número te bloqueou.
  const possivelBloqueio = useMemo(() => {
    const enviadas = messages.filter((m) => m.fromMe).slice(-3);
    return enviadas.length === 3 && enviadas.every((m) => m.status === "falhou" || m.status === "erro");
  }, [messages]);
  // Mensagens + atividade (campo/etapa) intercaladas por horário, igual
  // mensagem de sistema — mesmo padrão do ChatView (aba Chat).
  const timeline = useMemo(() => {
    const msgs = messages.map((m) => ({ tipo: "msg", createdAt: m.createdAt, msg: m }));
    const ativ = atividade.map((a) => ({ tipo: "atividade", createdAt: a.createdAt, ativ: a }));
    return [...msgs, ...ativ].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  }, [messages, atividade]);
  const [editandoBaixa, setEditandoBaixa] = useState(null); // { parcela, modo: "valor"|"desfazer", novoValor, motivo }
  // Confirmação de baixa (item que era window.confirm nativo): { parcela, passo: "juros"|"forma", comJuros }.
  // window.confirm/alert não abre em PWA instalado em modo standalone no iOS —
  // quem tinha o sistema adicionado à tela de início (o disfarce de calculadora
  // é justamente pensado pra isso) simplesmente não conseguia dar baixa: o
  // confirm() ficava mudo e a função nunca seguia adiante. Um modal próprio
  // não depende do navegador pra funcionar.
  const [confirmarPagamento, setConfirmarPagamento] = useState(null);
  const [pixAberto, setPixAberto] = useState(null); // parcela | null
  const [baixaParcialAberta, setBaixaParcialAberta] = useState(null); // parcela | null
  // Link de pagamento InfinitePay: { parcelaIds, rotulo, carregando, url, valor, erro, envio }
  const [linkPg, setLinkPg] = useState(null);
  async function gerarLinkPg(parcelaIds, rotulo, enviar = false) {
    setLinkPg((x) => ({ ...(x || {}), parcelaIds, rotulo, carregando: true, erro: "", envio: null }));
    const r = await fetch("/api/link-pagamento", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contactId, parcelaIds, enviar }) });
    const j = await r.json().catch(() => ({}));
    setLinkPg((x) => ({ ...(x || {}), parcelaIds, rotulo, carregando: false, ...(r.ok ? { url: j.url, valor: j.valor, envio: j.envio } : { erro: j.error || "Não foi possível gerar o link." }) }));
  }
  const [parcelaAvulsaAberta, setParcelaAvulsaAberta] = useState(null); // { valor, vencimento, descricao } | null
  const [salvandoAvulsa, setSalvandoAvulsa] = useState(false);
  const [editandoVencimento, setEditandoVencimento] = useState(null); // { parcela, novoVencimento, motivo } | null
  const [salvandoVencimento, setSalvandoVencimento] = useState(false);
  const [editandoHorario, setEditandoHorario] = useState(null); // { parcela, novoHorario, manterValorAtual } | null
  const [salvandoHorario, setSalvandoHorario] = useState(false);
  const [descontoAberto, setDescontoAberto] = useState(null); // { parcela, valorPedido, motivo } | null
  const [enviandoDesconto, setEnviandoDesconto] = useState(false);
  const [descontoMsg, setDescontoMsg] = useState("");
  const [enviarCampoMsg, setEnviarCampoMsg] = useState(null); // mensagem sendo mandada pra um campo do lead | null

  // Campos do lead que fazem sentido receber o texto de uma mensagem — igual
  // ao menu de "..." de cada mensagem no chat da aba de conversas.
  const CAMPOS_ENVIAR = [
    { chave: "notes", label: "Resumo do cliente" },
    { chave: "endereco", label: "Endereço" },
    { chave: "cpf", label: "CPF" },
    { chave: "pixChave", label: "Chave Pix" },
    { chave: "pixNomeCompleto", label: "Nome completo (Pix)" },
    { chave: "horarioRecebimento", label: "Horário de recebimento" },
    { chave: "name", label: "Nome do lead" },
  ];

  async function enviarParaCampo(campo) {
    const m = enviarCampoMsg;
    setEnviarCampoMsg(null);
    if (!m || !(m.body || "").trim()) return;
    const _r = await fetchAvisando(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [campo]: m.body.trim() }),
    }, "salvar");
    loadContact();
  }

  async function pedirDesconto() {
    if (!descontoAberto?.valorPedido || !descontoAberto?.motivo?.trim()) return;
    setEnviandoDesconto(true);
    setDescontoMsg("");
    const res = await fetch(`/api/parcelas/${descontoAberto.parcela.id}/desconto`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ valorPedido: Number(descontoAberto.valorPedido), motivo: descontoAberto.motivo.trim() }),
    });
    setEnviandoDesconto(false);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setDescontoMsg(d.error || "Erro ao pedir desconto."); return; }
    setDescontoAberto(null);
  }

  async function salvarParcelaAvulsa() {
    if (!parcelaAvulsaAberta?.valor || !parcelaAvulsaAberta?.vencimento) return;
    setSalvandoAvulsa(true);
    const res = await fetch(`/api/contacts/${contactId}/parcelas/avulsa`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parcelaAvulsaAberta),
    });
    setSalvandoAvulsa(false);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { alert(d.error || "Erro ao criar parcela."); return; }
    setParcelas((prev) => [...prev, d]);
    setParcelaAvulsaAberta(null);
  }

  async function salvarVencimento() {
    if (!editandoVencimento?.novoVencimento || !editandoVencimento?.motivo?.trim()) return;
    setSalvandoVencimento(true);
    const res = await fetch(`/api/parcelas/${editandoVencimento.parcela.id}/vencimento`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ novoVencimento: editandoVencimento.novoVencimento, motivo: editandoVencimento.motivo }),
    });
    setSalvandoVencimento(false);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { alert(d.error || "Erro ao alterar vencimento."); return; }
    setParcelas((prev) => prev.map((x) => (x.id === d.id ? d : x)));
    setEditandoVencimento(null);
  }

  // Cliente pediu outro horário de recebimento (pra não ficar "atrasado" por
  // causa do horário antigo) — muda o horário do contato e, se marcado,
  // trava o valor ATUAL da parcela clicada (com a multa que já tinha), pra
  // não cair de volta pro valor sem multa só porque o horário mudou.
  async function salvarHorario() {
    if (!editandoHorario?.novoHorario) return;
    setSalvandoHorario(true);
    const res = await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ horarioRecebimento: editandoHorario.novoHorario }),
    });
    if (!res.ok) {
      setSalvandoHorario(false);
      const d = await res.json().catch(() => ({}));
      alert(d.error || "Erro ao alterar horário.");
      return;
    }
    if (editandoHorario.manterValorAtual) {
      const valorAtual = editandoHorario.parcela.paid
        ? (editandoHorario.parcela.amountPago ?? editandoHorario.parcela.amount)
        : valorParcelaAtual(editandoHorario.parcela, undefined, multaOpts);
      const res2 = await fetch(`/api/parcelas/${editandoHorario.parcela.id}/fixar-valor`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ novoValor: valorAtual }),
      });
      const d2 = await res2.json().catch(() => ({}));
      if (res2.ok) setParcelas((prev) => prev.map((x) => (x.id === d2.id ? d2 : x)));
    }
    setSalvandoHorario(false);
    setEditandoHorario(null);
    loadContact();
  }
  const [valorParcial, setValorParcial] = useState("");
  const [enviandoParcial, setEnviandoParcial] = useState(false);

  async function confirmarBaixaParcial() {
    if (!baixaParcialAberta || !valorParcial || Number(valorParcial) <= 0) return;
    setEnviandoParcial(true);
    const res = await fetch(`/api/parcelas/${baixaParcialAberta.id}/baixa-parcial`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ valor: Number(valorParcial) }),
    });
    setEnviandoParcial(false);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { alert(d.error || "Erro ao registrar baixa parcial."); return; }
    // Item 162: sobra do pagamento pode ter quitado (total ou parcialmente) as
    // próximas parcelas — recarrega tudo em vez de só a que foi clicada.
    // Sobra que não coube em nenhuma parcela precisa ser dita em voz alta: o
    // dinheiro está com o cobrador e não vai virar lançamento sozinho.
    const avisoSobra = d.sobrouSemAplicar > 0
      ? `\n\nATENÇÃO: sobraram R$ ${d.sobrouSemAplicar} sem parcela em aberto pra aplicar. Esse valor NÃO foi lançado no caixa — devolva ao cliente ou lance à parte em Lançamentos.`
      : "";

    if (d.quitadasAdiantado?.length > 0) {
      const linhas = d.quitadasAdiantado.map((q) => `${q.number}ª parcela: R$ ${q.valor}${q.completou ? " (quitada)" : " (parcial)"}`);
      alert(`Sobrou dinheiro do pagamento e foi usado nas próximas parcelas:\n\n${linhas.join("\n")}${avisoSobra}`);
      await loadContact();
    } else {
      if (avisoSobra) alert(avisoSobra.trim());
      setParcelas((prev) => prev.map((x) => (x.id === baixaParcialAberta.id ? d.parcela : x)));
    }
    setBaixaParcialAberta(null);
    setValorParcial("");
  }
  const [documentosAberto, setDocumentosAberto] = useState(false);
  const [timelineAberta, setTimelineAberta] = useState(false);
  const [camposDef, setCamposDef] = useState([]);
  const [agendarAberto, setAgendarAberto] = useState(false);
  const [gerandoLinkVideo, setGerandoLinkVideo] = useState(false);
  const [videoChamadaAberta, setVideoChamadaAberta] = useState(null); // sessaoId | null
  const [calcAberta, setCalcAberta] = useState(false); // calculadora rápida (botão ao lado do envio)
  const [honorariosPct, setHonorariosPct] = useState(30);
  const [multaPct, setMultaPct] = useState(50);
  const [escalonamentoCfg, setEscalonamentoCfg] = useState(null);
  const [caloteAviso, setCaloteAviso] = useState(null);
  const [horaLimite, setHoraLimite] = useState("");
  const [form, setForm] = useState({});
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [error, setError] = useState("");
  const [cobrancaMsg, setCobrancaMsg] = useState("");
  const [recording, setRecording] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [users, setUsers] = useState([]);
  const [stagesList, setStagesList] = useState([]);
  const [moveErr, setMoveErr] = useState("");
  const [motivosPerda, setMotivosPerda] = useState([]);
  const [motivoPerdaAberto, setMotivoPerdaAberto] = useState(null); // stageId pendente | null
  const [motivoEscolhido, setMotivoEscolhido] = useState("");
  const [templates, setTemplates] = useState([]);
  const [tplCopied, setTplCopied] = useState(false);
  const [cpfCopiado, setCpfCopiado] = useState(false);
  const [pixChaveCopiada, setPixChaveCopiada] = useState(false);
  const [pixNomeCopiado, setPixNomeCopiado] = useState(false);
  const [enderecoCopiado, setEnderecoCopiado] = useState(false);
  const [cpfAnaliseCopiado, setCpfAnaliseCopiado] = useState(false);
  const [telefoneCopiadoId, setTelefoneCopiadoId] = useState(null);

  // Marcador OK/divergente de cada dado em "Dados pra conferência". "ok" também liga a caixa antiga (telefone do cliente, CPF, endereço).
  function marcarConferencia(chave, valor, boolKey) {
    setForm((f) => {
      const conf = { ...(f.conferencia || {}) };
      if (valor) conf[chave] = valor; else delete conf[chave];
      return { ...f, conferencia: conf, ...(boolKey ? { [boolKey]: valor === "ok" } : {}) };
    });
  }
  const [allTags, setAllTags] = useState([]);
  const [novaTag, setNovaTag] = useState("");
  const [encaminharLeadAberto, setEncaminharLeadAberto] = useState(false);
  const [suporteIaAberto, setSuporteIaAberto] = useState(false);
  // Botão "ampliar": o modal ocupa quase a tela toda (a lembrança fica no navegador).
  const [ampliado, setAmpliado] = useState(() => { try { return localStorage.getItem("contactModalAmpliado") === "1"; } catch { return false; } });
  const alternarAmpliado = () => setAmpliado((v) => { const n = !v; try { localStorage.setItem("contactModalAmpliado", n ? "1" : "0"); } catch {} return n; });
  const [suporteIaDescricao, setSuporteIaDescricao] = useState("");
  const [enviandoSuporteIa, setEnviandoSuporteIa] = useState(false);
  const [conversasInternas, setConversasInternas] = useState([]);
  const [convInternaAlvo, setConvInternaAlvo] = useState("");
  const [notaInterna, setNotaInterna] = useState("");
  const [pendenteDe, setPendenteDe] = useState("");
  const [enviandoInterno, setEnviandoInterno] = useState(false);
  const [criandoTag, setCriandoTag] = useState(false);
  const [contactTags, setContactTags] = useState([]);
  const [numbers, setNumbers] = useState([]);
  const [selectedInstance, setSelectedInstance] = useState("");
  const [cicloAtual, setCicloAtual] = useState(1);
  // No mobile, "Dados do contato" e o chat WhatsApp ficam empilhados — o
  // formulário sozinho já ocupa até 50% da tela, atrapalhando o chat. Fica
  // fechado por padrão e abre ao tocar na foto/ícone no cabeçalho do
  // WhatsApp (só no mobile; no desktop as duas colunas sempre aparecem lado
  // a lado, então isso não se aplica lá).
  const [dadosAbertoMobile, setDadosAbertoMobile] = useState(false);
  const [showHistorico, setShowHistorico] = useState(false);
  const [showRenegociadas, setShowRenegociadas] = useState(false);
  const [renovForm, setRenovForm] = useState({ valorCapital: "", pagamentoCapital: "", parcelas: 10 });
  const [renovando, setRenovando] = useState(false);
  const [tasks, setTasks] = useState([]);
  const [agendamentos, setAgendamentos] = useState([]);
  const [taskTypes, setTaskTypes] = useState([]);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [taskForm, setTaskForm] = useState(tarefaPadrao({ responsavel: "" }));
  const [taskFormErro, setTaskFormErro] = useState("");
  // Tipo padrão = Cobrança (sem opção "Sem tipo").
  useEffect(() => {
    if (taskForm.tipoId) return;
    const t = taskTypes.find((x) => /cobran/i.test(x.name));
    if (t) setTaskForm((p) => (p.tipoId ? p : { ...p, tipoId: t.id }));
  }, [taskForm.tipoId, taskTypes]);
  const [renovandoRapido, setRenovandoRapido] = useState(false);
  const [liberando1o, setLiberando1o] = useState(false);
  // 1º empréstimo em um clique: capital R$ 300, liberação agora e a lead vai para Recebimento (igual ao botão do Chat).
  async function primeiroEmprestimo() {
    if (liberando1o) return;
    const recebimento = stagesList.find((x) => x.name === "Recebimento");
    if (!recebimento) { alert("Etapa Recebimento não encontrada."); return; }
    if (!confirm(`Liberar o 1° empréstimo de R$ 300,00 para ${contact?.name || "esta lead"} e enviar para Recebimento? O cliente recebe o aviso de liberação.`)) return;
    setLiberando1o(true);
    try {
      const r1 = await fetch(`/api/contacts/${contactId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ valorCapital: 300, pagamentoCapital: new Date().toLocaleDateString("en-CA") }),
      });
      if (!r1.ok) { alert((await r1.json().catch(() => ({}))).error || "Não foi possível preencher o capital."); return; }
      const r2 = await fetch(`/api/contacts/${contactId}/move`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stageId: recebimento.id }),
      });
      const d2 = await r2.json().catch(() => ({}));
      if (!r2.ok) { alert(d2.error || "Não foi possível enviar para Recebimento."); return; }
      await loadContact();
      onChanged?.();
    } catch {
      alert("Sem conexão — confira a lead antes de tentar de novo.");
    } finally {
      setLiberando1o(false);
    }
  }
  const [tarefaModalAberta, setTarefaModalAberta] = useState(!!abrirNovaTarefa); // vindo de "Criar tarefa" no menu do card
  useEffect(() => { if (tarefaModalAberta) setTaskForm((f) => (f.dueDate < diaBR(0) ? { ...f, dueDate: diaBR(0) } : f)); }, [tarefaModalAberta]);
  const chatEnd = useRef(null);
  const fileInputRef = useRef(null);
  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);

  const loadTasks = useCallback(async () => {
    const data = await fetch(`/api/tasks?contactId=${contactId}`).then((r) => r.json()).catch(() => []);
    setTasks(Array.isArray(data) ? data : []);
  }, [contactId]);

  // Mensagens agendadas pra esse lead, direto no card — pra dar pra cancelar
  // sem precisar abrir outra tela procurando qual é a certa.
  const loadAgendamentos = useCallback(async () => {
    const data = await fetch(`/api/mensagens-agendadas?contactId=${contactId}`).then((r) => r.json()).catch(() => []);
    setAgendamentos((Array.isArray(data) ? data : []).filter((m) => !m.enviado));
  }, [contactId]);

  async function cancelarAgendamento(id) {
    if (!confirm("Cancelar esse agendamento?")) return;
    const _r = await fetchAvisando(`/api/mensagens-agendadas/${id}`, { method: "DELETE" }, "excluir");
    loadAgendamentos();
  }

  const loadContact = useCallback(async () => {
    const [res, cfg, ativ] = await Promise.all([
      fetch(`/api/contacts/${contactId}`),
      fetch("/api/config").then((r) => r.json()).catch(() => null),
      fetch(`/api/contacts/${contactId}/atividade`).then((r) => r.json()).catch(() => []),
      loadTasks(),
      loadAgendamentos(),
    ]);
    setAtividade(Array.isArray(ativ) ? ativ : []);
    const data = await res.json();
    setContact(data);
    setForm({
      name: data.name || "",
      phone: data.phone || "",
      notes: data.notes || "",
      valorCapital: data.valorCapital ?? "",
      pagamentoCapital: toDateInput(data.pagamentoCapital),
      pixChave: data.pixChave || "",
      pixNomeCompleto: data.pixNomeCompleto || "",
      checklistTelefoneBate: !!data.checklistTelefoneBate,
      checklistDivergenciaPrint: !!data.checklistDivergenciaPrint,
      checklistAntecedentes: !!data.checklistAntecedentes,
      checklistAntecedenteCriminal: !!data.checklistAntecedenteCriminal,
      checklistTelefoneClienteOk: !!data.checklistTelefoneClienteOk,
      checklistCpfOk: !!data.checklistCpfOk,
      checklistEnderecoOk: !!data.checklistEnderecoOk,
      conferencia: (() => { try { return data.conferencia ? JSON.parse(data.conferencia) : {}; } catch { return {}; } })(),
      comercioNaResidencia: !!data.comercioNaResidencia,
      checklistDocumentacao: (() => { try { return data.checklistDocumentacao ? JSON.parse(data.checklistDocumentacao) : {}; } catch { return {}; } })(),
      responsavel: data.responsavel || "",
      estado: data.estado || "",
      genero: data.genero || "",
      tipoCliente: data.tipoCliente || "",
      horarioRecebimento: data.horarioRecebimento || "",
      cpf: data.cpf || "",
      endereco: data.endereco || "",
      cnpj: data.cnpj || "",
      razaoSocial: data.razaoSocial || "",
      comercioDescricao: data.comercioDescricao || "",
      semVeiculo: !!data.semVeiculo,
      placaVeiculo: data.placaVeiculo || "",
      emailApp: data.emailApp || "",
      enderecoComercial: data.enderecoComercial || "",
      telefoneParente: data.telefoneParente || "",
      nomeParente: data.nomeParente || "",
      telefoneContato: data.telefoneContato || "",
      nomeContato: data.nomeContato || "",
      telefoneContato3: data.telefoneContato3 || "",
      nomeContato3: data.nomeContato3 || "",
      puxadaUrl: data.puxadaUrl || "",
      puxadaFileName: data.puxadaFileName || "",
      puxadaScore: data.puxadaScore ?? null,
      puxadaRisco: data.puxadaRisco || "",
      puxadaLimite: data.puxadaLimite ?? null,
      puxadaMotivos: data.puxadaMotivos || "",
      puxadaRenda: data.puxadaRenda ?? null,
      puxadaEmprestimos: data.puxadaEmprestimos ?? null,
      puxadaCcf: data.puxadaCcf ?? null,
      puxadaProcessos: data.puxadaProcessos ?? null,
      camposCustom: JSON.parse(data.camposCustom || "{}"),
    });
    setMessages(data.messages || []);
    setParcelas(data.parcelas || []);
    setContactTags((data.tags || []).map((t) => t.id));
    setCicloAtual(data.cicloAtual || 1);
    if (cfg?.honorariosPct != null) setHonorariosPct(cfg.honorariosPct);
    if (cfg?.multaPct != null) setMultaPct(cfg.multaPct);
    // Cliente não-uber com horário de recebimento próprio: multa/atraso passam
    // a valer a partir DESSE horário, não do limite geral (que continua
    // valendo pro uber e pra quem ainda não tem horário cadastrado).
    const horarioProprio = data.tipoCliente && data.tipoCliente !== "uber" ? data.horarioRecebimento : null;
    setHoraLimite(horarioProprio || cfg?.pagamentoHoraLimite || "");
    setEscalonamentoCfg(cfg?.escalonamentoAtivo ? cfg : null);
  }, [contactId]);

  useEffect(() => {
    loadContact();
  }, [loadContact]);

  // Usuários (responsável), etapas (mudar de coluna) e mensagens prontas
  useEffect(() => {
    fetch("/api/users").then((r) => r.json()).then((d) => setUsers(Array.isArray(d) ? d : [])).catch(() => {});
    fetch("/api/stages?leve=1")
      .then((r) => r.json())
      .then((d) => setStagesList(d.map((s) => ({ id: s.id, name: s.name }))))
      .catch(() => {});
    fetch("/api/templates").then((r) => r.json()).then((d) => setTemplates(Array.isArray(d) ? d : [])).catch(() => {});
    fetch("/api/tags").then((r) => r.json()).then((d) => setAllTags(Array.isArray(d) ? d : [])).catch(() => {});
    fetch("/api/task-types").then((r) => r.json()).then((t) => setTaskTypes(Array.isArray(t) ? t : [])).catch(() => {});
    fetch("/api/numbers").then((r) => r.json()).then((n) => setNumbers(Array.isArray(n) ? n : [])).catch(() => {});
    fetch("/api/campos-personalizados").then((r) => r.json()).then((c) => setCamposDef(Array.isArray(c) ? c : [])).catch(() => {});
    fetch("/api/motivos-perda").then((r) => r.json()).then((m) => setMotivosPerda(Array.isArray(m) ? m : [])).catch(() => {});
  }, []);

  // Número (instância) sugerido pro próximo envio: o último usado nesta
  // conversa — mas só define uma vez por contato aberto, pra não atrapalhar
  // se o usuário trocar manualmente enquanto o polling atualiza as mensagens.
  const instanceDefaultedForRef = useRef(null);
  useEffect(() => {
    instanceDefaultedForRef.current = null;
  }, [contactId]);
  useEffect(() => {
    if (instanceDefaultedForRef.current === contactId) return;
    // Padrão = número que MAIS enviou mensagem pra esse cliente (empate: o último usado; nunca enviamos: o que mais recebeu).
    const lastWithInstance = { instance: numeroMaisUsado(messages, numbers) };
    const fixo = numbers.find((n) => n.instance === contact?.numeroCobranca)?.instance;
    setSelectedInstance(fixo || lastWithInstance?.instance || numbers[0]?.instance || "");
    if (!contact) return; // espera o lead carregar (para respeitar o "Cobrando por")
    // As mensagens chegam junto com o lead: carregado o lead, trava. Antes só travava com mensagens, e num lead sem conversa
    // o "Enviar por" voltava sozinho para o 1º número a cada atualização, desfazendo a escolha da pessoa.
    instanceDefaultedForRef.current = contactId;
  }, [messages, contactId, numbers, contact?.numeroCobranca]);

  async function gerarLinkVideoChamada() {
    if (!contactId || gerandoLinkVideo) return;
    if (!confirm("Gerar link de vídeo chamada e mandar pro cliente agora?")) return;
    setGerandoLinkVideo(true);
    const res = await fetch(`/api/contacts/${contactId}/video-chamada-link`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instance: selectedInstance }),
    });
    const d = await res.json().catch(() => ({}));
    setGerandoLinkVideo(false);
    if (!res.ok) { alert(d.error || "Não foi possível gerar o link."); return; }
    if (d.message) setMessages((m) => [...m, d.message]);
    if (!d.mensagemEnviada) alert(`Não deu pra mandar pelo WhatsApp automaticamente. Copie e mande na mão:\n${d.link}`);
    onChanged?.();
    if (d.id) setVideoChamadaAberta(d.id);
  }

  // Escolhe uma mensagem pronta: texto → campo de envio; mídia/contato → envia direto
  async function pickTemplate(id) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;

    // Templates de mídia ou contato: envia direto ao clicar
    if (t.mediaType && t.mediaType !== "text") {
      setSending(true);
      setError("");
      const payload = { mediaType: t.mediaType, instance: selectedInstance };
      if (t.mediaType === "contact") {
        payload.contactName = t.contactName;
        payload.contactPhone = t.contactPhone;
      } else {
        payload.mediaUrl = t.mediaUrl;
        payload.mediaMimetype = t.mediaMimetype;
        payload.mediaFileName = t.mediaFileName;
        payload.body = t.body || "";
      }
      const res = await fetch(`/api/contacts/${contactId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      setSending(false);
      if (data.message) setMessages((m) => [...m, data.message]);
      if (!res.ok) { setError(data.error || "Falha ao enviar."); return; }
      setTplCopied(true);
      setTimeout(() => setTplCopied(false), 1500);
      return;
    }

    // Template de texto: joga no campo de envio
    setText(t.body);
    try {
      await navigator.clipboard.writeText(t.body);
      setTplCopied(true);
      setTimeout(() => setTplCopied(false), 1500);
    } catch {
      // sem clipboard (navegador antigo/HTTP) — o texto já foi pro campo de envio
    }
  }

  // Move o contato para outra etapa direto do card. Espelha o moveContact do
  // Kanban (drag-and-drop) — sem isso, mover por aqui só mostrava o erro sem
  // nunca oferecer como resolvê-lo (motivo da perda, forçar bloqueio de CPF...).
  async function changeStage(stageId, forcar = false, motivoPerda = null) {
    setMoveErr("");
    // salva os campos antes (capital/responsável) p/ as regras de movimentação valerem
    if (!forcar && !motivoPerda) {
      const _r = await fetchAvisando(`/api/contacts/${contactId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      }, "salvar");
    }
    const res = await fetch(`/api/contacts/${contactId}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stageId, forcar, motivoPerda }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if ((data.bloqueioCpf || data.escalonamentoExcedido) && !forcar) {
        if (confirm(`${data.error}\n\nForçar mesmo assim? (só administrador consegue)`)) {
          return changeStage(stageId, true, motivoPerda);
        }
        return;
      }
      if (data.precisaMotivoPerda) {
        setMotivoPerdaAberto(stageId);
        return;
      }
      setMoveErr(data.error || "Não foi possível mover o contato.");
      return;
    }
    loadContact();
    onChanged?.();
  }

  function confirmarMotivoPerda() {
    if (!motivoEscolhido || !motivoPerdaAberto) return;
    const stageId = motivoPerdaAberto;
    const motivo = motivoEscolhido;
    setMotivoPerdaAberto(null);
    setMotivoEscolhido("");
    changeStage(stageId, false, motivo);
  }

  // Ref sempre atualizada com o array de mensagens atual — o polling abaixo
  // lê daqui em vez de fechar sobre `messages` direto: como o efeito só
  // reinicia quando `contactId` muda (não a cada mensagem nova), ler
  // `messages` fechado no closure ficaria travado no valor de quando a
  // conversa abriu, e o "?desde=" nunca avançaria.
  const messagesRef = useRef(messages);
  useEffect(() => { messagesRef.current = messages; }, [messages]);

  // Polling leve para puxar mensagens recebidas pelo webhook. Incremental
  // (?desde=) igual o Chat já faz — sem isso, cada tick baixava a conversa
  // inteira de novo a cada 5s enquanto a ficha do lead ficasse aberta.
  useEffect(() => {
    let ciclos = 0;
    const t = setInterval(async () => {
      ciclos += 1;
      const completa = ciclos % 10 === 0; // 1 recarga cheia a cada 50s, pega apagada/lida
      const atuais = messagesRef.current;
      const ultima = atuais[atuais.length - 1]?.createdAt;
      const url = !completa && ultima
        ? `/api/contacts/${contactId}/messages?desde=${encodeURIComponent(ultima)}`
        : `/api/contacts/${contactId}/messages`;
      const res = await fetch(url);
      if (!res.ok) return;
      const novas = await res.json();
      if (completa || !ultima) {
        setMessages(novas);
      } else {
        setMessages((prev) => {
          const vistos = new Set(prev.map((m) => m.id));
          return [...prev, ...novas.filter((m) => !vistos.has(m.id))];
        });
      }
    }, embutido ? 30000 : 5000);
    return () => clearInterval(t);
  }, [contactId, embutido]);

  const hasScrolledRef = useRef(false);
  const lastMsgIdRef = useRef(null);
  useEffect(() => {
    if (!messages.length) return;
    const lastId = messages[messages.length - 1].id;
    if (hasScrolledRef.current && lastId === lastMsgIdRef.current) return; // polling sem mensagem nova — não mexe no scroll
    // Ao abrir o card, pula direto pro final (sem animação); mensagens novas rolam suave.
    rolarAteOFim(chatEnd.current, hasScrolledRef.current);
    hasScrolledRef.current = true;
    lastMsgIdRef.current = lastId;
  }, [messages]);

  async function saveContact() {
    const res = await fetch(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = await res.json().catch(() => null);
    // Sem essa checagem, um campo inválido em QUALQUER parte do formulário
    // (nome muito longo, endereço muito longo, campos personalizados grandes
    // demais...) fazia o PATCH inteiro falhar (400) mas o botão continuava
    // piscando "Salvo ✓" como se tivesse dado certo — inclusive campos
    // personalizados que a pessoa acabou de editar pareciam "não salvar".
    if (!res.ok) {
      alert(data?.error || "Não foi possível salvar. Confira os campos e tente de novo.");
      return;
    }
    setCaloteAviso(data?.caloteAviso || null);
    setSavedFlash(true);
    setTimeout(() => setSavedFlash(false), 1500);
    onChanged?.();
  }

  // (Re)gera as parcelas — salva o contato antes para garantir capital/data atualizados
  //
  // Nome DIFERENTE do `gerarParcelas` importado de @/lib/finance (a simulação
  // pura, sem rede, usada em parcelasSimuladas abaixo) DE PROPÓSITO: uma
  // function declaration com o MESMO nome dentro do componente blinda
  // (hoisting) o import inteiro pro corpo do componente inteiro. Foi
  // exatamente isso que causava o card de "Liberação pagamento" (ex.: Marllon)
  // gerar um loop infinito de PATCH+POST a cada render — `parcelasSimuladas`
  // chamava sem querer ESTA função (que ignora os argumentos e salva de
  // verdade) em vez da simulação, e o setParcelas(data) do fim disparava outro
  // render, que chamava de novo. Ver comentário em parcelasSimuladas.
  async function regerarParcelasNoServidor() {
    setCobrancaMsg("");
    const _r = await fetchAvisando(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    }, "salvar");
    const res = await fetch(`/api/contacts/${contactId}/parcelas`, { method: "POST" });
    const data = await res.json();
    if (!res.ok) {
      setCobrancaMsg(data.error || "Erro ao gerar parcelas.");
      return;
    }
    setParcelas(data);
  }

  // "Juntar parcelas": marca várias parcelas em aberto e dá baixa num valor só (aplicado a partir da 1ª marcada, nas seguintes em aberto).
  const [juntando, setJuntando] = useState(false);
  const [juntarSel, setJuntarSel] = useState([]);
  const [juntarModal, setJuntarModal] = useState(null); // { valor, dinheiro } | null
  const [enviandoJunto, setEnviandoJunto] = useState(false);
  const [acordoAberto, setAcordoAberto] = useState(false); // negociação (acordo parcelado do que está em aberto)

  async function confirmarBaixaJunta() {
    const marcadas = (contact?.parcelas || [])
      .filter((x) => juntarSel.includes(x.id) && !x.paid && !x.renegociada)
      .sort((a, b) => a.number - b.number);
    const v = Number(juntarModal?.valor);
    if (!marcadas.length || !(v > 0)) return;
    setEnviandoJunto(true);
    const res = await fetch(`/api/parcelas/${marcadas[0].id}/baixa-parcial`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ valor: v, formaPagamento: juntarModal.dinheiro ? "dinheiro" : "pix" }),
    });
    setEnviandoJunto(false);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { alert(d.error || "Erro ao registrar a baixa."); return; }
    const linhas = [];
    if (d.parcela) linhas.push(`${d.parcela.number}ª parcela: ${d.parcela.paid ? "quitada" : `recebido ${money(d.parcela.valorPago)}`}`);
    for (const q of d.quitadasAdiantado || []) linhas.push(`${q.number}ª parcela: R$ ${q.valor}${q.completou ? " (quitada)" : " (parcial)"}`);
    const aviso = d.sobrouSemAplicar > 0 ? "\n\n" + "ATENÇÃO: sobraram R$ " + d.sobrouSemAplicar + " sem parcela em aberto. Esse valor NÃO foi lançado no caixa." : "";
    if (linhas.length) alert("Baixa registrada:\n\n" + linhas.join("\n") + aviso);
    else if (aviso) alert(aviso.trim());
    setJuntarModal(null);
    setJuntando(false);
    setJuntarSel([]);
    loadContact();
    onChanged?.();
  }

  function togglePaid(p) {
    const vaiPagar = !p.paid;
    // Desmarcar uma baixa já registrada é uma ALTERAÇÃO — pede motivo antes
    // (fica logado em Configurações > Alterações).
    if (!vaiPagar) {
      setEditandoBaixa({ parcela: p, modo: "desfazer", novoValor: "", motivo: "" });
      return;
    }
    // Abre o modal de confirmação em vez de window.confirm() — ver o
    // comentário no estado confirmarPagamento sobre por que isso quebrava no
    // mobile. Só pergunta juros se a parcela estiver atrasada; senão pula
    // direto pra forma de pagamento.
    const atrasada = parcelaAtrasada(p, undefined, { multaPct, horaLimite });
    setConfirmarPagamento({ parcela: p, passo: atrasada ? "juros" : "forma", comJuros: null });
  }

  // Roda depois que a pessoa escolhe (no modal) juros e forma de pagamento —
  // antes disso vinha de dois window.confirm() em sequência.
  async function confirmarBaixaComPagamento(p, comJuros, formaPagamento, valorDigitado) {
    // O valor da baixa é o que a pessoa confirmou na tela (já vem preenchido com o valor da parcela); sem isso, o cálculo antigo.
    const digitado = valorDigitado != null && valorDigitado !== "" ? Number(valorDigitado) : null;
    const amountPago = digitado && digitado > 0 ? digitado : comJuros == null ? undefined : comJuros ? p.amount * (1 + Number(multaPct) / 100) : p.amount;
    setConfirmarPagamento(null);
    setParcelas((prev) => prev.map((x) => (x.id === p.id ? { ...x, paid: true, amountPago: amountPago ?? p.amount } : x)));
    const res = await fetch(`/api/parcelas/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paid: true, amountPago, formaPagamento }),
    });
    if (!res.ok) {
      // Item 152: alguém já deu baixa nessa parcela nesse meio tempo — desfaz
      // a marcação otimista e recarrega pra mostrar o estado real.
      setParcelas((prev) => prev.map((x) => (x.id === p.id ? p : x)));
      const d = await res.json().catch(() => ({}));
      alert(d.error || "Falha ao registrar a baixa.");
      loadContact();
    }
  }

  function abrirEdicaoValorBaixa(p) {
    setEditandoBaixa({ parcela: p, modo: "valor", novoValor: String(p.amountPago ?? p.amount), motivo: "" });
  }

  async function confirmarEdicaoBaixa() {
    if (!editandoBaixa) return;
    const motivo = editandoBaixa.motivo.trim();
    if (!motivo) return;
    const p = editandoBaixa.parcela;
    const paid = editandoBaixa.modo === "valor";
    const amountPago = paid ? Number(editandoBaixa.novoValor) : null;
    if (paid && (!amountPago || amountPago <= 0)) return;

    setParcelas((prev) => prev.map((x) => (x.id === p.id ? { ...x, paid, amountPago } : x)));
    const res = await fetch(`/api/parcelas/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paid, amountPago, motivo }),
    });
    if (!res.ok) {
      // reverte a mudança otimista se o servidor recusar (ex.: motivo vazio)
      setParcelas((prev) => prev.map((x) => (x.id === p.id ? p : x)));
      const d = await res.json().catch(() => ({}));
      alert(d.error || "Falha ao registrar a alteração.");
      return;
    }
    setEditandoBaixa(null);
  }

  async function createTask(e) {
    e.preventDefault();
    setTaskFormErro("");
    const dia = taskForm.dueDate || diaBR(0);
    const hora = taskForm.dueTime || "19:00";
    // Título não é mais obrigatório — sem nada digitado, usa o tipo
    // escolhido (ex.: "Ligar") como título, ou "Tarefa" se nem isso.
    const tipoEscolhido = taskTypes.find((t) => t.id === taskForm.tipoId);
    const title = taskForm.title.trim() || tipoEscolhido?.name || "Tarefa";
    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...taskForm, title, contactId, dueDate: `${dia}T${hora}:00`, repetir: taskForm.repetir ? { ate: taskForm.ate || "17:00", cadaMin: Number(taskForm.cadaMin) || 60, ateData: taskForm.ateData || undefined, soDiasUteis: !!taskForm.soDiasUteis } : undefined }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setTaskFormErro(d.error || "Não foi possível criar a tarefa.");
      return;
    }
    setTaskForm(tarefaPadrao({ responsavel: "" }));
    setShowTaskForm(false);
    setTarefaModalAberta(false);
    loadTasks();
    onChanged?.();
  }

  async function toggleTaskDone(t) {
    setTasks((prev) => prev.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)));
    const _r = await fetchAvisando(`/api/tasks/${t.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done: !t.done }),
    }, "salvar");
    onChanged?.();
  }

  async function removeTask(id) {
    if (!confirm("Excluir esta tarefa?")) return;
    const _r = await fetchAvisando(`/api/tasks/${id}`, { method: "DELETE" }, "excluir");
    loadTasks();
    onChanged?.();
  }

  async function send() {
    const body = text.trim();
    if (!body) return;
    setSending(true);
    setError("");
    const res = await fetch(`/api/contacts/${contactId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body, instance: selectedInstance }),
    });
    const data = await res.json().catch(() => ({}));
    setSending(false);
    if (data.message) setMessages((m) => [...m, data.message]);
    if (!res.ok) {
      setError(data.error || "Falha ao enviar.");
      return;
    }
    setText("");
  }

  // Envia um arquivo (áudio gravado, imagem ou documento) via WhatsApp
  async function uploadMedia(file, kind, caption = "") {
    setUploading(true);
    setError("");
    const fd = new FormData();
    fd.append("file", file);
    fd.append("kind", kind);
    fd.append("caption", caption);
    fd.append("instance", selectedInstance || "");
    const res = await fetch(`/api/contacts/${contactId}/media`, { method: "POST", body: fd });
    const data = await res.json().catch(() => ({}));
    setUploading(false);
    if (!res.ok) {
      setError(data.error || "Falha ao enviar o anexo.");
      return;
    }
    setMessages((m) => [...m, data.message]);
  }

  // Anexo: detecta o tipo pelo mime
  function onPickFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const kind = file.type.startsWith("image/")
      ? "image"
      : file.type.startsWith("audio/")
      ? "audio"
      : "document";
    uploadMedia(file, kind);
  }

  // Colar imagem (Ctrl+V) direto no campo de mensagem — mesmo padrão do Chat.
  function onPasteImage(e) {
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
    if (!item) return;
    e.preventDefault();
    const file = item.getAsFile();
    if (file) uploadMedia(file, "image");
  }

  // Gravação de áudio via microfone
  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (ev) => ev.data.size && chunksRef.current.push(ev.data);
      rec.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: "audio/webm" });
        const file = new File([blob], `audio-${Date.now()}.webm`, { type: "audio/webm" });
        uploadMedia(file, "audio");
        streamRef.current?.getTracks().forEach((t) => t.stop());
      };
      rec.start();
      recorderRef.current = rec;
      setRecording(true);
    } catch {
      setError("Não foi possível acessar o microfone.");
    }
  }

  function stopRecording() {
    recorderRef.current?.stop();
    setRecording(false);
  }

  async function renovar() {
    if (!renovForm.valorCapital || !renovForm.pagamentoCapital) {
      setCobrancaMsg("Preencha o capital e a data de pagamento da renovação.");
      return;
    }
    setRenovando(true);
    const res = await fetch(`/api/contacts/${contactId}/renovar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(renovForm),
    });
    setRenovando(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setCobrancaMsg(d.error || "Erro ao renovar.");
      return;
    }
    setRenovForm({ valorCapital: "", pagamentoCapital: "", parcelas: 10 });
    loadContact();
    onChanged?.();
  }

  async function toggleTag(tagId) {
    const has = contactTags.includes(tagId);
    setContactTags((prev) => (has ? prev.filter((id) => id !== tagId) : [...prev, tagId]));
    const _r = await fetchAvisando(`/api/contacts/${contactId}/tags`, {
      method: has ? "DELETE" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tagId }),
    }, "excluir");
    onChanged?.();
  }

  // Cria a etiqueta e já aplica nesta lead — sem isso era preciso sair pra
  // Configurações, criar lá e voltar. Etiqueta é global (compartilhada entre
  // todos os leads), por isso só admin cria: a API recusa os demais.
  async function criarEAplicarTag() {
    const nome = novaTag.trim();
    if (!nome) return;
    setCriandoTag(true);
    const res = await fetch("/api/tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: nome }),
    });
    const t = await res.json().catch(() => ({}));
    setCriandoTag(false);
    if (!res.ok) { alert(t.error || "Não foi possível criar a etiqueta."); return; }
    setAllTags((prev) => [...prev, t].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")));
    setNovaTag("");
    await toggleTag(t.id);
  }

  // Manda a lead pro chat interno pra equipe discutir. A mensagem carrega o
  // contactId, entao la ela vira um card clicavel que abre esta mesma ficha.
  async function abrirEncaminharLead() {
    setEncaminharLeadAberto(true);
    const d = await fetch("/api/chat-interno").then((r) => r.json()).catch(() => []);
    setConversasInternas(Array.isArray(d) ? d : []);
  }

  async function encaminharLead() {
    if (!convInternaAlvo) return;
    setEnviandoInterno(true);
    const res = await fetch(`/api/chat-interno/${convInternaAlvo}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: notaInterna, contactId, atribuidoAId: pendenteDe || null }),
    });
    setEnviandoInterno(false);
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { alert(d.error || "Não foi possível encaminhar."); return; }
    setEncaminharLeadAberto(false);
    setNotaInterna("");
    setConvInternaAlvo("");
    setPendenteDe("");
  }

  async function reportarErroIa() {
    setEnviandoSuporteIa(true);
    const res = await fetch("/api/suporte-ia", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contactId, descricao: suporteIaDescricao }),
    });
    setEnviandoSuporteIa(false);
    if (!res.ok) { alert("Não foi possível registrar."); return; }
    setSuporteIaAberto(false);
    setSuporteIaDescricao("");
  }

  async function removeContact() {
    if (!confirm("Remover este contato e todo o histórico?")) return;
    let res = await fetch(`/api/contacts/${contactId}`, { method: "DELETE" });
    if (res.status === 409) {
      const d = await res.json().catch(() => ({}));
      if (!d.temParcelasAbertas || !confirm(`${d.error}\n\nExcluir mesmo assim?`)) return;
      res = await fetch(`/api/contacts/${contactId}?force=1`, { method: "DELETE" });
    }
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      alert(d.error || "Não foi possível excluir.");
      return;
    }
    onChanged?.();
    onClose();
  }

  // Liga/desliga a IA pra este lead — atendimento manual assume a conversa.
  async function toggleIaPausada() {
    const iaPausada = !contact.iaPausada;
    setContact((c) => ({ ...c, iaPausada }));
    const _r = await fetchAvisando(`/api/contacts/${contactId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ iaPausada }),
    }, "salvar");
    onChanged?.();
  }

  // "Renovação" é cobrança de verdade igual a Recebimento (parcelas reais, com baixa).
  const isRecebimento = contact?.stage?.name === "Recebimento" || contact?.stage?.name === "Renovação";
  const emRecebimentoMin = isRecebimento;
  // Blocos que podem ser minimizados (Dados pra conferência, checklists, tarefas). Em Recebimento/Renovação começam minimizados.
  const estaMin = (k) => (k in minim ? minim[k] : emRecebimentoMin);
  const alternarMin = (k) => setMinim((m) => ({ ...m, [k]: !estaMin(k) }));
  // Painel de Cobrança (parcelas + renovação) também precisa aparecer em
  // "Pago": é exatamente aí que o ciclo já está quitado e o botão "Renovar
  // empréstimo" (com o limite de escalonamento do PRÓXIMO ciclo) deveria
  // aparecer — escondido só em "Recebimento", ninguém conseguia renovar sem
  // sair da ficha e voltar depois, e acabava editando "Valor do capital" no
  // topo por engano (que usa o limite do ciclo ATUAL, não do próximo, e
  // barra um valor que a renovação de verdade deixaria passar).
  // Todas as seções da ficha aparecem em qualquer etapa (pedido do Renato). A
  // Cobrança fica visível sempre que o lead já tem parcelas, mesmo em Venda
  // perdida/Cravo; sem parcelas, só nas etapas de cobrança (evita um painel
  // vazio com botões de gerar parcelas em lead que nem foi liberado).
  const mostraCobranca = isRecebimento || contact?.stage?.name === "Pago" || parcelas.length > 0;
  // Chave Pix e nome do titular só fazem sentido perto da hora de liberar o
  // capital — antes disso (Novo, Em conversa, Documentação) é ruído no card.
  // Inclui Recebimento e Pago (não só Análise/Liberação pagamento): mover PRA
  // "Liberação pagamento" exige a chave Pix já preenchida (ver
  // app/api/contacts/[id]/move), mas ela só ficava visível DEPOIS de já estar
  // nessa etapa — beco sem saída pra quem renova (o lead renovado passa por
  // Recebimento/Pago antes de voltar pra Liberação pagamento) e nunca tinha
  // preenchido a chave Pix antes: dava pra ver o erro pedindo a chave, mas
  // não tinha onde digitar ela.
  const mostraDadosPix = true;
  const emLiberacao = contact?.stage?.name === "Liberação pagamento";
  // As 10 parcelas simuladas usam a MESMA fórmula (lib/finance) que gera as
  // parcelas de verdade em "Recebimento" — se fossem duas contas separadas, a
  // data que o vendedor promete ao cliente podia não bater com a cobrança
  // real. Sem data de pagamento de capital ainda, simula a partir de hoje.
  // (É a função importada, pura e sem rede — não confundir com
  // regerarParcelasNoServidor acima, que salva de verdade.)
  const parcelasSimuladas = Number(form.valorCapital) > 0
    ? gerarParcelas(form.valorCapital, honorariosPct, form.pagamentoCapital || new Date().toLocaleDateString("en-CA"))
    : [];
  // Conferência do lead antes de avançar — só faz sentido enquanto ele ainda
  // está sendo analisado, por isso some depois que sai de "Análise".
  // O checklist de conferência (referências, CPF, endereço, antecedente) abre
  // já na DOCUMENTAÇÃO, não só na Análise: é nela que a equipe junta esses
  // dados: deixar pra Análise obrigava a passar o lead de etapa antes de ter
  // onde anotar o que já tinha coletado. Também fica visível em Vídeo
  // chamada/Recebimento/Pago/Cravo — pedido do Renato: quem atende nessas
  // etapas (ex.: o cobrador na vídeo chamada) precisa conferir os mesmos
  // dados sem o lead ter que "voltar" pra Documentação/Análise.
  const mostraChecklistAnalise = true;
  // Ciclo parcelado em 15x (renovação): honorários 120% e 15 parcelas.
  const nPlano = parcelas.filter((p) => (p.ciclo || 1) === cicloAtual && !p.renegociada && !p.deAcordo).length >= NUM_PARCELAS_15X ? NUM_PARCELAS_15X : NUM_PARCELAS;
  const pctPlano = nPlano === NUM_PARCELAS_15X ? HONORARIOS_15X : honorariosPct;
  const resumo = resumoCobranca(form.valorCapital, pctPlano, nPlano);
  // Limite de capital do ciclo atual, quando o escalonamento está ligado.
  const limiteCiclo = escalonamentoCfg ? limiteEscalonado(cicloAtual, escalonamentoCfg) : null;
  const acimaDoLimite = limiteCiclo != null && Number(form.valorCapital || 0) > limiteCiclo;
  const limiteProximoCiclo = escalonamentoCfg ? limiteEscalonado(cicloAtual + 1, escalonamentoCfg) : null;
  const multaOpts = { multaPct, horaLimite }; // multa por atraso + horário limite (config)
  // Renegociada = virou acordo, não é mais cobrança ativa — some da lista
  // principal (senão fica um "zumbi" com checkbox e vencimento vencido que
  // ninguém deve mais cobrar) e vai pra uma seção recolhida à parte, só pra
  // manter o rastro de que ela existiu.
  const parcelasAtuais = parcelas.filter((p) => (p.ciclo || 1) === cicloAtual && !p.renegociada);
  const parcelasRenegociadas = parcelas.filter((p) => (p.ciclo || 1) === cicloAtual && p.renegociada);
  const parcelasHistorico = parcelas.filter((p) => (p.ciclo || 1) < cicloAtual);
  const totalPago = parcelasAtuais.reduce((s, p) => s + (p.paid ? (p.amountPago != null ? p.amountPago : p.amount) : (p.valorPago || 0)), 0);
  const faltaQuitar = parcelasAtuais.filter((p) => !p.paid && !p.renegociada).reduce((s, p) => s + Math.max(0, p.amount - (p.valorPago || 0)), 0);
  // Mesmo cálculo, mas com multa/juros de atraso de cada parcela (igual ao valor mostrado na lista).
  const faltaQuitarJuros = parcelasAtuais.filter((p) => !p.paid && !p.renegociada).reduce((s, p) => s + Math.max(0, valorParcelaAtual(p, undefined, multaOpts) - (p.valorPago || 0)), 0);
  const todasPagas = parcelasAtuais.length > 0 && parcelasAtuais.every((p) => p.paid);

  function field(label, key, type = "text") {
    return (
      <label className="block">
        <span className="text-xs text-slate-400">{label}</span>
        <input
          type={type}
          value={form[key] || ""}
          onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))}
          className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-emerald-400"
        />
      </label>
    );
  }

  return (
    <div
      className={embutido ? "h-full" : "fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-0 md:p-4"}
      onClick={embutido ? undefined : onClose}
    >
      <div
        className={embutido ? "bg-white w-full h-full flex flex-col overflow-hidden" : `bg-white md:rounded-2xl shadow-xl w-full h-full ${ampliado ? "md:max-w-[98vw] md:h-[96vh]" : "md:max-w-5xl md:h-[85vh]"} flex flex-col md:flex-row overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Coluna esquerda: dados do contato — no mobile só aparece depois de
            tocar na foto no cabeçalho do WhatsApp (dadosAbertoMobile); no
            desktop (md:) sempre visível, lado a lado com o chat. */}
        <div className={embutido ? "w-full flex flex-col flex-1 min-h-0" : `w-full md:w-1/2 md:border-r border-b md:border-b-0 border-slate-200 ${dadosAbertoMobile ? "flex" : "hidden md:flex"} flex-col max-h-[50vh] md:max-h-none`}>
          <div className={embutido ? "hidden" : "px-5 py-4 border-b border-slate-200 flex items-center justify-between"}>
            <h2 className="font-semibold text-slate-800">Dados do contato</h2>
            <div className="flex items-center gap-3">
              <button
                onClick={alternarAmpliado}
                title={ampliado ? "Voltar ao tamanho normal" : "Aumentar a tela"}
                className="hidden md:flex items-center justify-center w-7 h-7 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                {ampliado ? "⤡" : "⤢"}
              </button>
              <button
                onClick={() => setDadosAbertoMobile(false)}
                className="md:hidden text-xs text-emerald-600 hover:text-emerald-700"
              >
                Ver chat
              </button>
              <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-xl leading-none">
                ×
              </button>
            </div>
          </div>
          <div className="p-5 flex flex-col gap-3 overflow-y-auto thin-scroll flex-1">
            <PuxadasContato key={contactId} contactId={contactId} cpfSalvo={contact?.cpf} cpfDigitado={form.cpf} />
            {field("Nome", "name")}
            {field("WhatsApp (ex.: 5511999998888)", "phone")}
            {numbers.length > 1 && (
              <CobrandoPor
                numbers={numbers}
                valor={contact?.numeroCobranca || ""}
                onChange={async (inst) => {
                  const antes = contact?.numeroCobranca || null;
                  setContact((c) => ({ ...c, numeroCobranca: inst || null }));
                  if (inst) setSelectedInstance(inst);
                  const r = await fetch(`/api/contacts/${contactId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ numeroCobranca: inst || "" }) }).catch(() => null);
                  if (!r?.ok) { setContact((c) => ({ ...c, numeroCobranca: antes })); alert("Não consegui salvar o número de cobrança."); }
                  else onChanged?.();
                }}
              />
            )}

            {contact?.stage && (
              <div className="block">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-slate-400">Etapa no funil</span>
                  <span className="text-xs font-semibold rounded-full px-2.5 py-0.5 text-white" style={{ backgroundColor: contact.stage.color || "#64748b" }}>{contact.stage.name}</span>
                </div>
                {(() => {
                  const idxAtual = stagesList.findIndex((x) => x.id === contact.stage.id);
                  return (
                    <div className="mt-2 flex w-full">
                      {stagesList.map((x, i) => {
                        const cor = x.color || "#64748b";
                        const feito = i <= idxAtual;
                        const atual = i === idxAtual;
                        return (
                          <button
                            key={x.id}
                            type="button"
                            title={x.name}
                            onClick={() => !atual && changeStage(x.id)}
                            className="group flex-1 min-w-0 flex flex-col items-center gap-1 px-px focus:outline-none"
                          >
                            <span className="relative block w-full h-1.5 rounded-full transition-colors group-hover:brightness-110" style={{ backgroundColor: feito ? cor : "#e2e8f0" }}>
                              <span
                                className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ${atual ? "w-3.5 h-3.5" : "w-2.5 h-2.5 group-hover:scale-125"} transition-transform`}
                                style={{ backgroundColor: feito ? cor : "#cbd5e1" }}
                              />
                            </span>
                            <span className={`w-full truncate text-center text-[9px] leading-tight ${atual ? "font-semibold text-slate-800" : "text-slate-400 group-hover:text-slate-700"}`}>{x.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })()}
                {moveErr && <p className="text-xs text-red-500 mt-1">{moveErr}</p>}
              </div>
            )}

            {/* Mensagens prontas — escolhe um modelo e joga no campo de envio */}
            <label className="block">
              <span className="text-xs text-slate-400 flex items-center gap-2">
                Mensagens prontas
                {tplCopied && <span className="text-emerald-600">copiado ✓</span>}
              </span>
              <select
                value=""
                onChange={(e) => {
                  pickTemplate(e.target.value);
                  e.target.value = "";
                }}
                disabled={templates.length === 0}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400 disabled:bg-slate-50 disabled:text-slate-400"
              >
                <option value="">
                  {templates.length ? "— Selecionar mensagem —" : "Nenhuma (cadastre em Configurações)"}
                </option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.title}</option>
                ))}
              </select>
            </label>

            {mostraChecklistAnalise && (
              <div className={`border border-slate-200 bg-slate-50/60 rounded-lg p-2.5 space-y-2 ${estaMin("conf") ? "[&>*:not(:first-child)]:hidden" : ""}`}>
                <button type="button" onClick={() => alternarMin("conf")} className="flex items-center gap-1 text-left text-xs font-semibold text-slate-600" title={estaMin("conf") ? "Expandir" : "Minimizar"}><span className="text-[9px] w-2.5">{estaMin("conf") ? "▸" : "▾"}</span>Dados pra conferência</button>

                <div className="space-y-1">
                  <span className="text-[11px] text-slate-400">Telefones</span>
                  {/* Cliente: só confere/copia (o número de verdade é editado no campo
                      WhatsApp lá em cima). Contato 1/2: EDITÁVEIS direto aqui — são os
                      mesmos telefoneParente/telefoneContato que a IA tenta preencher
                      sozinha (save_cadastro); quando ela erra ou não pega certo, dá pra
                      corrigir na mão sem precisar abrir outro lugar. */}
                  <div className="flex items-center gap-1.5 text-xs bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                    <span className="text-slate-400 shrink-0 w-16">Cliente</span>
                    <span className="flex-1 min-w-0 truncate">
                      {form.phone ? (
                        <>
                          <span className="text-slate-700">{form.phone}</span>
                          {contact?.name && <span className="text-slate-400"> — {contact.name}</span>}
                        </>
                      ) : (
                        <span className="text-slate-300 italic">pendente</span>
                      )}
                    </span>
                    {form.phone && (
                      <>
                        <MarcadorConferencia valor={form.conferencia?.telefoneCliente || (form.checklistTelefoneClienteOk ? "ok" : null)} onChange={(v) => marcarConferencia("telefoneCliente", v, "checklistTelefoneClienteOk")} />
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(semDdi(form.phone));
                              setTelefoneCopiadoId("cliente");
                              setTimeout(() => setTelefoneCopiadoId(null), 1500);
                            } catch {}
                          }}
                          title="Copiar telefone"
                          className="shrink-0 flex items-center justify-center text-slate-400 hover:text-emerald-600"
                        >
                          <Icone nome={telefoneCopiadoId === "cliente" ? "check" : "copiar"} className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                  {[
                    { chave: "telefoneParente", nomeChave: "nomeParente", rotulo: "Parente", placeholderNome: "nome do familiar" },
                    { chave: "telefoneContato", nomeChave: "nomeContato", rotulo: "Contato 2", placeholderNome: "nome da pessoa" },
                    { chave: "telefoneContato3", nomeChave: "nomeContato3", rotulo: "Contato 3", placeholderNome: "nome da pessoa" },
                  ].map((t) => (
                    <div key={t.chave} className="flex items-center gap-1.5 text-xs bg-white border border-slate-200 rounded-lg px-2 py-1.5">
                      <span className="text-slate-400 shrink-0 w-16">{t.rotulo}</span>
                      <div className="flex-1 min-w-0 flex flex-col">
                        <input
                          type="text"
                          value={form[t.nomeChave] || ""}
                          onChange={(e) => setForm((f) => ({ ...f, [t.nomeChave]: e.target.value }))}
                          placeholder={t.placeholderNome}
                          className="min-w-0 text-slate-700 placeholder:text-slate-300 placeholder:italic outline-none"
                        />
                        <input
                          type="text"
                          value={form[t.chave] || ""}
                          onChange={(e) => setForm((f) => ({ ...f, [t.chave]: e.target.value }))}
                          placeholder="telefone pendente"
                          className="min-w-0 text-slate-400 placeholder:text-slate-300 placeholder:italic outline-none"
                        />
                      </div>
                      {form[t.chave] && <MarcadorConferencia valor={form.conferencia?.[t.chave] || null} onChange={(v) => marcarConferencia(t.chave, v)} />}
                      {form[t.chave] && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(semDdi(form[t.chave]));
                              setTelefoneCopiadoId(t.chave);
                              setTimeout(() => setTelefoneCopiadoId(null), 1500);
                            } catch {}
                          }}
                          title="Copiar telefone"
                          className="shrink-0 flex items-center justify-center text-slate-400 hover:text-emerald-600"
                        >
                          <Icone nome={telefoneCopiadoId === t.chave ? "check" : "copiar"} className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <label className="block">
                  <span className="text-[11px] text-slate-400">CPF</span>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={form.cpf || ""}
                      onChange={(e) => setForm((f) => ({ ...f, cpf: e.target.value.replace(/\D/g, "").slice(0, 11) }))}
                      className="flex-1 min-w-0 text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                    />
                    {form.cpf && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(form.cpf);
                            setCpfAnaliseCopiado(true);
                            setTimeout(() => setCpfAnaliseCopiado(false), 1500);
                          } catch {}
                        }}
                        title="Copiar CPF"
                        className="shrink-0 flex items-center justify-center border border-slate-200 rounded px-2 py-1.5 text-slate-500 hover:text-emerald-600 hover:border-emerald-300"
                      >
                        <Icone nome={cpfAnaliseCopiado ? "check" : "copiar"} className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <MarcadorConferencia valor={form.conferencia?.cpf || (form.checklistCpfOk ? "ok" : null)} onChange={(v) => marcarConferencia("cpf", v, "checklistCpfOk")} />
                  </div>
                </label>

                <label className="block">
                  <span className="text-[11px] text-slate-400">CNPJ</span>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={form.cnpj || ""}
                      onChange={(e) => setForm((f) => ({ ...f, cnpj: e.target.value }))}
                      className="flex-1 min-w-0 text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                    />
                    {form.cnpj && (
                      <button
                        type="button"
                        onClick={() => { navigator.clipboard?.writeText(form.cnpj).catch(() => {}); }}
                        title="Copiar CNPJ"
                        className="shrink-0 flex items-center justify-center border border-slate-200 rounded px-2 py-1.5 text-slate-500 hover:text-emerald-600 hover:border-emerald-300"
                      >
                        <Icone nome="copiar" className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </label>

                <label className="block">
                  <span className="text-[11px] text-slate-400">Endereço residencial</span>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={form.endereco || ""}
                      onChange={(e) => setForm((f) => ({ ...f, endereco: e.target.value, ...(f.comercioNaResidencia ? { enderecoComercial: e.target.value } : {}) }))}
                      className="flex-1 min-w-0 text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                    />
                    {form.endereco && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(form.endereco);
                            setEnderecoCopiado(true);
                            setTimeout(() => setEnderecoCopiado(false), 1500);
                          } catch {}
                        }}
                        title="Copiar endereço"
                        className="shrink-0 flex items-center justify-center border border-slate-200 rounded px-2 py-1.5 text-slate-500 hover:text-emerald-600 hover:border-emerald-300"
                      >
                        <Icone nome={enderecoCopiado ? "check" : "copiar"} className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <MarcadorConferencia valor={form.conferencia?.endereco || (form.checklistEnderecoOk ? "ok" : null)} onChange={(v) => marcarConferencia("endereco", v, "checklistEnderecoOk")} />
                  </div>
                </label>

                <label className="block">
                  <span className="text-[11px] text-slate-400">Endereço comercial</span>
                  <input
                    type="text"
                    value={form.enderecoComercial || ""}
                    onChange={(e) => setForm((f) => ({ ...f, enderecoComercial: e.target.value }))}
                    disabled={!!form.comercioNaResidencia}
                    className="mt-0.5 w-full text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400 disabled:bg-slate-50 disabled:text-slate-500"
                  />
                  <span className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                    <input
                      type="checkbox"
                      checked={!!form.comercioNaResidencia}
                      onChange={(e) => setForm((f) => ({ ...f, comercioNaResidencia: e.target.checked, ...(e.target.checked ? { enderecoComercial: f.endereco || "" } : {}) }))}
                    />
                    Trabalha em casa — usar o endereço residencial como comercial
                  </span>
                </label>

                {/* Ficha cadastral extra (comerciante/Uber) — preenchida pelo cliente em
                    texto (manual ou pela IA via save_cadastro), Arthur confere aqui. */}
                {form.tipoCliente === "comerciante" && (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block col-span-2">
                      <span className="text-[11px] text-slate-400">Nome e tipo do comércio</span>
                      <input
                        type="text"
                        value={form.comercioDescricao || ""}
                        onChange={(e) => setForm((f) => ({ ...f, comercioDescricao: e.target.value }))}
                        placeholder="Ex.: Bar do Mané — bar"
                        className="mt-0.5 w-full text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                      />
                    </label>
                    <label className="block col-span-2">
                      <span className="text-[11px] text-slate-400">Razão social</span>
                      <input
                        type="text"
                        value={form.razaoSocial || ""}
                        onChange={(e) => setForm((f) => ({ ...f, razaoSocial: e.target.value }))}
                        className="mt-0.5 w-full text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                      />
                    </label>
                  </div>
                )}
                {form.tipoCliente === "comerciante" && (
                  <CnpjCard
                    key={`${contactId}-${form.cnpj || ""}`}
                    contactId={contactId}
                    cnpj={form.cnpj}
                    dadosIniciais={contact?.cnpjDados}
                    onPreencher={({ razaoSocial, enderecoComercial }) =>
                      setForm((f) => ({ ...f, razaoSocial: f.razaoSocial || razaoSocial || "", enderecoComercial: f.enderecoComercial || enderecoComercial || "" }))
                    }
                  />
                )}
                {(form.tipoCliente === "uber" || form.tipoCliente === "motoboy") && (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-[11px] text-slate-400">Placa do veículo</span>
                      <input
                        type="text"
                        value={form.placaVeiculo || ""}
                        onChange={(e) => setForm((f) => ({ ...f, placaVeiculo: e.target.value }))}
                        className="mt-0.5 w-full text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                      />
                    </label>
                    <label className="col-span-2 flex items-center gap-2 text-xs text-slate-600">
                      <input type="checkbox" checked={!!form.semVeiculo} onChange={(e) => setForm((f) => ({ ...f, semVeiculo: e.target.checked }))} className="accent-emerald-500" />
                      Sem veículo (bike / a pé) — pede o extrato de onde recebe as corridas
                    </label>
                    <label className="block">
                      <span className="text-[11px] text-slate-400">E-mail do app</span>
                      <input
                        type="text"
                        value={form.emailApp || ""}
                        onChange={(e) => setForm((f) => ({ ...f, emailApp: e.target.value }))}
                        className="mt-0.5 w-full text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                      />
                    </label>
                  </div>
                )}
                {/* Telefone de parente/outro contato: removido daqui a pedido do
                    Arthur (duplicava a seção "Contatos de referência" abaixo) —
                    o valor que a IA salva (telefoneParente/telefoneContato)
                    continua gravado no banco, só não aparece mais duas vezes na
                    tela. */}

                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!form.checklistAntecedenteCriminal}
                    onChange={(e) => setForm((f) => ({ ...f, checklistAntecedenteCriminal: e.target.checked }))}
                    className="mt-0.5"
                  />
                  Antecedente criminal
                </label>
              </div>
            )}

            {/* Dados pra liberar o pagamento — só em Análise/Liberação pagamento
                (é quando começa a fazer sentido pedir/conferir esses dados). */}
            {mostraDadosPix && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs text-slate-400">Chave Pix</span>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={form.pixChave || ""}
                      onChange={(e) => setForm((f) => ({ ...f, pixChave: e.target.value }))}
                      className="flex-1 min-w-0 text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                    />
                    {form.pixChave && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(form.pixChave);
                            setPixChaveCopiada(true);
                            setTimeout(() => setPixChaveCopiada(false), 1500);
                          } catch {}
                        }}
                        title="Copiar chave Pix"
                        className="shrink-0 flex items-center justify-center border border-slate-200 rounded px-2 py-1.5 text-slate-500 hover:text-emerald-600 hover:border-emerald-300 transition-colors"
                      >
                        <Icone nome={pixChaveCopiada ? "check" : "copiar"} className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </label>
                <label className="block">
                  <span className="text-xs text-slate-400">Nome completo (quem recebe)</span>
                  <div className="mt-0.5 flex items-center gap-1.5">
                    <input
                      type="text"
                      value={form.pixNomeCompleto || ""}
                      onChange={(e) => setForm((f) => ({ ...f, pixNomeCompleto: e.target.value }))}
                      className="flex-1 min-w-0 text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                    />
                    {form.pixNomeCompleto && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(form.pixNomeCompleto);
                            setPixNomeCopiado(true);
                            setTimeout(() => setPixNomeCopiado(false), 1500);
                          } catch {}
                        }}
                        title="Copiar nome"
                        className="shrink-0 flex items-center justify-center border border-slate-200 rounded px-2 py-1.5 text-slate-500 hover:text-emerald-600 hover:border-emerald-300 transition-colors"
                      >
                        <Icone nome={pixNomeCopiado ? "check" : "copiar"} className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </label>
              </div>
            )}

            {(() => {
              const tipo = form.tipoCliente === "motoboy" ? "uber" : form.tipoCliente;
              const itens = CHECKLIST_DOC[tipo];
              const marcados = form.checklistDocumentacao || {};
              return (
                <div className={`border border-sky-200 bg-sky-50/50 rounded-lg p-2.5 space-y-1.5 ${estaMin("checkdoc") ? "[&>*:not(:first-child)]:hidden" : ""}`}>
                  <button type="button" onClick={() => alternarMin("checkdoc")} className="flex items-center gap-1 text-left text-xs font-semibold text-sky-700" title={estaMin("checkdoc") ? "Expandir" : "Minimizar"}><span className="text-[9px] w-2.5">{estaMin("checkdoc") ? "▸" : "▾"}</span>Checklist de documentação{tipo === "comerciante" ? " — comerciante" : tipo === "uber" ? " — motorista de app" : ""}</button>
                  {itens ? itens.map(([chave, rotulo]) => (
                    <label key={chave} className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!marcados[chave]}
                        onChange={(e) => setForm((f) => ({ ...f, checklistDocumentacao: { ...(f.checklistDocumentacao || {}), [chave]: e.target.checked } }))}
                        className="mt-0.5"
                      />
                      {rotulo}
                    </label>
                  )) : (
                    <p className="text-[11px] text-slate-400">Escolha o tipo de cliente (comerciante ou motorista de app) para ver o checklist.</p>
                  )}
                </div>
              );
            })()}

            {mostraChecklistAnalise && (
              <div className={`border border-amber-200 bg-amber-50/50 rounded-lg p-2.5 space-y-1.5 ${estaMin("checkanalise") ? "[&>*:not(:first-child)]:hidden" : ""}`}>
                <button type="button" onClick={() => alternarMin("checkanalise")} className="flex items-center gap-1 text-left text-xs font-semibold text-amber-700" title={estaMin("checkanalise") ? "Expandir" : "Minimizar"}><span className="text-[9px] w-2.5">{estaMin("checkanalise") ? "▸" : "▾"}</span>Checklist da análise</button>
                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!form.checklistTelefoneBate}
                    onChange={(e) => setForm((f) => ({ ...f, checklistTelefoneBate: e.target.checked }))}
                    className="mt-0.5"
                  />
                  Telefone precisa bater o do cliente ou 2 pelo menos
                </label>
                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!form.checklistDivergenciaPrint}
                    onChange={(e) => setForm((f) => ({ ...f, checklistDivergenciaPrint: e.target.checked }))}
                    className="mt-0.5"
                  />
                  Divergência de print
                  {/* A IA marca isso sozinha quando o horário do print não bate com
                      o horário real de envio (>5min) — nesse caso o lead já foi
                      movido pra "Venda perdida" por suspeita de fraude. */}
                </label>
                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!form.checklistAntecedentes}
                    onChange={(e) => setForm((f) => ({ ...f, checklistAntecedentes: e.target.checked }))}
                    className="mt-0.5"
                  />
                  Antecedentes conferidos
                </label>
              </div>
            )}

            <label className="block">
              <span className="text-xs text-slate-400">Resumo do cliente</span>
              <textarea
                value={form.notes || ""}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                rows={4}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-emerald-400 resize-none"
              />
            </label>

            {/* Responsável pela lead — seletor dos usuários cadastrados */}
            <label className="block">
              <span className="text-xs text-slate-400">Responsável pela lead</span>
              <select
                value={form.responsavel ?? ""}
                onChange={(e) => setForm((f) => ({ ...f, responsavel: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
              >
                <option value="">— Sem responsável —</option>
                {users.map((u) => (
                  <option key={u.id} value={u.name}>{u.name}</option>
                ))}
                {/* mantém um valor antigo que não esteja na lista de usuários */}
                {form.responsavel && !users.some((u) => u.name === form.responsavel) && (
                  <option value={form.responsavel}>{form.responsavel}</option>
                )}
              </select>
            </label>

            {/* Estado do lead — a IA já preenche pelo DDD do telefone (ou pelo
                que o cliente contar na conversa); dá pra corrigir manualmente. */}
            <label className="block">
              <span className="flex items-center gap-1 text-xs text-slate-400"><Icone nome="local" className="w-3 h-3" /> Estado (UF)</span>
              <select
                value={form.estado || ""}
                onChange={(e) => setForm((f) => ({ ...f, estado: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
              >
                <option value="">— Não identificado —</option>
                {UFS_BR.map((uf) => (
                  <option key={uf} value={uf}>{uf}</option>
                ))}
              </select>
            </label>

            {/* Gênero do lead — a IA já preenche pelo nome; dá pra corrigir manualmente. */}
            <label className="block">
              <span className="text-xs text-slate-400">Gênero</span>
              <select
                value={form.genero || ""}
                onChange={(e) => setForm((f) => ({ ...f, genero: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
              >
                <option value="">— Não identificado —</option>
                <option value="masculino">Masculino</option>
                <option value="feminino">Feminino</option>
              </select>
            </label>

            {/* Tipo de cliente */}
            <label className="block">
              <span className="text-xs text-slate-400">Tipo de cliente</span>
              <select
                value={form.tipoCliente || ""}
                onChange={(e) => setForm((f) => ({ ...f, tipoCliente: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
              >
                <option value="">— Não identificado —</option>
                <option value="motoboy">Motoboy</option>
                <option value="uber">Uber</option>
                <option value="comerciante">Comerciante</option>
              </select>
            </label>

            {/* Horário de recebimento — só faz sentido pra quem não é uber (o
                uber usa o horário limite geral de Configurações). O lembrete
                diário desse cliente dispara 1h antes desse horário.
                Antes exigia "Tipo de cliente" JÁ preenchido pra aparecer —
                sem isso, dava pra ajustar o horário de um lead ainda sem
                tipo definido, e o campo simplesmente sumia da tela sem
                nenhum aviso do motivo (reportado pelo kbrito). Continua
                escondido só pra quem já é uber de verdade. */}
            {form.tipoCliente !== "uber" && (
              <label className="block">
                <span className="text-xs text-slate-400">Horário de recebimento</span>
                <input
                  type="time"
                  value={form.horarioRecebimento || ""}
                  onChange={(e) => setForm((f) => ({ ...f, horarioRecebimento: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                />
              </label>
            )}

            {/* Criação — quando o lead entrou no funil (dia da semana, data e hora). Só leitura. */}
            <div className="block">
              <span className="text-xs text-slate-400">Criação</span>
              <p className="mt-0.5 text-sm text-slate-600">{fmtCriacao(contact?.createdAt)}</p>
            </div>

            {/* CPF — a IA preenche sozinha ao ler um RG/CNH recebido; dá pra corrigir manualmente. */}
            <label className="block">
              <span className="text-xs text-slate-400">CPF</span>
              <div className="mt-0.5 flex items-center gap-1.5">
                <input
                  type="text"
                  value={form.cpf || ""}
                  onChange={(e) => setForm((f) => ({ ...f, cpf: e.target.value.replace(/\D/g, "").slice(0, 11) }))}
                  placeholder="Só números — a IA preenche pelo documento"
                  className="flex-1 min-w-0 text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                />
                {form.cpf && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(form.cpf);
                        setCpfCopiado(true);
                        setTimeout(() => setCpfCopiado(false), 1500);
                      } catch {}
                    }}
                    title="Copiar CPF"
                    className="shrink-0 flex items-center justify-center border border-slate-200 rounded px-2 py-1.5 text-slate-500 hover:text-emerald-600 hover:border-emerald-300 transition-colors"
                  >
                    <Icone nome={cpfCopiado ? "check" : "copiar"} className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {/* Só o dígito verificador — não confirma que a pessoa existe, mas
                  evita gastar consulta de puxada com CPF digitado errado. */}
              {form.cpf?.length === 11 && !validarCPF(form.cpf) && (
                <p className="text-[11px] text-red-500 mt-1">CPF inválido — confira os números antes de consultar a puxada.</p>
              )}
            </label>

            {/* Puxada (consulta de crédito / "ficha detetive forense") — já existia
                só no Chat, Arthur pediu pra também aparecer aqui na ficha do
                contato, pra o Hulk (ou quem revisar) achar sem precisar abrir o
                chat. */}
            {contactId && (
              <PuxadaAnexo
                contactId={contactId}
                cpf={form.cpf}
                puxadaUrl={form.puxadaUrl}
                puxadaFileName={form.puxadaFileName}
                puxadaScore={form.puxadaScore}
                puxadaRisco={form.puxadaRisco}
                puxadaLimite={form.puxadaLimite}
                puxadaMotivos={form.puxadaMotivos}
                puxadaRenda={form.puxadaRenda}
                puxadaEmprestimos={form.puxadaEmprestimos}
                puxadaCcf={form.puxadaCcf}
                puxadaProcessos={form.puxadaProcessos}
                onChange={(d) => setForm((f) => ({ ...f, ...d }))}
              />
            )}

            {/* Campos personalizados (item 67) — definidos em Configurações → Campos */}
            {camposDef.length > 0 && (
              <div className="border border-slate-200 rounded-lg p-2.5 space-y-2">
                <span className="text-xs font-medium text-slate-600">Campos adicionais</span>
                {camposDef.map((c) => (
                  <label key={c.chave} className="block">
                    <span className="text-[11px] text-slate-400">{c.label}</span>
                    {c.tipo === "opcoes" ? (
                      <select
                        value={form.camposCustom?.[c.chave] || ""}
                        onChange={(e) => setForm((f) => ({ ...f, camposCustom: { ...f.camposCustom, [c.chave]: e.target.value } }))}
                        className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                      >
                        <option value="">—</option>
                        {(c.opcoes || "").split(",").map((o) => o.trim()).filter(Boolean).map((o) => (<option key={o} value={o}>{o}</option>))}
                      </select>
                    ) : (
                      <input
                        type={c.tipo === "numero" ? "number" : c.tipo === "data" ? "date" : "text"}
                        value={form.camposCustom?.[c.chave] || ""}
                        onChange={(e) => setForm((f) => ({ ...f, camposCustom: { ...f.camposCustom, [c.chave]: e.target.value } }))}
                        className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-emerald-400"
                      />
                    )}
                  </label>
                ))}
              </div>
            )}

            {/* Puxada (consulta de crédito) em PDF — removida do card por
                pedido do usuário (por enquanto). Componente/rota seguem
                intactos, é só não renderizar aqui. */}

            <ReferenciasContato
              contactId={contactId}
              referencias={contact?.referencias}
              isAdmin={isAdmin}
              onChange={(lista) => setContact((c) => ({ ...c, referencias: lista }))}
            />

            <CobrancaLead contactId={contactId} contact={contact} onChanged={() => { loadContact(); onChanged?.(); }} />

            {/* Documentos e mídias — organizados por tipo (itens 68/69) */}
            <button
              type="button"
              onClick={() => setDocumentosAberto(true)}
              className="w-full flex items-center justify-between text-xs font-medium text-slate-600 border border-slate-200 rounded-lg p-2.5 hover:bg-slate-50"
            >
              <span className="flex items-center gap-1"><Icone nome="imagem" className="w-3.5 h-3.5" /> Documentos e mídias</span>
              <Icone nome="seta" className="w-3.5 h-3.5 text-slate-400 -rotate-90" />
            </button>

            {/* Linha do tempo unificada (item 66) */}
            <div className="border border-slate-200 rounded-lg p-2.5">
              <button
                type="button"
                onClick={() => setTimelineAberta((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-slate-600"
              >
                <span className="flex items-center gap-1"><Icone nome="documento" className="w-3.5 h-3.5" /> Linha do tempo</span>
                <Icone nome="seta" className={`w-3.5 h-3.5 text-slate-400 transition-transform ${timelineAberta ? "rotate-180" : ""}`} />
              </button>
              {timelineAberta && (
                <div className="mt-2">
                  <TimelineLead contactId={contactId} />
                </div>
              )}
            </div>

            {/* Mensagens agendadas — visível direto no card, pra dar pra
                cancelar sem precisar procurar em outra tela. */}
            {agendamentos.length > 0 && (
              <div className="border border-slate-200 rounded-lg p-2.5">
                <span className="text-xs font-medium text-slate-600 flex items-center gap-1">
                  <Icone nome="relogio" className="w-3.5 h-3.5" /> Mensagens agendadas ({agendamentos.length})
                </span>
                <ul className="mt-1.5 space-y-1.5">
                  {agendamentos.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-2 text-xs bg-slate-50 rounded-lg px-2 py-1.5">
                      <div className="min-w-0">
                        <p className="text-slate-500">{fmtTime(m.dataHora)}</p>
                        <p className="text-slate-700 truncate">
                          {m.template?.title || m.corpo || (m.midiaTipo === "audio" ? "🎤 Áudio" : m.midiaTipo === "image" ? "🖼️ Imagem" : "(mídia)")}
                        </p>
                      </div>
                      <button onClick={() => cancelarAgendamento(m.id)} className="text-red-500 hover:text-red-600 shrink-0">Cancelar</button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Tarefas do lead */}
            <div className={`border border-slate-200 rounded-lg p-2.5 ${estaMin("tarefas") ? "[&>*:not(:first-child)]:hidden" : ""}`}>
              <div className="flex items-center justify-between">
                <button type="button" onClick={() => alternarMin("tarefas")} className="flex items-center gap-1 text-left text-xs font-medium text-slate-600" title={estaMin("tarefas") ? "Expandir" : "Minimizar"}><span className="text-[9px] w-2.5">{estaMin("tarefas") ? "▸" : "▾"}</span>Tarefas ({tasks.filter((t) => !t.done).length} pendentes)</button>
                <button type="button" onClick={() => { setShowTaskForm((v) => !v); setTaskFormErro(""); }} className="text-xs text-emerald-600 hover:text-emerald-700">
                  {showTaskForm ? "Cancelar" : "+ Tarefa"}
                </button>
              </div>
              {showTaskForm && (
                <form onSubmit={createTask} className="mt-2 space-y-1.5">
                  <TarefaAtalhos taskTypes={taskTypes} setTaskForm={setTaskForm} compacto />
                  <input
                    value={taskForm.title}
                    onChange={(e) => setTaskForm((f) => ({ ...f, title: e.target.value }))}
                    placeholder="Título da tarefa"
                    className="w-full text-xs border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-emerald-400"
                  />
                  <select
                    value={taskForm.tipoId}
                    onChange={(e) => setTaskForm((f) => ({ ...f, tipoId: e.target.value }))}
                    className="w-full text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none"
                  >
                    {taskTypes.map((t) => (
                      <option key={t.id} value={t.id}>{t.emoji ? `${t.emoji} ` : ""}{t.name}</option>
                    ))}
                  </select>
                  <select
                    value={taskForm.responsavel}
                    onChange={(e) => setTaskForm((f) => ({ ...f, responsavel: e.target.value }))}
                    className="w-full text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none"
                  >
                    <option value="">— Segue o responsável do lead —</option>
                    {users.map((u) => (<option key={u.id} value={u.name}>{u.name}</option>))}
                  </select>
                  <div className="flex gap-1.5">
                    <input
                      type="date"
                      value={taskForm.dueDate}
                      onChange={(e) => setTaskForm((f) => ({ ...f, dueDate: e.target.value }))}
                      className="min-w-0 flex-1 text-xs border border-slate-200 rounded px-2 py-1.5"
                    />
                    <input
                      type="time"
                      value={taskForm.dueTime || "19:00"}
                      onChange={(e) => setTaskForm((f) => ({ ...f, dueTime: e.target.value }))}
                      className="min-w-0 w-24 shrink-0 text-xs border border-slate-200 rounded px-2 py-1.5"
                    />
                  </div>
                  {taskFormErro && <p className="text-[11px] text-red-500">{taskFormErro}</p>}
                  <button className="w-full bg-emerald-500 text-white rounded py-1.5 text-xs hover:bg-emerald-600">Criar tarefa</button>
                </form>
              )}
              {tasks.length > 0 && (
                <ul className="mt-2 divide-y divide-slate-100">
                  {tasks.map((t) => (
                    <li key={t.id} className="flex items-center gap-2 py-1.5">
                      <input type="checkbox" checked={t.done} onChange={() => toggleTaskDone(t)} className="accent-emerald-500 shrink-0" />
                      <span className="text-[10px] text-slate-400 shrink-0">
                        {new Date(t.dueDate).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }).replace(",", "")}
                      </span>
                      <span className={`text-xs flex-1 min-w-0 truncate ${t.done ? "text-slate-400 line-through" : "text-slate-600"}`}>{t.title}</span>
                      {t.tipo && (
                        <span className="text-[9px] font-medium rounded-full px-1.5 py-0.5 text-white shrink-0" style={{ backgroundColor: t.tipo.color }}>
                          {t.tipo.emoji ? `${t.tipo.emoji} ` : ""}{t.tipo.name}
                        </span>
                      )}
                      {/* Só mostra quando é diferente do responsável padrão do lead —
                          senão seria o mesmo selo repetido em toda tarefa da ficha. */}
                      {t.responsavel && (
                        <span className="text-[9px] font-medium rounded-full px-1.5 py-0.5 bg-slate-200 text-slate-600 shrink-0">{t.responsavel}</span>
                      )}
                      <button onClick={() => removeTask(t.id)} className="text-red-400 hover:text-red-600 shrink-0">×</button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Tags / Etiquetas */}
            {(allTags.length > 0 || isAdmin) && (
              <div>
                <span className="text-xs text-slate-400">Etiquetas</span>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {allTags.map((t) => {
                    const on = contactTags.includes(t.id);
                    return (
                      <button
                        type="button"
                        key={t.id}
                        onClick={() => toggleTag(t.id)}
                        className="text-[11px] font-medium rounded-full px-2 py-0.5 border transition-colors"
                        style={on ? { backgroundColor: t.color, borderColor: t.color, color: "#fff" } : { borderColor: "#e2e8f0", color: "#64748b" }}
                      >
                        {t.name}
                      </button>
                    );
                  })}
                  {allTags.length === 0 && !isAdmin && (
                    <span className="text-[11px] text-slate-400">Nenhuma etiqueta cadastrada.</span>
                  )}
                </div>
                {isAdmin && (
                  <div className="flex gap-1.5 mt-1.5">
                    <input
                      value={novaTag}
                      onChange={(e) => setNovaTag(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") { e.preventDefault(); criarEAplicarTag(); }
                      }}
                      placeholder="Nova etiqueta…"
                      className="flex-1 min-w-0 text-[11px] border border-slate-200 rounded px-2 py-1 outline-none focus:border-emerald-400"
                    />
                    <button
                      type="button"
                      onClick={criarEAplicarTag}
                      disabled={criandoTag || !novaTag.trim()}
                      className="shrink-0 text-[11px] bg-slate-800 text-white rounded px-2.5 py-1 hover:bg-slate-700 disabled:opacity-50"
                    >
                      {criandoTag ? "…" : "+ Criar"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Aviso de CPF que já deu calote em outro cadastro */}
            {caloteAviso && (
              <div className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                <Icone nome="alerta" className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Esse CPF já deu calote no cadastro <strong>{caloteAviso.name}</strong>
                  {caloteAviso.phone ? ` (${caloteAviso.phone})` : ""}. Avançar no funil vai exigir liberação de um administrador.
                </span>
              </div>
            )}

            {/* Dados financeiros do empréstimo */}
            <div className="border-t border-slate-100 pt-3 grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-slate-400">Valor do capital (R$)</span>
                <input
                  type="number"
                  step="0.01"
                  value={form.valorCapital ?? ""}
                  onChange={(e) => setForm((f) => ({ ...f, valorCapital: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-emerald-400"
                />
                {limiteCiclo != null && (
                  <span className={`block text-[10px] mt-0.5 ${acimaDoLimite ? "text-red-600 font-medium" : "text-slate-400"}`}>
                    Limite do ciclo {cicloAtual}: {money(limiteCiclo)}
                    {acimaDoLimite ? " — acima do limite, precisa de admin" : ""}
                  </span>
                )}
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">Pagamento de capital</span>
                <input
                  type="date"
                  value={form.pagamentoCapital || ""}
                  onChange={(e) => setForm((f) => ({ ...f, pagamentoCapital: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-emerald-400"
                />
              </label>
            </div>

            {/* Liberação pagamento: o vendedor precisa saber AGORA quanto o
                cliente vai pagar por dia (a seção de Cobrança abaixo só
                aparece em Recebimento, quando as parcelas já existem) e
                precisa da chave Pix à mão pra fazer a transferência. */}
            {(emLiberacao || Number(form.valorCapital) > 0) && (
              <div className="border border-sky-200 bg-sky-50/50 rounded-lg p-3 mt-1 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-sky-800">Liberação do pagamento</h3>
                  <span className="text-xs text-slate-400">honorários {pctPlano}%</span>
                </div>

                {resumo.capital > 0 ? (
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500 mb-1">Simulação (o que o cliente vai pagar)</p>
                    <div className="grid grid-cols-2 gap-y-1 text-xs text-slate-600 bg-white rounded border border-slate-200 p-2">
                      <span>Capital liberado</span>
                      <span className="text-right font-medium">{money(resumo.capital)}</span>
                      <span>Honorários ({pctPlano}%)</span>
                      <span className="text-right font-medium">{money(resumo.honorarios)}</span>
                      <span className="text-slate-800 font-semibold">Total a pagar</span>
                      <span className="text-right font-semibold text-sky-700">{money(resumo.total)}</span>
                      <span className="text-slate-800 font-semibold">Parcela (10× diárias)</span>
                      <span className="text-right font-semibold text-sky-700">{money(resumo.valorParcela)}</span>
                    </div>
                    {parcelasSimuladas.length > 0 && (
                      <ul className="mt-2 bg-white rounded border border-slate-200 divide-y divide-slate-100">
                        {parcelasSimuladas.map((p) => (
                          <li key={p.number} className="flex items-center justify-between px-2 py-1 text-xs">
                            <span className="text-slate-500">
                              {p.number}ª · {fmtDate(p.dueDate)}
                            </span>
                            <span className="font-medium text-slate-700">{money(p.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <p className="text-[10px] text-slate-400 mt-1">
                      De segunda a sábado, a 1ª no dia seguinte à liberação
                      {form.pagamentoCapital ? "" : " (simulado a partir de hoje — preencha \"Pagamento de capital\" pra ver as datas reais)"}.
                      As parcelas só são criadas de verdade quando o lead entra em &quot;Recebimento&quot;.
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                    Preencha o <strong>Valor do capital</strong> acima pra ver a simulação das parcelas.
                  </p>
                )}

                <div
                  ref={(el) => {
                    // Ao abrir um lead em "Liberação pagamento", rola até "Pix pra transferir" (chave, recebedor e valor), uma vez por
                    // abertura — antes parava no campo da chave Pix lá em cima, longe do valor a transferir.
                    if (!el || !emLiberacao || el.dataset.rolou) return;
                    el.dataset.rolou = "1";
                    setTimeout(() => el.scrollIntoView({ block: "end", behavior: "smooth" }), 350);
                  }}
                >
                  <p className="text-[11px] font-semibold text-slate-500 mb-1">Pix pra transferir</p>
                  {form.pixChave ? (
                    <div className="bg-white rounded border border-slate-200 p-2 space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] text-slate-400">Chave</p>
                          <p className="text-sm text-slate-800 break-all">{form.pixChave}</p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(form.pixChave);
                              setPixChaveCopiada(true);
                              setTimeout(() => setPixChaveCopiada(false), 1500);
                            } catch {}
                          }}
                          title="Copiar chave Pix"
                          className="shrink-0 flex items-center justify-center border border-slate-200 rounded px-2 py-1.5 text-slate-500 hover:text-emerald-600 hover:border-emerald-300"
                        >
                          <Icone nome={pixChaveCopiada ? "check" : "copiar"} className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="border-t border-slate-100 pt-1.5">
                        <p className="text-[10px] text-slate-400">Recebedor</p>
                        <p className="text-sm text-slate-800 truncate">
                          {form.pixNomeCompleto || <span className="text-amber-600">nome não informado</span>}
                        </p>
                      </div>
                      <div className="border-t border-slate-100 pt-1.5">
                        <p className="text-[10px] text-slate-400">Valor a transferir</p>
                        <p className="text-base font-semibold text-emerald-600">{money(resumo.capital)}</p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded p-2">
                      Sem chave Pix cadastrada — preencha em &quot;Chave Pix&quot; acima. Sem ela o lead nem
                      consegue ir pra esta etapa.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Seção de cobrança — aparece em "Recebimento" e "Pago" (pra dar pra renovar) */}
            {mostraCobranca && (
              <div className="border border-emerald-200 bg-emerald-50/40 rounded-lg p-3 mt-1">
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-sm font-semibold text-emerald-700">Cobrança</h3>
                  <span className="text-xs text-slate-400">honorários {pctPlano}%</span>
                </div>

                <div className="grid grid-cols-2 gap-y-1 text-xs text-slate-600 mb-3">
                  <span>Capital</span>
                  <span className="text-right font-medium">{money(resumo.capital)}</span>
                  <span>Honorários ({pctPlano}%)</span>
                  <span className="text-right font-medium">{money(resumo.honorarios)}</span>
                  <span className="text-slate-800 font-semibold">Total a receber</span>
                  <span className="text-right font-semibold text-emerald-700">{money(resumo.total)}</span>
                  <span>Parcela (10× diárias)</span>
                  <span className="text-right font-medium">{money(resumo.valorParcela)}</span>
                  {parcelasAtuais.length > 0 && (
                    <>
                      <span className="text-red-600 font-semibold">Falta quitar</span>
                      <span className="text-right font-semibold text-red-600">{money(faltaQuitar)}</span>
                      <span className="text-red-700 font-bold">Falta quitar com juros</span>
                      <span className="text-right font-bold text-red-700">{money(faltaQuitarJuros)}</span>
                    </>
                  )}
                </div>

                <button
                  onClick={regerarParcelasNoServidor}
                  className="w-full text-xs bg-emerald-500 text-white rounded py-1.5 hover:bg-emerald-600 mb-1"
                >
                  {parcelas.length ? "Atualizar parcelas" : "Gerar 10 parcelas"}
                </button>
                {parcelas.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setParcelaAvulsaAberta({ valor: "", vencimento: new Date().toLocaleDateString("en-CA"), descricao: "" })}
                    className="w-full text-[11px] text-slate-500 hover:text-emerald-600 mb-2"
                  >
                    + Adicionar parcela avulsa (taxa extra, multa acordada...)
                  </button>
                )}
                {cobrancaMsg && <p className="text-xs text-red-500 mb-2">{cobrancaMsg}</p>}

                {cicloAtual > 1 && (
                  <p className="text-[11px] text-slate-400 mb-1">Ciclo atual: {cicloAtual} (renovação {cicloAtual - 1})</p>
                )}
                {parcelasAtuais.length > 0 && (
                  <>
                    {parcelasAtuais.some((x) => !x.paid) && (
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <button
                          type="button"
                          onClick={() => { setJuntando((v) => !v); setJuntarSel([]); }}
                          className={juntando ? "text-slate-500 hover:text-slate-700" : "text-emerald-600 hover:text-emerald-700 font-medium"}
                        >
                          {juntando ? "Cancelar" : "Juntar parcelas e dar baixa"}
                        </button>
                        {juntando ? (
                          <span className="text-slate-400">marque as parcelas em aberto</span>
                        ) : (
                          <button type="button" onClick={() => setAcordoAberto(true)} className="text-amber-600 hover:text-amber-700 font-medium" title="Negociar: acordo parcelado do que está em aberto">
                            Negociação
                          </button>
                        )}
                      </div>
                    )}
                    <ul className="divide-y divide-emerald-100 text-xs">
                      {parcelasAtuais.map((p) => {
                        const atrasada = parcelaAtrasada(p, undefined, multaOpts);
                        // Ponto de equilíbrio (item 106): parcela em que o capital
                        // emprestado volta pro caixa — antes dela, cliente que
                        // some ainda dá prejuízo.
                        const noPontoEquilibrio = !p.deAcordo && p.number === Math.ceil(nPlano / (1 + pctPlano / 100));
                        return (
                        <li key={p.id} className="flex items-center justify-between py-1.5">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={juntando ? juntarSel.includes(p.id) : p.paid}
                              disabled={juntando && p.paid}
                              onChange={() => (juntando ? setJuntarSel((sel) => (sel.includes(p.id) ? sel.filter((i) => i !== p.id) : [...sel, p.id])) : togglePaid(p))}
                              className="accent-emerald-500"
                            />
                            <span className={p.paid ? "line-through text-slate-400" : "text-slate-600"}>
                              {p.number}ª · {fmtDate(p.dueDate)}
                            </span>
                            {p.paid && p.paidAt && (
                              <span className="text-[10px] text-emerald-600 bg-emerald-50 rounded-full px-1.5 py-0.5 shrink-0" title="Data em que a baixa foi registrada">
                                pago {new Date(p.paidAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}
                              </span>
                            )}
                            {!p.paid && (
                              <button
                                type="button"
                                onClick={(e) => { e.preventDefault(); setEditandoVencimento({ parcela: p, novoVencimento: String(p.dueDate).slice(0, 10), motivo: "" }); }}
                                title="Mudar o vencimento (pede motivo)"
                                className="text-slate-300 hover:text-emerald-600"
                              >
                                <Icone nome="calendario" className="w-3 h-3" />
                              </button>
                            )}
                            {noPontoEquilibrio && (
                              <span title="Capital investido volta a partir daqui" className="text-[10px] font-semibold bg-violet-100 text-violet-700 rounded-full px-1.5 py-0.5">
                                capital volta
                              </span>
                            )}
                            {atrasada && (
                              <span className="text-[10px] font-semibold bg-red-500 text-white rounded-full px-1.5 py-0.5">
                                +{multaPct}%
                              </span>
                            )}
                          </label>
                          <span className="flex items-center gap-1.5">
                            {!p.paid && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => gerarLinkPg([p.id], `parcela ${p.number}ª`)}
                                  title="Gerar link de pagamento (InfinitePay) — a baixa sai sozinha quando o cliente pagar"
                                  className="text-emerald-400 hover:text-emerald-600"
                                >
                                  <Icone nome="link" className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setBaixaParcialAberta(p)}
                                  title="Registrar baixa parcial"
                                  className="text-amber-400 hover:text-amber-600"
                                >
                                  <Icone nome="repetir" className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setDescontoAberto({ parcela: p, valorPedido: "", motivo: "" }); setDescontoMsg(""); }}
                                  title="Mudar valor desta parcela — menor ou maior, aplica na hora"
                                  className="text-violet-400 hover:text-violet-600"
                                >
                                  <Icone nome="lapis" className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditandoHorario({ parcela: p, novoHorario: form.horarioRecebimento || horaLimite || "", manterValorAtual: true })}
                                  title="Mudar horário de recebimento (ex.: cliente pediu outro horário pra não ficar atrasado)"
                                  className="text-sky-400 hover:text-sky-600"
                                >
                                  <Icone nome="relogio" className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            <span className={`font-medium ${p.paid ? "text-emerald-600" : atrasada ? "text-red-600" : "text-slate-700"}`}>
                              {money(p.paid ? (p.amountPago ?? p.amount) : valorParcelaAtual(p, undefined, multaOpts))}
                            </span>
                            {!p.paid && p.valorPago > 0 && (
                              <span className="text-[10px] text-amber-600 bg-amber-50 rounded-full px-1.5 py-0.5" title="Já pago desta parcela — o valor acima já é só o que falta">
                                {money(p.valorPago)} pago
                                {p.valorPagoEm && ` em ${new Date(p.valorPagoEm).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}`}
                                {" "}· falta {money(Math.max(0, valorParcelaAtual(p, undefined, multaOpts) - p.valorPago))}
                              </span>
                            )}
                            {p.paid && (
                              <button
                                type="button"
                                onClick={() => abrirEdicaoValorBaixa(p)}
                                title="Mudar o valor dessa baixa (pede motivo)"
                                className="text-slate-300 hover:text-emerald-600"
                              >
                                <Icone nome="lapis" className="w-3 h-3" />
                              </button>
                            )}
                          </span>
                        </li>
                        );
                      })}
                    </ul>
                    <p className="text-xs text-slate-500 mt-2 text-right">
                      Recebido: <span className="font-semibold text-emerald-700">{money(totalPago)}</span> / {money(resumo.total)}
                    </p>
                    {juntando && juntarSel.length > 0 && (() => {
                      const marcadas = parcelasAtuais.filter((x) => juntarSel.includes(x.id) && !x.paid);
                      const total = marcadas.reduce((sum, x) => sum + Math.max(0, valorParcelaAtual(x, undefined, multaOpts) - (x.valorPago || 0)), 0);
                      return (
                        <button
                          type="button"
                          onClick={() => setJuntarModal({ valor: total.toFixed(2), dinheiro: false })}
                          className="mt-1 w-full text-xs bg-emerald-500 text-white rounded-lg py-1.5 hover:bg-emerald-600"
                        >
                          Dar baixa em valor único · {marcadas.length} parcela{marcadas.length > 1 ? "s" : ""} · {money(total)}
                        </button>
                      );
                    })()}
                    {juntando && juntarSel.length > 0 && (() => {
                      const marcadas = parcelasAtuais.filter((x) => juntarSel.includes(x.id) && !x.paid);
                      if (!marcadas.length) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => gerarLinkPg(marcadas.map((x) => x.id), `parcelas ${marcadas.map((x) => x.number + "ª").join(", ")}`)}
                          className="mt-1 w-full text-xs border border-emerald-300 text-emerald-700 rounded-lg py-1.5 hover:bg-emerald-50"
                        >
                          Gerar link de pagamento · {marcadas.length} parcela{marcadas.length > 1 ? "s" : ""}
                        </button>
                      );
                    })()}

                    {/* Renovação — aparece só quando todas as parcelas do ciclo estão pagas */}
                    {todasPagas && (
                      <div className="mt-3 pt-3 border-t border-emerald-100 space-y-2">
                        <p className="text-xs font-medium text-emerald-700">Ciclo {cicloAtual} quitado — cliente pronto pra renovar</p>
                        <p className="text-[11px] text-slate-500">
                          Cliente que renova costuma pagar bem melhor que o primeiro empréstimo.
                          {limiteProximoCiclo != null && (
                            <>
                              {" "}Pelo escalonamento, o ciclo {cicloAtual + 1} libera até <strong>{money(limiteProximoCiclo)}</strong>
                              {" "}({NUM_PARCELAS}x de <strong>{money(resumoCobranca(limiteProximoCiclo, honorariosPct).valorParcela)}</strong>).
                            </>
                          )}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="block">
                            <span className="text-[11px] text-slate-400">Novo capital (R$)</span>
                            <input
                              type="number"
                              step="0.01"
                              value={renovForm.valorCapital}
                              onChange={(e) => setRenovForm((f) => ({ ...f, valorCapital: e.target.value }))}
                              className="mt-0.5 w-full text-xs border border-slate-200 rounded px-2 py-1 outline-none focus:border-emerald-400"
                            />
                            {limiteProximoCiclo != null && (
                              <button
                                type="button"
                                onClick={() => setRenovForm((f) => ({ ...f, valorCapital: String(limiteProximoCiclo) }))}
                                className="text-[10px] text-emerald-600 hover:underline mt-0.5"
                              >
                                usar {money(limiteProximoCiclo)}
                              </button>
                            )}
                          </label>
                          <label className="block">
                            <span className="text-[11px] text-slate-400">Data de pagamento</span>
                            <input
                              type="date"
                              value={renovForm.pagamentoCapital}
                              onChange={(e) => setRenovForm((f) => ({ ...f, pagamentoCapital: e.target.value }))}
                              className="mt-0.5 w-full text-xs border border-slate-200 rounded px-2 py-1 outline-none focus:border-emerald-400"
                            />
                          </label>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px]">
                          <span className="text-slate-400">Parcelas:</span>
                          {[NUM_PARCELAS, NUM_PARCELAS_15X].map((n) => (
                            <button
                              key={n}
                              type="button"
                              onClick={() => setRenovForm((f) => ({ ...f, parcelas: n }))}
                              className={`rounded px-2 py-0.5 border ${renovForm.parcelas === n ? "bg-emerald-600 text-white border-emerald-600" : "border-slate-200 text-slate-600 hover:border-emerald-400"}`}
                            >
                              {n}x{n === NUM_PARCELAS_15X ? ` (honorários ${HONORARIOS_15X}%)` : ""}
                            </button>
                          ))}
                        </div>
                        {Number(renovForm.valorCapital) > 0 && (() => {
                          const n = renovForm.parcelas === NUM_PARCELAS_15X ? NUM_PARCELAS_15X : NUM_PARCELAS;
                          const r = resumoCobranca(renovForm.valorCapital, n === NUM_PARCELAS_15X ? HONORARIOS_15X : honorariosPct, n);
                          return <p className="text-[11px] text-slate-500">{n}x de <strong>{money(r.valorParcela)}</strong> · total {money(r.total)}</p>;
                        })()}
                        <button
                          onClick={renovar}
                          disabled={renovando}
                          className="w-full text-xs bg-emerald-600 text-white rounded py-1.5 hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {renovando ? "Renovando…" : "Renovar empréstimo"}
                        </button>
                      </div>
                    )}
                  </>
                )}

                {/* Parcelas substituídas por acordo (minimizado) */}
                {parcelasRenegociadas.length > 0 && (
                  <div className="mt-3">
                    <button
                      onClick={() => setShowRenegociadas((v) => !v)}
                      className="text-[11px] text-slate-400 hover:text-slate-600"
                    >
                      {showRenegociadas ? "▼" : "▶"} Substituídas por acordo ({parcelasRenegociadas.length} parcela(s))
                    </button>
                    {showRenegociadas && (
                      <ul className="mt-1 divide-y divide-slate-100 text-[11px]">
                        {parcelasRenegociadas.map((p) => (
                          <li key={p.id} className="flex justify-between py-1 px-1.5 rounded bg-slate-50 text-slate-400">
                            <span>{p.number}ª · {fmtDate(p.dueDate)} · virou acordo</span>
                            <span>{money(p.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {/* Histórico de ciclos anteriores (minimizado) */}
                {parcelasHistorico.length > 0 && (
                  <div className="mt-3">
                    <button
                      onClick={() => setShowHistorico((v) => !v)}
                      className="text-[11px] text-slate-400 hover:text-slate-600"
                    >
                      {showHistorico ? "▼" : "▶"} Histórico ({parcelasHistorico.length} parcela(s) de {cicloAtual - 1} ciclo(s) anterior(es))
                    </button>
                    {showHistorico && (
                      <ul className="mt-1 divide-y divide-slate-100 text-[11px]">
                        {parcelasHistorico.map((p) => {
                          const due = new Date(p.dueDate).toISOString().slice(0, 10);
                          const paid = p.paidAt ? new Date(p.paidAt).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) : null; // instante: dia em Brasília
                          const atrasado = paid && paid > due;
                          return (
                            <li key={p.id} className={`flex justify-between py-1 px-1.5 rounded ${atrasado ? "bg-red-50" : "bg-emerald-50"}`}>
                              <span className={atrasado ? "text-red-600" : "text-emerald-700"}>
                                Ciclo {p.ciclo || 1} · {p.number}ª · {fmtDate(p.dueDate)}
                                {atrasado && <span className="ml-1 text-[9px] font-semibold">ATRASADO</span>}
                              </span>
                              <span className={`flex items-center gap-1 ${atrasado ? "text-red-600" : "text-emerald-600"}`}>
                                {money(p.amount)} <Icone nome={atrasado ? "alerta" : "check"} className="w-3 h-3" />
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="p-4 border-t border-slate-200 flex items-center gap-2">
            <button
              onClick={saveContact}
              className="flex-1 bg-emerald-500 text-white text-sm rounded-lg py-2 hover:bg-emerald-600"
            >
              {savedFlash ? "Salvo ✓" : "Salvar"}
            </button>
            {String(usuarioAtual?.login || "").toLowerCase() === "gestor" && (
              <button
                onClick={removeContact}
                className="text-sm text-red-400 hover:text-red-600 px-3"
              >
                Excluir
              </button>
            )}
          </div>
        </div>

        {/* Coluna direita: chat WhatsApp */}
        <div className={embutido ? "hidden" : "w-full md:w-1/2 flex flex-col bg-slate-50 flex-1 min-h-0 min-w-0 max-w-full overflow-x-hidden"}>
          <div className="px-3 md:px-5 py-3 md:py-4 border-b border-slate-200 bg-white flex flex-wrap items-center gap-2">
            {/* Celular: sem este botão não havia como fechar o card e voltar para o Kanban. */}
            <button
              type="button"
              onClick={onClose}
              aria-label="Voltar para o Kanban"
              className="md:hidden -ml-2 w-9 h-9 shrink-0 rounded-full text-slate-500 hover:bg-slate-100 flex items-center justify-center text-2xl leading-none"
            >
              ‹
            </button>
            <button
              type="button"
              onClick={() => setDadosAbertoMobile(true)}
              title="Ver dados do contato"
              className="md:pointer-events-none w-7 h-7 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0"
            >
              <Icone nome="cobranca" className="w-3.5 h-3.5" />
            </button>
            <div className="flex-1 min-w-0">
              <h2 className="font-semibold text-slate-800 text-sm leading-tight">WhatsApp</h2>
              <p className="text-xs text-slate-400 leading-tight">
                {form.phone ? form.phone : "sem telefone cadastrado"}
              </p>
              {contact?.stage && (
                <span
                  className="inline-block mt-0.5 text-[10px] font-semibold rounded-full px-2 py-0.5 text-white"
                  style={{ backgroundColor: contact.stage.color || "#64748b" }}
                  title="Etapa do Kanban"
                >
                  {contact.stage.name}
                </span>
              )}
            </div>
            <button
              onClick={() => setSuporteIaAberto(true)}
              title="Reportar erro da IA: ela preencheu/entendeu algo errado nesta lead"
              className="shrink-0 flex items-center gap-1 text-xs font-semibold rounded-full px-2.5 py-1 bg-red-50 text-red-600 border border-red-200 hover:bg-red-100"
            >
              ! Reportar erro
            </button>
            {form.phone && (
              <LigarHasos
                phone={form.phone}
                name={form.name}
                contactId={contactId}
                numeroFixo={numbers.find((n) => n.instance === contact?.numeroCobranca) || null}
                fallback={() => window.open("https://wa.me/" + String(form.phone).replace(/\D/g, ""), "_blank")}
                // Visível também no celular: a ligação pelo botão fica registrada (quem ligou, atendeu, duração); a feita no WhatsApp do aparelho não.
                wrapperClass="inline-flex"
                className="flex shrink-0 items-center gap-1 text-xs font-medium rounded-full px-2.5 py-1 border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-50"
              />
            )}
            {form.phone && <ModoPerturbacao contactId={contactId} />}
            <button
              type="button"
              onClick={primeiroEmprestimo}
              disabled={liberando1o || contact?.stage?.name === "Recebimento"}
              title="Preenche o capital com R$ 300, data de liberação agora, e envia a lead para Recebimento"
              className="shrink-0 flex items-center gap-1 text-xs font-medium rounded-full px-2.5 py-1 border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
            >
              {liberando1o ? "Liberando…" : (<><Icone nome="dinheiro" className="w-3 h-3" /> 1° empréstimo</>)}
            </button>
            <button
              type="button"
              onClick={() => setRenovandoRapido(true)}
              title="Renovação rápida: informe o valor e gere o novo ciclo com as parcelas"
              className="shrink-0 flex items-center gap-1 text-xs font-medium rounded-full px-2.5 py-1 border border-slate-200 text-slate-600 hover:border-emerald-300 hover:text-emerald-700"
            >
              Renovar
            </button>
            <button
              type="button"
              onClick={() => setTarefaModalAberta(true)}
              title="Criar tarefa para este lead"
              className="shrink-0 flex items-center gap-1 text-xs font-medium rounded-full px-2.5 py-1 border border-slate-200 text-slate-600 hover:border-emerald-300 hover:text-emerald-700"
            >
              + Tarefa
            </button>
            <button
              onClick={abrirEncaminharLead}
              title="Enviar esta lead pro chat interno da equipe"
              className="shrink-0 flex items-center gap-1 text-xs font-medium rounded-full px-2.5 py-1 border border-slate-200 text-slate-500 hover:bg-slate-50"
            >
              <Icone nome="pessoas" className="w-3.5 h-3.5" /> Chat interno
            </button>
            <button
              onClick={toggleIaPausada}
              title={contact?.iaPausada ? "IA desligada — clique para religar" : "IA ligada — clique para desligar (atendimento manual)"}
              className={`shrink-0 text-xs font-medium rounded-full px-2.5 py-1 border ${
                contact?.iaPausada
                  ? "bg-red-50 text-red-600 border-red-200"
                  : "bg-emerald-50 text-emerald-600 border-emerald-200"
              }`}
            >
              <span className="flex items-center gap-1"><Icone nome="robo" className="w-3.5 h-3.5" /> {contact?.iaPausada ? "IA desligada" : "IA ligada"}</span>
            </button>
          </div>

          {possivelBloqueio && (
            <div className="px-4 py-2 bg-red-50 border-b border-red-100 text-xs text-red-600 flex items-center gap-1.5">
              <Icone nome="alerta" className="w-3.5 h-3.5 shrink-0" />
              As últimas 3 mensagens pra esse número falharam ao enviar — pode ter bloqueado o WhatsApp. Considere ligar ou tentar outro canal.
            </div>
          )}

          <NotaChat contactId={contactId} />

          <div className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden thin-scroll p-3 md:p-4 flex flex-col gap-2">
            {timeline.length === 0 && (
              <p className="text-center text-xs text-slate-400 mt-4">
                Nenhuma mensagem ainda. Diga olá!
              </p>
            )}
            {timeline.map((item) => (
              <LinhaTimeline
                key={item.tipo === "atividade" ? `ativ-${item.ativ.createdAt}-${item.ativ.detalhe}` : item.msg.id}
                item={item}
                numbers={numbers}
                onEnviarCampo={setEnviarCampoMsg}
              />
            ))}
            <div ref={chatEnd} />
          </div>

          {error && (
            <p className="px-4 text-xs text-red-500 pb-1">{error}</p>
          )}

          <TarefaBarra tasks={tasks} onChanged={() => { loadTasks(); onChanged?.(); }} onCriar={() => setTarefaModalAberta(true)} />
          {renovandoRapido && (
            <div className="px-3">
              <RenovacaoRapida contactId={contactId} nome={contact?.name} onClose={() => setRenovandoRapido(false)} onDone={() => { loadContact(); onChanged?.(); }} />
            </div>
          )}

          {numbers.length > 1 && (
            <div className="px-3 pt-2 bg-white flex items-center gap-2">
              <span className="text-xs text-slate-400 shrink-0">Enviar por:</span>
              <select
                value={selectedInstance}
                onChange={(e) => setSelectedInstance(e.target.value)}
                disabled={sending || uploading}
                className="flex-1 min-w-0 text-xs border border-slate-200 rounded px-2 py-1.5 bg-white outline-none focus:border-emerald-400 disabled:opacity-50"
              >
                {numbers.map((n) => (
                  <option key={n.id} value={n.instance}>{n.label} ({n.number})</option>
                ))}
              </select>
            </div>
          )}

          <div className="p-3 border-t border-slate-200 bg-white flex flex-wrap md:flex-nowrap items-end gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,audio/*,application/pdf,.zip,.rar,.doc,.docx,.xls,.xlsx"
              onChange={onPickFile}
              className="hidden"
            />
            {/* Anexo */}
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || recording}
              title="Enviar anexo"
              className="shrink-0 w-9 h-9 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-center"
            >
              <Icone nome="clipe" className="w-4 h-4" />
            </button>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              onPaste={onPasteImage}
              rows={1}
              placeholder={recording ? "Gravando áudio…" : uploading ? "Enviando anexo…" : "Escreva uma mensagem… (Ctrl+V pra colar imagem)"}
              disabled={recording}
              className="flex-1 min-w-full md:min-w-0 order-first md:order-none text-sm border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-emerald-400 resize-none max-h-24 disabled:bg-slate-50"
            />
            {/* Gravar áudio — ao lado do Enviar */}
            <button
              onClick={recording ? stopRecording : startRecording}
              disabled={uploading}
              title={recording ? "Parar gravação" : "Gravar áudio"}
              className={`shrink-0 w-9 h-9 rounded-lg border flex items-center justify-center disabled:opacity-40 ${
                recording
                  ? "border-red-300 bg-red-50 text-red-600 animate-pulse"
                  : "border-slate-200 text-slate-500 hover:bg-slate-50"
              }`}
            >
              <Icone nome={recording ? "parar" : "microfone"} className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setCalcAberta(true)}
              title="Calculadora rápida"
              className="shrink-0 w-9 h-9 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 flex items-center justify-center text-base"
            >
              🧮
            </button>
            <button
              type="button"
              onClick={() => setAgendarAberto(true)}
              title="Agendar esta mensagem pra outro momento"
              className="shrink-0 w-9 h-9 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 flex items-center justify-center"
            >
              <Icone nome="relogio" className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setTarefaModalAberta(true)}
              title="Criar tarefa para este lead"
              className="shrink-0 w-9 h-9 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 flex items-center justify-center"
            >
              <Icone nome="tarefa" className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={gerarLinkVideoChamada}
              disabled={uploading || recording || gerandoLinkVideo}
              title="Gerar link de vídeo chamada com verificação"
              className="shrink-0 w-9 h-9 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-center"
            >
              <Icone nome="video" className="w-4 h-4" />
            </button>
            <button
              onClick={send}
              disabled={sending || !text.trim()}
              className="ml-auto md:ml-0 bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm hover:bg-emerald-600 disabled:opacity-40"
            >
              {sending ? "…" : "Enviar"}
            </button>
          </div>
        </div>
      </div>

      {juntarModal && (
        <div className="fixed inset-0 z-[70] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setJuntarModal(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800">Baixa em valor único</h3>
            <p className="text-sm text-slate-500">
              O valor é aplicado a partir da {Math.min(...(contact?.parcelas || []).filter((x) => juntarSel.includes(x.id)).map((x) => x.number))}ª parcela e segue nas próximas em aberto, na ordem.
            </p>
            <label className="block">
              <span className="text-xs text-slate-400">Valor recebido (R$)</span>
              <input
                type="number" min="0" step="0.01" autoFocus value={juntarModal.valor}
                onChange={(e) => setJuntarModal((m) => ({ ...m, valor: e.target.value }))}
                className="mt-0.5 w-full text-lg font-semibold border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-emerald-400"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-500 cursor-pointer select-none">
              <input type="checkbox" checked={juntarModal.dinheiro} onChange={(e) => setJuntarModal((m) => ({ ...m, dinheiro: e.target.checked }))} className="accent-emerald-500" />
              Foi em dinheiro (espécie)
            </label>
            <div className="flex gap-2">
              <button disabled={enviandoJunto || !(Number(juntarModal.valor) > 0)} onClick={confirmarBaixaJunta} className="flex-1 text-sm bg-emerald-500 text-white rounded-lg py-2 hover:bg-emerald-600 disabled:opacity-50">
                {enviandoJunto ? "Registrando…" : `Dar baixa · ${money(Number(juntarModal.valor) || 0)}`}
              </button>
              <button onClick={() => setJuntarModal(null)} className="px-3 text-sm text-slate-500 hover:text-slate-700">Cancelar</button>
            </div>
          </div>
        </div>
      )}

      {acordoAberto && contact && (
        <AcordoModal
          contactId={contactId}
          contactName={contact.name}
          valorAberto={Math.round(parcelasAtuais.filter((x) => !x.paid).reduce((sum, x) => sum + Math.max(0, valorParcelaAtual(x, undefined, multaOpts) - (x.valorPago || 0)), 0) * 100) / 100}
          onClose={() => setAcordoAberto(false)}
          onSalvou={() => { setAcordoAberto(false); loadContact(); onChanged?.(); }}
        />
      )}

      {tarefaModalAberta && (
        <div className="fixed inset-0 z-[60] bg-black/30 flex items-center justify-center p-4" onClick={() => setTarefaModalAberta(false)}>
          <div className="bg-white rounded-xl shadow-lg p-4 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <span className="text-sm font-medium text-slate-700">Nova tarefa</span>
              <button type="button" onClick={() => setTarefaModalAberta(false)} className="text-slate-400 hover:text-slate-600">
                <Icone nome="x" className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={createTask} className="space-y-2">
              <TarefaAtalhos taskTypes={taskTypes} setTaskForm={setTaskForm} />
              <input
                value={taskForm.title}
                onChange={(e) => setTaskForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Título da tarefa"
                autoFocus
                className="w-full text-sm border border-slate-200 rounded px-2.5 py-2 outline-none focus:border-emerald-400"
              />
              <select
                value={taskForm.tipoId}
                onChange={(e) => setTaskForm((f) => ({ ...f, tipoId: e.target.value }))}
                className="w-full text-sm border border-slate-200 rounded px-2.5 py-2 bg-white outline-none"
              >
                {taskTypes.map((t) => (
                  <option key={t.id} value={t.id}>{t.emoji ? `${t.emoji} ` : ""}{t.name}</option>
                ))}
              </select>
              <select
                value={taskForm.responsavel}
                onChange={(e) => setTaskForm((f) => ({ ...f, responsavel: e.target.value }))}
                className="w-full text-sm border border-slate-200 rounded px-2.5 py-2 bg-white outline-none"
              >
                <option value="">— Segue o responsável do lead —</option>
                {users.map((u) => (<option key={u.id} value={u.name}>{u.name}</option>))}
              </select>
              <div className="flex gap-2">
                <input
                  type="date"
                  value={taskForm.dueDate}
                  onChange={(e) => setTaskForm((f) => ({ ...f, dueDate: e.target.value }))}
                  className="min-w-0 flex-1 text-sm border border-slate-200 rounded px-2.5 py-2"
                />
                <input
                  type="time"
                  value={taskForm.dueTime || "19:00"}
                  onChange={(e) => setTaskForm((f) => ({ ...f, dueTime: e.target.value }))}
                  className="min-w-0 w-28 shrink-0 text-sm border border-slate-200 rounded px-2.5 py-2"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" checked={!!taskForm.repetir} onChange={(e) => setTaskForm((f) => ({ ...f, repetir: e.target.checked }))} className="accent-emerald-500" />
                Repetir dentro de um período
              </label>
              {taskForm.repetir && (
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 space-y-2">
                  <div className="flex items-center gap-2 text-sm text-slate-500">
                    <span>até</span>
                    <input type="time" value={taskForm.ate || "17:00"} onChange={(e) => setTaskForm((f) => ({ ...f, ate: e.target.value }))} className="text-sm border border-slate-200 rounded px-2 py-1.5 bg-white" />
                    <span>a cada</span>
                    <select value={taskForm.cadaMin || 60} onChange={(e) => setTaskForm((f) => ({ ...f, cadaMin: Number(e.target.value) }))} className="text-sm border border-slate-200 rounded px-2 py-1.5 bg-white">
                      {[10, 15, 20, 30, 45, 60, 90, 120].map((m) => (<option key={m} value={m}>{m < 60 ? `${m} min` : m % 60 === 0 ? `${m / 60} h` : `${m} min`}</option>))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2 text-sm text-slate-500 flex-wrap">
                    <span>repetir nos dias até</span>
                    <input type="date" value={taskForm.ateData || ""} onChange={(e) => setTaskForm((f) => ({ ...f, ateData: e.target.value }))} className="text-sm border border-slate-200 rounded px-2 py-1.5 bg-white" />
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={!!taskForm.soDiasUteis} onChange={(e) => setTaskForm((f) => ({ ...f, soDiasUteis: e.target.checked }))} className="accent-emerald-500" />
                      só dias úteis
                    </label>
                  </div>
                  <p className="text-[11px] text-slate-400">Cria uma tarefa para cada horário, do horário acima até o final. Com a data preenchida, repete isso todos os dias até ela (máx. 200 tarefas).</p>
                </div>
              )}
              {taskFormErro && <p className="text-[11px] text-red-500">{taskFormErro}</p>}
              <button className="w-full bg-emerald-500 text-white rounded py-2 text-sm hover:bg-emerald-600">Criar tarefa</button>
            </form>
          </div>
        </div>
      )}

      {/* Alterar valor de uma baixa já registrada, ou desmarcá-la — sempre
          pede o motivo (fica logado em Configurações > Alterações). */}
      {linkPg && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setLinkPg(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-slate-800 text-sm">Link de pagamento · {linkPg.rotulo}</h3>
              <button onClick={() => setLinkPg(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>
            {linkPg.carregando && <p className="text-sm text-slate-500">Gerando o link na InfinitePay…</p>}
            {linkPg.erro && <p className="text-sm text-red-600">{linkPg.erro}</p>}
            {linkPg.url && !linkPg.carregando && (
              <>
                <p className="text-sm text-slate-700">Valor: <b>{money(linkPg.valor)}</b> · Pix (QR Code ou copia e cola) ou cartão. A baixa sai sozinha quando o cliente pagar.</p>
                <div className="flex items-center gap-2">
                  <input readOnly value={linkPg.url} className="flex-1 min-w-0 border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-slate-600" onFocus={(e) => e.target.select()} />
                  <button type="button" onClick={() => navigator.clipboard?.writeText(linkPg.url)} className="shrink-0 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 hover:bg-slate-50">Copiar</button>
                </div>
                {linkPg.envio === "enviado" ? (
                  <p className="text-xs text-emerald-600">Enviado no WhatsApp do cliente.</p>
                ) : (
                  <button type="button" onClick={() => gerarLinkPg(linkPg.parcelaIds, linkPg.rotulo, true)} className="w-full bg-emerald-600 hover:bg-emerald-700 text-white text-sm rounded-lg py-2">
                    Enviar no WhatsApp do cliente
                  </button>
                )}
                {linkPg.envio === "falhou" && <p className="text-xs text-red-600">O WhatsApp não enviou. Copie o link e mande pela conversa.</p>}
              </>
            )}
          </div>
        </div>
      )}
      {baixaParcialAberta && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setBaixaParcialAberta(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800">Baixa parcial — {baixaParcialAberta.number}ª parcela</h3>
            <p className="text-xs text-slate-400">
              Falta {money(Math.max(0, valorParcelaAtual(baixaParcialAberta, undefined, multaOpts) - (baixaParcialAberta.valorPago || 0)))}
              {baixaParcialAberta.valorPago > 0 && <> ({money(baixaParcialAberta.valorPago)} já pago)</>}
            </p>
            <label className="block">
              <span className="text-xs text-slate-500">Valor recebido agora</span>
              <input
                type="number" step="0.01" autoFocus
                value={valorParcial}
                onChange={(e) => setValorParcial(e.target.value)}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
              />
            </label>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setBaixaParcialAberta(null)} className="text-sm text-slate-500 px-3 py-1.5">Cancelar</button>
              <button disabled={enviandoParcial} onClick={confirmarBaixaParcial} className="text-sm bg-emerald-500 text-white rounded-lg px-3.5 py-1.5 disabled:opacity-50">
                {enviandoParcial ? "Salvando…" : "Confirmar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {calcAberta && <CalculadoraRapida onClose={() => setCalcAberta(false)} onUsar={(v) => setText((t) => (t ? t + " " : "") + v)} />}

      {motivoPerdaAberto && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => { setMotivoPerdaAberto(null); setMotivoEscolhido(""); }}>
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
              <button onClick={() => { setMotivoPerdaAberto(null); setMotivoEscolhido(""); }} className="text-sm text-slate-500 px-3 py-1.5">Cancelar</button>
              <button
                disabled={!motivoEscolhido}
                onClick={confirmarMotivoPerda}
                className="text-sm bg-slate-800 text-white rounded-lg px-3.5 py-1.5 disabled:opacity-40"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}

      {descontoAberto && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setDescontoAberto(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800">Mudar valor — {descontoAberto.parcela.number}ª parcela</h3>
            <p className="text-xs text-slate-400">
              Valor atual: {money(valorParcelaAtual(descontoAberto.parcela, undefined, multaOpts))}. Pode ser menor (desconto) ou maior
              (ex.: parcela reagendada). Aplica na hora, fica registrado no histórico.
            </p>
            <label className="block">
              <span className="text-xs text-slate-500">Novo valor</span>
              <input
                type="number" step="0.01" autoFocus
                value={descontoAberto.valorPedido}
                onChange={(e) => setDescontoAberto((f) => ({ ...f, valorPedido: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-500">Motivo</span>
              <textarea
                value={descontoAberto.motivo}
                onChange={(e) => setDescontoAberto((f) => ({ ...f, motivo: e.target.value }))}
                rows={2}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 resize-none"
              />
            </label>
            {descontoMsg && <p className="text-xs text-red-500">{descontoMsg}</p>}
            <div className="flex gap-2 justify-end">
              <button onClick={() => setDescontoAberto(null)} className="text-sm text-slate-500 px-3 py-1.5">Cancelar</button>
              <button
                disabled={enviandoDesconto || !descontoAberto.valorPedido || !descontoAberto.motivo.trim()}
                onClick={pedirDesconto}
                className="text-sm bg-violet-500 text-white rounded-lg px-3.5 py-1.5 disabled:opacity-50"
              >
                {enviandoDesconto ? "Salvando…" : "Salvar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {parcelaAvulsaAberta && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setParcelaAvulsaAberta(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800">Nova parcela avulsa</h3>
            <label className="block">
              <span className="text-xs text-slate-500">Descrição</span>
              <input value={parcelaAvulsaAberta.descricao} onChange={(e) => setParcelaAvulsaAberta((f) => ({ ...f, descricao: e.target.value }))} placeholder="Ex.: taxa de atraso acordada" className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400" />
            </label>
            <label className="block">
              <span className="text-xs text-slate-500">Valor</span>
              <input type="number" step="0.01" autoFocus value={parcelaAvulsaAberta.valor} onChange={(e) => setParcelaAvulsaAberta((f) => ({ ...f, valor: e.target.value }))} className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400" />
            </label>
            <label className="block">
              <span className="text-xs text-slate-500">Vencimento</span>
              <input type="date" value={parcelaAvulsaAberta.vencimento} onChange={(e) => setParcelaAvulsaAberta((f) => ({ ...f, vencimento: e.target.value }))} className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400" />
            </label>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setParcelaAvulsaAberta(null)} className="text-sm text-slate-500 px-3 py-1.5">Cancelar</button>
              <button disabled={salvandoAvulsa} onClick={salvarParcelaAvulsa} className="text-sm bg-emerald-500 text-white rounded-lg px-3.5 py-1.5 disabled:opacity-50">
                {salvandoAvulsa ? "Salvando…" : "Adicionar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {editandoVencimento && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setEditandoVencimento(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800">Mudar vencimento — {editandoVencimento.parcela.number}ª parcela</h3>
            <label className="block">
              <span className="text-xs text-slate-500">Novo vencimento</span>
              <input type="date" autoFocus value={editandoVencimento.novoVencimento} onChange={(e) => setEditandoVencimento((f) => ({ ...f, novoVencimento: e.target.value }))} className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400" />
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {[
                  { label: "Amanhã", dias: 1 },
                  { label: "1 semana", dias: 7 },
                  { label: "1 mês", dias: 30 },
                ].map((a) => (
                  <button
                    key={a.label}
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setDate(d.getDate() + a.dias);
                      setEditandoVencimento((f) => ({ ...f, novoVencimento: d.toLocaleDateString("en-CA") }));
                    }}
                    className="text-xs rounded-full px-3 py-1 border bg-white text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-600 transition-colors"
                  >
                    {a.label}
                  </button>
                ))}
                {depoisDaUltima(parcelasAtuais, editandoVencimento.parcela.id) && (
                  <button
                    type="button"
                    title="Joga esta parcela para o dia seguinte à última parcela do ciclo"
                    onClick={() => setEditandoVencimento((f) => ({ ...f, novoVencimento: depoisDaUltima(parcelasAtuais, f.parcela.id) }))}
                    className="text-xs rounded-full px-3 py-1 border bg-white text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-600 transition-colors"
                  >
                    Depois da última
                  </button>
                )}
              </div>
            </label>
            <label className="block">
              <span className="text-xs text-slate-500">Motivo</span>
              <input value={editandoVencimento.motivo} onChange={(e) => setEditandoVencimento((f) => ({ ...f, motivo: e.target.value }))} placeholder="Ex.: cliente pediu pra adiar" className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400" />
            </label>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setEditandoVencimento(null)} className="text-sm text-slate-500 px-3 py-1.5">Cancelar</button>
              <button disabled={salvandoVencimento || !editandoVencimento.motivo.trim()} onClick={salvarVencimento} className="text-sm bg-emerald-500 text-white rounded-lg px-3.5 py-1.5 disabled:opacity-50">
                {salvandoVencimento ? "Salvando…" : "Confirmar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {editandoHorario && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setEditandoHorario(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-xs p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800">Mudar horário de recebimento</h3>
            <p className="text-xs text-slate-400">
              Vale pra todas as parcelas futuras deste cliente, não só a {editandoHorario.parcela.number}ª.
            </p>
            <label className="block">
              <span className="text-xs text-slate-500">Novo horário</span>
              <input
                type="time" autoFocus
                value={editandoHorario.novoHorario}
                onChange={(e) => setEditandoHorario((f) => ({ ...f, novoHorario: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
              />
            </label>
            <label className="flex items-start gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editandoHorario.manterValorAtual}
                onChange={(e) => setEditandoHorario((f) => ({ ...f, manterValorAtual: e.target.checked }))}
                className="accent-emerald-500 mt-0.5"
              />
              <span className="text-xs text-slate-600">
                Manter o valor atual desta parcela ({money(editandoHorario.parcela.paid ? (editandoHorario.parcela.amountPago ?? editandoHorario.parcela.amount) : valorParcelaAtual(editandoHorario.parcela, undefined, multaOpts))})
                e tirar o aviso de atrasada — sem marcar, ela continua recalculando a multa normalmente (se a data já passou, nenhuma
                troca de horário tira o atraso sozinha; pra isso, mude o vencimento).
              </span>
            </label>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setEditandoHorario(null)} className="text-sm text-slate-500 px-3 py-1.5">Cancelar</button>
              <button disabled={salvandoHorario || !editandoHorario.novoHorario} onClick={salvarHorario} className="text-sm bg-emerald-500 text-white rounded-lg px-3.5 py-1.5 disabled:opacity-50">
                {salvandoHorario ? "Salvando…" : "Confirmar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pixAberto && <PixModal parcela={pixAberto} onClose={() => setPixAberto(null)} />}
      {documentosAberto && <DocumentosPopup contactId={contactId} messages={messages} onClose={() => setDocumentosAberto(false)} />}

      {enviarCampoMsg && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setEnviarCampoMsg(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 mb-1">Mandar pra qual campo?</h3>
            <p className="text-xs text-slate-400 mb-3 line-clamp-2">"{enviarCampoMsg.body}"</p>
            <div className="space-y-0.5">
              {CAMPOS_ENVIAR.map((c) => (
                <button
                  key={c.chave}
                  type="button"
                  onClick={() => enviarParaCampo(c.chave)}
                  className="w-full text-left text-sm text-slate-700 hover:bg-slate-50 rounded-lg px-2.5 py-2"
                >
                  {c.label}
                </button>
              ))}
            </div>
            <button onClick={() => setEnviarCampoMsg(null)} className="mt-3 text-xs text-slate-400 hover:text-slate-600">Cancelar</button>
          </div>
        </div>
      )}
      {videoChamadaAberta && (
        <VideoChamadaCall sessaoId={videoChamadaAberta} onClose={() => setVideoChamadaAberta(null)} />
      )}
      {agendarAberto && (
        <AgendarMensagemModal
          contactId={contactId}
          textoInicial={text}
          templates={templates}
          numbers={numbers}
          numeroInicial={numbers.find((n) => n.instance === selectedInstance)?.id || ""}
          onClose={() => setAgendarAberto(false)}
          onAgendado={() => { setSavedFlash(true); loadAgendamentos(); }}
        />
      )}

      {editandoBaixa && (
        <div className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setEditandoBaixa(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5 space-y-3" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800">
              {editandoBaixa.modo === "valor" ? "Mudar valor da baixa" : "Desmarcar baixa"}
            </h3>
            <p className="text-xs text-slate-400">
              Parcela {editandoBaixa.parcela.number}ª
              {editandoBaixa.modo === "valor" && <> — valor atual: {money(editandoBaixa.parcela.amountPago)}</>}
            </p>
            {editandoBaixa.modo === "valor" && (
              <label className="block">
                <span className="text-xs text-slate-400">Novo valor</span>
                <input
                  type="number"
                  step="0.01"
                  value={editandoBaixa.novoValor}
                  onChange={(e) => setEditandoBaixa((d) => ({ ...d, novoValor: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
                />
              </label>
            )}
            <label className="block">
              <span className="text-xs text-slate-400">Motivo da alteração</span>
              <textarea
                value={editandoBaixa.motivo}
                onChange={(e) => setEditandoBaixa((d) => ({ ...d, motivo: e.target.value }))}
                rows={3}
                placeholder="Ex.: cliente pagou a mais e foi devolvido, valor lançado errado…"
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 resize-none"
              />
            </label>
            <div className="flex gap-2 pt-1">
              <button
                onClick={confirmarEdicaoBaixa}
                disabled={!editandoBaixa.motivo.trim() || (editandoBaixa.modo === "valor" && !Number(editandoBaixa.novoValor))}
                className="flex-1 bg-emerald-500 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
              >
                Confirmar
              </button>
              <button onClick={() => setEditandoBaixa(null)} className="px-4 text-sm text-slate-400 hover:text-slate-600">
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmarPagamento && (
        <div
          className="fixed inset-0 z-[70] bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setConfirmarPagamento(null)}
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            {confirmarPagamento.passo === "juros" ? (
              <>
                <h3 className="font-semibold text-slate-800 mb-1">Parcela atrasada</h3>
                <p className="text-sm text-slate-500 mb-4">Cobrar com ou sem juros por atraso?</p>
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setConfirmarPagamento((c) => ({ ...c, passo: "forma", comJuros: true }))}
                    className="w-full bg-emerald-500 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-emerald-600"
                  >
                    Com juros ({money(confirmarPagamento.parcela.amount * (1 + Number(multaPct) / 100))})
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmarPagamento((c) => ({ ...c, passo: "forma", comJuros: false }))}
                    className="w-full border border-slate-200 text-slate-600 rounded-lg py-2.5 text-sm font-medium hover:bg-slate-50"
                  >
                    Sem juros ({money(confirmarPagamento.parcela.amount)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmarPagamento(null)}
                    className="w-full text-slate-400 text-xs py-1 hover:text-slate-600"
                  >
                    Cancelar
                  </button>
                </div>
              </>
            ) : (
              <>
                {(() => {
                  const cp = confirmarPagamento;
                  const padrao = cp.comJuros ? cp.parcela.amount * (1 + Number(multaPct) / 100) : cp.parcela.amount;
                  const valor = cp.valor ?? padrao.toFixed(2);
                  const dinheiro = !!cp.dinheiro;
                  return (
                    <>
                      <h3 className="font-semibold text-slate-800 mb-1">Valor pago</h3>
                      <p className="text-sm text-slate-500 mb-3">
                        {cp.parcela.number}ª parcela · {money(padrao)}. Confira o valor para dar a baixa exata.
                      </p>
                      <label className="block mb-2">
                        <span className="text-xs text-slate-400">Valor recebido (R$)</span>
                        <input
                          type="number" min="0" step="0.01" autoFocus value={valor}
                          onChange={(e) => setConfirmarPagamento((c) => ({ ...c, valor: e.target.value }))}
                          className="mt-0.5 w-full text-lg font-semibold border border-slate-200 rounded-lg px-3 py-2 outline-none focus:border-emerald-400"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-xs text-slate-500 mb-3 cursor-pointer select-none">
                        <input type="checkbox" checked={dinheiro} onChange={(e) => setConfirmarPagamento((c) => ({ ...c, dinheiro: e.target.checked }))} className="accent-emerald-500" />
                        Foi em dinheiro (espécie) — precisa ser rastreado até o depósito
                      </label>
                      <div className="space-y-2">
                        <button
                          type="button"
                          disabled={!(Number(valor) > 0)}
                          onClick={() => confirmarBaixaComPagamento(cp.parcela, cp.comJuros, dinheiro ? "dinheiro" : "pix", valor)}
                          className="w-full bg-emerald-500 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50"
                        >
                          Dar baixa · {money(Number(valor) || 0)}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmarPagamento(null)}
                          className="w-full text-slate-400 text-xs py-1 hover:text-slate-600"
                        >
                          Cancelar
                        </button>
                      </div>
                    </>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      )}
      {encaminharLeadAberto && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setEncaminharLeadAberto(false)}
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <h3 className="font-semibold text-slate-800">Enviar lead pro chat interno</h3>
              <button onClick={() => setEncaminharLeadAberto(false)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">&times;</button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-500">
                A equipe recebe um card de <strong>{contact?.name}</strong> e consegue abrir a ficha direto de la.
              </p>
              <label className="block">
                <span className="text-xs text-slate-500">Conversa</span>
                <select
                  value={convInternaAlvo}
                  onChange={(e) => { setConvInternaAlvo(e.target.value); setPendenteDe(""); }}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400"
                >
                  <option value="">- Escolha -</option>
                  {conversasInternas.map((c) => (
                    <option key={c.id} value={c.id}>{c.grupo ? `Grupo: ${c.titulo}` : c.titulo}</option>
                  ))}
                </select>
                {conversasInternas.length === 0 && (
                  <span className="block text-[11px] text-amber-600 mt-1">
                    Voce ainda nao tem conversa no chat interno - crie uma na aba Chat interno.
                  </span>
                )}
              </label>
              <label className="block">
                <span className="text-xs text-slate-500">Marcar como pendente para (opcional)</span>
                <select
                  value={pendenteDe}
                  onChange={(e) => setPendenteDe(e.target.value)}
                  disabled={!convInternaAlvo}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 disabled:bg-slate-50"
                >
                  <option value="">- So encaminhar, sem cobrar ninguem -</option>
                  {(conversasInternas.find((c) => c.id === convInternaAlvo)?.membros || [])
                    .filter((m) => m.id !== usuarioAtual?.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>{m.name} precisa resolver</option>
                    ))}
                </select>
                <span className="block text-[11px] text-slate-400 mt-0.5">
                  Fica pendente ate a pessoa ticar como resolvido no chat interno.
                </span>
              </label>
              <label className="block">
                <span className="text-xs text-slate-500">Mensagem (opcional)</span>
                <textarea
                  value={notaInterna}
                  onChange={(e) => setNotaInterna(e.target.value)}
                  rows={3}
                  placeholder="Ex.: cliente sumiu, da uma olhada"
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 resize-none"
                />
              </label>
              <button
                onClick={encaminharLead}
                disabled={!convInternaAlvo || enviandoInterno}
                className="w-full bg-emerald-500 text-white rounded-lg py-2 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50"
              >
                {enviandoInterno ? "Enviando..." : "Enviar"}
              </button>
            </div>
          </div>
        </div>
      )}
      {suporteIaAberto && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/40 flex items-center justify-center p-4"
          onClick={() => setSuporteIaAberto(false)}
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100">
              <h3 className="font-semibold text-slate-800">Reportar erro da IA</h3>
              <button onClick={() => setSuporteIaAberto(false)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">&times;</button>
            </div>
            <div className="p-5 space-y-3">
              <p className="text-xs text-slate-500">
                Fica registrado numa fila em Configurações → IA → Suporte da IA, pra revisar depois e ajustar
                a IA pra não repetir. Não precisa escrever no chat interno pra isso.
              </p>
              <label className="block">
                <span className="text-xs text-slate-500">O que a IA fez errado? (opcional)</span>
                <textarea
                  value={suporteIaDescricao}
                  onChange={(e) => setSuporteIaDescricao(e.target.value)}
                  rows={3}
                  placeholder="Ex.: salvou o CPF errado, misturou os campos de comerciante com motorista..."
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-red-400 resize-none"
                  autoFocus
                />
              </label>
              <button
                onClick={reportarErroIa}
                disabled={enviandoSuporteIa}
                className="w-full bg-red-600 text-white rounded-lg py-2 text-sm font-medium hover:bg-red-700 disabled:opacity-50"
              >
                {enviandoSuporteIa ? "Registrando..." : "Registrar erro"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// "Cobrando por": fixa o número do lead. Mensagens automáticas, o botão Ligar e o modo perturbação passam a sair só por ele.
function CobrandoPor({ numbers, valor, onChange }) {
  const curto = (l) => String(l || "").replace(/^cobran[çc]a\s+/i, "") || l;
  const btn = (ativo) => `px-2.5 py-1 rounded-full text-xs font-medium border transition ${ativo ? "bg-emerald-500 border-emerald-500 text-white" : "border-slate-200 text-slate-500 hover:bg-slate-50"}`;
  return (
    <div className="block">
      <span className="text-xs text-slate-400">Cobrando por</span>
      <div className="mt-1 flex flex-wrap items-center gap-1.5">
        {numbers.map((n) => (
          <button key={n.id} type="button" onClick={() => onChange(valor === n.instance ? "" : n.instance)} className={btn(valor === n.instance)} title={`${n.label} (${n.number}) — mensagens, Ligar e perturbação só por este número`}>
            {curto(n.label)}
          </button>
        ))}
        <button type="button" onClick={() => onChange("")} className={btn(!valor)} title="Sem número fixo: usa o número da última conversa">Automático</button>
      </div>
    </div>
  );
}
