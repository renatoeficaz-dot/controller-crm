"use client";

import LigacoesHasos from "@/components/LigacoesHasos";
import { fetchAvisando } from "@/lib/fetchAvisando";
import { CartaoWabaApp, PainelWabaNumero } from "@/components/WabaPaineis";
import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { VARIAVEIS_DISPONIVEIS } from "@/lib/variaveis";
import { PAGINAS_SISTEMA } from "@/lib/paginas";
import { ACOES as ACOES_EXTRAS } from "@/lib/permissoes";
import TemaToggle from "@/components/TemaToggle";
import Icone from "@/components/Icones";
import { ComissaoConfig, RiscoConfig, AuditoriaLog, IntegridadeConfig, SolicitacoesDesconto, UsoSistemaConfig, SaudeSistema } from "@/components/ConfigGestao";
import { MotivosPerdaConfig, OperacaoConfig, LinksUteisConfig } from "@/components/ConfigOperacao";
import ConfigEquipe from "@/components/ConfigEquipe";
import PerturbacoesConfig from "@/components/PerturbacoesConfig";
import SnoopConfiguracao from "@/components/SnoopConfiguracao";
import { createPortal } from "react-dom";

// Posição (fixed, em relação à viewport) do EmojiPicker a partir do botão que
// o abriu — mantém dentro da tela em qualquer largura (nada de calcular
// "responsivo" via CSS puro, já que ele escapa via portal de containers com
// overflow-hidden, então precisa saber onde encaixar sozinho).
function posEmojiPicker(rect) {
  const LARGURA = 256; // w-64
  const ALTURA_MAX = 280;
  const margem = 8;
  const left = Math.min(Math.max(margem, rect.left), window.innerWidth - LARGURA - margem);
  const abaixoCabe = rect.bottom + ALTURA_MAX + margem <= window.innerHeight;
  const top = abaixoCabe ? rect.bottom + 4 : Math.max(margem, rect.top - ALTURA_MAX - 4);
  return { top, left };
}

// Corrige a digitação de um telefone BR (tira espaço/traço/parênteses, completa
// o DDI 55 se faltar) e valida o formato — retorna só dígitos (12 ou 13, com
// DDI) ou null se não bater com um celular/fixo BR válido.
function normalizeBrPhone(raw) {
  let digits = (raw || "").replace(/\D/g, "");
  if (!digits) return null;
  if (!digits.startsWith("55") || digits.length < 12) {
    // sem DDI (ex.: "11948528114", 11 dígitos) — completa com 55
    if (digits.length === 10 || digits.length === 11) digits = "55" + digits;
  }
  return digits.length === 12 || digits.length === 13 ? digits : null;
}

// Estados do Brasil (UF)
const ESTADOS_BR = [
  "Acre", "Alagoas", "Amapá", "Amazonas", "Bahia", "Ceará", "Distrito Federal",
  "Espírito Santo", "Goiás", "Maranhão", "Mato Grosso", "Mato Grosso do Sul",
  "Minas Gerais", "Pará", "Paraíba", "Paraná", "Pernambuco", "Piauí",
  "Rio de Janeiro", "Rio Grande do Norte", "Rio Grande do Sul", "Rondônia",
  "Roraima", "Santa Catarina", "São Paulo", "Sergipe", "Tocantins",
];

// Estados do Brasil com sigla (UF) — usado no seletor de cobrança por DDD,
// que precisa da sigla (bate com o mapa DDD->UF em lib/ddd.js).
const UF_LIST = [
  { uf: "AC", name: "Acre" }, { uf: "AL", name: "Alagoas" }, { uf: "AP", name: "Amapá" },
  { uf: "AM", name: "Amazonas" }, { uf: "BA", name: "Bahia" }, { uf: "CE", name: "Ceará" },
  { uf: "DF", name: "Distrito Federal" }, { uf: "ES", name: "Espírito Santo" }, { uf: "GO", name: "Goiás" },
  { uf: "MA", name: "Maranhão" }, { uf: "MT", name: "Mato Grosso" }, { uf: "MS", name: "Mato Grosso do Sul" },
  { uf: "MG", name: "Minas Gerais" }, { uf: "PA", name: "Pará" }, { uf: "PB", name: "Paraíba" },
  { uf: "PR", name: "Paraná" }, { uf: "PE", name: "Pernambuco" }, { uf: "PI", name: "Piauí" },
  { uf: "RJ", name: "Rio de Janeiro" }, { uf: "RN", name: "Rio Grande do Norte" }, { uf: "RS", name: "Rio Grande do Sul" },
  { uf: "RO", name: "Rondônia" }, { uf: "RR", name: "Roraima" }, { uf: "SC", name: "Santa Catarina" },
  { uf: "SP", name: "São Paulo" }, { uf: "SE", name: "Sergipe" }, { uf: "TO", name: "Tocantins" },
];

// Ícones de linha, minimalistas (sem depender de lib externa) — 20x20, stroke atual.
const ICONS = {
  comissao: <><circle cx="12" cy="12" r="9" /><path d="M9 9.5a2 2 0 0 1 2-1.5h2a2 2 0 0 1 0 4h-2a2 2 0 0 0 0 4h2a2 2 0 0 0 2-1.5M12 6v2m0 8v2" strokeLinecap="round" strokeLinejoin="round" /></>,
  equipe: <><circle cx="12" cy="8" r="3" /><circle cx="5.5" cy="10" r="2.2" /><circle cx="18.5" cy="10" r="2.2" /><path d="M7 20v-1.5a5 5 0 0 1 10 0V20M1.5 19v-1a3.5 3.5 0 0 1 4-3.4M22.5 19v-1a3.5 3.5 0 0 0-4-3.4" strokeLinecap="round" strokeLinejoin="round" /></>,
  risco: <><path d="M12 3 2.5 20h19L12 3Z" strokeLinejoin="round" /><path d="M12 10v5m0 3v.01" strokeLinecap="round" /></>,
  motivos: <><path d="M4 5h16M4 12h16M4 19h10" strokeLinecap="round" /><path d="m17 16 4 4m0-4-4 4" strokeLinecap="round" /></>,
  operacao: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2" strokeLinecap="round" /></>,
  alteracoes: <><path d="M3 12a9 9 0 1 0 3-6.7M3 4v5h5" strokeLinecap="round" strokeLinejoin="round" /><path d="M12 8v4l3 2" strokeLinecap="round" /></>,
  auditoria: <><path d="M12 3 4 6v6c0 4.5 3.2 7.5 8 9 4.8-1.5 8-4.5 8-9V6l-8-3Z" strokeLinejoin="round" /><path d="m9 12 2 2 4-4" strokeLinecap="round" strokeLinejoin="round" /></>,
  saude: <><path d="M3 12h4l2-6 4 12 2-6h6" strokeLinecap="round" strokeLinejoin="round" /></>,
  links: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" strokeLinecap="round" strokeLinejoin="round" /></>,
  integracoes: <><path d="M8 3v5m8-5v5M6 8h12v3a6 6 0 0 1-12 0V8Z" /><path d="M12 17v4" /></>,
  honorarios: (
    <path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" strokeLinecap="round" strokeLinejoin="round" />
  ),
  usuarios: (
    <>
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  perturbacoes: (
    <><path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z" strokeLinecap="round" strokeLinejoin="round" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" strokeLinecap="round" /></>
  ),
  chips: (
    <><rect x="5" y="2" width="14" height="20" rx="2" /><path d="M9 7h6M9 12h6M9 17h6" strokeLinecap="round" /></>
  ),
  numeros: (
    <path
      d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.362 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.338 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  ),
  tags: (
    <>
      <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="7" cy="7" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  mensagens: (
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" strokeLinecap="round" strokeLinejoin="round" />
  ),
  automacao: (
    <path d="M13 2 3 14h7l-1 8 10-12h-7z" strokeLinecap="round" strokeLinejoin="round" />
  ),
  ia: (
    <>
      <path d="M12 3v3M12 18v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M3 12h3M18 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" strokeLinecap="round" />
      <circle cx="12" cy="12" r="3.2" />
    </>
  ),
  tarefas: (
    <path d="M9 11l3 3L22 4M9 12v7a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9" strokeLinecap="round" strokeLinejoin="round" />
  ),
  campanhas: (
    <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07L11.5 4.5M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07L12.5 19.5" strokeLinecap="round" strokeLinejoin="round" />
  ),
  metaads: (
    <>
      <path d="M3 11v2a2 2 0 0 0 2 2h1l2 5h2l-1.5-5H10l9 4V5l-9 4H5a2 2 0 0 0-2 2z" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  aparencia: (
    <path d="M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36A5 5 0 0 1 12 3z" strokeLinecap="round" strokeLinejoin="round" />
  ),
  regua: (
    <>
      <path d="M3 5h18M3 12h12M3 19h6" strokeLinecap="round" />
    </>
  ),
  desconto: (
    <>
      <path d="M9 15l6-6" strokeLinecap="round" />
      <circle cx="9.5" cy="9.5" r="1.5" />
      <circle cx="14.5" cy="14.5" r="1.5" />
      <rect x="3" y="3" width="18" height="18" rx="4" />
    </>
  ),
  alertas: (
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0" strokeLinecap="round" strokeLinejoin="round" />
  ),
  backup: (
    <>
      <ellipse cx="12" cy="5" rx="9" ry="3" />
      <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5M3 12c0 1.66 4 3 9 3s9-1.34 9-3" strokeLinecap="round" />
    </>
  ),
  metas: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
    </>
  ),
};

function Icon({ name, className }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className={className}>
      {ICONS[name]}
    </svg>
  );
}

// Uma cor por quadrado (classes literais pro Tailwind enxergar) + o hex usado no brilho do modal.
const CORES = [
  { hex: "#10b981", barra: "bg-emerald-500", icone: "bg-emerald-50 text-emerald-600", hover: "hover:border-emerald-400" },
  { hex: "#0ea5e9", barra: "bg-sky-500", icone: "bg-sky-50 text-sky-600", hover: "hover:border-sky-400" },
  { hex: "#8b5cf6", barra: "bg-violet-500", icone: "bg-violet-50 text-violet-600", hover: "hover:border-violet-400" },
  { hex: "#f59e0b", barra: "bg-amber-500", icone: "bg-amber-50 text-amber-600", hover: "hover:border-amber-400" },
  { hex: "#f43f5e", barra: "bg-rose-500", icone: "bg-rose-50 text-rose-600", hover: "hover:border-rose-400" },
  { hex: "#14b8a6", barra: "bg-teal-500", icone: "bg-teal-50 text-teal-600", hover: "hover:border-teal-400" },
  { hex: "#6366f1", barra: "bg-indigo-500", icone: "bg-indigo-50 text-indigo-600", hover: "hover:border-indigo-400" },
  { hex: "#f97316", barra: "bg-orange-500", icone: "bg-orange-50 text-orange-600", hover: "hover:border-orange-400" },
  { hex: "#d946ef", barra: "bg-fuchsia-500", icone: "bg-fuchsia-50 text-fuchsia-600", hover: "hover:border-fuchsia-400" },
  { hex: "#84cc16", barra: "bg-lime-500", icone: "bg-lime-50 text-lime-600", hover: "hover:border-lime-400" },
  { hex: "#06b6d4", barra: "bg-cyan-500", icone: "bg-cyan-50 text-cyan-600", hover: "hover:border-cyan-400" },
  { hex: "#ec4899", barra: "bg-pink-500", icone: "bg-pink-50 text-pink-600", hover: "hover:border-pink-400" },
];

const TABS = [
  { key: "chips", label: "Chips", desc: "Chips usados, última recarga e roteador" },
  { key: "perturbacoes", label: "Perturbações", desc: "Leads no modo perturbação: ✓✓, ligações e quem ligou" },
  { key: "honorarios", label: "Honorários / Multa", desc: "Percentuais e regras de cobrança" },
  { key: "usuarios", label: "Usuários", desc: "Acessos e permissões da equipe" },
  { key: "numeros", label: "Números", desc: "WhatsApp conectados e cobrança automática" },
  { key: "campanhas", label: "Links (UTM)", desc: "Links de rastreamento por campanha/região" },
  { key: "metaads", label: "Meta Ads", desc: "Conectar formulários de anúncio (Facebook/Instagram) ao CRM" },
  { key: "tags", label: "Tags / Auto-tag", desc: "Etiquetas e regras automáticas" },
  { key: "tarefas", label: "Tipos de Tarefa", desc: "Categorias das tarefas dos leads" },
  { key: "metas", label: "Metas", desc: "Regra da meta diária de recebimento" },
  { key: "comissao", label: "Comissão", desc: "Bônus dos cobradores por meta batida" },
  { key: "equipe", label: "Equipe / Fechamento", desc: "Espécie, prestação de contas e comissão fechada" },
  { key: "risco", label: "Risco / Limites", desc: "Capital escalonado, CPF bloqueado e provisão" },
  { key: "motivos", label: "Motivos de perda", desc: "Lista usada ao mover para Venda perdida" },
  { key: "operacao", label: "Operação", desc: "SLA de resposta, acúmulo de coluna e Pix" },
  { key: "mensagens", label: "Mensagens prontas", desc: "Modelos de texto, mídia e contato" },
  { key: "automacao", label: "Automação", desc: "Responsáveis automáticos por etapa" },
  { key: "ia", label: "IA", desc: "Agentes, modelos e chaves de API" },
  { key: "integracoes", label: "Integrações", desc: "Puxadas: consultas, campos e chave da API" },
  { key: "contabancaria", label: "Conta bancária", desc: "Conectar o banco (Pluggy) e trazer os lançamentos direto" },
  { key: "regua", label: "Régua de cobrança", desc: "Mensagem por faixa de atraso" },
  { key: "desconto", label: "Quitação à vista", desc: "Oferta de desconto pra quem está atrasado" },
  { key: "alteracoes", label: "Alterações", desc: "Log de mudanças em baixas já registradas" },
  { key: "auditoria", label: "Auditoria", desc: "Log, integridade dos dados e pedidos de desconto" },
  { key: "saude", label: "Saúde do sistema", desc: "Números desconectados, falhas de envio e alertas" },
  { key: "aparencia", label: "Aparência", desc: "Tema claro, escuro ou do sistema" },
  { key: "alertas", label: "Alertas", desc: "Resumo diário e avisos críticos no seu WhatsApp" },
  { key: "backup", label: "Backup", desc: "Cópias automáticas do banco de dados" },
  { key: "links", label: "Links úteis", desc: "Atalhos pros links que a equipe usa no dia a dia" },
];

export default function Configuracoes() {
  const [tab, setTab] = useState(null); // null = só os quadrados; chave = modal aberto

  // Deep-link de outras páginas (ex.: "Automatizar funil" em Contatos) via ?tab=automacao
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("tab");
    if (q) setTab(q);
  }, []);

  useEffect(() => {
    const onTab = (e) => setTab(e.detail);
    window.addEventListener("configuracoes:tab", onTab);
    return () => window.removeEventListener("configuracoes:tab", onTab);
  }, []);

  const atual = TABS.find((t) => t.key === tab);
  const corAtual = CORES[Math.max(0, TABS.findIndex((t) => t.key === tab)) % CORES.length];

  useEffect(() => {
    if (!tab) return;
    const onKey = (e) => { if (e.key === "Escape") setTab(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab]);

  return (
    <div className="flex-1 overflow-y-auto thin-scroll bg-slate-50/60">
      <div className="max-w-5xl mx-auto p-4 md:p-8">
        <header className="mb-6 md:mb-8">
          <h1 className="text-xl md:text-2xl font-semibold text-slate-900 tracking-tight">Configurações</h1>
          <p className="text-sm text-slate-500 mt-1">Gerencie usuários, números, automações e integrações do sistema.</p>
        </header>

        {/* Quadrados coloridos: cada um abre a configuração num modal (mesmo estilo dos relatórios) */}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3 md:gap-4">
          {[...TABS].sort((a, b) => a.label.localeCompare(b.label, "pt-BR", { sensitivity: "base" })).map((t) => {
            const cor = CORES[TABS.indexOf(t) % CORES.length]; // cor fixa por seção, mesmo reordenando
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={`group relative flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white text-left shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg ${cor.hover}`}
              >
                <span className={`h-1.5 w-full ${cor.barra}`} />
                <span className="flex flex-1 flex-col gap-2 p-4">
                  <span className={`flex h-10 w-10 items-center justify-center rounded-xl ${cor.icone}`}>
                    <Icon name={t.key} className="h-5 w-5" />
                  </span>
                  <span className="text-[15px] font-bold leading-tight tracking-tight text-slate-900">{t.label}</span>
                  <span className="text-[11px] leading-snug text-slate-400">{t.desc}</span>
                </span>
              </button>
            );
          })}
        </div>

        {tab && atual && typeof document !== "undefined" && createPortal(
          <div className="fixed inset-0 z-[45] flex items-stretch justify-center p-0 sm:items-center sm:p-6 modal-tech-fundo" onClick={() => setTab(null)}>
            <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm" />
            <div
              onClick={(e) => e.stopPropagation()}
              className="modal-tech relative flex h-[100dvh] w-full max-w-5xl flex-col overflow-hidden rounded-none border bg-slate-50 sm:h-auto sm:w-fit sm:min-w-[640px] sm:max-h-[92vh] sm:rounded-2xl"
              style={{ borderColor: corAtual.hex + "99", boxShadow: `0 0 0 1px ${corAtual.hex}40, 0 0 60px ${corAtual.hex}38` }}
            >
              <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3 text-white" style={{ background: `linear-gradient(90deg, #0f172a, ${corAtual.hex}cc)` }}>
                <span className="flex items-center gap-2.5">
                  <Icon name={atual.key} className="h-5 w-5" />
                  <span>
                    <span className="block text-sm font-bold leading-tight">{atual.label}</span>
                    <span className="block text-[11px] leading-tight text-white/70">{atual.desc}</span>
                  </span>
                </span>
                <button type="button" onClick={() => setTab(null)} title="Fechar (Esc)" className="rounded-md px-2 text-xl leading-none text-white/70 hover:bg-white/10 hover:text-white">×</button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto thin-scroll p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-6">
          <main className="min-w-0">

            {tab === "honorarios" && <Honorarios />}
            {tab === "usuarios" && (
              <div className="space-y-4">
                <Usuarios />
                <UsoSistemaConfig />
              </div>
            )}
            {tab === "numeros" && <Numeros />}
            {tab === "campanhas" && <Campanhas />}
            {tab === "tags" && <TagsConfig />}
            {tab === "tarefas" && <TiposTarefaConfig />}
            {tab === "chips" && <ChipsConfig />}
            {tab === "perturbacoes" && <PerturbacoesConfig />}
            {tab === "metas" && (
              <div className="space-y-4 max-w-md">
                <MetasConfig />
              </div>
            )}
            {tab === "comissao" && <ComissaoConfig />}
            {tab === "equipe" && <ConfigEquipe />}
            {tab === "risco" && <RiscoConfig />}
            {tab === "motivos" && <MotivosPerdaConfig />}
            {tab === "links" && <LinksUteisConfig />}
            {tab === "operacao" && <OperacaoConfig />}
            {tab === "auditoria" && (
              <div className="space-y-4">
                <SolicitacoesDesconto />
                <IntegridadeConfig />
                <AuditoriaLog />
              </div>
            )}
            {tab === "saude" && (
              <div className="space-y-4">
                <SaudeSistema />
                <div id="alertas-integridade">
                  <IntegridadeConfig />
                </div>
              </div>
            )}
            {tab === "mensagens" && <MensagensProntas />}
            {tab === "automacao" && <AutomacaoFunil />}
            {tab === "integracoes" && <SnoopConfiguracao />}
            {tab === "contabancaria" && (<div className="space-y-6"><LinkPagamentoConfig /><PluggyConfig /></div>)}
            {tab === "ia" && (
              <div className="space-y-6">
                <InterruptorGlobalIa />
                <MensagemInicialAuto />
                <TokenDeepInfra />
                <button type="button" onClick={() => setTab("integracoes")} className="text-sm text-emerald-700 underline">Configurar SnoopIntelligence em Integrações</button>
                <SuporteIaConfig />
                <AgentesIa />
              </div>
            )}
            {tab === "metaads" && (<div className="space-y-6"><MetaAdsConfig /><MetaCapiConfig /></div>)}
            {tab === "alertas" && <AlertasWhatsapp />}
            {tab === "backup" && <BackupBanco />}
            {tab === "regua" && <ReguaCobranca />}
            {tab === "desconto" && <QuitacaoAVista />}
            {tab === "alteracoes" && <AlteracoesLog />}
            {tab === "aparencia" && (
              <SectionCard
                title="Tema do sistema"
                desc="Vale só para este navegador/aparelho — cada pessoa da equipe escolhe o seu."
              >
                <TemaToggle />
              </SectionCard>
            )}
          </main>
              </div>
            </div>
          </div>,
          document.body
        )}
      </div>
    </div>
  );
}


// Card de seção reutilizável: título + descrição em tom neutro + conteúdo.
// Dá consistência visual entre as várias sub-telas de Configurações.
function SectionCard({ title, desc, children }) {
  return (
    <section className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
      <h2 className="font-semibold text-slate-800">{title}</h2>
      {desc && <p className="text-sm text-slate-500 mt-1 leading-relaxed max-w-lg">{desc}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

// Input numérico com sufixo de unidade (%, R$, etc.) alinhado.
function NumberField({ label, value, onChange, suffix, placeholder, width = "w-28" }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <div className={`relative mt-1 ${width}`}>
        <input
          type="number"
          step="0.01"
          value={value}
          onChange={onChange}
          placeholder={placeholder}
          className="w-full text-sm border border-slate-200 rounded-lg pl-2.5 pr-7 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
        />
        {suffix && (
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-slate-400 pointer-events-none">
            {suffix}
          </span>
        )}
      </div>
    </label>
  );
}

/* ---------------- % de honorários ---------------- */
function Honorarios() {
  const [form, setForm] = useState({ honorariosPct: "", multaPct: "", pagamentoHoraLimite: "", codigoCalculadora: "" });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/config")
      .then((r) => r.json())
      .then((c) =>
        setForm({
          honorariosPct: String(c.honorariosPct ?? ""),
          multaPct: String(c.multaPct ?? ""),
          pagamentoHoraLimite: c.pagamentoHoraLimite || "",
          codigoCalculadora: c.codigoCalculadora || "",
        })
      );
  }, []);

  async function save(e) {
    e.preventDefault();
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // Campo apagado ia como 0 (Number("") = 0) e zerava os honorários de toda parcela nova; vazio vai vazio e o servidor recusa.
        honorariosPct: form.honorariosPct === "" ? "" : Number(form.honorariosPct),
        multaPct: form.multaPct === "" ? "" : Number(form.multaPct),
        pagamentoHoraLimite: form.pagamentoHoraLimite,
        codigoCalculadora: form.codigoCalculadora,
      }),
    }, "salvar");
    if (!_r) { return; }
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <form onSubmit={save} className="max-w-xl space-y-5">
      <SectionCard
        title="% de honorários"
        desc={<>Percentual cobrado sobre o <strong className="text-slate-600">Valor do capital</strong> de cada empréstimo. Usado para calcular as 10 parcelas na seção de Cobrança do contato.</>}
      >
        <NumberField label="Percentual" value={form.honorariosPct} onChange={set("honorariosPct")} suffix="%" width="w-28" />
      </SectionCard>

      <SectionCard
        title="Multa por atraso"
        desc={<>Percentual adicionado a uma parcela <strong className="text-slate-600">vencida e não paga</strong>. A parcela que vence hoje só passa a contar como atrasada depois do horário limite abaixo.</>}
      >
        <div className="flex flex-wrap gap-4">
          <NumberField label="Multa" value={form.multaPct} onChange={set("multaPct")} suffix="%" placeholder="50" width="w-24" />
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Horário limite de pagamento</span>
            <input
              type="time"
              value={form.pagamentoHoraLimite}
              onChange={set("pagamentoHoraLimite")}
              className="mt-1 block w-36 text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
            />
          </label>
        </div>
        <p className="text-[11px] text-slate-400 mt-3">
          Deixe o horário em branco para a parcela só vencer na virada do dia.
        </p>
      </SectionCard>

      <SectionCard
        title="Tela de entrada disfarçada"
        desc={<>Com um código preenchido, o sistema abre uma <strong className="text-slate-600">calculadora funcional</strong> em vez do login. Digitar o código e apertar <strong className="text-slate-600">=</strong> revela a tela de entrada.</>}
      >
        <label className="block">
          <span className="text-xs font-medium text-slate-500">Código de acesso (só números)</span>
          <input
            type="text"
            inputMode="numeric"
            value={form.codigoCalculadora}
            onChange={set("codigoCalculadora")}
            placeholder="em branco = login normal"
            className="mt-1 block w-48 text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
          />
        </label>
        <div className="mt-3 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 space-y-1">
          <p className="text-[11px] text-amber-800">
            <strong>Isso é disfarce, não segurança.</strong> Quem protege os dados continua sendo o
            login — a calculadora só evita que a tela se anuncie como CRM pra quem olhar de lado.
          </p>
          <p className="text-[11px] text-amber-800">
            Esquecendo o código, entre por <code className="bg-amber-100 px-1 rounded">/login?direto=1</code> e
            limpe este campo. Sem essa saída, um código errado trancaria todo mundo pra fora.
          </p>
        </div>
      </SectionCard>

      <div className="flex items-center gap-3 rounded-xl bg-sky-50/60 border border-sky-100 px-4 py-3">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="w-4 h-4 text-sky-500 shrink-0">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 16v-4M12 8h.01" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <p className="text-xs text-sky-700">
          A conta de liberação e a conta de recebimento agora são marcadas direto na lista de
          Bancos/Contas, em Lançamentos.
        </p>
      </div>

      <button className="bg-emerald-500 text-white rounded-lg px-5 py-2.5 text-sm font-medium hover:bg-emerald-600 transition-colors shadow-sm">
        {saved ? "Salvo ✓" : "Salvar"}
      </button>
    </form>
  );
}

/* ---------------- Usuários ---------------- */
const EMPTY_USER = {
  name: "",
  login: "",
  password: "",
  role: "vendedor",
  verTodosLeads: false,
  kanbansVisiveis: [],
  numerosVisiveis: [],
  numerosLigacao: [],
  paginasVisiveis: [],
  // Vazio = usa a meta global de vendas.
  metaVendasMinimaPropria: "",
  metaVendasMediaPropria: "",
  metaVendasDiaPropria: "",
  permissoesExtras: [],
  somenteLeitura: false,
};

const ROLE_LABEL = { admin: "Administrador", vendedor: "Vendedor", cobrador: "Cobrador" };
const ROLE_OPTIONS = [
  { value: "admin", label: "Administrador", icon: "escudo" },
  { value: "vendedor", label: "Vendedor", icon: "mala" },
  { value: "cobrador", label: "Cobrador", icon: "dinheiro" },
];

function initials(name) {
  return (name || "?").trim().slice(0, 1).toUpperCase();
}

function Usuarios() {
  const [users, setUsers] = useState([]);
  const [stages, setStages] = useState([]);
  const [numeros, setNumeros] = useState([]);
  const [form, setForm] = useState(EMPTY_USER);
  const [panelOpen, setPanelOpen] = useState(false);
  const [editId, setEditId] = useState(null); // null = criando; id = editando
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busca, setBusca] = useState("");
  const [filtroNivel, setFiltroNivel] = useState("");
  const [entrandoComo, setEntrandoComo] = useState(false);

  const editando = editId !== null;

  // "Entrar como" — pra admin depurar o que um usuário específico vê de
  // verdade (permissão de kanban/número às vezes só fica clara olhando pela
  // conta da pessoa). Troca a sessão do navegador atual pra do usuário alvo
  // e recarrega a página inteira em "/" — pra voltar a ser você mesmo, é só
  // sair e logar de novo com sua conta.
  async function entrarComo(userId) {
    if (!confirm("Isso troca sua sessão pra desse usuário — pra voltar a ser você, saia e logue de novo. Continuar?")) return;
    setEntrandoComo(true);
    const res = await fetch(`/api/users/${userId}/impersonate`, { method: "POST" });
    setEntrandoComo(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      alert(d.error || "Não foi possível entrar como esse usuário.");
      return;
    }
    window.location.href = "/";
  }

  const load = useCallback(async () => {
    setUsers(await fetch("/api/users").then((r) => r.json()));
  }, []);
  useEffect(() => {
    load();
    fetch("/api/stages?leve=1").then((r) => r.json()).then((s) => setStages(Array.isArray(s) ? s : [])).catch(() => {});
    fetch("/api/numbers").then((r) => r.json()).then((n) => setNumeros(Array.isArray(n) ? n : [])).catch(() => {});
  }, [load]);

  function startEdit(u) {
    setEditId(u.id);
    setForm({
      name: u.name,
      login: u.login,
      password: "",
      role: u.role || "vendedor",
      verTodosLeads: !!u.verTodosLeads,
      kanbansVisiveis: (u.kanbansVisiveis || []).map((k) => k.id),
      numerosVisiveis: (u.numerosVisiveis || []).map((n) => n.id),
      numerosLigacao: (u.numerosLigacao || []).map((n) => n.id),
      paginasVisiveis: (u.paginasVisiveis || "").split(",").map((s) => s.trim()).filter(Boolean),
      metaVendasMinimaPropria: u.metaVendasMinimaPropria ?? "",
      metaVendasMediaPropria: u.metaVendasMediaPropria ?? "",
      metaVendasDiaPropria: u.metaVendasDiaPropria ?? "",
      permissoesExtras: (u.permissoesExtras || "").split(",").map((s) => s.trim()).filter(Boolean),
      somenteLeitura: !!u.somenteLeitura,
    });
    setError("");
    setShowPassword(false);
    setPanelOpen(true);
  }

  function startNew() {
    setEditId(null);
    setForm(EMPTY_USER);
    setError("");
    setShowPassword(false);
    setPanelOpen(true);
  }

  function closePanel() {
    setPanelOpen(false);
    setError("");
  }

  function toggleArr(key, id) {
    setForm((f) => {
      const arr = f[key] || [];
      return { ...f, [key]: arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id] };
    });
  }

  async function save(e) {
    e.preventDefault();
    setError("");
    if (!form.name.trim() || !form.login.trim()) {
      setError("Preencha nome e login.");
      return;
    }
    if (!editando && !form.password) {
      setError("Defina uma senha para o novo usuário.");
      return;
    }
    setSaving(true);
    const res = await fetch(editando ? `/api/users/${editId}` : "/api/users", {
      method: editando ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Erro ao salvar usuário.");
      return;
    }
    closePanel();
    load();
  }

  const [suspenderId, setSuspenderId] = useState(null); // usuário com o menu de duração aberto
  async function suspender(u, horas) {
    setSuspenderId(null);
    const ate = horas ? new Date(Date.now() + horas * 3600e3).toISOString() : null;
    const res = await fetch(`/api/users/${u.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ suspensoAte: ate }) });
    if (!res.ok) alert((await res.json().catch(() => ({}))).error || "Não foi possível alterar a suspensão.");
    load();
  }

  async function remove(id) {
    if (!confirm("Excluir este usuário?")) return;
    if (editId === id) closePanel();
    const _r = await fetchAvisando(`/api/users/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  const isAdmin = form.role === "admin";

  const stats = useMemo(() => ({
    total: users.length,
    admins: users.filter((u) => u.role === "admin").length,
    vendedores: users.filter((u) => u.role === "vendedor").length,
    cobradores: users.filter((u) => u.role === "cobrador").length,
  }), [users]);

  const usersFiltrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return users.filter((u) => {
      if (filtroNivel && u.role !== filtroNivel) return false;
      if (q && !u.name.toLowerCase().includes(q) && !u.login.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [users, busca, filtroNivel]);

  return (
    <div className="space-y-5">
      {/* Cards de resumo */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCard icon="pessoas" value={stats.total} label="Total de usuários" hint="Todos os usuários cadastrados" />
        <StatCard icon="escudo" value={stats.admins} label="Administradores" hint="Acesso total ao sistema" tint="violet" />
        <StatCard icon="mala" value={stats.vendedores} label="Vendedores" hint="Acesso limitado" tint="sky" />
        <StatCard icon="dinheiro" value={stats.cobradores} label="Cobradores" hint="Cobrança e recebimento" tint="amber" />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm overflow-hidden">
        {/* Cabeçalho: título + botão novo */}
        <div className="flex items-center justify-between px-5 pt-5 pb-1">
          <h2 className="font-semibold text-slate-800">Usuários</h2>
          <button
            onClick={startNew}
            className="flex items-center gap-1.5 bg-emerald-500 text-white rounded-lg px-3.5 py-2 text-sm font-medium hover:bg-emerald-600 transition-colors shadow-sm"
          >
            <span className="text-base leading-none">+</span> Novo usuário
          </button>
        </div>

        {/* Busca + filtro */}
        <div className="flex flex-wrap items-center gap-2.5 px-5 py-4">
          <div className="relative flex-1 min-w-[180px]">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-300"><Icone nome="lupa" className="w-3.5 h-3.5" /></span>
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar usuário…"
              className="w-full text-sm border border-slate-200 rounded-lg pl-8 pr-3 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
            />
          </div>
          <select
            value={filtroNivel}
            onChange={(e) => setFiltroNivel(e.target.value)}
            className="text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 transition-shadow"
          >
            <option value="">Todos os níveis</option>
            {ROLE_OPTIONS.map((r) => (<option key={r.value} value={r.value}>{r.label}</option>))}
          </select>
        </div>

        {/* Tabela */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="text-xs text-slate-400 border-y border-slate-100 bg-slate-50/60">
                <th className="text-left font-medium px-5 py-2.5">Usuário</th>
                <th className="text-left font-medium px-3 py-2.5">Login</th>
                <th className="text-left font-medium px-3 py-2.5">Último acesso</th>
                <th className="px-5 py-2.5"></th>
              </tr>
            </thead>
            <tbody>
              {usersFiltrados.map((u) => (
                <tr
                  key={u.id}
                  onClick={() => startEdit(u)}
                  className={`border-b border-slate-50 last:border-0 cursor-pointer transition-colors hover:bg-slate-50 ${editId === u.id && panelOpen ? "bg-emerald-50/60" : ""}`}
                >
                  <td className="px-5 py-3">
                    <div className="flex items-center gap-2.5">
                      <span className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 text-xs font-semibold flex items-center justify-center shrink-0">
                        {initials(u.name)}
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium text-slate-700 truncate">{u.name}</p>
                        <span className="text-[10px] uppercase tracking-wide text-slate-400">{ROLE_LABEL[u.role] || u.role}</span>
                        {u.suspensoAte && new Date(u.suspensoAte) > new Date() && (
                          <span className="ml-2 text-[10px] font-medium bg-amber-100 text-amber-700 rounded-full px-2 py-0.5">
                            Suspenso até {new Date(u.suspensoAte).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-3 text-slate-500">{u.login}</td>
                  <td className="px-3 py-3 text-slate-400 text-xs">
                    {u.ultimoAcessoEm
                      ? new Date(u.ultimoAcessoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
                      : "nunca"}
                  </td>
                  <td className="px-5 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                    <button onClick={() => startEdit(u)} className="text-xs text-emerald-600 hover:text-emerald-700 font-medium mr-3">
                      Editar
                    </button>
                    {u.suspensoAte && new Date(u.suspensoAte) > new Date() ? (
                      <button onClick={() => suspender(u, 0)} className="text-xs text-sky-600 hover:text-sky-700 font-medium mr-3">
                        Reativar
                      </button>
                    ) : (
                      <span className="relative inline-block mr-3">
                        <button onClick={() => setSuspenderId((v) => (v === u.id ? null : u.id))} className="text-xs text-amber-600 hover:text-amber-700 font-medium">
                          Suspender
                        </button>
                        {suspenderId === u.id && (
                          <>
                            <span className="fixed inset-0 z-30" onClick={() => setSuspenderId(null)} />
                            <span className="absolute right-0 top-5 z-40 bg-white border border-slate-200 rounded-lg shadow-lg py-1 min-w-[140px] text-left">
                              <span className="block px-3 py-1 text-[10px] uppercase tracking-wide text-slate-400">Suspender por</span>
                              {[["1 hora", 1], ["4 horas", 4], ["1 dia", 24], ["3 dias", 72], ["7 dias", 168], ["30 dias", 720]].map(([rot, h]) => (
                                <button key={h} type="button" onClick={() => suspender(u, h)} className="block w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
                                  {rot}
                                </button>
                              ))}
                            </span>
                          </>
                        )}
                      </span>
                    )}
                    <button onClick={() => remove(u.id)} className="text-xs text-red-400 hover:text-red-600">
                      Excluir
                    </button>
                  </td>
                </tr>
              ))}
              {usersFiltrados.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-5 py-8 text-center text-sm text-slate-400">
                    {users.length === 0 ? "Nenhum usuário ainda." : "Nenhum usuário encontrado."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="px-5 py-3 text-[11px] text-slate-400 border-t border-slate-100">
          Mostrando {usersFiltrados.length} de {users.length} usuário(s)
        </p>
      </div>

      {/* Painel lateral de detalhes/edição */}
      {panelOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-slate-900/30" onClick={closePanel} />
          <form
            onSubmit={save}
            className="relative w-full max-w-sm bg-white h-full shadow-2xl flex flex-col animate-[slideIn_.18s_ease-out]"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
              <h3 className="font-semibold text-slate-800">
                {editando ? "Detalhes do usuário" : "Novo usuário"}
              </h3>
              <div className="flex items-center gap-3">
                {editando && (
                  <button
                    type="button"
                    onClick={() => entrarComo(editId)}
                    disabled={entrandoComo}
                    title="Abre o sistema logado como esse usuário, pra ver exatamente o que ele vê — só administrador consegue"
                    className="text-xs text-sky-600 hover:text-sky-700 disabled:opacity-50"
                  >
                    {entrandoComo ? "Entrando..." : "Entrar como"}
                  </button>
                )}
                <button type="button" onClick={closePanel} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto thin-scroll px-5 py-4 space-y-4">
              <Field label="Nome completo" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} placeholder="Ex.: Pedro Henrique" />
              <Field label="Login" value={form.login} onChange={(v) => setForm((f) => ({ ...f, login: v }))} placeholder="ex.: pedro" />

              <label className="block">
                <span className="text-xs text-slate-400">
                  Senha {editando && <span className="text-slate-300">(deixe em branco para manter)</span>}
                </span>
                <div className="relative mt-0.5">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={form.password}
                    onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
                    placeholder={editando ? "••••••" : ""}
                    className="w-full text-sm border border-slate-200 rounded-lg pl-2.5 pr-9 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-300 hover:text-slate-500"
                    tabIndex={-1}
                  >
                    <Icone nome={showPassword ? "olho-fechado" : "olho"} className="w-3.5 h-3.5" />
                  </button>
                </div>
              </label>

              <div>
                <span className="text-xs text-slate-400">Nível de acesso</span>
                <div className="grid grid-cols-3 gap-1.5 mt-1">
                  {ROLE_OPTIONS.map((r) => {
                    const on = form.role === r.value;
                    return (
                      <button
                        type="button"
                        key={r.value}
                        onClick={() => setForm((f) => ({ ...f, role: r.value }))}
                        className={`text-xs rounded-lg py-2 px-1.5 border font-medium transition-colors ${
                          on ? "bg-emerald-500 text-white border-emerald-500" : "bg-white text-slate-500 border-slate-200 hover:border-slate-300"
                        }`}
                      >
                        <span className="block text-sm mb-0.5">{r.icon}</span>
                        {r.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 py-1 bg-slate-50 rounded-lg px-2.5">
                <span className="text-xs text-slate-600">Somente leitura <span className="text-slate-400">(vê tudo, mas o sistema recusa qualquer alteração — pra contador/auditoria)</span></span>
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, somenteLeitura: !f.somenteLeitura }))}
                  className={`relative shrink-0 w-9 h-5 rounded-full transition-colors ${form.somenteLeitura ? "bg-amber-500" : "bg-slate-200"}`}
                >
                  <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${form.somenteLeitura ? "translate-x-4" : ""}`} />
                </button>
              </label>

              {isAdmin ? (
                <p className="text-[11px] text-slate-400 bg-slate-50 rounded-lg p-2.5">
                  Administrador vê tudo: todos os kanbans, todos os leads, todos os WhatsApp e o menu de Lançamentos/Configurações.
                </p>
              ) : (
                <>
                  <label className="flex items-center justify-between gap-2 py-1">
                    <span className="text-xs text-slate-600">Pode ver leads de todos <span className="text-slate-400">(desmarcado = só os dele)</span></span>
                    <button
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, verTodosLeads: !f.verTodosLeads }))}
                      className={`relative shrink-0 w-9 h-5 rounded-full transition-colors ${form.verTodosLeads ? "bg-emerald-500" : "bg-slate-200"}`}
                    >
                      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${form.verTodosLeads ? "translate-x-4" : ""}`} />
                    </button>
                  </label>

                  <div hidden className="border border-slate-200 rounded-lg p-2.5">
                    <span className="text-xs text-slate-600">Meta de vendas própria</span>
                    <p className="text-[11px] text-slate-400 mb-1.5">
                      Deixe em branco pra usar a meta global. Os 3 níveis precisam estar preenchidos pra valer.
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { k: "metaVendasMinimaPropria", label: "Mínima", cor: "text-red-500" },
                        { k: "metaVendasMediaPropria", label: "Média", cor: "text-amber-500" },
                        { k: "metaVendasDiaPropria", label: "Meta", cor: "text-emerald-600" },
                      ].map((c) => (
                        <label key={c.k} className="block">
                          <span className={`text-[11px] ${c.cor}`}>{c.label}</span>
                          <input
                            type="number"
                            min={0}
                            value={form[c.k]}
                            onChange={(e) => setForm((f) => ({ ...f, [c.k]: e.target.value }))}
                            placeholder="global"
                            className="mt-0.5 w-full text-xs border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-emerald-400"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs text-slate-400">Kanbans que pode ver</span>
                    <p className="text-[11px] text-slate-300 mb-1.5">Nenhum marcado = vê todas as colunas.</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {stages.map((s) => {
                        const on = form.kanbansVisiveis.includes(s.id);
                        return (
                          <label key={s.id} className="flex items-center gap-1.5 text-xs text-slate-600 border border-slate-200 rounded-lg px-2 py-1.5 cursor-pointer hover:bg-slate-50">
                            <input type="checkbox" checked={on} onChange={() => toggleArr("kanbansVisiveis", s.id)} className="accent-emerald-500 shrink-0" />
                            <span className="truncate">{s.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs text-slate-400">WhatsApp cujas mensagens pode ver</span>
                    <p className="text-[11px] text-slate-300 mb-1.5">Nenhum marcado = vê as mensagens de todos.</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {numeros.map((n) => {
                        const on = form.numerosVisiveis.includes(n.id);
                        return (
                          <label key={n.id} className="flex items-center gap-1.5 text-xs text-slate-600 border border-slate-200 rounded-lg px-2 py-1.5 cursor-pointer hover:bg-slate-50">
                            <input type="checkbox" checked={on} onChange={() => toggleArr("numerosVisiveis", n.id)} className="accent-emerald-500 shrink-0" />
                            <span className="truncate">{n.label}</span>
                          </label>
                        );
                      })}
                      {numeros.length === 0 && <span className="text-[11px] text-slate-300 col-span-2">Nenhum número cadastrado.</span>}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs text-slate-400">WhatsApp que pode usar para ligar</span>
                    <p className="text-[11px] text-slate-300 mb-1.5">Nenhum marcado = pode ligar por todos os números conectados (D-API ou Hasos). Admin sempre pode todos.</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {numeros.map((n) => {
                        const on = form.numerosLigacao.includes(n.id);
                        return (
                          <label key={n.id} className="flex items-center gap-1.5 text-xs text-slate-600 border border-slate-200 rounded-lg px-2 py-1.5 cursor-pointer hover:bg-slate-50">
                            <input type="checkbox" checked={on} onChange={() => toggleArr("numerosLigacao", n.id)} className="accent-emerald-500 shrink-0" />
                            <span className="truncate">{n.label}</span>
                          </label>
                        );
                      })}
                      {numeros.length === 0 && <span className="text-[11px] text-slate-300 col-span-2">Nenhum número cadastrado.</span>}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs text-slate-400">Locais que pode acessar</span>
                    <p className="text-[11px] text-slate-300 mb-1.5">
                      Nenhum marcado = acessa todas essas páginas. Lançamentos e Configurações continuam exclusivas de admin.
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {PAGINAS_SISTEMA.map((pg) => {
                        const on = form.paginasVisiveis.includes(pg.key);
                        return (
                          <label key={pg.key} className="flex items-center gap-1.5 text-xs text-slate-600 border border-slate-200 rounded-lg px-2 py-1.5 cursor-pointer hover:bg-slate-50">
                            <input type="checkbox" checked={on} onChange={() => toggleArr("paginasVisiveis", pg.key)} className="accent-emerald-500 shrink-0" />
                            <span className="truncate">{pg.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <span className="text-xs text-slate-400">Ações extras liberadas</span>
                    <p className="text-[11px] text-slate-300 mb-1.5">
                      Além do que o nível já libera. Ex.: um cobrador com "Mudar o valor de uma baixa" marcado ganha só essa ação, sem virar admin.
                    </p>
                    <div className="grid grid-cols-1 gap-1.5">
                      {ACOES_EXTRAS.map((a) => {
                        const on = form.permissoesExtras.includes(a.chave);
                        return (
                          <label key={a.chave} className="flex items-center gap-1.5 text-xs text-slate-600 border border-slate-200 rounded-lg px-2 py-1.5 cursor-pointer hover:bg-slate-50">
                            <input type="checkbox" checked={on} onChange={() => toggleArr("permissoesExtras", a.chave)} className="accent-emerald-500 shrink-0" />
                            <span className="truncate">{a.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {error && <p className="text-xs text-red-500">{error}</p>}
            </div>

            <div className="flex gap-2 px-5 py-4 border-t border-slate-100 shrink-0">
              <button type="button" onClick={closePanel} className="flex-1 border border-slate-200 text-slate-600 rounded-lg py-2 text-sm font-medium hover:bg-slate-50 transition-colors">
                Cancelar
              </button>
              <button
                disabled={saving}
                className="flex-1 bg-emerald-500 text-white rounded-lg py-2 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
              >
                {saving ? "Salvando…" : editando ? "Salvar alterações" : "Cadastrar usuário"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function StatCard({ icon, value, label, hint, tint = "emerald" }) {
  const tints = {
    emerald: "bg-emerald-50 text-emerald-600",
    violet: "bg-violet-50 text-violet-600",
    sky: "bg-sky-50 text-sky-600",
    amber: "bg-amber-50 text-amber-600",
  };
  return (
    <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-4">
      <div className="flex items-center gap-3">
        <span className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${tints[tint]}`}><Icone nome={icon} className="w-4.5 h-4.5" /></span>
        <span className="text-xl font-semibold text-slate-800">{value}</span>
      </div>
      <p className="text-xs font-medium text-slate-600 mt-2">{label}</p>
      <p className="text-[11px] text-slate-400">{hint}</p>
    </div>
  );
}

/* ---------------- Números (conexões de WhatsApp) ---------------- */
function Numeros() {
  const [numeros, setNumeros] = useState([]);
  const [users, setUsers] = useState([]);
  const [agents, setAgents] = useState([]);
  const [form, setForm] = useState({ ddi: "55", label: "", number: "", instance: "", userId: "", provider: "evolution", wabaPhoneNumberId: "", wabaBusinessAccountId: "", wabaAccessToken: "", wabaCoexistence: false });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [evo, setEvo] = useState({ evolutionUrl: "", evolutionApiKey: "" });
  const [evoSaved, setEvoSaved] = useState(false);
  const [editingEvo, setEditingEvo] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null); // { ok, error, totalInstances }
  const [waha, setWaha] = useState({ wahaUrl: "", wahaApiKey: "" });
  const [wahaSaved, setWahaSaved] = useState(false);
  const [editingWaha, setEditingWaha] = useState(false);
  const [testingWaha, setTestingWaha] = useState(false);
  const [testResultWaha, setTestResultWaha] = useState(null); // { ok, error, engine, version }
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [qr, setQr] = useState(null); // { id, label, image, connected, error }
  const [disconnecting, setDisconnecting] = useState(null); // id em andamento
  const [status, setStatus] = useState([]); // [{ id, label, number, state }] — estado real na Evolution
  const [configuringId, setConfiguringId] = useState(null); // número aberto no modal de configuração
  const [menuId, setMenuId] = useState(null); // número com o menu de ações (⋮) aberto
  const [history, setHistory] = useState(null); // array de logs quando o painel de histórico está aberto

  const load = useCallback(async () => {
    const [n, u, cfg, ag] = await Promise.all([
      fetch("/api/numbers").then((r) => r.json()),
      fetch("/api/users").then((r) => r.json()),
      fetch("/api/config").then((r) => r.json()).catch(() => ({})),
      fetch("/api/ia/agents").then((r) => r.json()).catch(() => []),
    ]);
    setNumeros(n);
    setUsers(u);
    setEvo({ evolutionUrl: cfg?.evolutionUrl || "", evolutionApiKey: cfg?.evolutionApiKey || "" });
    setWaha({ wahaUrl: cfg?.wahaUrl || "", wahaApiKey: cfg?.wahaApiKey || "" });
    setAgents(Array.isArray(ag) ? ag : []);
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  // Estado de conexão (verde = conectado, vermelho = desconectado) de cada
  // número — atualiza sozinho pra refletir quando reconecta ou cai.
  const loadStatus = useCallback(async () => {
    const s = await fetch("/api/numbers/status").then((r) => r.json()).catch(() => []);
    setStatus(Array.isArray(s) ? s : []);
  }, []);
  useEffect(() => {
    loadStatus();
    const t = setInterval(loadStatus, 10000);
    return () => clearInterval(t);
  }, [loadStatus]);

  // Enquanto o QR estiver aberto e não conectado, verifica o estado a cada 3s
  useEffect(() => {
    if (!qr || qr.connected) return;
    const t = setInterval(async () => {
      const s = await fetch(`/api/numbers/${qr.id}/state`).then((r) => r.json()).catch(() => ({}));
      if (s.state === "open") setQr((q) => (q ? { ...q, connected: true } : q));
    }, 3000);
    return () => clearInterval(t);
  }, [qr]);

  async function saveEvolution(e) {
    e.preventDefault();
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(evo),
    }, "salvar");
    if (!_r) { return; }
    setEvoSaved(true);
    setTestResult(null);
    setTimeout(() => setEvoSaved(false), 1500);
    setEditingEvo(false);
  }

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    const r = await fetch("/api/config/test-connection", { method: "POST" }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
    setTesting(false);
    setTestResult(r);
  }

  async function saveWaha(e) {
    e.preventDefault();
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(waha),
    }, "salvar");
    if (!_r) { return; }
    setWahaSaved(true);
    setTestResultWaha(null);
    setTimeout(() => setWahaSaved(false), 1500);
    setEditingWaha(false);
  }

  async function testWahaConnectionFn() {
    setTestingWaha(true);
    setTestResultWaha(null);
    const r = await fetch("/api/config/test-waha-connection", { method: "POST" }).then((r) => r.json()).catch((e) => ({ ok: false, error: e.message }));
    setTestingWaha(false);
    setTestResultWaha(r);
  }

  async function create(e) {
    e.preventDefault();
    setError("");
    if (!form.label.trim() || !form.number.trim() || !form.instance.trim()) {
      setError("Preencha nome, número e instância.");
      return;
    }
    setSaving(true);
    const res = await fetch("/api/numbers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, number: onlyDigits(form.ddi + form.number) }),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Erro ao cadastrar número.");
      return;
    }
    const novo = await res.json();
    setForm({ ddi: "55", label: "", number: "", instance: "", userId: "", provider: "evolution", wabaPhoneNumberId: "", wabaBusinessAccountId: "", wabaAccessToken: "", wabaCoexistence: false });
    setConnectModalOpen(false);
    load();
    conectar(novo); // já tenta gerar o QR do número recém-criado
  }

  function onlyDigits(s) {
    return (s || "").replace(/\D/g, "");
  }

  async function setPadrao(id, padrao) {
    setNumeros((prev) => prev.map((n) => ({ ...n, padrao: n.id === id ? padrao : padrao ? false : n.padrao })));
    const _r = await fetchAvisando(`/api/numbers/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ padrao }),
    }, "salvar");

    load();
  }

  async function openHistory() {
    const logs = await fetch("/api/numbers/history").then((r) => r.json()).catch(() => []);
    setHistory(Array.isArray(logs) ? logs : []);
  }

  function fmtData(d) {
    if (!d) return null;
    return new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  // Conecta o número: pede o QR à Evolution/WAHA e abre o modal. Se vier "pending"
  // (sessão WAHA ainda subindo o Chromium), tenta de novo algumas vezes antes de
  // desistir — evita ficar preso em "Gerando QR Code..." pra sempre.
  async function conectar(n, attempt = 1) {
    setQr((prev) => (attempt === 1 ? { id: n.id, label: n.label, loading: true } : prev?.id === n.id ? prev : { id: n.id, label: n.label, loading: true }));
    const res = await fetch(`/api/numbers/${n.id}/connect`, { method: "POST" }).catch((e) => ({ ok: false, _err: e }));
    if (!res || res._err) {
      setQr({ id: n.id, label: n.label, error: "Falha ao conectar (rede)." });
      return;
    }
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setQr({ id: n.id, label: n.label, error: d.error || "Falha ao conectar." });
      return;
    }
    if (d.connected) {
      setQr({ id: n.id, label: n.label, connected: true });
      return;
    }
    if (d.pending) {
      if (attempt >= 3) {
        setQr({ id: n.id, label: n.label, error: "O servidor demorou demais para gerar o QR Code. Tente novamente." });
        return;
      }
      setQr({ id: n.id, label: n.label, loading: true });
      return conectar(n, attempt + 1);
    }
    const image = d.qr?.startsWith("data:") ? d.qr : `data:image/png;base64,${d.qr}`;
    setQr({ id: n.id, label: n.label, image });
  }

  async function reassign(id, userId) {
    const _r = await fetchAvisando(`/api/numbers/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    }, "salvar");

    load();
  }

  async function setAgent(id, agentId) {
    setNumeros((prev) => prev.map((n) => (n.id === id ? { ...n, agentId } : n)));
    const _r = await fetchAvisando(`/api/numbers/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agentId }),
    }, "salvar");

  }

  async function setCobranca(id, campo, valor) {
    setNumeros((prev) => prev.map((n) => (n.id === id ? { ...n, [campo]: valor } : n)));
    const _r = await fetchAvisando(`/api/numbers/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [campo]: valor }),
    }, "salvar");

  }

  // Desconecta de verdade a sessão do WhatsApp na Evolution (logout).
  // Sem isso, a instância continua ativa e recebendo mensagens mesmo removida do CRM.
  async function disconnect(id) {
    setDisconnecting(id);
    const res = await fetch(`/api/numbers/${id}/disconnect`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    setDisconnecting(null);
    if (!res.ok) {
      alert(d.error || "Falha ao desconectar.");
      return false;
    }
    return true;
  }

  async function remove(id) {
    if (!confirm("Remover este número? A sessão do WhatsApp também será desconectada.")) return;
    await disconnect(id); // best-effort: mesmo se falhar, segue removendo do CRM
    const _r = await fetchAvisando(`/api/numbers/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  return (
    <div className="space-y-6">
      {/* Servidor Evolution */}
      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
        {!editingEvo ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SectionHeader
              icon="link"
              title="Servidor Evolution"
              subtitle={evo.evolutionUrl ? "URL e API Key configurados e ativos" : "Nenhum servidor configurado ainda"}
            />
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-right mr-2">
                <p className="text-[11px] text-slate-400">Status do servidor</p>
                <p className={`text-xs font-medium flex items-center gap-1.5 justify-end ${testResult?.ok ? "text-emerald-600" : evo.evolutionUrl ? "text-slate-500" : "text-red-500"}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${testResult?.ok ? "bg-emerald-500" : evo.evolutionUrl ? "bg-slate-300" : "bg-red-500"}`} />
                  {testResult?.ok ? "Online" : evo.evolutionUrl ? "Não testado" : "Sem servidor"}
                </p>
              </div>
              <button type="button" onClick={() => setEditingEvo(true)} className="text-xs font-medium border border-slate-200 rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-50 transition-colors">
                Editar servidor
              </button>
              <button type="button" onClick={testConnection} disabled={testing} className="flex items-center gap-1 text-xs font-medium border border-slate-200 rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-50 transition-colors disabled:opacity-50">
                {testing ? "Testando…" : (<><Icone nome="sinal" className="w-3.5 h-3.5" /> Testar conexão</>)}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={saveEvolution}>
            <SectionHeader icon="link" title="URL do servidor Evolution" subtitle="Informe a URL e a API Key do seu servidor Evolution para integração." />
            <div className="grid md:grid-cols-3 gap-3 items-end mt-4">
              <Field label="URL do servidor Evolution" value={evo.evolutionUrl} onChange={(v) => setEvo((s) => ({ ...s, evolutionUrl: v }))} placeholder="https://evo.exemplo.com" />
              <label className="block">
                <span className="text-xs text-slate-400">API Key (global)</span>
                <input
                  type="password"
                  value={evo.evolutionApiKey}
                  onChange={(e) => setEvo((s) => ({ ...s, evolutionApiKey: e.target.value }))}
                  placeholder="sua-api-key"
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                />
              </label>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditingEvo(false)} className="flex-1 border border-slate-200 text-slate-600 rounded-lg py-2.5 text-sm font-medium hover:bg-slate-50 transition-colors">
                  Cancelar
                </button>
                <button className="flex-1 bg-slate-800 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-slate-700 transition-colors">
                  {evoSaved ? "Salvo ✓" : "Salvar"}
                </button>
              </div>
            </div>
          </form>
        )}
        {testResult && (
          <p className={`mt-3 text-xs rounded-lg p-2.5 ${testResult.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"}`}>
            {testResult.ok
              ? `✓ Conectado com sucesso${testResult.totalInstances != null ? ` — ${testResult.totalInstances} instância(s) na conta` : ""}.`
              : `✗ ${testResult.error || "Falha ao conectar."}`}
          </p>
        )}
      </div>

      {/* Servidor WAHA */}
      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
        {!editingWaha ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SectionHeader
              icon="bolinha"
              title="Servidor WAHA"
              subtitle={waha.wahaUrl ? "URL e API Key configurados e ativos" : "Nenhum servidor configurado ainda"}
            />
            <div className="flex flex-wrap items-center gap-2">
              <div className="text-right mr-2">
                <p className="text-[11px] text-slate-400">Status do servidor</p>
                <p className={`text-xs font-medium flex items-center gap-1.5 justify-end ${testResultWaha?.ok ? "text-emerald-600" : waha.wahaUrl ? "text-slate-500" : "text-red-500"}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${testResultWaha?.ok ? "bg-emerald-500" : waha.wahaUrl ? "bg-slate-300" : "bg-red-500"}`} />
                  {testResultWaha?.ok ? "Online" : waha.wahaUrl ? "Não testado" : "Sem servidor"}
                </p>
              </div>
              <button type="button" onClick={() => setEditingWaha(true)} className="text-xs font-medium border border-slate-200 rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-50 transition-colors">
                Editar servidor
              </button>
              <button type="button" onClick={testWahaConnectionFn} disabled={testingWaha} className="flex items-center gap-1 text-xs font-medium border border-slate-200 rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-50 transition-colors disabled:opacity-50">
                {testingWaha ? "Testando…" : (<><Icone nome="sinal" className="w-3.5 h-3.5" /> Testar conexão</>)}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={saveWaha}>
            <SectionHeader icon="bolinha" title="URL do servidor WAHA" subtitle="Informe a URL e a API Key do seu servidor WAHA para integração." />
            <div className="grid md:grid-cols-3 gap-3 items-end mt-4">
              <Field label="URL do servidor WAHA" value={waha.wahaUrl} onChange={(v) => setWaha((s) => ({ ...s, wahaUrl: v }))} placeholder="http://185.101.104.154:3001" />
              <label className="block">
                <span className="text-xs text-slate-400">API Key (global)</span>
                <input
                  type="password"
                  value={waha.wahaApiKey}
                  onChange={(e) => setWaha((s) => ({ ...s, wahaApiKey: e.target.value }))}
                  placeholder="sua-api-key"
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                />
              </label>
              <div className="flex gap-2">
                <button type="button" onClick={() => setEditingWaha(false)} className="flex-1 border border-slate-200 text-slate-600 rounded-lg py-2.5 text-sm font-medium hover:bg-slate-50 transition-colors">
                  Cancelar
                </button>
                <button className="flex-1 bg-slate-800 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-slate-700 transition-colors">
                  {wahaSaved ? "Salvo ✓" : "Salvar"}
                </button>
              </div>
            </div>
          </form>
        )}
        {testResultWaha && (
          <p className={`mt-3 text-xs rounded-lg p-2.5 ${testResultWaha.ok ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-600"}`}>
            {testResultWaha.ok
              ? `✓ Conectado com sucesso${testResultWaha.version ? ` — versão ${testResultWaha.version} (${testResultWaha.engine || "WEBJS"})` : ""}.`
              : `✗ ${testResultWaha.error || "Falha ao conectar."}`}
          </p>
        )}
      </div>

      <CartaoWabaApp />

      <div>
        <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <SectionHeader icon="sinal" title={`Números conectados (${numeros.length})`} subtitle="Gerencie os números já conectados ao sistema." />
            <button
              type="button"
              onClick={() => { setError(""); setConnectModalOpen(true); }}
              className="shrink-0 flex items-center justify-center gap-1.5 bg-emerald-500 text-white text-sm font-medium rounded-lg px-3.5 py-2 hover:bg-emerald-600 transition-colors"
            >
              + Conectar número
            </button>
          </div>
          <ul className="mt-4 space-y-2">
            {numeros.map((n) => {
              const conectado = status.find((s) => s.id === n.id)?.state === "open";
              const quando = conectado ? fmtData(n.conectadoEm) : fmtData(n.desconectadoEm);
              return (
                <li key={n.id} className="relative">
                  <button
                    type="button"
                    onClick={() => setConfiguringId(n.id)}
                    className="w-full flex items-center gap-3 p-3 text-left rounded-xl border border-slate-100 hover:border-slate-200 hover:bg-slate-50 transition-colors"
                  >
                    <span className="w-9 h-9 rounded-full bg-emerald-500 text-white flex items-center justify-center shrink-0"><Icone nome="chat" className="w-4.5 h-4.5" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-slate-700 truncate flex items-center gap-1.5">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${conectado ? "bg-emerald-500" : "bg-red-500"}`} />
                        {n.label}
                        {n.padrao && (
                          <span className="text-[10px] font-medium bg-violet-50 text-violet-600 rounded-full px-1.5 py-0.5">Padrão</span>
                        )}
                      </p>
                      <p className="text-xs text-slate-400 truncate">{n.number}</p>
                    </div>
                    <div className="text-right shrink-0">
                      <span
                        className={`inline-block text-[11px] font-medium rounded-full px-2 py-1 ${
                          conectado ? "bg-emerald-50 text-emerald-600" : "bg-red-50 text-red-500"
                        }`}
                      >
                        {conectado ? "Online" : "Offline"}
                      </span>
                      {quando && (
                        <p className="text-[10px] text-slate-400 mt-1">
                          {conectado ? "Conectado em " : "Desconectado em "}{quando}
                        </p>
                      )}
                    </div>
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => { e.stopPropagation(); setMenuId((m) => (m === n.id ? null : n.id)); }}
                      className="shrink-0 text-slate-400 hover:text-slate-600 px-1.5 py-1 rounded hover:bg-slate-100"
                    >
                      ⋮
                    </span>
                    <span className="text-slate-300 shrink-0">›</span>
                  </button>

                  {menuId === n.id && (
                    <div
                      className="absolute right-10 top-14 z-10 bg-white border border-slate-200 rounded-xl shadow-lg py-1 w-44 text-sm"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button onClick={() => { setMenuId(null); conectar(n); }} className="w-full text-left px-3 py-2 text-emerald-600 hover:bg-slate-50">{n.provider === "waba" ? "Verificar conexão" : "Conectar (QR)"}</button>
                      <button
                        onClick={async () => {
                          setMenuId(null);
                          if (!confirm(`Desconectar ${n.label}?`)) return;
                          const ok = await disconnect(n.id);
                          if (ok) load();
                        }}
                        className="w-full text-left px-3 py-2 text-amber-600 hover:bg-slate-50"
                      >
                        Desconectar
                      </button>
                      <button onClick={() => { setMenuId(null); setPadrao(n.id, !n.padrao); }} className="w-full text-left px-3 py-2 text-slate-600 hover:bg-slate-50">
                        {n.padrao ? "Remover como padrão" : "Marcar como padrão"}
                      </button>
                      <button onClick={() => { setMenuId(null); remove(n.id); }} className="w-full text-left px-3 py-2 text-red-500 hover:bg-slate-50">Remover</button>
                    </div>
                  )}
                </li>
              );
            })}
            {numeros.length === 0 && <li className="py-4 text-sm text-slate-400">Nenhum número conectado.</li>}
          </ul>
          <button
            type="button"
            onClick={openHistory}
            className="w-full flex items-center justify-between text-xs text-slate-500 hover:text-slate-700 border-t border-slate-100 mt-4 pt-3"
          >
            <span className="flex items-center gap-1.5"><Icone nome="relogio" className="w-3.5 h-3.5" /> Ver histórico de conexões</span>
            <span>›</span>
          </button>
        </div>
      </div>

      {/* Painel de histórico de conexões */}
      {history && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setHistory(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[80vh] overflow-y-auto thin-scroll" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl">
              <h3 className="font-semibold text-slate-800">Histórico de conexões</h3>
              <button onClick={() => setHistory(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>
            <ul className="p-3 divide-y divide-slate-50">
              {history.map((h) => (
                <li key={h.id} className="flex items-center gap-3 py-2.5 px-2">
                  <span className={`w-2 h-2 rounded-full shrink-0 ${h.evento === "conectado" ? "bg-emerald-500" : "bg-red-500"}`} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-700 truncate">
                      {h.numero?.label || "Número removido"} <span className="text-slate-400">{h.evento === "conectado" ? "conectou" : "desconectou"}</span>
                    </p>
                    <p className="text-[11px] text-slate-400">{fmtData(h.createdAt)}</p>
                  </div>
                </li>
              ))}
              {history.length === 0 && <li className="py-8 text-center text-sm text-slate-400">Nenhum evento registrado ainda.</li>}
            </ul>
          </div>
        </div>
      )}

      {/* Modal: conectar novo número */}
      {connectModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setConnectModalOpen(false)}>
          <form onSubmit={create} onClick={(e) => e.stopPropagation()} className="bg-white rounded-2xl shadow-xl w-full max-w-md p-5 space-y-3.5 max-h-[88vh] overflow-y-auto thin-scroll">
            <div className="flex items-center justify-between mb-1">
              <div className="flex items-center gap-2">
                <Icone nome="cobranca" className="w-4.5 h-4.5" />
                <h3 className="font-semibold text-slate-800">Conectar número</h3>
              </div>
              <button type="button" onClick={() => setConnectModalOpen(false)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>
            <Field label="Nome da conexão" value={form.label} onChange={(v) => setForm((f) => ({ ...f, label: v }))} placeholder="Ex.: Comercial 1" />
            <label className="block">
              <span className="text-xs text-slate-400">Provedor</span>
              <select
                value={form.provider}
                onChange={(e) => setForm((f) => ({ ...f, provider: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
              >
                <option value="evolution">Evolution API</option>
                <option value="waha">WAHA</option>
                <option value="waba">WABA — API oficial da Meta</option>
                <option value="dapi">D-API</option>
              </select>
            </label>
            <div>
              <span className="text-xs text-slate-400">Número (com DDI)</span>
              <div className="flex gap-2 mt-0.5">
                <select
                  value={form.ddi}
                  onChange={(e) => setForm((f) => ({ ...f, ddi: e.target.value }))}
                  className="w-20 text-sm border border-slate-200 rounded-lg px-2 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow shrink-0"
                >
                  <option value="55">🇧🇷 55</option>
                  <option value="1">🇺🇸 1</option>
                  <option value="351">🇵🇹 351</option>
                </select>
                <input
                  value={form.number}
                  onChange={(e) => setForm((f) => ({ ...f, number: e.target.value }))}
                  placeholder="11 99999-8888"
                  className="flex-1 text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                />
              </div>
              <p className="text-[11px] text-slate-400 mt-1">Inclua o DDD. Ex.: 11 99999-8888</p>
            </div>
            <div>
              <Field
                label={form.provider === "waha" ? "Nome da sessão (WAHA)" : form.provider === "waba" ? "Apelido interno (WABA)" : form.provider === "dapi" ? "Apelido interno (D-API)" : "Instância (Evolution)"}
                value={form.instance}
                onChange={(v) => setForm((f) => ({ ...f, instance: v }))}
                placeholder={form.provider === "waha" ? "ex.: comercial1" : "ex.: comercial1"}
              />
              <p className="text-[11px] text-slate-400 mt-1">
                {form.provider === "waha"
                  ? "Escolha um nome único para a sessão — será criada automaticamente no servidor WAHA."
                  : form.provider === "waba"
                  ? "Só um apelido para o sistema (ex.: vendas-oficial). As mensagens chegam pelo Phone Number ID."
                  : "Informe a instância criada no servidor Evolution."}
              </p>
            </div>
            {form.provider === "dapi" && (
              <div className="space-y-1 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
                <Field label="ID da sessão na D-API" value={form.dapiSessionId || ""} onChange={(v) => setForm((f) => ({ ...f, dapiSessionId: v }))} placeholder="ex.: cobranca-sp" />
                <p className="text-[11px] text-slate-400">Conecte o número pelo QR no painel da D-API; aqui o "Conectar" só confere a sessão e liga o webhook (mensagens, ✓✓ e ligações).</p>
              </div>
            )}
            {form.provider === "waba" && (
              <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
                <Field label="Phone Number ID (Meta)" value={form.wabaPhoneNumberId} onChange={(v) => setForm((f) => ({ ...f, wabaPhoneNumberId: v }))} placeholder="ex.: 109876543210987" />
                <Field label="WABA ID (opcional)" value={form.wabaBusinessAccountId} onChange={(v) => setForm((f) => ({ ...f, wabaBusinessAccountId: v }))} placeholder="ex.: 102938475610293" />
                <label className="block">
                  <span className="text-xs font-medium text-slate-500">Token de acesso</span>
                  <input type="password" value={form.wabaAccessToken} onChange={(e) => setForm((f) => ({ ...f, wabaAccessToken: e.target.value }))} placeholder="token permanente" className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow" />
                </label>
                <label className="flex items-start gap-2 text-xs text-slate-600">
                  <input type="checkbox" checked={form.wabaCoexistence} onChange={(e) => setForm((f) => ({ ...f, wabaCoexistence: e.target.checked }))} className="mt-0.5" />
                  <span>Coexistência: manter o número também no app WhatsApp Business do celular.</span>
                </label>
                <p className="text-[11px] text-slate-400">Prefere conectar pela Meta? Cadastre só o nome e o apelido; depois abra o número e use “Conectar pela Meta (Cadastro Integrado)”.</p>
              </div>
            )}
            <label className="block">
              <span className="text-xs text-slate-400">Atribuir a um usuário</span>
              <select
                value={form.userId}
                onChange={(e) => setForm((f) => ({ ...f, userId: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
              >
                <option value="">— Sem responsável —</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
              <p className="text-[11px] text-slate-400 mt-1">O número ficará disponível para toda a equipe.</p>
            </label>
            {error && <p className="text-xs text-red-500">{error}</p>}
            <button
              disabled={saving}
              className="w-full flex items-center justify-center gap-2 bg-emerald-500 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
            >
              <Icone nome="chat" className="w-3.5 h-3.5" /> {saving ? "Conectando…" : "Conectar número (gera QR)"}
            </button>
            <p className="flex items-start gap-2 text-[11px] text-sky-700 bg-sky-50 rounded-lg p-2.5">
              <span>ℹ️</span> Após conectar, um QR Code será gerado para autenticação do número no WhatsApp.
            </p>
          </form>
        </div>
      )}

      {/* Modal de configuração do número */}
      {configuringId && (() => {
        const n = numeros.find((x) => x.id === configuringId);
        if (!n) return null;
        const conectado = status.find((s) => s.id === n.id)?.state === "open";
        return (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setConfiguringId(null)}>
            <div
              className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[85vh] overflow-y-auto thin-scroll"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${conectado ? "bg-emerald-500" : "bg-red-500"}`}
                    title={conectado ? "Conectado" : "Desconectado"}
                  />
                  <div className="min-w-0">
                    <h3 className="font-semibold text-slate-800 truncate">{n.label}</h3>
                    <p className="text-xs text-slate-400 truncate">{n.number} · instância: {n.instance}</p>
                  </div>
                </div>
                <button onClick={() => setConfiguringId(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none shrink-0 pl-3">×</button>
              </div>

              <div className="p-5 space-y-5">
                <div className="flex items-center gap-4 text-xs">
                  <button onClick={() => conectar(n)} className="text-emerald-600 hover:text-emerald-700 font-medium">
                    {n.provider === "waba" ? "Verificar conexão" : "Conectar (QR)"}
                  </button>
                  <button
                    onClick={async () => {
                      if (!confirm(`Desconectar ${n.label}? Encerra a sessão do WhatsApp (o número continua cadastrado).`)) return;
                      const ok = await disconnect(n.id);
                      if (ok) alert("Desconectado com sucesso.");
                    }}
                    disabled={disconnecting === n.id}
                    className="text-amber-600 hover:text-amber-700 disabled:opacity-50"
                  >
                    {disconnecting === n.id ? "Desconectando…" : "Desconectar"}
                  </button>
                  <button
                    onClick={() => { remove(n.id); setConfiguringId(null); }}
                    className="text-red-400 hover:text-red-600"
                  >
                    Remover
                  </button>
                </div>

                <div className="grid gap-3">
                  <label className="block">
                    <span className="text-xs text-slate-400">Provedor (API de WhatsApp)</span>
                    <select
                      value={n.provider || "evolution"}
                      onChange={async (e) => {
                        const provider = e.target.value;
                        setNumeros((prev) => prev.map((x) => (x.id === n.id ? { ...x, provider } : x)));
                        const _r = await fetchAvisando(`/api/numbers/${n.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ provider }),
                        }, "salvar");

                        load();
                      }}
                      className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                    >
                      <option value="evolution">Evolution API</option>
                      <option value="waha">WAHA</option>
                      <option value="waba">WABA — API oficial da Meta</option>
                      <option value="dapi">D-API</option>
                    </select>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Ao trocar, use "Conectar (QR)" acima para gerar um novo QR Code no provedor escolhido (na API oficial não há QR: use os dados abaixo ou o Cadastro Integrado).
                    </p>
                  </label>
                  {n.provider === "waba" && <PainelWabaNumero key={n.id} n={n} onSalvo={() => { load(); loadStatus(); }} />}
                  {n.provider === "dapi" && (
                    <label className="block">
                      <span className="text-xs text-slate-400">ID da sessão na D-API</span>
                      <input
                        defaultValue={n.dapiSessionId || ""}
                        placeholder="ex.: cobranca-sp"
                        onBlur={async (e) => {
                          const v = e.target.value.trim();
                          if (v === (n.dapiSessionId || "")) return;
                          await fetchAvisando(`/api/numbers/${n.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dapiSessionId: v }) }, "salvar");
                          load(); loadStatus();
                        }}
                        className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                      />
                      <span className="block text-[11px] text-slate-400 mt-1">Depois de salvar, clique em "Conectar" para ligar o webhook das mensagens e ✓✓ na D-API. Desligue a instância antiga (Evolution/WAHA) desse número para não receber em dobro.</span>
                    </label>
                  )}
                  <label className="block">
                    <span className="text-xs text-slate-400">Usuário responsável</span>
                    <select
                      value={n.userId || ""}
                      onChange={(e) => reassign(n.id, e.target.value)}
                      className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                    >
                      <option value="">— Sem responsável —</option>
                      {users.map((u) => (
                        <option key={u.id} value={u.id}>{u.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="text-xs text-slate-400">Agente de IA</span>
                    <select
                      value={n.agentId || ""}
                      onChange={(e) => setAgent(n.id, e.target.value)}
                      className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                    >
                      <option value="">— Sem IA —</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </label>
                </div>

                <AquecimentoNumero numero={n} onChange={(patch) => {
                  setNumeros((prev) => prev.map((x) => (x.id === n.id ? { ...x, ...patch } : x)));
                }} />

                <div className="bg-slate-50 rounded-xl p-3.5 space-y-3">
                  <p className="text-xs font-medium text-slate-500">
                    Proxy dedicado — evita bloqueio do WhatsApp ao conectar
                  </p>
                  <p className="text-[11px] text-slate-400">
                    O WhatsApp costuma banir na hora números que conectam de IP de VPS/datacenter. Use um proxy
                    <strong> residencial ou mobile</strong> (nunca datacenter), com um IP <strong>exclusivo deste número</strong>
                    {" "}— não reaproveite o mesmo proxy em outro número. Precisa reconectar (QR) depois de configurar.
                  </p>
                  <label className="block">
                    <span className="text-xs text-slate-400">Servidor (host:porta)</span>
                    <input
                      defaultValue={n.proxyServer || ""}
                      onBlur={(e) => setCobranca(n.id, "proxyServer", e.target.value.trim())}
                      placeholder="ex.: 200.100.50.10:8000"
                      className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-xs text-slate-400">Usuário</span>
                      <input
                        defaultValue={n.proxyUsername || ""}
                        onBlur={(e) => setCobranca(n.id, "proxyUsername", e.target.value.trim())}
                        className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs text-slate-400">Senha</span>
                      <input
                        type="password"
                        defaultValue={n.proxyPassword || ""}
                        onBlur={(e) => setCobranca(n.id, "proxyPassword", e.target.value.trim())}
                        className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                      />
                    </label>
                  </div>
                </div>

                <div className="bg-slate-50 rounded-xl p-3.5 space-y-3">
                  <p className="text-xs font-medium text-slate-500">
                    Cobrança automática — lembrete diário 1h30 antes do horário limite
                  </p>
                  <label className="block">
                    <span className="text-xs text-slate-400">Estados (UF) que atende</span>
                    <EstadosSeletor
                      value={n.estadosCobranca || ""}
                      onChange={(v) => setCobranca(n.id, "estadosCobranca", v)}
                    />
                  </label>
                  <MensagemCobrancaField
                    value={n.mensagemCobranca || ""}
                    onSave={(v) => setCobranca(n.id, "mensagemCobranca", v)}
                  />
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal do QR Code */}
      {qr && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setQr(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 text-center" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-slate-800">Conectar {qr.label}</h3>
              <button onClick={() => setQr(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>

            {qr.connected ? (
              <div className="py-8">
                <div className="flex justify-center mb-2 text-emerald-500"><Icone nome="check" className="w-9 h-9" /></div>
                <p className="text-emerald-600 font-medium">Número conectado!</p>
              </div>
            ) : qr.error ? (
              <div className="py-6 space-y-3">
                <p className="text-sm text-red-500">{qr.error}</p>
                <button
                  type="button"
                  onClick={() => {
                    const n = numeros.find((x) => x.id === qr.id);
                    if (n) conectar(n);
                  }}
                  className="text-xs font-medium border border-slate-200 rounded-lg px-3 py-2 text-slate-600 hover:bg-slate-50 transition-colors"
                >
                  Tentar novamente
                </button>
              </div>
            ) : qr.loading || !qr.image ? (
              <p className="text-sm text-slate-400 py-10">Gerando QR Code…</p>
            ) : (
              <>
                <img src={qr.image} alt="QR Code" className="mx-auto w-56 h-56 object-contain" />
                <p className="text-xs text-slate-500 mt-3">
                  Abra o WhatsApp → <strong>Aparelhos conectados</strong> → <strong>Conectar um aparelho</strong> e escaneie o código.
                </p>
                <p className="text-[11px] text-slate-400 mt-2">Aguardando leitura…</p>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Links de rastreamento (UTM) ---------------- */
// Cada campanha vira uma URL curta "/l/slug" que redireciona pro WhatsApp do
// número escolhido, contando cliques e marcando o lead que chegar por ela
// (via tag injetada na mensagem, detectada no webhook — lib/webhookCommon.js).
function Campanhas() {
  const [campanhas, setCampanhas] = useState([]);
  const [numeros, setNumeros] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [copiadoId, setCopiadoId] = useState(null);
  const [form, setForm] = useState({
    nome: "", numeroId: "", regiao: "", utmSource: "", utmMedium: "", utmCampaign: "", mensagem: "",
    modoColeta: "chat", formCampos: [],
  });
  const [cliquesAbertoId, setCliquesAbertoId] = useState(null);
  const [cliques, setCliques] = useState([]);
  const [loadingCliques, setLoadingCliques] = useState(false);

  async function toggleCliques(campanhaId) {
    if (cliquesAbertoId === campanhaId) { setCliquesAbertoId(null); return; }
    setCliquesAbertoId(campanhaId);
    setLoadingCliques(true);
    const data = await fetch(`/api/campanhas/${campanhaId}/cliques`).then((r) => r.json()).catch(() => []);
    setCliques(Array.isArray(data) ? data : []);
    setLoadingCliques(false);
  }

  function fmtClique(iso) {
    const d = new Date(iso);
    const diaSemana = d.toLocaleDateString("pt-BR", { weekday: "short" });
    const data = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
    const hora = d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
    return `${diaSemana} ${data} ${hora}`;
  }

  const load = useCallback(async () => {
    const [c, n] = await Promise.all([
      fetch("/api/campanhas").then((r) => r.json()).catch(() => []),
      fetch("/api/numbers").then((r) => r.json()).catch(() => []),
    ]);
    setCampanhas(Array.isArray(c) ? c : []);
    setNumeros(Array.isArray(n) ? n : []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function criar(e) {
    e.preventDefault();
    setError("");
    setSaving(true);
    const res = await fetch("/api/campanhas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    const data = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) { setError(data.error || "Falha ao criar."); return; }
    setForm({ nome: "", numeroId: "", regiao: "", utmSource: "", utmMedium: "", utmCampaign: "", mensagem: "", modoColeta: "chat", formCampos: [] });
    setShowForm(false);
    load();
  }

  async function remover(id) {
    if (!confirm("Remover este link? Os leads já atribuídos a ele continuam no CRM, só perdem a referência.")) return;
    const _r = await fetchAvisando(`/api/campanhas/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  function urlDe(slug) {
    return `${window.location.origin}/l/${slug}`;
  }

  async function copiar(campanha) {
    try {
      await navigator.clipboard.writeText(urlDe(campanha.slug));
      setCopiadoId(campanha.id);
      setTimeout(() => setCopiadoId(null), 1500);
    } catch {}
  }

  if (loading) return <p className="text-sm text-slate-400">Carregando…</p>;

  return (
    <div className="max-w-3xl space-y-5">
      <SectionCard
        title="Links de rastreamento"
        desc={
          <>
            Gere um link curto pra cada campanha/anúncio/região. Quem clica é redirecionado pro WhatsApp do número
            escolhido, e o lead que chegar por esse link fica automaticamente marcado com a origem — dá pra cruzar
            isso nos Relatórios. Contagem de cliques inclusa.
          </>
        }
      >
        {numeros.length === 0 ? (
          <p className="text-sm text-amber-600">Cadastre pelo menos um número WhatsApp (aba Números) antes de criar links.</p>
        ) : (
          <button
            type="button"
            onClick={() => setShowForm((v) => !v)}
            className="text-sm text-emerald-600 hover:text-emerald-700 font-medium"
          >
            {showForm ? "Cancelar" : "+ Novo link"}
          </button>
        )}

        {showForm && (
          <form onSubmit={criar} className="mt-4 space-y-3 border-t border-slate-100 pt-4">
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Nome da campanha</span>
              <input
                value={form.nome}
                onChange={set("nome")}
                placeholder="Ex.: Instagram SP - Stories Julho"
                required
                className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
              />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Número de destino (WhatsApp)</span>
              <select
                value={form.numeroId}
                onChange={set("numeroId")}
                required
                className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
              >
                <option value="">— Escolha —</option>
                {numeros.map((n) => (
                  <option key={n.id} value={n.id}>{n.label} ({n.number})</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Região</span>
              <input
                value={form.regiao}
                onChange={set("regiao")}
                placeholder="Ex.: SP, SC, capital, interior…"
                className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
              />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="text-xs font-medium text-slate-500">UTM source</span>
                <input value={form.utmSource} onChange={set("utmSource")} placeholder="instagram" className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400" />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">UTM medium</span>
                <input value={form.utmMedium} onChange={set("utmMedium")} placeholder="cpc" className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400" />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-500">UTM campaign</span>
                <input value={form.utmCampaign} onChange={set("utmCampaign")} placeholder="julho-sp" className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400" />
              </label>
            </div>
            <p className="text-[11px] text-slate-400">
              Os campos UTM são só pra sua própria organização/etiqueta — não aparecem no link nem em anúncios, ficam
              guardados junto do link pra você lembrar de onde veio.
            </p>
            <label className="block">
              <span className="text-xs font-medium text-slate-500">Mensagem pré-preenchida (opcional)</span>
              <textarea
                value={form.mensagem}
                onChange={set("mensagem")}
                rows={2}
                placeholder="Ex.: Olá! Vi o anúncio e quero saber mais sobre o empréstimo."
                className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 resize-none"
              />
            </label>

            {/* Item 3: como coletar os dados antes/ao entrar em contato. */}
            <div className="bg-slate-50 rounded-xl p-3.5 space-y-3">
              <div>
                <span className="text-xs font-medium text-slate-500">Como coletar os dados do lead</span>
                <div className="grid grid-cols-3 gap-1.5 mt-1.5">
                  {[
                    { v: "chat", label: "Direto no chat" },
                    { v: "formulario", label: "Formulário antes" },
                    { v: "perguntar", label: "Deixar escolher" },
                  ].map((o) => (
                    <button
                      key={o.v}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, modoColeta: o.v }))}
                      className={`text-xs rounded-lg py-2 border transition-colors ${form.modoColeta === o.v ? "bg-slate-800 text-white border-slate-800" : "bg-white text-slate-600 border-slate-200"}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-slate-400 mt-1">
                  {form.modoColeta === "chat" && "Como sempre foi: vai direto pro WhatsApp."}
                  {form.modoColeta === "formulario" && "Mostra um formulário rápido antes de abrir o WhatsApp."}
                  {form.modoColeta === "perguntar" && "A pessoa escolhe: preencher o formulário de uma vez, ou o sistema pergunta um campo de cada vez pelo próprio chat."}
                </p>
              </div>

              {form.modoColeta !== "chat" && (
                <div>
                  <span className="text-xs font-medium text-slate-500">Perguntas do formulário</span>
                  <p className="text-[10px] text-slate-400 mb-1.5">Nome e WhatsApp já são pedidos por padrão — adicione só o que falta.</p>
                  {form.formCampos.map((c, i) => (
                    <div key={i} className="flex gap-1.5 mb-1.5">
                      <input
                        value={c.label}
                        onChange={(e) => setForm((f) => ({ ...f, formCampos: f.formCampos.map((x, j) => (j === i ? { ...x, label: e.target.value, chave: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_") } : x)) }))}
                        placeholder="Ex.: Renda mensal"
                        className="flex-1 text-xs border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-emerald-400"
                      />
                      <select
                        value={c.tipo}
                        onChange={(e) => setForm((f) => ({ ...f, formCampos: f.formCampos.map((x, j) => (j === i ? { ...x, tipo: e.target.value } : x)) }))}
                        className="text-xs border border-slate-200 rounded-lg px-1.5 py-1.5 bg-white outline-none focus:border-emerald-400"
                      >
                        <option value="texto">Texto</option>
                        <option value="numero">Número</option>
                        <option value="data">Data</option>
                      </select>
                      <button type="button" onClick={() => setForm((f) => ({ ...f, formCampos: f.formCampos.filter((_, j) => j !== i) }))} className="text-slate-300 hover:text-red-500 px-1">×</button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, formCampos: [...f.formCampos, { chave: "", label: "", tipo: "texto" }] }))}
                    className="text-xs text-emerald-600 hover:text-emerald-700"
                  >
                    + Adicionar pergunta
                  </button>
                </div>
              )}
            </div>

            {error && <p className="text-xs text-red-500">{error}</p>}
            <button
              disabled={saving}
              className="bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
            >
              {saving ? "Criando…" : "Criar link"}
            </button>
          </form>
        )}
      </SectionCard>

      <SectionCard title={`Links criados (${campanhas.length})`}>
        {campanhas.length === 0 ? (
          <p className="text-sm text-slate-400">Nenhum link criado ainda.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {campanhas.map((c) => (
              <li key={c.id} className="py-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-700 truncate">{c.nome}</p>
                    <p className="text-xs text-slate-400 mt-0.5 truncate">
                      {c.numero?.label} ({c.numero?.number}){c.regiao ? ` · ${c.regiao}` : ""}
                    </p>
                    <button
                      type="button"
                      onClick={() => copiar(c)}
                      className="mt-1.5 text-xs text-sky-600 hover:text-sky-700 font-mono bg-sky-50 rounded px-2 py-1 truncate max-w-full"
                      title="Copiar link"
                    >
                      {copiadoId === c.id ? "✓ Copiado!" : urlDe(c.slug)}
                    </button>
                    <p className="text-[11px] text-slate-400 mt-1.5">
                      <button type="button" onClick={() => toggleCliques(c.id)} className="text-slate-500 hover:text-emerald-600 underline decoration-dotted">
                        {c.cliques} clique{c.cliques === 1 ? "" : "s"}
                      </button>
                      {" · "}{c._count?.leads || 0} lead{(c._count?.leads || 0) === 1 ? "" : "s"} gerado{(c._count?.leads || 0) === 1 ? "" : "s"}
                    </p>
                  </div>
                  <button onClick={() => remover(c.id)} className="text-xs text-red-400 hover:text-red-600 shrink-0">
                    Excluir
                  </button>
                </div>

                {cliquesAbertoId === c.id && (
                  <div className="mt-3 bg-slate-50 rounded-lg border border-slate-200 overflow-x-auto">
                    {loadingCliques ? (
                      <p className="text-xs text-slate-400 p-3">Carregando…</p>
                    ) : cliques.length === 0 ? (
                      <p className="text-xs text-slate-400 p-3">Nenhum clique registrado ainda.</p>
                    ) : (
                      <table className="w-full text-xs min-w-[760px]">
                        <thead>
                          <tr className="text-slate-400 text-left border-b border-slate-200">
                            <th className="px-3 py-2 font-medium">Quando</th>
                            <th className="px-3 py-2 font-medium">Dispositivo</th>
                            <th className="px-3 py-2 font-medium">Navegador</th>
                            <th className="px-3 py-2 font-medium">Região</th>
                            <th className="px-3 py-2 font-medium">UTM (da URL do clique)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/70">
                          {cliques.map((k) => {
                            const utmParts = [
                              k.utmSource && `source: ${k.utmSource}`,
                              k.utmMedium && `medium: ${k.utmMedium}`,
                              k.utmCampaign && `campaign: ${k.utmCampaign}`,
                              k.utmTerm && `term: ${k.utmTerm}`,
                              k.utmContent && `content: ${k.utmContent}`,
                            ].filter(Boolean);
                            return (
                              <tr key={k.id} className="text-slate-600">
                                <td className="px-3 py-2 whitespace-nowrap">{fmtClique(k.createdAt)}</td>
                                <td className="px-3 py-2 whitespace-nowrap">{k.dispositivo || "—"}</td>
                                <td className="px-3 py-2 whitespace-nowrap">{k.navegador || "—"}</td>
                                <td className="px-3 py-2 whitespace-nowrap">{k.regiao || "—"}</td>
                                <td className="px-3 py-2">{utmParts.length ? utmParts.join(" · ") : "—"}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

/* ---------------- Alertas no WhatsApp ---------------- */
function AlertasWhatsapp() {
  const [form, setForm] = useState({
    alertaWhatsapp: "", alertaResumoDiario: false, alertaHora: "19:00",
    alertaCriticos: true, alertaCapitalMin: "500",
  });
  const [saved, setSaved] = useState(false);
  const [testando, setTestando] = useState(false);
  const [msgTeste, setMsgTeste] = useState("");

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((c) =>
      setForm({
        alertaWhatsapp: c.alertaWhatsapp || "",
        alertaResumoDiario: !!c.alertaResumoDiario,
        alertaHora: c.alertaHora || "19:00",
        alertaCriticos: c.alertaCriticos !== false,
        alertaCapitalMin: String(c.alertaCapitalMin ?? 500),
      })
    );
  }, []);

  async function save(e) {
    e.preventDefault();
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, alertaCapitalMin: Number(form.alertaCapitalMin) }),
    }, "salvar");
    if (!_r) { return; }
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  async function testar() {
    setTestando(true);
    setMsgTeste("");
    // Salva antes: sem isso o teste usaria o número antigo se você acabou de digitar.
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alertaWhatsapp: form.alertaWhatsapp }),
    }, "salvar");
    if (!_r) { setTestando(false); return; }
    const res = await fetch("/api/alertas/teste", { method: "POST" });
    const d = await res.json().catch(() => ({}));
    setTestando(false);
    setMsgTeste(res.ok ? "Enviado! Confira seu WhatsApp." : d.error || "Falha ao enviar.");
  }

  return (
    <form onSubmit={save} className="max-w-xl space-y-5">
      <SectionCard
        title="Alertas no seu WhatsApp"
        desc="Um resumo do dia no horário que você escolher, e avisos na hora quando algo crítico acontece. Enviados pelo número marcado como padrão em Números."
      >
        <Field
          label="Número que recebe os alertas (com DDD)"
          value={form.alertaWhatsapp}
          onChange={(v) => setForm((f) => ({ ...f, alertaWhatsapp: v }))}
          placeholder="5511999998888"
        />
        <div className="flex flex-wrap items-center gap-2 mt-3">
          <button
            type="button"
            onClick={testar}
            disabled={testando || !form.alertaWhatsapp}
            className="text-sm border border-slate-200 text-slate-600 rounded-lg px-3 py-2 hover:bg-slate-50 disabled:opacity-50 transition-colors"
          >
            {testando ? "Enviando…" : "Enviar teste agora"}
          </button>
          {msgTeste && <span className="text-xs text-slate-500">{msgTeste}</span>}
        </div>
      </SectionCard>

      <SectionCard title="Resumo diário">
        <label className="flex items-center justify-between gap-2 py-1">
          <span className="text-sm text-slate-600">Receber resumo todo dia</span>
          <button
            type="button"
            onClick={() => setForm((f) => ({ ...f, alertaResumoDiario: !f.alertaResumoDiario }))}
            className={`relative shrink-0 w-9 h-5 rounded-full transition-colors ${form.alertaResumoDiario ? "bg-emerald-500" : "bg-slate-200"}`}
          >
            <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${form.alertaResumoDiario ? "translate-x-4" : ""}`} />
          </button>
        </label>
        <label className="block mt-3">
          <span className="text-xs font-medium text-slate-500">Horário do resumo</span>
          <input
            type="time"
            value={form.alertaHora}
            onChange={(e) => setForm((f) => ({ ...f, alertaHora: e.target.value }))}
            className="mt-1 block w-36 text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
          />
        </label>
        <p className="text-[11px] text-slate-400 mt-2">
          Traz recebido do dia, quantos pagaram, vendas, total em atraso e como está a meta.
        </p>
      </SectionCard>

      <SectionCard title="Avisos críticos">
        <label className="flex items-center justify-between gap-2 py-1">
          <span className="text-sm text-slate-600">Avisar na hora quando acontecer</span>
          <button
            type="button"
            onClick={() => setForm((f) => ({ ...f, alertaCriticos: !f.alertaCriticos }))}
            className={`relative shrink-0 w-9 h-5 rounded-full transition-colors ${form.alertaCriticos ? "bg-emerald-500" : "bg-slate-200"}`}
          >
            <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${form.alertaCriticos ? "translate-x-4" : ""}`} />
          </button>
        </label>
        <p className="text-[11px] text-slate-400 mt-1">
          Número de WhatsApp desconectado, e lead entrando em Cravo com capital acima do limite abaixo.
        </p>
        <div className="mt-3">
          <NumberField
            label="Avisar calote a partir de"
            value={form.alertaCapitalMin}
            onChange={(e) => setForm((f) => ({ ...f, alertaCapitalMin: e.target.value }))}
            suffix="R$"
            width="w-32"
          />
        </div>
      </SectionCard>

      <button className="bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-emerald-600 transition-colors">
        {saved ? "Salvo!" : "Salvar"}
      </button>
    </form>
  );
}

/* ---------------- Backup do banco ---------------- */
function BackupBanco() {
  const [lista, setLista] = useState([]);
  const [loading, setLoading] = useState(true);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/backup");
    const d = await res.json().catch(() => []);
    setLista(Array.isArray(d) ? d : []);
    if (!res.ok) setErro(d.error || "");
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function gerar() {
    setGerando(true);
    setErro("");
    const res = await fetch("/api/backup", { method: "POST" });
    const d = await res.json().catch(() => ({}));
    setGerando(false);
    if (!res.ok) { setErro(d.error || "Falha ao gerar backup."); return; }
    load();
  }

  const mb = (b) => (b / 1024 / 1024).toFixed(2) + " MB";

  return (
    <div className="max-w-2xl space-y-5">
      <SectionCard
        title="Backup do banco de dados"
        desc="Uma cópia é gerada automaticamente uma vez por dia e as últimas 14 ficam guardadas. Use o download pra manter uma cópia fora do servidor — backup que só existe na mesma máquina não protege contra perder a máquina."
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={gerar}
            disabled={gerando}
            className="text-sm bg-emerald-500 text-white rounded-lg px-3.5 py-2 font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
          >
            {gerando ? "Gerando…" : "Gerar backup agora"}
          </button>
          <a
            href="/api/backup/download"
            className="text-sm border border-slate-200 text-slate-600 rounded-lg px-3.5 py-2 hover:bg-slate-50 transition-colors"
          >
            Baixar o mais recente
          </a>
        </div>
        {erro && <p className="text-xs text-red-500 mt-2">{erro}</p>}
      </SectionCard>

      <SectionCard title={`Backups disponíveis (${lista.length})`}>
        {loading ? (
          <p className="text-sm text-slate-400">Carregando…</p>
        ) : lista.length === 0 ? (
          <p className="text-sm text-slate-400">Nenhum backup ainda — gere o primeiro acima.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {lista.map((b) => (
              <li key={b.nome} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-700 truncate">{b.nome}</p>
                  <p className="text-[11px] text-slate-400">
                    {mb(b.bytes)} · {new Date(b.em).toLocaleString("pt-BR")}
                  </p>
                </div>
                <a
                  href={`/api/backup/download?nome=${encodeURIComponent(b.nome)}`}
                  className="text-xs text-emerald-600 hover:text-emerald-700 shrink-0"
                >
                  Baixar
                </a>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>
    </div>
  );
}

/* ---------------- Aquecimento de número ---------------- */
function AquecimentoNumero({ numero, onChange }) {
  const [enviadas, setEnviadas] = useState(null);
  const dias = useMemo(() => {
    if (!numero.aquecimentoDesde) return null;
    const inicio = new Date(String(numero.aquecimentoDesde).slice(0, 10));
    const hoje = new Date(new Date().toLocaleDateString("en-CA"));
    return Math.floor((hoje - inicio) / 86400000) + 1;
  }, [numero.aquecimentoDesde]);

  const limite = useMemo(() => {
    if (!numero.aquecimentoAtivo || dias == null) return null;
    if (dias <= 3) return 20;
    if (dias <= 7) return 50;
    if (dias <= 14) return 100;
    return null; // concluído
  }, [numero.aquecimentoAtivo, dias]);

  useEffect(() => {
    if (!numero.aquecimentoAtivo) return;
    fetch(`/api/numbers/${numero.id}/enviadas-hoje`)
      .then((r) => r.json())
      .then((d) => setEnviadas(Number(d?.enviadas) || 0))
      .catch(() => {});
  }, [numero.id, numero.aquecimentoAtivo]);

  async function alternar() {
    const ativo = !numero.aquecimentoAtivo;
    onChange({ aquecimentoAtivo: ativo, aquecimentoDesde: ativo ? new Date().toISOString() : numero.aquecimentoDesde });
    const _r = await fetchAvisando(`/api/numbers/${numero.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ aquecimentoAtivo: ativo }),
    }, "salvar");

  }

  return (
    <div className="bg-slate-50 rounded-xl p-3.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-500">Aquecimento — protege número novo de banimento</p>
        <button
          type="button"
          onClick={alternar}
          className={`relative shrink-0 w-9 h-5 rounded-full transition-colors ${numero.aquecimentoAtivo ? "bg-emerald-500" : "bg-slate-200"}`}
        >
          <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${numero.aquecimentoAtivo ? "translate-x-4" : ""}`} />
        </button>
      </div>
      <p className="text-[11px] text-slate-400">
        Limita o envio automático (cobrança e follow-up da IA) enquanto o número é novo: até 20/dia nos
        3 primeiros dias, 50 até o 7º, 100 até o 14º, sem limite depois. Mensagem que você manda na mão
        pelo chat não entra na conta.
      </p>
      {numero.aquecimentoAtivo && dias != null && (
        <p className="text-[11px] font-medium text-emerald-700">
          Dia {dias} · {limite == null ? "aquecimento concluído, sem limite" : `limite ${limite}/dia`}
          {enviadas != null && limite != null ? ` · ${enviadas} enviada(s) hoje` : ""}
        </p>
      )}

      {/* Item 175: teto por hora, independente do aquecimento — vale mesmo
          pra número já aquecido, contra rajada concentrada num intervalo curto. */}
      <div className="flex items-center gap-2 pt-1 border-t border-slate-200/70">
        <label className="text-[11px] text-slate-500 flex-1">Teto de envio automático por hora</label>
        <input
          type="number"
          min={0}
          placeholder="sem teto"
          defaultValue={numero.limiteEnviosHora ?? ""}
          onBlur={(e) => {
            const v = e.target.value === "" ? null : Number(e.target.value) || null;
            onChange({ limiteEnviosHora: v });
            fetch(`/api/numbers/${numero.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ limiteEnviosHora: v }),
            });
          }}
          className="w-20 text-xs border border-slate-200 rounded-lg px-2 py-1 outline-none focus:border-emerald-400"
        />
      </div>
    </div>
  );
}

/* ---------------- Régua de cobrança ---------------- */
// Faixas sugeridas: o tom sobe conforme o atraso, em vez da mensagem única
// que hoje vai igual pra quem atrasou 1 dia e pra quem atrasou 20.
const REGUA_SUGERIDA = [
  { diasMin: -1, diasMax: -1, ordem: 1, mensagem: "Oi {{nome}}, tudo bem? Passando só pra lembrar que sua parcela de {{valor_parcela}} vence amanhã. Qualquer coisa é só chamar aqui. 😊" },
  { diasMin: 0, diasMax: 0, ordem: 2, mensagem: "Bom dia {{nome}}! Sua parcela de {{valor_parcela}} vence hoje. Assim que pagar me manda o comprovante, por favor." },
  { diasMin: 1, diasMax: 3, ordem: 3, mensagem: "{{nome}}, sua parcela de {{valor_parcela}} está em atraso há {{dias_atraso}} dia(s). Consegue acertar hoje?" },
  { diasMin: 4, diasMax: 7, ordem: 4, mensagem: "{{nome}}, já são {{dias_atraso}} dias de atraso e o valor em aberto está em {{valor_aberto}}. Se não der pra pagar tudo, me fala que a gente vê uma forma de resolver." },
  { diasMin: 8, diasMax: 15, ordem: 5, mensagem: "{{nome}}, seu débito de {{valor_aberto}} está com {{dias_atraso}} dias de atraso. Preciso de um retorno hoje, senão vou ter que encaminhar pra cobrança." },
  { diasMin: 16, diasMax: null, ordem: 6, mensagem: "{{nome}}, seu débito de {{valor_aberto}} está com {{dias_atraso}} dias em aberto. Essa é a última tentativa de acordo antes de seguir com as medidas de cobrança." },
];

function ReguaCobranca() {
  const [regras, setRegras] = useState([]);
  const [loading, setLoading] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [nova, setNova] = useState({ diasMin: "", diasMax: "", mensagem: "" });
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const d = await fetch("/api/regras-cobranca").then((r) => r.json()).catch(() => []);
    setRegras(Array.isArray(d) ? d : []);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function criar(e) {
    e.preventDefault();
    setError("");
    if (!nova.mensagem.trim()) { setError("Escreva a mensagem da faixa."); return; }
    setSalvando(true);
    const res = await fetch("/api/regras-cobranca", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...nova, ordem: regras.length + 1 }),
    });
    setSalvando(false);
    if (!res.ok) { const d = await res.json().catch(() => ({})); setError(d.error || "Erro ao salvar."); return; }
    setNova({ diasMin: "", diasMax: "", mensagem: "" });
    load();
  }

  async function criarSugerida() {
    if (regras.length && !confirm("Isso adiciona as 6 faixas sugeridas às que já existem. Continuar?")) return;
    setSalvando(true);
    let falhas = 0;
    for (const r of REGUA_SUGERIDA) {
      const res = await fetch("/api/regras-cobranca", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(r),
      }).catch(() => null);
      if (!res || !res.ok) falhas++;
    }
    setSalvando(false);
    // Antes uma faixa recusada sumia sem aviso e a régua ficava incompleta.
    if (falhas) alert(`${falhas} faixa(s) da régua não foram criadas. Confira a lista.`);
    load();
  }

  async function atualizar(id, campo, valor) {
    setRegras((prev) => prev.map((r) => (r.id === id ? { ...r, [campo]: valor } : r)));
    const _r = await fetchAvisando(`/api/regras-cobranca/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [campo]: valor }),
    }, "salvar");
    if (!_r) load(); // recusado (ex.: faixa invertida, mensagem vazia): a tela volta ao que está gravado
  }

  async function remover(id) {
    if (!confirm("Remover esta faixa da régua?")) return;
    const _r = await fetchAvisando(`/api/regras-cobranca/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  function rotuloFaixa(r) {
    if (r.diasMin < 0) return "Véspera do vencimento";
    if (r.diasMin === 0 && r.diasMax === 0) return "Vence hoje";
    if (r.diasMax == null) return `${r.diasMin}+ dias de atraso`;
    if (r.diasMin === r.diasMax) return `${r.diasMin} dia(s) de atraso`;
    return `${r.diasMin}-${r.diasMax} dias de atraso`;
  }

  if (loading) return <p className="text-sm text-slate-400">Carregando…</p>;

  return (
    <div className="max-w-3xl space-y-5">
      <SectionCard
        title="Régua de cobrança"
        desc={
          <>
            Define a mensagem enviada conforme os <strong className="text-slate-600">dias de atraso</strong> do cliente.
            O número de WhatsApp continua definindo <em>quem</em> envia (pelos estados que atende); a régua define{" "}
            <em>o que</em> dizer. Sem nenhuma faixa cadastrada, o sistema volta a usar a mensagem única de cada número.
          </>
        }
      >
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={criarSugerida}
            disabled={salvando}
            className="text-sm bg-emerald-500 text-white rounded-lg px-3.5 py-2 font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
          >
            {salvando ? "Criando…" : "Criar régua sugerida (6 faixas)"}
          </button>
          <span className="text-[11px] text-slate-400">Você pode editar tudo depois.</span>
        </div>
        <p className="text-[11px] text-slate-400 mt-3">
          Variáveis: {VARIAVEIS_DISPONIVEIS.map((v) => `{{${v.key}}}`).join(", ")}
        </p>
      </SectionCard>

      <SectionCard title={`Faixas (${regras.length})`}>
        {regras.length === 0 ? (
          <p className="text-sm text-slate-400">Nenhuma faixa cadastrada — a cobrança está usando a mensagem única de cada número.</p>
        ) : (
          <ul className="space-y-3">
            {regras.map((r) => (
              <li key={r.id} className="border border-slate-200 rounded-xl p-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-sm font-medium text-slate-700">{rotuloFaixa(r)}</span>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-1.5 text-xs text-slate-500">
                      <input
                        type="checkbox"
                        checked={r.ativa}
                        onChange={(e) => atualizar(r.id, "ativa", e.target.checked)}
                        className="accent-emerald-500"
                      />
                      Ativa
                    </label>
                    <button onClick={() => remover(r.id)} className="text-xs text-red-400 hover:text-red-600">Excluir</button>
                  </div>
                </div>
                <div className="flex gap-2 mt-2">
                  <label className="block w-24">
                    <span className="text-[11px] text-slate-400">De (dias)</span>
                    <input
                      type="number"
                      defaultValue={r.diasMin}
                      onBlur={(e) => atualizar(r.id, "diasMin", Number(e.target.value))}
                      className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-emerald-400"
                    />
                  </label>
                  <label className="block w-24">
                    <span className="text-[11px] text-slate-400">Até (vazio = sem teto)</span>
                    <input
                      type="number"
                      defaultValue={r.diasMax ?? ""}
                      onBlur={(e) => atualizar(r.id, "diasMax", e.target.value === "" ? null : Number(e.target.value))}
                      className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-emerald-400"
                    />
                  </label>
                  <label className="block w-40">
                    <span className="text-[11px] text-slate-400">Canal sugerido (item 27)</span>
                    <select
                      value={r.canalSugerido || ""}
                      onChange={(e) => atualizar(r.id, "canalSugerido", e.target.value || null)}
                      className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2 py-1.5 bg-white outline-none focus:border-emerald-400"
                    >
                      <option value="">— Sem sugestão —</option>
                      <option value="whatsapp">WhatsApp</option>
                      <option value="ligacao">Ligação</option>
                      <option value="presencial">Visita presencial</option>
                      <option value="notificacao">Notificação extrajudicial</option>
                    </select>
                  </label>
                </div>
                <textarea
                  defaultValue={r.mensagem}
                  onBlur={(e) => atualizar(r.id, "mensagem", e.target.value)}
                  rows={3}
                  className="mt-2 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 resize-none"
                />
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Adicionar faixa">
        <form onSubmit={criar} className="space-y-3">
          <div className="flex gap-2">
            <label className="block w-28">
              <span className="text-xs text-slate-400">De (dias)</span>
              <input
                type="number"
                value={nova.diasMin}
                onChange={(e) => setNova((n) => ({ ...n, diasMin: e.target.value }))}
                placeholder="0"
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2 py-2 outline-none focus:border-emerald-400"
              />
            </label>
            <label className="block w-28">
              <span className="text-xs text-slate-400">Até (opcional)</span>
              <input
                type="number"
                value={nova.diasMax}
                onChange={(e) => setNova((n) => ({ ...n, diasMax: e.target.value }))}
                placeholder="3"
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2 py-2 outline-none focus:border-emerald-400"
              />
            </label>
          </div>
          <textarea
            value={nova.mensagem}
            onChange={(e) => setNova((n) => ({ ...n, mensagem: e.target.value }))}
            rows={3}
            placeholder="Mensagem enviada nessa faixa de atraso…"
            className="w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 resize-none"
          />
          {error && <p className="text-xs text-red-500">{error}</p>}
          <button
            disabled={salvando}
            className="bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors"
          >
            {salvando ? "Salvando…" : "Adicionar faixa"}
          </button>
        </form>
      </SectionCard>
    </div>
  );
}

/* ---------------- Quitação à vista ---------------- */
function QuitacaoAVista() {
  const [form, setForm] = useState({ descontoAtivo: false, descontoPct: "20", descontoDiasMin: "15", descontoMensagem: "" });
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((c) =>
      setForm({
        descontoAtivo: !!c.descontoAtivo,
        descontoPct: String(c.descontoPct ?? 20),
        descontoDiasMin: String(c.descontoDiasMin ?? 15),
        descontoMensagem: c.descontoMensagem || "",
      })
    );
  }, []);

  async function save(e) {
    e.preventDefault();
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        descontoAtivo: form.descontoAtivo,
        descontoPct: Number(form.descontoPct),
        descontoDiasMin: Number(form.descontoDiasMin),
        descontoMensagem: form.descontoMensagem,
      }),
    }, "salvar");
    if (!_r) { return; }
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <form onSubmit={save} className="max-w-xl space-y-5">
      <SectionCard
        title="Oferta de quitação à vista"
        desc="Para quem já está bem atrasado, recuperar parte costuma valer mais que insistir num valor cheio que provavelmente não vem. A oferta aparece no card do lead pro cobrador copiar — nada é enviado automaticamente."
      >
        <label className="flex items-center justify-between gap-2 py-1">
          <span className="text-sm text-slate-600">Ativar oferta de quitação</span>
          <button
            type="button"
            onClick={() => setForm((f) => ({ ...f, descontoAtivo: !f.descontoAtivo }))}
            className={`relative shrink-0 w-9 h-5 rounded-full transition-colors ${form.descontoAtivo ? "bg-emerald-500" : "bg-slate-200"}`}
          >
            <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${form.descontoAtivo ? "translate-x-4" : ""}`} />
          </button>
        </label>

        <div className="flex flex-wrap gap-4 mt-3">
          <NumberField
            label="Desconto"
            value={form.descontoPct}
            onChange={(e) => setForm((f) => ({ ...f, descontoPct: e.target.value }))}
            suffix="%"
            width="w-24"
          />
          <NumberField
            label="A partir de"
            value={form.descontoDiasMin}
            onChange={(e) => setForm((f) => ({ ...f, descontoDiasMin: e.target.value }))}
            suffix="dias"
            width="w-28"
          />
        </div>
      </SectionCard>

      <SectionCard title="Mensagem da oferta">
        <textarea
          value={form.descontoMensagem}
          onChange={(e) => setForm((f) => ({ ...f, descontoMensagem: e.target.value }))}
          rows={4}
          placeholder="Ex.: {{nome}}, consigo fechar seu débito de {{valor_aberto}} por {{valor_quitacao}} se você quitar hoje ({{pct_desconto}} de desconto). Topa?"
          className="w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 resize-none"
        />
        <p className="text-[11px] text-slate-400 mt-2">
          Variáveis: {VARIAVEIS_DISPONIVEIS.map((v) => `{{${v.key}}}`).join(", ")}
        </p>
      </SectionCard>

      <button className="bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-emerald-600 transition-colors">
        {saved ? "Salvo!" : "Salvar"}
      </button>
    </form>
  );
}

/* ---------------- Log de alterações em baixas ---------------- */
function AlteracoesLog() {
  const [lista, setLista] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/alteracoes").then((r) => r.json()).then((d) => {
      setLista(Array.isArray(d) ? d : []);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  const money = (n) => "R$ " + Number(n || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmt = (iso) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
      <SectionHeader
        icon="lapis"
        title="Alterações em baixas"
        subtitle="Toda vez que o valor de uma baixa já registrada é mudado, ou ela é desmarcada, fica registrado aqui com o motivo."
      />
      {loading ? (
        <p className="text-sm text-slate-400 mt-4">Carregando…</p>
      ) : lista.length === 0 ? (
        <p className="text-sm text-slate-400 mt-4">Nenhuma alteração registrada ainda.</p>
      ) : (
        <div className="overflow-x-auto mt-4">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-left text-xs text-slate-400 border-b border-slate-100">
                <th className="py-2 px-3 font-medium">Data</th>
                <th className="py-2 px-3 font-medium">Lead</th>
                <th className="py-2 px-3 font-medium">Parcela</th>
                <th className="py-2 px-3 font-medium text-right">De</th>
                <th className="py-2 px-3 font-medium text-right">Para</th>
                <th className="py-2 px-3 font-medium">Motivo</th>
                <th className="py-2 px-3 font-medium">Quem</th>
              </tr>
            </thead>
            <tbody>
              {lista.map((a) => (
                <tr key={a.id} className="border-b border-slate-50 last:border-0">
                  <td className="py-2 px-3 text-xs text-slate-500 whitespace-nowrap">{fmt(a.createdAt)}</td>
                  <td className="py-2 px-3 text-slate-700">{a.contactNome || "—"}</td>
                  <td className="py-2 px-3 text-slate-500">{a.parcelaNumero}ª</td>
                  <td className="py-2 px-3 text-right tabular-nums text-slate-500">{a.valorAntigo != null ? money(a.valorAntigo) : "—"}</td>
                  <td className={`py-2 px-3 text-right tabular-nums font-medium ${a.valorNovo == null ? "text-red-500" : "text-emerald-600"}`}>
                    {a.valorNovo != null ? money(a.valorNovo) : "desmarcada"}
                  </td>
                  <td className="py-2 px-3 text-slate-600 max-w-[220px] truncate" title={a.motivo}>{a.motivo}</td>
                  <td className="py-2 px-3 text-slate-400 text-xs whitespace-nowrap">{a.usuarioNome || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ---------------- Tags / Etiquetas + regras de auto-tag ---------------- */
function MetasConfig() {
  const [vMinima, setVMinima] = useState(80);
  const [vMedia, setVMedia] = useState(100);
  const [vMeta, setVMeta] = useState(110);
  const [pMinima, setPMinima] = useState(40);
  const [pMedia, setPMedia] = useState(55);
  const [pMeta, setPMeta] = useState(70);
  // Metas em R$ — 0 desliga o acompanhamento na tela de Metas.
  const [rvMinima, setRvMinima] = useState(0);
  const [rvMedia, setRvMedia] = useState(0);
  const [rvMeta, setRvMeta] = useState(0);
  const [rcMinima, setRcMinima] = useState(0);
  const [rcMedia, setRcMedia] = useState(0);
  const [rcMeta, setRcMeta] = useState(0);
  const [rnMinima, setRnMinima] = useState(0);
  const [rnMedia, setRnMedia] = useState(0);
  const [rnMeta, setRnMeta] = useState(0);
  const [saved, setSaved] = useState(false);
  const [erroSalvar, setErroSalvar] = useState("");

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((c) => {
      setVMinima(c?.metaPctLiberacaoMinima ?? 80);
      setVMedia(c?.metaPctLiberacaoMedia ?? 100);
      setVMeta(c?.metaPctLiberacao ?? 110);
      setPMinima(c?.metaPctRecebimentoMinima ?? 40);
      setPMedia(c?.metaPctRecebimentoMedia ?? 55);
      setPMeta(c?.metaPctRecebimento ?? 70);
      setRvMinima(c?.metaValorVendasMinima ?? 0);
      setRvMedia(c?.metaValorVendasMedia ?? 0);
      setRvMeta(c?.metaValorVendasDia ?? 0);
      setRcMinima(c?.metaRecuperacaoMinima ?? 0);
      setRcMedia(c?.metaRecuperacaoMedia ?? 0);
      setRcMeta(c?.metaRecuperacaoDia ?? 0);
      setRnMinima(c?.metaRenovacaoMinima ?? 0);
      setRnMedia(c?.metaRenovacaoMedia ?? 0);
      setRnMeta(c?.metaRenovacaoDia ?? 0);
    });
  }, []);

  async function save(e) {
    e.preventDefault();
    setErroSalvar("");
    const resp = await fetch("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        metaPctLiberacaoMinima: vMinima,
        metaPctLiberacaoMedia: vMedia,
        metaPctLiberacao: vMeta,
        metaPctRecebimentoMinima: pMinima,
        metaPctRecebimentoMedia: pMedia,
        metaPctRecebimento: pMeta,
        metaValorVendasMinima: rvMinima,
        metaValorVendasMedia: rvMedia,
        metaValorVendasDia: rvMeta,
        metaRecuperacaoMinima: rcMinima,
        metaRecuperacaoMedia: rcMedia,
        metaRecuperacaoDia: rcMeta,
        metaRenovacaoMinima: rnMinima,
        metaRenovacaoMedia: rnMedia,
        metaRenovacaoDia: rnMeta,
      }),
    }).catch(() => null);
    // Antes mostrava "Salvo ✓" mesmo quando o servidor recusava (valor inválido, sessão caída): a meta ficava como estava sem aviso.
    if (!resp?.ok) {
      setErroSalvar((await resp?.json().catch(() => ({})))?.error || "Não foi possível salvar. Confira os valores e tente de novo.");
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <form onSubmit={save} className="space-y-6 max-w-md">
      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-4">
        <SectionHeader
          icon="meta"
          title="Meta diária de liberação"
          subtitle="Regra: X% do capital que volta no dia (parte de capital das parcelas que vencem). 100% = liberar o que voltou, a operação se mantém do mesmo tamanho; 110% = ela cresce e o ciclo seguinte recebe mais. 3 níveis: mínima, média e meta cheia."
        />
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="text-xs text-red-500">Mínima (%)</span>
            <input
              type="number"
              min={0}
              max={1000}
              value={vMinima}
              onChange={(e) => setVMinima(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-amber-500">Média (%)</span>
            <input
              type="number"
              min={0}
              max={1000}
              value={vMedia}
              onChange={(e) => setVMedia(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-emerald-600">Meta (%)</span>
            <input
              type="number"
              min={0}
              max={1000}
              value={vMeta}
              onChange={(e) => setVMeta(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-4">
        <SectionHeader
          icon="dinheiro"
          title="Meta diária de recebimento"
          subtitle='Regra: X% do valor das parcelas que vencem no dia (sem juros, só de clientes que estavam em Recebimento) precisa entrar no caixa — o que entra no dia conta inteiro (atrasadas, juros e multa inclusive). Receber tudo que vence = 100%. 3 níveis: mínima, média e meta cheia.'
        />
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="text-xs text-red-500">Mínima (%)</span>
            <input
              type="number"
              min={0}
              max={1000}
              value={pMinima}
              onChange={(e) => setPMinima(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-amber-500">Média (%)</span>
            <input
              type="number"
              min={0}
              max={1000}
              value={pMedia}
              onChange={(e) => setPMedia(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-emerald-600">Meta (%)</span>
            <input
              type="number"
              min={0}
              max={1000}
              value={pMeta}
              onChange={(e) => setPMeta(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
        </div>
        <p className="text-[11px] text-slate-400">
          Exemplo: se as parcelas que vencem hoje somam R$ 2.000 e a meta é 90%, a meta cheia do dia é receber R$ 1.800 (receber os R$ 2.000 = 100%).
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-4">
        <SectionHeader
          icon="carteira"
          title="Meta diária de capital liberado (R$)"
          subtitle="Meta extra em dinheiro (R$ de capital liberado no dia, novo + renovação), além da meta de liberação em %. Deixe 0 para desligar."
        />
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="text-xs text-red-500">Mínima (R$)</span>
            <input
              type="number" min={0} step="0.01" value={rvMinima}
              onChange={(e) => setRvMinima(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-amber-500">Média (R$)</span>
            <input
              type="number" min={0} step="0.01" value={rvMedia}
              onChange={(e) => setRvMedia(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-emerald-600">Meta (R$)</span>
            <input
              type="number" min={0} step="0.01" value={rvMeta}
              onChange={(e) => setRvMeta(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-4">
        <SectionHeader
          icon="cobranca"
          title="Meta diária de recuperação (R$)"
          subtitle="Quanto deve entrar por dia de parcelas que já estavam ATRASADAS. Fica separada do recebimento normal porque cobrar quem atrasou é outro esforço. Deixe 0 para desligar."
        />
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="text-xs text-red-500">Mínima (R$)</span>
            <input
              type="number" min={0} step="0.01" value={rcMinima}
              onChange={(e) => setRcMinima(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-amber-500">Média (R$)</span>
            <input
              type="number" min={0} step="0.01" value={rcMedia}
              onChange={(e) => setRcMedia(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-emerald-600">Meta (R$)</span>
            <input
              type="number" min={0} step="0.01" value={rcMeta}
              onChange={(e) => setRcMeta(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
        </div>
        <p className="text-[11px] text-slate-400">
          Conta só parcela paga depois do vencimento. Dos seus atrasados, a maior parte está na faixa de 8 a 15 dias —
          é onde a recuperação ainda costuma dar resultado.
        </p>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-4">
        <SectionHeader
          icon="meta"
          title="Meta diária de renovação"
          subtitle="Quantos clientes que já estavam na carteira devem renovar (pegar capital de novo) no dia. Deixe 0 para desligar."
        />
        <div className="grid grid-cols-3 gap-3">
          <label className="block">
            <span className="text-xs text-red-500">Mínima</span>
            <input
              type="number" min={0} value={rnMinima}
              onChange={(e) => setRnMinima(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-amber-500">Média</span>
            <input
              type="number" min={0} value={rnMedia}
              onChange={(e) => setRnMedia(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
          <label className="block">
            <span className="text-xs text-emerald-600">Meta</span>
            <input
              type="number" min={0} value={rnMeta}
              onChange={(e) => setRnMeta(e.target.value)}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400"
            />
          </label>
        </div>
      </div>

      {erroSalvar && <p className="text-xs text-red-600">{erroSalvar}</p>}
      <button className="w-full bg-emerald-500 text-white rounded-lg py-2.5 text-sm font-medium hover:bg-emerald-600">
        {saved ? "Salvo ✓" : "Salvar"}
      </button>
    </form>
  );
}

const CHIP_VAZIO = { numero: "", apelido: "", operadora: "", aparelho: "", whatsappAi: "", ultimaRecargaEm: "", ultimaRecargaValor: "", roteador: false, observacao: "" };

function ChipsConfig() {
  const [chips, setChips] = useState([]);
  const [form, setForm] = useState(CHIP_VAZIO);
  const [editId, setEditId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [erro, setErro] = useState("");
  const [recargaChip, setRecargaChip] = useState(null); // chip com o formulário de recarga aberto
  const [recarga, setRecarga] = useState({ data: "", valor: "" });
  const [verHist, setVerHist] = useState({}); // chipId -> histórico aberto
  const editando = editId !== null;

  const load = useCallback(async () => {
    const d = await fetch("/api/chips").then((r) => r.json()).catch(() => []);
    setChips(Array.isArray(d) ? d : []);
  }, []);
  useEffect(() => { load(); }, [load]);

  function iniciarEdicao(c) {
    setEditId(c.id);
    setErro("");
    setForm({
      numero: c.numero || "", apelido: c.apelido || "", operadora: c.operadora || "", aparelho: c.aparelho || "", whatsappAi: c.whatsappAi || "",
      ultimaRecargaEm: c.ultimaRecargaEm ? c.ultimaRecargaEm.slice(0, 10) : "",
      ultimaRecargaValor: c.ultimaRecargaValor ?? "", roteador: !!c.roteador, observacao: c.observacao || "",
    });
  }
  function cancelar() { setEditId(null); setErro(""); setForm(CHIP_VAZIO); }

  async function salvar(e) {
    e.preventDefault();
    if (!form.numero.trim()) return;
    setSaving(true);
    setErro("");
    const res = await fetch(editando ? `/api/chips/${editId}` : "/api/chips", {
      method: editando ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setSaving(false);
    if (!res.ok) { setErro((await res.json().catch(() => ({}))).error || "Não foi possível salvar."); return; }
    cancelar();
    load();
  }

  async function alternarRoteador(c) {
    setChips((prev) => prev.map((x) => (x.id === c.id ? { ...x, roteador: !x.roteador } : x)));
    const _r = await fetchAvisando(`/api/chips/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ roteador: !c.roteador }) }, "salvar");

    load();
  }

  function abrirRecarga(c) {
    setRecargaChip(c.id);
    setRecarga({ data: new Date().toLocaleDateString("sv-SE"), valor: "" });
  }

  async function salvarRecarga(e, c) {
    e.preventDefault();
    if (!recarga.data || recarga.valor === "") return;
    const _r = await fetchAvisando(`/api/chips/${c.id}/recargas`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(recarga) }, "salvar");

    setRecargaChip(null);
    setVerHist((v) => ({ ...v, [c.id]: true }));
    load();
  }

  async function removerRecarga(c, r) {
    if (!confirm("Remover esta recarga do histórico?")) return;
    const _r = await fetchAvisando(`/api/chips/${c.id}/recargas/${r.id}`, { method: "DELETE" }, "excluir");

    load();
  }

  async function remove(id) {
    if (!confirm("Excluir este chip?")) return;
    if (id === editId) cancelar();
    const _r = await fetchAvisando(`/api/chips/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  const dataBr = (iso) => (iso ? new Date(iso).toLocaleDateString("pt-BR") : "—");
  const moeda = (v) => (v == null ? "—" : Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
  const diasDesde = (iso) => (iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : null);

  return (
    <div className="grid md:grid-cols-2 gap-6">
      <form onSubmit={salvar} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3 h-fit">
        <SectionHeader
          icon="numeros"
          title={editando ? "Editar chip" : "Novo chip"}
          subtitle="Organize os chips que a operação usa: última recarga e se está no roteador."
        />
        <Field label="Número do chip" value={form.numero} onChange={(v) => setForm((f) => ({ ...f, numero: v }))} placeholder="Ex.: (11) 91234-5678" />
        <div className="grid grid-cols-2 gap-2">
          <Field label="Apelido (opcional)" value={form.apelido} onChange={(v) => setForm((f) => ({ ...f, apelido: v }))} placeholder="Ex.: Chip 3" />
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Operadora</span>
            <select
              value={form.operadora}
              onChange={(e) => setForm((f) => ({ ...f, operadora: e.target.value }))}
              className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
            >
              <option value="">Selecione…</option>
              <option value="Vivo">Vivo</option>
              <option value="TIM">TIM</option>
              <option value="Claro">Claro</option>
            </select>
          </label>
        </div>
        <Field label="Aparelho (qual aparelho está conectado)" value={form.aparelho} onChange={(v) => setForm((f) => ({ ...f, aparelho: v }))} placeholder="Ex.: Samsung A15 da mesa 2" />
        <Field label="WhatsApp AI (opcional — qual WhatsApp está conectado)" value={form.whatsappAi} onChange={(v) => setForm((f) => ({ ...f, whatsappAi: v }))} placeholder="Ex.: Vendas-cap / (11) 94852-8114" />
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Data da última recarga</span>
            <input
              type="date"
              value={form.ultimaRecargaEm}
              onChange={(e) => setForm((f) => ({ ...f, ultimaRecargaEm: e.target.value }))}
              className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-slate-500">Valor da última recarga (R$)</span>
            <input
              type="number" min="0" step="0.01"
              value={form.ultimaRecargaValor}
              onChange={(e) => setForm((f) => ({ ...f, ultimaRecargaValor: e.target.value }))}
              placeholder="0,00"
              className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
            />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer select-none">
          <input type="checkbox" checked={form.roteador} onChange={(e) => setForm((f) => ({ ...f, roteador: e.target.checked }))} className="w-4 h-4 accent-emerald-500" />
          Roteador
        </label>
        <Field label="Observação (opcional)" value={form.observacao} onChange={(v) => setForm((f) => ({ ...f, observacao: v }))} placeholder="Ex.: plano, em qual aparelho está" />
        {erro && <p className="text-xs text-red-500">{erro}</p>}
        <div className="flex gap-2">
          <button disabled={saving} className="flex-1 bg-emerald-500 text-white rounded-lg py-2 text-sm hover:bg-emerald-600 disabled:opacity-50">
            {saving ? "Salvando…" : editando ? "Salvar alterações" : "Adicionar chip"}
          </button>
          {editando && (
            <button type="button" onClick={cancelar} className="px-3 text-sm text-slate-500 hover:text-slate-700">Cancelar</button>
          )}
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
        <h2 className="font-medium text-slate-800 mb-3">Chips cadastrados ({chips.length})</h2>
        <ul className="divide-y divide-slate-100">
          {chips.map((c) => {
            const dias = diasDesde(c.ultimaRecargaEm);
            return (
              <li key={c.id} className={`py-2.5 ${editId === c.id ? "bg-emerald-50/60 -mx-2 px-2 rounded" : ""}`}>
                <div className="flex items-start justify-between gap-2">
                  <button type="button" onClick={() => iniciarEdicao(c)} title="Clique para editar" className="text-left hover:opacity-70 min-w-0">
                    <p className="text-sm text-slate-800 font-medium truncate">
                      {c.numero}
                      {c.apelido && <span className="text-slate-400 font-normal"> · {c.apelido}</span>}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {c.operadora ? `${c.operadora} · ` : ""}Última recarga: {dataBr(c.ultimaRecargaEm)} · {moeda(c.ultimaRecargaValor)}
                      {dias !== null && <span className="text-slate-400"> ({dias === 0 ? "hoje" : `há ${dias} dia${dias === 1 ? "" : "s"}`})</span>}
                    </p>
                    {c.aparelho && <p className="text-xs text-slate-500 mt-0.5">Aparelho: {c.aparelho}</p>}
                    {c.whatsappAi && <p className="text-xs text-slate-500 mt-0.5">WhatsApp AI: {c.whatsappAi}</p>}
                    {c.observacao && <p className="text-xs text-slate-400 mt-0.5 truncate">{c.observacao}</p>}
                  </button>
                  <button onClick={() => remove(c.id)} className="text-xs text-red-400 hover:text-red-600 shrink-0">Excluir</button>
                </div>
                <div className="flex items-center gap-3 mt-1.5">
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                    <input type="checkbox" checked={!!c.roteador} onChange={() => alternarRoteador(c)} className="w-3.5 h-3.5 accent-emerald-500" />
                    Roteador
                  </label>
                  <button type="button" onClick={() => (recargaChip === c.id ? setRecargaChip(null) : abrirRecarga(c))} className="text-xs text-emerald-600 hover:text-emerald-700 font-medium">
                    + Nova recarga
                  </button>
                  {(c.recargas || []).length > 0 && (
                    <button type="button" onClick={() => setVerHist((v) => ({ ...v, [c.id]: !v[c.id] }))} className="text-xs text-slate-400 hover:text-slate-600">
                      {verHist[c.id] ? "Ocultar histórico" : `Histórico (${c.recargas.length})`}
                    </button>
                  )}
                </div>
                {recargaChip === c.id && (
                  <form onSubmit={(e) => salvarRecarga(e, c)} className="flex items-end gap-2 mt-2">
                    <label className="block">
                      <span className="text-[11px] text-slate-400">Data</span>
                      <input type="date" value={recarga.data} onChange={(e) => setRecarga((r) => ({ ...r, data: e.target.value }))} className="mt-0.5 block text-sm border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-emerald-400" />
                    </label>
                    <label className="block w-24">
                      <span className="text-[11px] text-slate-400">Valor (R$)</span>
                      <input type="number" min="0" step="0.01" autoFocus value={recarga.valor} onChange={(e) => setRecarga((r) => ({ ...r, valor: e.target.value }))} placeholder="0,00" className="mt-0.5 block w-full text-sm border border-slate-200 rounded-lg px-2 py-1.5 outline-none focus:border-emerald-400" />
                    </label>
                    <button className="bg-emerald-500 text-white rounded-lg px-3 py-1.5 text-sm hover:bg-emerald-600">Salvar</button>
                  </form>
                )}
                {verHist[c.id] && (c.recargas || []).length > 0 && (
                  <ul className="mt-2 space-y-0.5 border-l-2 border-slate-100 pl-3">
                    {c.recargas.map((r) => (
                      <li key={r.id} className="flex items-center justify-between text-xs text-slate-500">
                        <span>{dataBr(r.data)} · {moeda(r.valor)}</span>
                        <button type="button" onClick={() => removerRecarga(c, r)} className="text-red-300 hover:text-red-500">remover</button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
          {chips.length === 0 && <li className="py-4 text-sm text-slate-400">Nenhum chip cadastrado ainda.</li>}
        </ul>
      </div>
    </div>
  );
}

function TiposTarefaConfig() {
  const [tipos, setTipos] = useState([]);
  const [form, setForm] = useState({ name: "", color: "#6366f1", emoji: "" });
  const [editId, setEditId] = useState(null); // null = criando; id = editando
  const [saving, setSaving] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiPos, setEmojiPos] = useState(null);
  const editando = editId !== null;

  const load = useCallback(async () => {
    setTipos(await fetch("/api/task-types").then((r) => r.json()).catch(() => []));
  }, []);
  useEffect(() => { load(); }, [load]);

  function iniciarEdicao(t) {
    setEditId(t.id);
    setForm({ name: t.name, color: t.color, emoji: t.emoji || "" });
  }
  function cancelarEdicao() {
    setEditId(null);
    setForm({ name: "", color: "#6366f1", emoji: "" });
  }

  async function salvar(e) {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    const _r = await fetchAvisando(editando ? `/api/task-types/${editId}` : "/api/task-types", {
      method: editando ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    }, "salvar");
    if (!_r) { setSaving(false); }
    setForm({ name: "", color: "#6366f1", emoji: "" });
    setEditId(null);
    setSaving(false);
    load();
  }

  async function remove(id) {
    if (!confirm("Excluir este tipo de tarefa? As tarefas que usam ele ficam sem tipo.")) return;
    if (id === editId) cancelarEdicao();
    const _r = await fetchAvisando(`/api/task-types/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  return (
    <div className="grid md:grid-cols-2 gap-6">
      <form onSubmit={salvar} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3 h-fit">
        <SectionHeader
          icon="tarefa"
          title={editando ? "Editar tipo de tarefa" : "Novo tipo de tarefa"}
          subtitle="Categorias pra organizar as tarefas dos leads (ex.: Ligação, Visita, Cobrança extra)."
        />
        <div className="flex gap-2">
          <div className="block shrink-0 w-16 relative">
            <span className="text-xs text-slate-400">Emoji</span>
            <button
              type="button"
              onClick={(e) => { setEmojiPos(posEmojiPicker(e.currentTarget.getBoundingClientRect())); setShowEmojiPicker((v) => !v); }}
              className="mt-0.5 w-full text-center text-lg border border-slate-200 rounded-lg px-1 py-1.5 hover:border-emerald-400 transition-colors"
            >
              {form.emoji || <span className="text-slate-300 text-sm">＋</span>}
            </button>
            {showEmojiPicker && (
              <EmojiPicker
                pos={emojiPos}
                onPick={(e) => setForm((f) => ({ ...f, emoji: e }))}
                onClose={() => setShowEmojiPicker(false)}
              />
            )}
          </div>
          <Field label="Nome" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} placeholder="Ex.: Ligação" />
          <label className="block shrink-0">
            <span className="text-xs text-slate-400">Cor</span>
            <input
              type="color"
              value={form.color}
              onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
              className="mt-0.5 w-10 h-9 rounded cursor-pointer border border-slate-200"
            />
          </label>
        </div>
        <div className="flex gap-2">
          <button disabled={saving} className="flex-1 bg-emerald-500 text-white rounded-lg py-2 text-sm hover:bg-emerald-600 disabled:opacity-50">
            {saving ? "Salvando…" : editando ? "Salvar alterações" : "Criar tipo"}
          </button>
          {editando && (
            <button type="button" onClick={cancelarEdicao} className="px-3 text-sm text-slate-500 hover:text-slate-700">
              Cancelar
            </button>
          )}
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
        <h2 className="font-medium text-slate-800 mb-3">Tipos cadastrados ({tipos.length})</h2>
        <ul className="divide-y divide-slate-100">
          {tipos.map((t) => (
            <li key={t.id} className={`flex items-center justify-between py-2 ${editId === t.id ? "bg-emerald-50/60 -mx-2 px-2 rounded" : ""}`}>
              <button
                type="button"
                onClick={() => iniciarEdicao(t)}
                title="Clique para editar"
                className="flex items-center gap-2 text-left hover:opacity-70"
              >
                <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: t.color }} />
                {t.emoji && <span>{t.emoji}</span>}
                <span className="text-sm text-slate-700">{t.name}</span>
              </button>
              <button onClick={() => remove(t.id)} className="text-xs text-red-400 hover:text-red-600 shrink-0">Excluir</button>
            </li>
          ))}
          {tipos.length === 0 && <li className="py-4 text-sm text-slate-400">Nenhum tipo ainda.</li>}
        </ul>
      </div>
    </div>
  );
}

function TagsConfig() {
  const [tags, setTags] = useState([]);
  const [form, setForm] = useState({ name: "", color: "#6366f1" });
  const [ruleForm, setRuleForm] = useState({ match: "", tagId: "" });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setTags(await fetch("/api/tags").then((r) => r.json()).catch(() => []));
  }, []);
  useEffect(() => { load(); }, [load]);

  async function createTag(e) {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    const res = await fetch("/api/tags", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) }).catch(() => null);
    setSaving(false);
    // Nome repetido / erro: o formulário era limpo como se tivesse criado.
    if (!res || !res.ok) { alert((await res?.json().catch(() => ({})))?.error || "Não foi possível criar a tag."); return; }
    setForm({ name: "", color: "#6366f1" });
    load();
  }

  async function removeTag(id) {
    if (!confirm("Excluir esta tag e suas regras?")) return;
    const _r = await fetchAvisando(`/api/tags/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  async function createRule(e) {
    e.preventDefault();
    if (!ruleForm.match.trim() || !ruleForm.tagId) return;
    const res = await fetch("/api/tags/rules", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ruleForm) }).catch(() => null);
    if (!res || !res.ok) { alert((await res?.json().catch(() => ({})))?.error || "Não foi possível criar a regra."); return; }
    setRuleForm({ match: "", tagId: "" });
    load();
  }

  async function removeRule(id) {
    const _r = await fetchAvisando(`/api/tags/rules/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  return (
    <div className="space-y-6">
      {/* Criar tag */}
      <div className="grid md:grid-cols-2 gap-6">
        <form onSubmit={createTag} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3 h-fit">
          <h2 className="font-semibold text-slate-800">Nova tag</h2>
          <div className="flex gap-2">
            <Field label="Nome" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} placeholder="Ex.: Indicação" />
            <label className="block shrink-0">
              <span className="text-xs text-slate-400">Cor</span>
              <input
                type="color"
                value={form.color}
                onChange={(e) => setForm((f) => ({ ...f, color: e.target.value }))}
                className="mt-0.5 w-10 h-8 rounded cursor-pointer border border-slate-200"
              />
            </label>
          </div>
          <button disabled={saving} className="w-full bg-emerald-500 text-white rounded-lg py-2 text-sm hover:bg-emerald-600 disabled:opacity-50">
            {saving ? "Salvando…" : "Criar tag"}
          </button>
        </form>

        <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
          <h2 className="font-medium text-slate-800 mb-3">Tags cadastradas ({tags.length})</h2>
          <ul className="divide-y divide-slate-100">
            {tags.map((t) => (
              <li key={t.id} className="flex items-center justify-between py-2">
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full" style={{ backgroundColor: t.color }} />
                  <span className="text-sm text-slate-700">{t.name}</span>
                </div>
                <button onClick={() => removeTag(t.id)} className="text-xs text-red-400 hover:text-red-600">Excluir</button>
              </li>
            ))}
            {tags.length === 0 && <li className="py-4 text-sm text-slate-400">Nenhuma tag ainda.</li>}
          </ul>
        </div>
      </div>

      {/* Auto-tag */}
      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3">
        <h2 className="font-semibold text-slate-800">Auto-tag pela 1ª mensagem</h2>
        <p className="text-sm text-slate-500">
          Se a <strong>primeira mensagem</strong> que o cliente enviar contém o texto abaixo,
          o sistema atribui automaticamente a etiqueta à lead.
        </p>
        <form onSubmit={createRule} className="flex flex-wrap items-end gap-3">
          <label className="block flex-1 min-w-[180px]">
            <span className="text-xs text-slate-400">Se a mensagem contém...</span>
            <input
              value={ruleForm.match}
              onChange={(e) => setRuleForm((f) => ({ ...f, match: e.target.value }))}
              placeholder="Ex.: indicação, promoção, crédito..."
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
            />
          </label>
          <label className="block">
            <span className="text-xs text-slate-400">Atribuir etiqueta</span>
            <select
              value={ruleForm.tagId}
              onChange={(e) => setRuleForm((f) => ({ ...f, tagId: e.target.value }))}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
            >
              <option value="">— Escolher tag —</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>{t.name}</option>
              ))}
            </select>
          </label>
          <button className="bg-slate-800 text-white rounded-lg px-4 py-2 text-sm hover:bg-slate-700">
            Adicionar regra
          </button>
        </form>

        {tags.some((t) => (t.rules || []).length > 0) && (
          <ul className="divide-y divide-slate-100 mt-2">
            {tags.flatMap((t) =>
              (t.rules || []).map((r) => (
                <li key={r.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="text-slate-500">Se contém</span>{" "}
                    <span className="font-medium text-slate-700">"{r.match}"</span>{" "}
                    <span className="text-slate-500">→ atribui</span>{" "}
                    <span className="font-medium rounded-full px-1.5 py-0.5 text-white" style={{ backgroundColor: t.color }}>{t.name}</span>
                  </div>
                  <button onClick={() => removeRule(r.id)} className="text-red-400 hover:text-red-600">Remover</button>
                </li>
              ))
            )}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ---------------- Mensagens prontas (templates) ---------------- */
const MEDIA_TYPES = [
  { value: "text", label: "Texto" },
  { value: "image", label: "Imagem" },
  { value: "audio", label: "Áudio" },
  { value: "document", label: "Documento" },
  { value: "contact", label: "Contato" },
];

const MEDIA_LABELS = { text: "Texto", image: "Imagem", audio: "Áudio", document: "Documento", contact: "Contato" };

// Emojis comuns e compatíveis com o WhatsApp (unicode padrão), agrupados por categoria.
const EMOJI_GRUPOS = [
  {
    nome: "Carinhas",
    itens: ["😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😗", "😚", "😙", "😋", "😛", "😜", "🤪", "😝", "🤑", "🤗", "🤭", "🤫", "🤔", "🤐", "😐", "😑", "😶", "😏", "😒", "🙄", "😬", "🤥", "😌", "😔", "😪", "🤤", "😴", "😷", "🤒", "🤕", "🤢", "🤮", "🥵", "🥶", "😵", "🤯", "🥳", "😎", "🤓", "🧐", "😕", "😟", "🙁", "😮", "😯", "😲", "😳", "🥺", "😦", "😧", "😨", "😰", "😥", "😢", "😭", "😱", "😖", "😣", "😞", "😓", "😩", "😫", "🥱", "😤", "😡", "😠", "🤬"],
  },
  {
    nome: "Gestos e pessoas",
    itens: ["👍", "👎", "👌", "🤌", "✌️", "🤞", "🤟", "🤘", "🤙", "👈", "👉", "👆", "🖕", "👇", "☝️", "👋", "🤚", "🖐️", "✋", "🖖", "👏", "🙌", "🤝", "🙏", "✍️", "💪", "🦾", "🦿", "🦵", "🦶", "👂", "👃", "👀", "👤", "🧑", "👨", "👩", "🧓", "👴", "👵", "🕺", "💃"],
  },
  {
    nome: "Coração e símbolos",
    itens: ["❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍", "🤎", "💔", "❣️", "💕", "💞", "💓", "💗", "💖", "💘", "💝", "💟", "✨", "⭐", "🌟", "💫", "🔥", "💯", "💢", "💥", "💦", "💨", "🕳️", "💣", "💤"],
  },
  {
    nome: "Dinheiro / negócio",
    itens: ["💰", "💵", "💴", "💶", "💷", "💳", "🪙", "🏦", "📈", "📉", "📊", "💸", "🧾", "✅", "❌", "❎", "⚠️", "🚫", "📌", "📍", "📎", "🖇️", "🔒", "🔓", "🔑", "🗝️", "🛡️", "💼", "📁", "📂"],
  },
  {
    nome: "Comunicação e tempo",
    itens: ["📱", "💬", "💭", "🗨️", "☎️", "📞", "📟", "📠", "📩", "📧", "📨", "📤", "📥", "📅", "📆", "🗓️", "⏰", "⏱️", "⏲️", "⏳", "⌛", "📝", "✏️", "📄", "📃", "📋", "📑", "🔔", "🔕", "📢", "📣"],
  },
  {
    nome: "Carro / casa / trânsito",
    itens: ["🚗", "🚙", "🏍️", "🚚", "🚛", "🚐", "🏠", "🏡", "🏢", "🏪", "⛽", "🛣️", "🚦", "🚧", "📍", "🗺️", "🧭", "🔧", "🔨", "🛠️"],
  },
  {
    nome: "Documentos e ações",
    itens: ["📸", "📷", "🎥", "🎬", "📹", "🖼️", "🗂️", "📦", "✂️", "📐", "📏", "🧮", "🖊️", "🖋️", "🖌️", "🧷", "📀", "💾", "🔗", "🌐"],
  },
];

// Renderizado via portal (fora de qualquer container com overflow-hidden —
// o editor de texto que o abre tem overflow-hidden pra arredondar os cantos,
// e isso cortava o picker: "não estava responsivo"). `pos` já vem calculado
// (posEmojiPicker) a partir do botão que abriu, sempre dentro da tela.
function EmojiPicker({ onPick, onClose, pos }) {
  if (!pos) return null;
  return createPortal(
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      <div
        className="fixed z-40 bg-white border border-slate-200 rounded-lg shadow-lg p-2 w-64 max-h-64 overflow-y-auto thin-scroll"
        style={{ top: pos.top, left: pos.left }}
        onClick={(e) => e.stopPropagation()}
      >
        {EMOJI_GRUPOS.map((g) => (
          <div key={g.nome} className="mb-1.5">
            <p className="text-[10px] text-slate-400 px-1 mb-0.5">{g.nome}</p>
            <div className="grid grid-cols-8 gap-0.5">
              {g.itens.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => { onPick(e); onClose(); }}
                  className="w-7 h-7 flex items-center justify-center rounded hover:bg-slate-100 text-base"
                >
                  {e}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>,
    document.body
  );
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result.split(",")[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function MensagensProntas() {
  const [templates, setTemplates] = useState([]);
  const emptyForm = { title: "", body: "", mediaType: "text", mediaBase64: null, mediaMimetype: null, mediaFileName: null, contactName: "", contactPhone: "", usuariosIds: [] };
  const [usuariosLista, setUsuariosLista] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [editId, setEditId] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [busca, setBusca] = useState("");
  const [menuId, setMenuId] = useState(null);
  const [showVariaveis, setShowVariaveis] = useState(false);
  const [variaveisPos, setVariaveisPos] = useState(null);
  const [showEmojis, setShowEmojis] = useState(false);
  const [emojiPos, setEmojiPos] = useState(null);
  const [telaCheiaMensagem, setTelaCheiaMensagem] = useState(false);
  const fileRef = useRef(null);
  const bodyRef = useRef(null);

  // Sobe/desce uma mensagem na lista (a ordem vale pro seletor do chat e dos
  // modais). Só com a lista inteira visível — com busca ativa a posição
  // relativa enganaria.
  async function moverTemplate(id, delta) {
    const i = templates.findIndex((t) => t.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= templates.length) return;
    const nova = [...templates];
    [nova[i], nova[j]] = [nova[j], nova[i]];
    setTemplates(nova);
    const res = await fetch("/api/templates/ordem", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: nova.map((t) => t.id) }),
    }).catch(() => null);
    // Se o servidor recusou, a tela mostrava a ordem nova que não foi gravada: volta para a ordem de antes.
    if (!res || !res.ok) { setTemplates(templates); alert("Não foi possível salvar a nova ordem."); }
  }

  const editando = editId !== null;
  const templatesFiltrados = templates.filter((t) => !busca.trim() || t.title.toLowerCase().includes(busca.trim().toLowerCase()));

  // Insere no textarea da mensagem na posição do cursor (ou envolve o texto
  // selecionado, pro caso de negrito/itálico), mantendo o foco.
  function inserirNoTexto(before, after = "") {
    const el = bodyRef.current;
    if (!el) return;
    const start = el.selectionStart ?? form.body.length;
    const end = el.selectionEnd ?? form.body.length;
    const selecionado = form.body.slice(start, end);
    const novo = form.body.slice(0, start) + before + selecionado + after + form.body.slice(end);
    setForm((f) => ({ ...f, body: novo }));
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + before.length + selecionado.length + after.length;
      el.setSelectionRange(pos, pos);
    });
  }

  const load = useCallback(async () => {
    setTemplates(await fetch("/api/templates?todos=1").then((r) => r.json()));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    fetch("/api/users").then((r) => r.json()).then((d) => setUsuariosLista(Array.isArray(d) ? d : [])).catch(() => {});
  }, []);

  function startEdit(t) {
    setEditId(t.id);
    setForm({
      title: t.title,
      body: t.body || "",
      mediaType: t.mediaType || "text",
      mediaBase64: t.mediaUrl || null,
      mediaMimetype: t.mediaMimetype || null,
      mediaFileName: t.mediaFileName || null,
      contactName: t.contactName || "",
      contactPhone: t.contactPhone || "",
      usuariosIds: (t.usuariosIds || "").split(",").filter(Boolean),
    });
    setError("");
  }

  function cancelEdit() {
    setEditId(null);
    setForm(emptyForm);
    setError("");
    if (fileRef.current) fileRef.current.value = "";
  }

  async function handleFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const base64 = await fileToBase64(file);
    setForm((f) => ({ ...f, mediaBase64: base64, mediaMimetype: file.type, mediaFileName: file.name }));
  }

  async function save(e) {
    e.preventDefault();
    setError("");
    const mt = form.mediaType || "text";
    if (!form.title.trim()) { setError("Preencha o título."); return; }
    if (mt === "text" && !form.body.trim()) { setError("Preencha a mensagem."); return; }
    if ((mt === "image" || mt === "audio" || mt === "document") && !form.mediaBase64) {
      setError("Anexe um arquivo."); return;
    }
    if (mt === "contact" && (!form.contactName.trim() || !form.contactPhone.trim())) {
      setError("Preencha nome e telefone do contato."); return;
    }
    let contactPhone = form.contactPhone;
    if (mt === "contact") {
      // Corrige a digitação sozinho (tira espaço/traço/parênteses, completa o
      // DDI 55 se faltar) — evita contato do cobrador salvo com número quebrado.
      const normalized = normalizeBrPhone(form.contactPhone);
      if (!normalized) {
        setError('Telefone do contato inválido — use DDD + número (ex.: 11948528114 ou 5511948528114).');
        return;
      }
      contactPhone = normalized;
    }
    setSaving(true);
    const res = await fetch(editando ? `/api/templates/${editId}` : "/api/templates", {
      method: editando ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, contactPhone, mediaType: mt === "text" ? null : mt }),
    });
    setSaving(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error || "Erro ao salvar a mensagem.");
      return;
    }
    cancelEdit();
    load();
  }

  async function remove(id) {
    if (!confirm("Excluir esta mensagem pronta?")) return;
    if (editId === id) cancelEdit();
    const _r = await fetchAvisando(`/api/templates/${id}`, { method: "DELETE" }, "excluir");

    load();
  }

  const mt = form.mediaType || "text";

  return (
    <div className="grid md:grid-cols-2 gap-6">
      <form onSubmit={save} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3 h-fit">
        <SectionHeader icon="chat" title={editando ? "Editar mensagem" : "Nova mensagem pronta"} />
        <label className="block">
          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">Título (aparece no seletor)</span>
            <span className="text-[11px] text-slate-300">{form.title.length}/80</span>
          </div>
          <input
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value.slice(0, 80) }))}
            placeholder="Ex.: Saudação inicial"
            className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
          />
        </label>

        {/* Tipo */}
        <label className="block">
          <span className="text-xs text-slate-400">Tipo</span>
          <select
            value={mt}
            onChange={(e) => setForm((f) => ({ ...f, mediaType: e.target.value, mediaBase64: null, mediaMimetype: null, mediaFileName: null }))}
            className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
          >
            {MEDIA_TYPES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>

        {/* Texto */}
        {mt === "text" && (() => {
          const toolbar = (
            <div className="flex items-center gap-1 px-2 py-1.5 border-b border-slate-100 bg-slate-50/60">
              <button type="button" title="Negrito" onClick={() => inserirNoTexto("*", "*")} className="w-7 h-7 rounded hover:bg-slate-200/60 text-sm font-bold text-slate-500">B</button>
              <button type="button" title="Itálico" onClick={() => inserirNoTexto("_", "_")} className="w-7 h-7 rounded hover:bg-slate-200/60 text-sm italic text-slate-500">I</button>
              <span className="w-px h-4 bg-slate-200 mx-0.5" />
              <button type="button" title="Lista com marcadores" onClick={() => inserirNoTexto("\n- ")} className="w-7 h-7 rounded hover:bg-slate-200/60 text-slate-500 flex items-center justify-center">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" className="w-4 h-4"><path d="M8 6h12M8 12h12M8 18h12" /><circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" /><circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" /></svg>
              </button>
              <button type="button" title="Lista numerada" onClick={() => inserirNoTexto("\n1. ")} className="w-7 h-7 rounded hover:bg-slate-200/60 text-xs text-slate-500">1.</button>
              <span className="w-px h-4 bg-slate-200 mx-0.5" />
              <button type="button" title="Link" onClick={() => inserirNoTexto("", " (https://)")} className="w-7 h-7 rounded hover:bg-slate-200/60 text-slate-500 flex items-center justify-center">
                <Icone nome="link" className="w-3.5 h-3.5" />
              </button>
              <div className="relative">
                <button
                  type="button"
                  title="Emoji"
                  onClick={(e) => { setEmojiPos(posEmojiPicker(e.currentTarget.getBoundingClientRect())); setShowEmojis((v) => !v); }}
                  className="w-7 h-7 rounded hover:bg-slate-200/60 text-sm text-slate-500"
                >
                  🙂
                </button>
                {showEmojis && (
                  <EmojiPicker pos={emojiPos} onPick={(e) => inserirNoTexto(e)} onClose={() => setShowEmojis(false)} />
                )}
              </div>
              <div className="relative ml-auto flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => { setVariaveisPos(posEmojiPicker(e.currentTarget.getBoundingClientRect())); setShowVariaveis((v) => !v); }}
                  className="text-xs text-slate-500 hover:text-slate-700 flex items-center gap-1 px-1.5"
                >
                  Variáveis <span className="text-[9px]">▾</span>
                </button>
                {showVariaveis && variaveisPos && createPortal(
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowVariaveis(false)} />
                    <div
                      className="fixed z-40 bg-white border border-slate-200 rounded-lg shadow-lg py-1 w-56 text-sm max-h-64 overflow-y-auto thin-scroll"
                      style={{ top: variaveisPos.top, left: variaveisPos.left }}
                      onClick={(e) => e.stopPropagation()}
                    >
                      {VARIAVEIS_DISPONIVEIS.map((v) => (
                        <button
                          key={v.key}
                          type="button"
                          onClick={() => { inserirNoTexto(`{{${v.key}}}`); setShowVariaveis(false); }}
                          className="w-full text-left px-3 py-1.5 hover:bg-slate-50"
                        >
                          <span className="text-emerald-600 font-mono text-xs">{"{{" + v.key + "}}"}</span>
                          <span className="text-slate-400 text-xs ml-1.5">{v.label}</span>
                        </button>
                      ))}
                    </div>
                  </>,
                  document.body
                )}
                <button
                  type="button"
                  title={telaCheiaMensagem ? "Sair da tela cheia" : "Abrir em tela cheia"}
                  onClick={() => setTelaCheiaMensagem((v) => !v)}
                  className="w-7 h-7 rounded hover:bg-slate-200/60 text-slate-500 flex items-center justify-center shrink-0"
                >
                  {telaCheiaMensagem ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><path d="M9 4v4a1 1 0 0 1-1 1H4M20 9h-4a1 1 0 0 1-1-1V4M15 20v-4a1 1 0 0 1 1-1h4M4 15h4a1 1 0 0 1 1 1v4" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4"><path d="M8 4H4v4M16 4h4v4M4 16v4h4M20 16v4h-4" /></svg>
                  )}
                </button>
              </div>
            </div>
          );
          const textarea = (
            <textarea
              ref={bodyRef}
              value={form.body}
              onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
              rows={telaCheiaMensagem ? undefined : 5}
              placeholder="Ex.: Olá! Tudo bem? Aqui é da Controller…"
              className={telaCheiaMensagem ? "flex-1 w-full text-sm px-3 py-2.5 outline-none resize-none" : "w-full text-sm px-2.5 py-2 outline-none resize-none"}
            />
          );
          if (telaCheiaMensagem) {
            return createPortal(
              <div className="fixed inset-0 z-50 bg-white flex flex-col p-4 md:p-6">
                <div className="flex items-center justify-between mb-3 shrink-0">
                  <h3 className="font-semibold text-slate-800">Mensagem — tela cheia</h3>
                  <button
                    type="button"
                    onClick={() => setTelaCheiaMensagem(false)}
                    className="text-sm bg-emerald-500 text-white rounded-lg px-4 py-1.5 hover:bg-emerald-600"
                  >
                    Concluir
                  </button>
                </div>
                <div className="flex-1 flex flex-col border border-slate-200 rounded-lg overflow-hidden min-h-0">
                  {toolbar}
                  {textarea}
                </div>
              </div>,
              document.body
            );
          }
          return (
            <div>
              <span className="text-xs text-slate-400">Mensagem</span>
              <div className="mt-0.5 border border-slate-200 rounded-lg overflow-hidden focus-within:border-emerald-400 focus-within:ring-2 focus-within:ring-emerald-100 transition-shadow">
                {toolbar}
                {textarea}
              </div>
            </div>
          );
        })()}

        {/* Imagem / Áudio / Documento */}
        {(mt === "image" || mt === "audio" || mt === "document") && (
          <div className="space-y-2">
            <label className="block">
              <span className="text-xs text-slate-400">
                {mt === "image" ? "Arquivo de imagem" : mt === "audio" ? "Arquivo de áudio" : "Documento"}
              </span>
              <input
                ref={fileRef}
                type="file"
                accept={mt === "image" ? "image/*" : mt === "audio" ? "audio/*" : "*/*"}
                onChange={handleFile}
                className="mt-0.5 w-full text-sm text-slate-500 file:mr-3 file:text-xs file:border-0 file:rounded file:bg-emerald-50 file:text-emerald-700 file:px-2 file:py-1 cursor-pointer"
              />
            </label>
            {form.mediaFileName && (
              <p className="text-xs text-emerald-600 truncate">{form.mediaFileName}</p>
            )}
            <label className="block">
              <span className="text-xs text-slate-400">Legenda (opcional)</span>
              <input
                type="text"
                value={form.body}
                onChange={(e) => setForm((f) => ({ ...f, body: e.target.value }))}
                placeholder="Legenda que acompanha o arquivo…"
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
              />
            </label>
          </div>
        )}

        {/* Contato */}
        {mt === "contact" && (
          <div className="space-y-2">
            <Field
              label="Nome do contato"
              value={form.contactName}
              onChange={(v) => setForm((f) => ({ ...f, contactName: v }))}
              placeholder="Ex.: Suporte Controller"
            />
            <Field
              label="Telefone (ex.: 5511999998888)"
              value={form.contactPhone}
              onChange={(v) => setForm((f) => ({ ...f, contactPhone: v }))}
              placeholder="5511999998888"
            />
          </div>
        )}

        <div>
          <span className="text-xs text-slate-400">Quem pode usar esta mensagem</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {usuariosLista.map((u) => {
              const marcado = form.usuariosIds.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, usuariosIds: marcado ? f.usuariosIds.filter((x) => x !== u.id) : [...f.usuariosIds, u.id] }))}
                  className={`text-xs rounded-full px-2.5 py-1 border transition-colors ${marcado ? "bg-emerald-500 text-white border-emerald-500" : "bg-white text-slate-500 border-slate-200 hover:border-emerald-300"}`}
                >
                  {u.name}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            {form.usuariosIds.length === 0 ? "Nenhum selecionado = todos os usuários podem usar." : `Só ${form.usuariosIds.length} usuário(s) selecionado(s) vão ver esta mensagem no chat.`}
          </p>
        </div>

        {error && <p className="text-xs text-red-500">{error}</p>}
        <div className="flex gap-2">
          <button
            disabled={saving}
            className="flex-1 bg-emerald-500 text-white rounded-lg py-2 text-sm hover:bg-emerald-600 disabled:opacity-50"
          >
            {saving ? "Salvando…" : editando ? "Salvar alterações" : "Cadastrar mensagem"}
          </button>
          {editando && (
            <button type="button" onClick={cancelEdit} className="px-3 text-sm text-slate-400 hover:text-slate-600">
              Cancelar
            </button>
          )}
        </div>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <SectionHeader icon="pasta" title={`Mensagens cadastradas (${templates.length})`} />
          <div className="relative w-44 shrink-0">
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-300"><Icone nome="lupa" className="w-3 h-3" /></span>
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar mensagens…"
              className="w-full text-xs border border-slate-200 rounded-lg pl-7 pr-2 py-1.5 outline-none focus:border-emerald-400 transition-shadow"
            />
          </div>
        </div>
        <ul className="divide-y divide-slate-100">
          {templatesFiltrados.map((t) => (
            <li
              key={t.id}
              className={`relative py-2.5 ${editId === t.id ? "bg-emerald-50/50 -mx-2 px-2 rounded" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                {!busca.trim() && (
                  <div className="flex flex-col shrink-0 -ml-1">
                    <button type="button" onClick={() => moverTemplate(t.id, -1)} disabled={templates[0]?.id === t.id} title="Subir" className="text-slate-300 hover:text-emerald-600 disabled:opacity-30 disabled:hover:text-slate-300 leading-none px-1 py-0.5 text-[10px]">▲</button>
                    <button type="button" onClick={() => moverTemplate(t.id, 1)} disabled={templates[templates.length - 1]?.id === t.id} title="Descer" className="text-slate-300 hover:text-emerald-600 disabled:opacity-30 disabled:hover:text-slate-300 leading-none px-1 py-0.5 text-[10px]">▼</button>
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-medium text-slate-700">{t.title}</p>
                    {t.mediaType && (
                      <span className="text-[10px] bg-slate-100 text-slate-500 rounded px-1.5 py-0.5 shrink-0">
                        {MEDIA_LABELS[t.mediaType] || t.mediaType}
                      </span>
                    )}
                    {t.usuariosIds && (
                      <span className="text-[10px] bg-amber-50 text-amber-700 rounded px-1.5 py-0.5 shrink-0" title="Só alguns usuários veem esta mensagem">
                        restrita
                      </span>
                    )}
                  </div>
                  {t.mediaType === "contact" ? (
                    <p className="text-xs text-slate-400">{t.contactName} · {t.contactPhone}</p>
                  ) : t.mediaFileName ? (
                    <p className="text-xs text-slate-400 truncate">{t.mediaFileName}{t.body ? ` — ${t.body}` : ""}</p>
                  ) : (
                    <p className="text-xs text-slate-400 whitespace-pre-wrap break-words line-clamp-3">{t.body}</p>
                  )}
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button onClick={() => startEdit(t)} className="text-xs text-emerald-600 hover:text-emerald-700">
                    Editar
                  </button>
                  <button onClick={() => remove(t.id)} className="text-xs text-red-400 hover:text-red-600">
                    Excluir
                  </button>
                  <button
                    onClick={() => setMenuId((m) => (m === t.id ? null : t.id))}
                    className="text-slate-400 hover:text-slate-600 px-1 rounded hover:bg-slate-100"
                  >
                    ⋮
                  </button>
                </div>
              </div>
              {menuId === t.id && (
                <div className="absolute right-2 top-9 z-10 bg-white border border-slate-200 rounded-xl shadow-lg py-1 w-40 text-sm">
                  <button onClick={() => { setMenuId(null); startEdit(t); }} className="w-full text-left px-3 py-1.5 text-slate-600 hover:bg-slate-50">Editar</button>
                  <button
                    onClick={async () => {
                      setMenuId(null);
                      const _r = await fetchAvisando("/api/templates", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ ...t, title: t.title + " (cópia)" }),
                      }, "salvar");

                      load();
                    }}
                    className="w-full text-left px-3 py-1.5 text-slate-600 hover:bg-slate-50"
                  >
                    Duplicar
                  </button>
                  <button onClick={() => { setMenuId(null); remove(t.id); }} className="w-full text-left px-3 py-1.5 text-red-500 hover:bg-slate-50">Excluir</button>
                </div>
              )}
            </li>
          ))}
          {templatesFiltrados.length === 0 && (
            <li className="py-4 text-sm text-slate-400">
              {templates.length === 0 ? "Nenhuma mensagem ainda." : "Nenhuma mensagem encontrada."}
            </li>
          )}
        </ul>
      </div>

      <div className="md:col-span-2 flex items-center justify-between gap-3 text-xs text-slate-500 bg-sky-50 rounded-xl p-3">
        <span className="flex items-center gap-1.5">ℹ️ Dica: use variáveis para personalizar suas mensagens automaticamente.</span>
        <button
          type="button"
          onClick={(e) => { setVariaveisPos(posEmojiPicker(e.currentTarget.getBoundingClientRect())); setShowVariaveis((v) => !v); }}
          className="border border-slate-200 bg-white rounded-lg px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-50 shrink-0"
        >
          {"</>"} Ver variáveis disponíveis
        </button>
      </div>
    </div>
  );
}

/* ---------------- Automação do funil (responsável por etapa) ---------------- */
// Ícone por etapa (só estética — cai num ícone genérico se o nome não bater).
const STAGE_ICON = {
  "novo": "estrela", "em conversa": "chat", "documentação": "documento", "análise": "grafico",
  "liberação pagamento": "dinheiro", "recebimento": "check", "pago": "banco",
  "cravo": "proibido", "venda perdida": "proibido", "aguardando cobrador": "ampulheta",
};
function iconeEtapa(nome) {
  return STAGE_ICON[(nome || "").toLowerCase()] || "bolinha";
}

function AutomacaoFunil() {
  const [stages, setStages] = useState([]);
  const [users, setUsers] = useState([]);
  const [savedId, setSavedId] = useState(null);
  const [horario, setHorario] = useState({ horarioComercialInicio: "", horarioComercialFim: "" });
  const [showHorario, setShowHorario] = useState(false);
  const [savingHorario, setSavingHorario] = useState(false);
  const [history, setHistory] = useState(null);

  const load = useCallback(async () => {
    const [s, u, cfg] = await Promise.all([
      fetch("/api/stages").then((r) => r.json()),
      fetch("/api/users").then((r) => r.json()),
      fetch("/api/config").then((r) => r.json()).catch(() => ({})),
    ]);
    setStages(Array.isArray(s) ? s : []);
    setUsers(Array.isArray(u) ? u : []);
    setHorario({
      horarioComercialInicio: cfg?.horarioComercialInicio || "",
      horarioComercialFim: cfg?.horarioComercialFim || "",
    });
  }, []);
  useEffect(() => { load(); }, [load]);

  async function setAuto(stageId, autoResponsavel) {
    setStages((prev) => prev.map((s) => (s.id === stageId ? { ...s, autoResponsavel } : s)));
    const _r = await fetchAvisando(`/api/stages/${stageId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ autoResponsavel }),
    }, "salvar");
    if (!_r) { return; }
    setSavedId(stageId);
    setTimeout(() => setSavedId(null), 1200);
  }

  // Distribuição por carga (item 2): alternativa ao responsável fixo — pool de
  // nomes, e quem tem menos leads ativos agora fica com o próximo. Só faz
  // efeito quando não há autoResponsavel fixo definido (esse tem prioridade).
  async function toggleNoPool(stageId, poolAtual, nome) {
    const nomes = (poolAtual || "").split(",").map((s) => s.trim()).filter(Boolean);
    const novoPool = nomes.includes(nome) ? nomes.filter((n) => n !== nome) : [...nomes, nome];
    const distribuicaoPool = novoPool.join(",") || null;
    setStages((prev) => prev.map((s) => (s.id === stageId ? { ...s, distribuicaoPool } : s)));
    const _r = await fetchAvisando(`/api/stages/${stageId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ distribuicaoPool }),
    }, "salvar");

  }

  async function salvarHorario() {
    setSavingHorario(true);
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(horario),
    }, "salvar");
    if (!_r) { setSavingHorario(false); }
    setSavingHorario(false);
    setShowHorario(false);
  }

  async function openHistory() {
    const logs = await fetch("/api/automacao/historico").then((r) => r.json()).catch(() => []);
    setHistory(Array.isArray(logs) ? logs : []);
  }

  function fmtData(d) {
    return new Date(d).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  return (
    <div className="grid lg:grid-cols-3 gap-6 items-stretch">
      <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="font-semibold text-slate-800">Configure responsáveis automáticos por etapa</h2>
            <p className="text-xs text-slate-400 mt-1 max-w-md">
              Quando um lead entra numa etapa, ele é atribuído automaticamente ao usuário escolhido aqui (pode ser levado em conta também o horário comercial).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-[1fr_auto] gap-x-4 text-[11px] font-medium text-slate-400 uppercase tracking-wide px-1 pb-2 border-b border-slate-100">
          <span>Etapas do funil</span>
          <span>Responsável automático</span>
        </div>
        <ul className="divide-y divide-slate-100">
          {stages.map((s) => {
            const poolAtual = (s.distribuicaoPool || "").split(",").map((x) => x.trim()).filter(Boolean);
            return (
            <li key={s.id} className="py-3 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="shrink-0 text-slate-500"><Icone nome={iconeEtapa(s.name)} className="w-4 h-4" /></span>
                  <span className="text-sm text-slate-700 truncate">{s.name}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {savedId === s.id && <span className="text-xs text-emerald-600">salvo ✓</span>}
                  <select
                    value={s.autoResponsavel || ""}
                    onChange={(e) => setAuto(s.id, e.target.value)}
                    className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                  >
                    <option value="">— Nenhum —</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.name}>{u.name}</option>
                    ))}
                  </select>
                </div>
              </div>
              {s.autoResponsavel && (
                <label className="pl-[26px] flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!!s.reatribuir}
                    onChange={(e) => {
                      const v = e.target.checked;
                      setStages((prev) => prev.map((x) => (x.id === s.id ? { ...x, reatribuir: v } : x)));
                      fetch(`/api/stages/${s.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reatribuir: v }) });
                    }}
                  />
                  Sempre passar o lead para {s.autoResponsavel} ao entrar nesta etapa (mesmo que já tenha outro responsável)
                </label>
              )}
              {!s.autoResponsavel && (
                <div className="pl-[26px] flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-slate-400">ou distribuir por carga entre:</span>
                  {users.map((u) => (
                    <label key={u.id} className={`text-[10px] rounded-full px-2 py-0.5 border cursor-pointer ${poolAtual.includes(u.name) ? "bg-emerald-50 border-emerald-300 text-emerald-700" : "border-slate-200 text-slate-500"}`}>
                      <input type="checkbox" checked={poolAtual.includes(u.name)} onChange={() => toggleNoPool(s.id, s.distribuicaoPool, u.name)} className="hidden" />
                      {u.name}
                    </label>
                  ))}
                </div>
              )}
            </li>
            );
          })}
          {stages.length === 0 && <li className="py-4 text-sm text-slate-400">Nenhuma etapa cadastrada.</li>}
        </ul>
      </div>

      <div className="bg-emerald-50/60 border border-emerald-100 rounded-2xl p-5">
        <span className="w-10 h-10 rounded-xl bg-white text-emerald-600 flex items-center justify-center shadow-sm"><Icone nome="escudo" className="w-5 h-5" /></span>
        <h3 className="font-semibold text-slate-800 mt-3">Como funciona?</h3>
        <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
          O responsável será atribuído automaticamente sempre que um lead entrar na etapa correspondente.
        </p>
        <p className="text-xs text-slate-500 mt-2 leading-relaxed">
          Considere o horário comercial configurado para aplicar as regras de automação com precisão.
          {horario.horarioComercialInicio && horario.horarioComercialFim && (
            <span className="block mt-1 font-medium text-emerald-700">
              Ativo das {horario.horarioComercialInicio} às {horario.horarioComercialFim}
            </span>
          )}
        </p>

        <button
          type="button"
          onClick={() => setShowHorario(true)}
          className="w-full flex items-center justify-center gap-1.5 bg-white border border-emerald-200 text-emerald-700 rounded-lg py-2 text-sm font-medium mt-4 hover:bg-emerald-50 transition-colors"
        >
          <Icone nome="relogio" className="w-3.5 h-3.5" /> Configurar horário comercial
        </button>
        <button
          type="button"
          onClick={openHistory}
          className="w-full flex items-center justify-between text-xs text-slate-500 hover:text-slate-700 mt-3 pt-3 border-t border-emerald-100"
        >
          <span className="flex items-center gap-1.5">ℹ️ Ver histórico de atribuições</span>
          <span>›</span>
        </button>
      </div>

      {/* Modal: horário comercial */}
      {showHorario && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setShowHorario(false)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 mb-1">Horário comercial da automação</h3>
            <p className="text-xs text-slate-400 mb-4">
              Fora dessa janela, o lead entra na etapa mas não é atribuído automaticamente. Deixe em branco para a automação ficar sempre ativa.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-slate-400">Início</span>
                <input
                  type="time"
                  value={horario.horarioComercialInicio}
                  onChange={(e) => setHorario((h) => ({ ...h, horarioComercialInicio: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-400">Fim</span>
                <input
                  type="time"
                  value={horario.horarioComercialFim}
                  onChange={(e) => setHorario((h) => ({ ...h, horarioComercialFim: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                />
              </label>
            </div>
            <div className="flex gap-2 mt-5">
              <button type="button" onClick={() => setShowHorario(false)} className="flex-1 border border-slate-200 text-slate-600 rounded-lg py-2 text-sm font-medium hover:bg-slate-50 transition-colors">
                Cancelar
              </button>
              <button type="button" onClick={salvarHorario} disabled={savingHorario} className="flex-1 bg-emerald-500 text-white rounded-lg py-2 text-sm font-medium hover:bg-emerald-600 disabled:opacity-50 transition-colors">
                {savingHorario ? "Salvando…" : "Salvar"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Painel: histórico de atribuições */}
      {history && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setHistory(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[80vh] overflow-y-auto thin-scroll" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-slate-100 sticky top-0 bg-white rounded-t-2xl">
              <h3 className="font-semibold text-slate-800">Histórico de atribuições</h3>
              <button onClick={() => setHistory(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>
            <ul className="p-3 divide-y divide-slate-50">
              {history.map((h) => (
                <li key={h.id} className="py-2.5 px-2">
                  <p className="text-sm text-slate-700">
                    <span className="font-medium">{h.contactName}</span> entrou em <span className="font-medium">{h.stageName}</span> → atribuído a <span className="text-emerald-600">{h.responsavel}</span>
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{fmtData(h.createdAt)}</p>
                </li>
              ))}
              {history.length === 0 && <li className="py-8 text-center text-sm text-slate-400">Nenhuma atribuição registrada ainda.</li>}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- IA (texto + geração de áudio) ---------------- */
// Modelos baratos disponíveis (preço aproximado por milhão de tokens/segundos de áudio,
// conferir sempre em https://deepinfra.com/models antes de usar em produção).
const TEXT_MODELS = [
  { value: "meta-llama/Meta-Llama-3.1-8B-Instruct", label: "8B Instruct (mais barato — não usa funções de forma confiável)" },
  { value: "meta-llama/Meta-Llama-3.1-8B-Instruct-Turbo", label: "8B Instruct Turbo (recomendado — usa funções bem)" },
  { value: "meta-llama/Llama-3.3-70B-Instruct", label: "70B Instruct (mais forte, usa funções bem)" },
  { value: "anthropic/claude-haiku-4-5", label: "Claude Haiku 4.5 (Anthropic, ~25x mais caro que o Llama 70B)" },
  { value: "deepseek-ai/DeepSeek-V3", label: "DeepSeek V3" },
  { value: "deepseek-ai/DeepSeek-V3-0324", label: "DeepSeek V3 (0324)" },
  { value: "deepseek-ai/DeepSeek-V3.1", label: "DeepSeek V3.1" },
  { value: "deepseek-ai/DeepSeek-V3.1-Terminus", label: "DeepSeek V3.1 Terminus" },
  { value: "deepseek-ai/DeepSeek-V3.2", label: "DeepSeek V3.2 (mais recente da linha V3)" },
  { value: "deepseek-ai/DeepSeek-V4-Flash", label: "DeepSeek V4 Flash (rápido e barato)" },
  { value: "deepseek-ai/DeepSeek-V4-Pro", label: "DeepSeek V4 Pro (mais forte da linha)" },
  { value: "deepseek-ai/DeepSeek-R1-0528", label: "DeepSeek R1 (raciocínio, mais lento)" },
  { value: "google/gemini-1.5-flash-8b", label: "Gemini 1.5 Flash 8B (mais barato da linha Gemini)" },
  { value: "google/gemini-1.5-flash", label: "Gemini 1.5 Flash" },
  { value: "google/gemini-2.5-flash", label: "Gemini 2.5 Flash" },
  { value: "google/gemini-2.5-pro", label: "Gemini 2.5 Pro" },
  { value: "google/gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite" },
  { value: "google/gemini-3.1-pro", label: "Gemini 3.1 Pro (mais forte da linha Gemini)" },
  { value: "google/gemini-3.5-flash", label: "Gemini 3.5 Flash (mais recente)" },
  { value: "Qwen/Qwen3-235B-A22B-Instruct-2507", label: "Qwen3 235B Instruct (recomendado — segue regras longas, usa funções, ~US$ 0,35 a cada 1.000 respostas)" },
];
const TTS_MODELS = [
  { value: "ResembleAI/chatterbox-turbo", label: "Chatterbox Turbo (recomendado — fala português, rápido)" },
  { value: "ResembleAI/chatterbox-multilingual", label: "Chatterbox Multilingual (mais lento, ~18s)" },
  { value: "hexgrad/Kokoro-82M", label: "Kokoro 82M (mais barato, só inglês)" },
  { value: "canopylabs/orpheus-3b-0.1-ft", label: "Orpheus 3B" },
];
// Vozes do Kokoro (modelo majoritariamente treinado em inglês — a pronúncia em
// português pode sair com sotaque. Teste e troque se não gostar do resultado.)
const KOKORO_VOICES = [
  { value: "af_bella", label: "Bella (feminina)" },
  { value: "af_nicole", label: "Nicole (feminina)" },
  { value: "af_sarah", label: "Sarah (feminina)" },
  { value: "af_sky", label: "Sky (feminina)" },
  { value: "am_adam", label: "Adam (masculina)" },
  { value: "am_michael", label: "Michael (masculina)" },
  { value: "bf_emma", label: "Emma (feminina, sotaque britânico)" },
  { value: "bm_george", label: "George (masculina, sotaque britânico)" },
];

// Popup em tela grande pra escrever/editar o prompt da IA com mais espaço
function PromptModal({ value, onChange, onClose }) {
  const [draft, setDraft] = useState(value);

  function apply() {
    onChange(draft);
    onClose();
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-white rounded-xl w-full max-w-3xl h-[80vh] flex flex-col shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
          <h3 className="font-semibold text-slate-800">Prompt da IA</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
        </div>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          autoFocus
          placeholder="Ex.: Você é a assistente virtual da Controller, uma empresa de microcrédito. Responda de forma educada e objetiva, tire dúvidas sobre empréstimos e parcelas, e nunca prometa valores ou prazos sem confirmar com um atendente humano…"
          className="flex-1 w-full text-sm px-5 py-4 outline-none resize-none"
        />
        <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2 shrink-0">
          <button onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 px-3 py-1.5">
            Cancelar
          </button>
          <button
            onClick={apply}
            className="bg-emerald-500 text-white rounded-lg px-4 py-1.5 text-sm hover:bg-emerald-600"
          >
            Aplicar
          </button>
        </div>
      </div>
    </div>
  );
}

// Interruptor geral: liga/desliga a IA pra TODOS os leads de uma vez (nem
// responde, nem move etapa sozinha) — diferente do "IA ligada/desligada" de
// cada lead (esse é individual). Pra quando a decisão é "por enquanto é tudo
// manual" e não faz sentido desconfigurar cada agente pra isso.
function InterruptorGlobalIa() {
  const [pausada, setPausada] = useState(null); // null = ainda carregando
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((d) => setPausada(!!d?.iaGlobalPausada)).catch(() => setPausada(false));
  }, []);

  async function alternar() {
    const novo = !pausada;
    setSalvando(true);
    setPausada(novo);
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ iaGlobalPausada: novo }),
    }, "salvar");
    // Falhou: volta o botão ao estado real (antes a tela dizia "IA desligada pra todo mundo" e a IA continuava respondendo).
    if (!_r) setPausada(!novo);
    setSalvando(false);
  }

  return (
    <div className={`rounded-2xl border shadow-sm p-5 flex items-center justify-between gap-4 ${pausada ? "bg-red-50 border-red-200" : "bg-white border-slate-200/70"}`}>
      <div>
        <h2 className="font-semibold text-slate-800">
          IA {pausada ? "desligada pra todo mundo" : "ligada"}
        </h2>
        <p className="text-xs text-slate-500 mt-1 max-w-md">
          {pausada
            ? "Nenhum lead recebe resposta automática nem tem etapa movida sozinha — tudo manual até religar aqui."
            : "Cada agente/lead segue as próprias regras normalmente. Desligue aqui só se quiser parar TUDO de uma vez, pra todo mundo."}
        </p>
      </div>
      <button
        onClick={alternar}
        disabled={pausada === null || salvando}
        className={`shrink-0 text-sm font-medium rounded-full px-4 py-2 disabled:opacity-50 ${
          pausada ? "bg-red-600 text-white hover:bg-red-700" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
        }`}
      >
        {pausada === null ? "…" : pausada ? "Religar IA" : "Desligar tudo"}
      </button>
    </div>
  );
}

// Mensagem inicial automática: lead novo escreve pela 1ª vez → recebe a mensagem
// pronta escolhida. Regra fixa (não usa IA), com interruptor próprio.
function MensagemInicialAuto() {
  const [cfg, setCfg] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [numeros, setNumeros] = useState([]);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((d) => setCfg({
      mensagemInicialAtiva: !!d?.mensagemInicialAtiva,
      mensagemInicialTitulo: d?.mensagemInicialTitulo || "1 - Mensagem inicial",
      mensagemInicialInstancia: d?.mensagemInicialInstancia || "",
    })).catch(() => {});
    fetch("/api/templates?todos=1").then((r) => r.json()).then((t) => setTemplates(Array.isArray(t) ? t : [])).catch(() => {});
    fetch("/api/numbers").then((r) => r.json()).then((n) => setNumeros(Array.isArray(n) ? n : [])).catch(() => {});
  }, []);

  async function salvar(novo) {
    const anterior = cfg;
    setCfg(novo);
    setSalvando(true);
    const _r = await fetchAvisando("/api/config", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(novo) }, "salvar");
    if (!_r) setCfg(anterior); // falhou: a tela volta para o que está gravado de verdade
    setSalvando(false);
  }
  if (!cfg) return null;

  return (
    <div className="rounded-2xl border border-slate-200/70 bg-white shadow-sm p-5 space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold text-slate-800">Mensagem inicial automática</h2>
          <p className="text-xs text-slate-500 mt-1 max-w-md">Toda vez que um lead novo escreve pela primeira vez, recebe esta mensagem pronta. Não usa IA e funciona mesmo com a IA desligada acima.</p>
        </div>
        <button
          onClick={() => salvar({ ...cfg, mensagemInicialAtiva: !cfg.mensagemInicialAtiva })}
          disabled={salvando}
          className={`shrink-0 text-sm font-medium rounded-full px-4 py-2 disabled:opacity-50 ${cfg.mensagemInicialAtiva ? "bg-emerald-500 text-white hover:bg-emerald-600" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}
        >
          {cfg.mensagemInicialAtiva ? "Ligada" : "Desligada"}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-xs text-slate-400">Mensagem</span>
          <select value={cfg.mensagemInicialTitulo} onChange={(e) => salvar({ ...cfg, mensagemInicialTitulo: e.target.value })} className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400">
            {!templates.some((t) => t.title === cfg.mensagemInicialTitulo) && <option value={cfg.mensagemInicialTitulo}>{cfg.mensagemInicialTitulo}</option>}
            {templates.map((t) => (<option key={t.id} value={t.title}>{t.title}</option>))}
          </select>
        </label>
        <label className="block">
          <span className="text-xs text-slate-400">Só no número</span>
          <select value={cfg.mensagemInicialInstancia} onChange={(e) => salvar({ ...cfg, mensagemInicialInstancia: e.target.value })} className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400">
            <option value="">Todos os números</option>
            {numeros.map((n) => (<option key={n.id} value={n.instance}>{n.label}</option>))}
          </select>
        </label>
      </div>
    </div>
  );
}

// Integração com Meta Lead Ads (Facebook/Instagram — formulários instantâneos).
// Deixado pronto pro Renato conectar depois, sem precisar mexer em código:
// cria o App no Meta for Developers, vincula a Página, gera o token de
// Página com permissão leads_retrieval, e cola os 3 campos abaixo. A URL de
// callback e o Verify Token (gerados automaticamente) vão no formulário de
// Webhooks do App, assinando o campo "leadgen" da Página.
function MetaAdsConfig() {
  const [form, setForm] = useState({ metaAdsAppSecret: "", metaAdsPageId: "", metaAdsPageToken: "", metaAdsNumeroId: "" });
  const [verifyToken, setVerifyToken] = useState("");
  const [numeros, setNumeros] = useState([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copiado, setCopiado] = useState("");

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((d) => {
      setForm({
        metaAdsAppSecret: d?.metaAdsAppSecret === "***" ? "" : d?.metaAdsAppSecret || "",
        metaAdsPageId: d?.metaAdsPageId || "",
        metaAdsPageToken: d?.metaAdsPageToken === "***" ? "" : d?.metaAdsPageToken || "",
        metaAdsNumeroId: d?.metaAdsNumeroId || "",
      });
      setVerifyToken(d?.metaAdsVerifyToken || "");
    }).catch(() => {});
    fetch("/api/numbers").then((r) => r.json()).then((n) => setNumeros(Array.isArray(n) ? n : [])).catch(() => {});
  }, []);

  const callbackUrl = typeof window !== "undefined" ? `${window.location.origin}/api/webhook/meta-leads` : "";

  async function copiar(texto, chave) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(chave);
      setTimeout(() => setCopiado(""), 1500);
    } catch {}
  }

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    }, "salvar");
    if (!_r) { setSaving(false); return; }
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <form onSubmit={save} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 max-w-lg space-y-4">
      <div>
        <h2 className="font-semibold text-slate-800">Meta Ads — formulários instantâneos</h2>
        <p className="text-xs text-slate-400 mt-1">
          Conecta os anúncios de geração de cadastro (Instant Forms) do Facebook/Instagram: assim que alguém preenche
          o formulário na Meta, um card novo aparece direto no funil, sem precisar do cliente mandar mensagem primeiro.
        </p>
      </div>

      <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 space-y-2.5">
        <p className="text-[11px] font-medium text-slate-500">1. No Meta for Developers, configure o Webhook do App com:</p>
        <div className="space-y-1.5">
          <span className="text-[11px] text-slate-400">URL de callback</span>
          <div className="flex items-center gap-1.5">
            <code className="flex-1 min-w-0 truncate text-xs bg-white border border-slate-200 rounded px-2 py-1.5">{callbackUrl}</code>
            <button type="button" onClick={() => copiar(callbackUrl, "url")} className="shrink-0 text-xs text-emerald-600 hover:underline">
              {copiado === "url" ? "Copiado ✓" : "Copiar"}
            </button>
          </div>
        </div>
        <div className="space-y-1.5">
          <span className="text-[11px] text-slate-400">Verify Token</span>
          <div className="flex items-center gap-1.5">
            <code className="flex-1 min-w-0 truncate text-xs bg-white border border-slate-200 rounded px-2 py-1.5">{verifyToken || "carregando…"}</code>
            <button type="button" onClick={() => copiar(verifyToken, "token")} className="shrink-0 text-xs text-emerald-600 hover:underline">
              {copiado === "token" ? "Copiado ✓" : "Copiar"}
            </button>
          </div>
        </div>
        <p className="text-[11px] text-slate-400">Assine o campo <strong>leadgen</strong> da Página conectada ao App.</p>
      </div>

      <p className="text-[11px] font-medium text-slate-500">2. Cole as credenciais do App/Página:</p>
      <Field label="App Secret" value={form.metaAdsAppSecret} onChange={(v) => setForm((f) => ({ ...f, metaAdsAppSecret: v }))} placeholder="Definições do App → Básico" />
      <Field label="ID da Página" value={form.metaAdsPageId} onChange={(v) => setForm((f) => ({ ...f, metaAdsPageId: v }))} placeholder="ex.: 102938475..." />
      <Field label="Token de acesso da Página" value={form.metaAdsPageToken} onChange={(v) => setForm((f) => ({ ...f, metaAdsPageToken: v }))} placeholder="com permissão leads_retrieval" />

      <label className="block">
        <span className="text-xs font-medium text-slate-500">Novo lead da Meta entra atribuído a</span>
        <select
          value={form.metaAdsNumeroId}
          onChange={(e) => setForm((f) => ({ ...f, metaAdsNumeroId: e.target.value }))}
          className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400"
        >
          <option value="">— Nenhum (fica sem responsável) —</option>
          {numeros.map((n) => (
            <option key={n.id} value={n.id}>{n.label}</option>
          ))}
        </select>
      </label>

      <button
        disabled={saving}
        className="bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm hover:bg-emerald-600 disabled:opacity-50"
      >
        {saving ? "Salvando…" : saved ? "Salvo ✓" : "Salvar"}
      </button>
    </form>
  );
}

// Tokens dos provedores de IA (texto/transcrição na DeepInfra; voz opcionalmente
// em Fish Audio ou ElevenLabs — cada agente escolhe qual usar).
function TokenDeepInfra() {
  const [tokens, setTokens] = useState({ deepinfraApiKey: "", fishAudioApiKey: "", elevenLabsApiKey: "", cattaApiKey: "", wavoipToken: "", hasosApiKey: "", dapiApiKey: "", cattaAtivo: false });
  const [dapiTeste, setDapiTeste] = useState(null); // { carregando } | { ok, sessoes } | { ok:false, error }
  const [catta, setCatta] = useState(null); // { ok, creditos, podeBuscar, situacao } | { ok:false, erro }
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saldo, setSaldo] = useState(null); // { ok, saldo, usoRecente } | { ok:false, error }

  useEffect(() => {
    fetch("/api/config").then((r) => r.json()).then((d) => {
      setTokens({
        deepinfraApiKey: d?.deepinfraApiKey || "",
        fishAudioApiKey: d?.fishAudioApiKey || "",
        elevenLabsApiKey: d?.elevenLabsApiKey || "",
        cattaApiKey: d?.cattaApiKey || "",
        wavoipToken: d?.wavoipToken || "",
        hasosApiKey: d?.hasosApiKey || "",
        dapiApiKey: d?.dapiApiKey || "",
        cattaAtivo: !!d?.cattaAtivo,
      });
    }).catch(() => {});
  }, []);

  const loadSaldo = useCallback(() => {
    fetch("/api/config/deepinfra-saldo").then((r) => r.json()).then(setSaldo).catch(() => setSaldo({ ok: false, error: "Falha ao consultar." }));
  }, []);
  useEffect(() => { loadSaldo(); }, [loadSaldo]);
  const testarCatta = useCallback(() => {
    setCatta({ carregando: true });
    fetch("/api/catta/status").then((r) => r.json()).then(setCatta).catch(() => setCatta({ ok: false, erro: "Falha ao consultar." }));
  }, []);

  async function save(e) {
    e.preventDefault();
    setSaving(true);
    const _r = await fetchAvisando("/api/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(tokens),
    }, "salvar");
    if (!_r) { setSaving(false); return; }
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
    loadSaldo();
  }

  return (
    <form onSubmit={save} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 max-w-lg space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h2 className="font-semibold text-slate-800">Tokens</h2>
        {saldo?.ok && (
          <div className="text-right shrink-0">
            <p className="text-[11px] text-slate-400">Saldo DeepInfra</p>
            <p className={`text-lg font-semibold ${saldo.saldo <= 1 ? "text-red-600" : "text-emerald-600"}`}>
              US$ {saldo.saldo.toFixed(2)}
            </p>
          </div>
        )}
      </div>
      {saldo && !saldo.ok && saldo.error && (
        <p className="text-xs text-amber-600">Saldo DeepInfra: {saldo.error}</p>
      )}
      <p className="text-xs text-slate-400">
        A primeira chave (<a href="https://deepinfra.com/dash" target="_blank" rel="noreferrer" className="underline text-emerald-600">gerar aqui</a>) dá
        acesso a texto e transcrição — sempre necessária. As outras duas são opcionais: cada agente escolhe qual usar pra gerar a voz.
      </p>
      <Field label="API Key — texto/transcrição" value={tokens.deepinfraApiKey} onChange={(v) => setTokens((t) => ({ ...t, deepinfraApiKey: v }))} placeholder="di_..." />
      <Field label="API Key — Fish Audio (voz, opcional)" value={tokens.fishAudioApiKey} onChange={(v) => setTokens((t) => ({ ...t, fishAudioApiKey: v }))} placeholder="fa-..." />
      <Field label="API Key — ElevenLabs (voz, opcional)" value={tokens.elevenLabsApiKey} onChange={(v) => setTokens((t) => ({ ...t, elevenLabsApiKey: v }))} placeholder="sk_..." />
      <div className="border-t border-slate-100 pt-3 space-y-2">
        <p className="text-xs font-medium text-slate-600">D-API — ligar pelo WhatsApp (principal)</p>
        <p className="text-[11px] text-slate-400">
          Com a chave da <a href="https://d-api.cloud" target="_blank" rel="noreferrer" className="underline text-emerald-600">D-API</a> (Minha Conta → Perfil → Chave de API — <strong>não</strong> a que começa com pk_live_), o botão <strong>Ligar</strong> liga pelo WhatsApp direto no navegador, com gravação.
          Tem preferência sobre a Hasos. Cada número conectado na D-API faz 1 ligação por vez. Salve, depois clique em <strong>Ativar registro das ligações</strong>.
        </p>
        <Field label="Chave de API — D-API" value={tokens.dapiApiKey} onChange={(v) => setTokens((t) => ({ ...t, dapiApiKey: v }))} placeholder="chave da conta (64 caracteres)" />
        {tokens.dapiApiKey ? (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={async () => { setDapiTeste({ carregando: true }); setDapiTeste(await fetch("/api/dapi/configurar").then((r) => r.json()).catch(() => ({ ok: false, error: "Falha ao consultar." }))); }} className="text-[11px] px-2.5 py-1 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50">Testar chave</button>
            <button type="button" onClick={async () => { setDapiTeste({ carregando: true }); setDapiTeste(await fetch("/api/dapi/configurar", { method: "POST" }).then((r) => r.json()).catch(() => ({ ok: false, error: "Falha ao configurar." }))); }} className="text-[11px] px-2.5 py-1 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100">Ativar registro das ligações</button>
            {dapiTeste?.carregando && <span className="text-[11px] text-slate-400">Consultando…</span>}
            {dapiTeste && !dapiTeste.carregando && (
              <span className={`text-[11px] ${dapiTeste.ok ? "text-emerald-600" : "text-red-600"}`}>
                {dapiTeste.error || (dapiTeste.sessoes || []).map((x) => `${x.id}${x.phone ? " (" + x.phone + ")" : ""}${x.status ? " " + x.status.toLowerCase() : ""}${x.ok === false ? " — erro: " + x.erro : x.ok ? " — ok" : ""}`).join(" · ") || "Nenhum número na D-API."}
              </span>
            )}
          </div>
        ) : null}
      </div>
      <div className="border-t border-slate-100 pt-3 space-y-2">
        <p className="text-xs font-medium text-slate-600">Hasos — ligar pelo WhatsApp (reserva)</p>
        <p className="text-[11px] text-slate-400">
          Com a chave de API da <a href="https://hasos.com.br/settings/api-keys" target="_blank" rel="noreferrer" className="underline text-emerald-600">Hasos</a>, o botão <strong>Ligar</strong> do Chat liga pelo WhatsApp direto no navegador, escolhendo qual dos números conectados usar. Conecte os números no painel da Hasos (Dispositivos). Sem chave, o botão usa o Wavoip (se houver token) ou só abre a conversa no WhatsApp.
        </p>
        <Field label="Chave de API — Hasos" value={tokens.hasosApiKey} onChange={(v) => setTokens((t) => ({ ...t, hasosApiKey: v }))} placeholder="hs_live_..." />
        <Field label="Token do dispositivo — Wavoip (antigo, reserva)" value={tokens.wavoipToken} onChange={(v) => setTokens((t) => ({ ...t, wavoipToken: v }))} placeholder="XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX" />
        {tokens.hasosApiKey || tokens.dapiApiKey ? <LigacoesHasos aberta titulo="Ligações pelo WhatsApp (por dia)" /> : null}
      </div>
      <div className="border-t border-slate-100 pt-3 space-y-2">
        <p className="text-xs font-medium text-slate-600">Catta — dono do telefone dos contatos de referência</p>
        <p className="text-[11px] text-slate-400">
          Quando o lead entra em <strong>Análise</strong>, o sistema consulta cada telefone de referência na Catta e mostra o nome do dono (e CPF/CNPJ) na ficha.
          Cada número encontrado gasta 1 crédito; número não encontrado não gasta.
        </p>
        <Field label="API Key — Catta" value={tokens.cattaApiKey} onChange={(v) => setTokens((t) => ({ ...t, cattaApiKey: v }))} placeholder="chave da Catta" />
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={tokens.cattaAtivo} onChange={(e) => setTokens((t) => ({ ...t, cattaAtivo: e.target.checked }))} />
          Consultar automaticamente quando o lead entrar em Análise
        </label>
        <div className="flex items-center gap-3">
          <button type="button" onClick={testarCatta} className="text-xs rounded-full px-3 py-1 border border-sky-300 text-sky-700 hover:bg-sky-50">Testar conexão</button>
          {catta?.carregando && <span className="text-xs text-slate-400">Consultando…</span>}
          {catta && !catta.carregando && (catta.ok
            ? <span className="text-xs text-emerald-600">Conectado · {catta.creditos} crédito(s) · {catta.podeBuscar ? "pode buscar" : "busca indisponível (" + catta.situacao + ")"}</span>
            : <span className="text-xs text-amber-600">{catta.erro}</span>)}
        </div>
      </div>
      <button
        disabled={saving}
        className="bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm hover:bg-emerald-600 disabled:opacity-50"
      >
        {saving ? "Salvando…" : saved ? "Salvo ✓" : "Salvar"}
      </button>
    </form>
  );
}

// Fila do botão vermelho "erro da IA" no card da lead (ver ContactModal e
// schema SuporteIa) — cada item é um humano avisando que teve que corrigir
// algo que a IA entendeu/preencheu errado. Serve pra revisar e ajustar o
// prompt/lógica da IA, não é uma tarefa de atendimento do dia a dia.
function SuporteIaConfig() {
  const [itens, setItens] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [mostrarResolvidos, setMostrarResolvidos] = useState(false);
  const [notaPorId, setNotaPorId] = useState({});
  const [salvandoId, setSalvandoId] = useState(null);

  const carregar = useCallback(() => {
    setCarregando(true);
    fetch("/api/suporte-ia")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setItens(Array.isArray(d) ? d : []))
      .catch(() => setItens([]))
      .finally(() => setCarregando(false));
  }, []);
  useEffect(() => { carregar(); }, [carregar]);

  async function resolver(id) {
    setSalvandoId(id);
    const _r = await fetchAvisando(`/api/suporte-ia/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ resolvido: true, notaResolucao: notaPorId[id] || "" }),
    }, "salvar");

    setSalvandoId(null);
    carregar();
  }

  const visiveis = itens.filter((i) => mostrarResolvidos || !i.resolvido);
  const pendentes = itens.filter((i) => !i.resolvido).length;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-semibold text-slate-800">Suporte da IA</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Erros que a equipe reportou pelo botão vermelho no card da lead — o que a IA preencheu/entendeu errado
            e teve que ser corrigido na mão. Revisa aqui e ajusta o prompt/lógica pra não repetir.
          </p>
        </div>
        {pendentes > 0 && (
          <span className="shrink-0 text-xs font-medium bg-red-50 text-red-600 border border-red-200 rounded-full px-2.5 py-1">
            {pendentes} pendente{pendentes === 1 ? "" : "s"}
          </span>
        )}
      </div>
      <label className="flex items-center gap-1.5 text-xs text-slate-500">
        <input type="checkbox" checked={mostrarResolvidos} onChange={(e) => setMostrarResolvidos(e.target.checked)} />
        Mostrar já resolvidos
      </label>
      {carregando ? (
        <p className="text-xs text-slate-400">Carregando…</p>
      ) : visiveis.length === 0 ? (
        <p className="text-xs text-slate-400">Nenhum erro reportado{mostrarResolvidos ? "" : " (ou está tudo resolvido)"}.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {visiveis.map((item) => (
            <li key={item.id} className="py-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium text-slate-700">
                  {item.contact?.name || "Sem nome"}
                  {item.contact?.phone && <span className="text-slate-400 font-normal"> — {item.contact.phone}</span>}
                </span>
                <span className="text-[11px] text-slate-400 shrink-0">
                  {new Date(item.createdAt).toLocaleString("pt-BR")}{item.criadoPor ? ` · ${item.criadoPor}` : ""}
                </span>
              </div>
              {item.descricao && <p className="text-xs text-slate-600">{item.descricao}</p>}
              {item.resolvido ? (
                <p className="text-[11px] text-emerald-600">
                  ✓ Resolvido por {item.resolvidoPor} em {new Date(item.resolvidoEm).toLocaleString("pt-BR")}
                  {item.notaResolucao && <> — {item.notaResolucao}</>}
                </p>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    value={notaPorId[item.id] || ""}
                    onChange={(e) => setNotaPorId((n) => ({ ...n, [item.id]: e.target.value }))}
                    placeholder="O que foi ajustado na IA? (opcional)"
                    className="flex-1 text-xs border border-slate-200 rounded px-2 py-1 outline-none focus:border-emerald-400"
                  />
                  <button
                    onClick={() => resolver(item.id)}
                    disabled={salvandoId === item.id}
                    className="shrink-0 text-xs bg-emerald-500 text-white rounded px-2.5 py-1 hover:bg-emerald-600 disabled:opacity-50"
                  >
                    {salvandoId === item.id ? "…" : "Marcar resolvido"}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const TTS_PROVIDERS = [
  { value: "deepinfra", label: "DeepInfra (mesmo token de texto)" },
  { value: "fishaudio", label: "Fish Audio" },
  { value: "elevenlabs", label: "ElevenLabs" },
];

const emptyAgent = {
  name: "", prompt: "", textModel: "Qwen/Qwen3-235B-A22B-Instruct-2507",
  ttsProvider: "deepinfra", ttsModel: TTS_MODELS[0].value, ttsVoice: KOKORO_VOICES[0].value,
  modoResposta: "espelho",
  toolSendContact: false, toolContactName: "", toolContactPhone: "",
  toolSendTemplate: false, toolMoveStage: false, toolSaveCadastro: false, stopAtStageId: "",
};

// Vários agentes de IA — cada um com prompt/modelos próprios. Cada número (aba
// Números) escolhe qual agente atende, ou nenhum.
function AgentesIa() {
  const [agents, setAgents] = useState([]);
  const [stages, setStages] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [form, setForm] = useState(emptyAgent);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [agentError, setAgentError] = useState("");
  const [promptModalOpen, setPromptModalOpen] = useState(false);
  const [newAgentModalOpen, setNewAgentModalOpen] = useState(false);
  const [editModalOpen, setEditModalOpen] = useState(false);

  const load = useCallback(async () => {
    const [list, st] = await Promise.all([
      fetch("/api/ia/agents").then((r) => r.json()).catch(() => []),
      fetch("/api/stages?leve=1").then((r) => r.json()).catch(() => []),
    ]);
    setAgents(Array.isArray(list) ? list : []);
    setStages(Array.isArray(st) ? st.map((s) => ({ id: s.id, name: s.name })) : []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function selectAgent(id) {
    setSelectedId(id);
    setEditModalOpen(true);
    const a = await fetch(`/api/ia/agents/${id}`).then((r) => r.json());
    setForm({
      name: a.name || "",
      prompt: a.prompt || "",
      textModel: a.textModel || TEXT_MODELS[0].value,
      ttsProvider: a.ttsProvider || "deepinfra",
      ttsModel: a.ttsModel || TTS_MODELS[0].value,
      ttsVoice: a.ttsVoice || (a.ttsProvider === "deepinfra" || !a.ttsProvider ? KOKORO_VOICES[0].value : ""),
      modoResposta: a.modoResposta || "espelho",
      toolSendContact: !!a.toolSendContact,
      toolContactName: a.toolContactName || "",
      toolContactPhone: a.toolContactPhone || "",
      toolSendTemplate: !!a.toolSendTemplate,
      toolMoveStage: !!a.toolMoveStage,
      toolSaveCadastro: !!a.toolSaveCadastro,
      stopAtStageId: a.stopAtStageId || "",
    });
  }

  async function createAgent(name) {
    const a = await fetch("/api/ia/agents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    }).then((r) => r.json());
    await load();
    selectAgent(a.id);
  }

  async function removeAgent(id) {
    if (!confirm("Excluir este agente? Números que o usam ficarão sem IA.")) return;
    const _r = await fetchAvisando(`/api/ia/agents/${id}`, { method: "DELETE" }, "excluir");

    if (selectedId === id) { setSelectedId(null); setForm(emptyAgent); }
    load();
  }

  // Item 141: duplicar agente — cria um novo com o mesmo prompt/config, só
  // muda o nome, pra usar de ponto de partida sem reconfigurar tudo de novo.
  const [duplicando, setDuplicando] = useState(false);
  async function duplicarAgent(id) {
    setDuplicando(true);
    const original = await fetch(`/api/ia/agents/${id}`).then((r) => r.json());
    const novo = await fetch("/api/ia/agents", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: `${original.name} (cópia)` }),
    }).then((r) => r.json());
    const _r = await fetchAvisando(`/api/ia/agents/${novo.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: original.prompt || "",
        textModel: original.textModel || undefined,
        ttsProvider: original.ttsProvider || undefined,
        ttsModel: original.ttsModel || undefined,
        ttsVoice: original.ttsVoice || undefined,
        modoResposta: original.modoResposta || undefined,
        toolSendContact: !!original.toolSendContact,
        toolContactName: original.toolContactName || "",
        toolContactPhone: original.toolContactPhone || "",
        toolSendTemplate: !!original.toolSendTemplate,
        toolMoveStage: !!original.toolMoveStage,
        toolSaveCadastro: !!original.toolSaveCadastro,
        stopAtStageId: original.stopAtStageId || "",
      }),
    }, "salvar");

    setDuplicando(false);
    await load();
    selectAgent(novo.id);
  }

  async function save(e) {
    e.preventDefault();
    if (!selectedId) return;
    setAgentError("");
    let body = form;
    if (form.toolSendContact && form.toolContactPhone.trim()) {
      // Corrige a digitação sozinho, igual às mensagens prontas de contato.
      const normalized = normalizeBrPhone(form.toolContactPhone);
      if (!normalized) {
        setAgentError('Telefone do contato inválido — use DDD + número (ex.: 11948528114 ou 5511948528114).');
        return;
      }
      body = { ...form, toolContactPhone: normalized };
    }
    setSaving(true);
    const _r = await fetchAvisando(`/api/ia/agents/${selectedId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, "salvar");
    if (!_r) { setSaving(false); return; }
    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
    load();
  }

  return (
    <>
      {/* Lista compacta — clicar num agente abre o modal de edição */}
      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <SectionHeader icon="robo" title="Agentes" />
          <button onClick={() => setNewAgentModalOpen(true)} className="flex items-center gap-1 text-xs font-medium text-emerald-600 hover:text-emerald-700 border border-emerald-200 rounded-lg px-3 py-1.5">
            + Novo
          </button>
        </div>
        <ul className="space-y-2">
          {agents.map((a) => (
            <li key={a.id}>
              <button
                onClick={() => selectAgent(a.id)}
                className="w-full flex items-center gap-3 p-3 text-left rounded-xl border border-slate-100 hover:border-slate-200 hover:bg-slate-50 transition-colors"
              >
                <span className="w-9 h-9 rounded-full bg-violet-100 text-violet-600 flex items-center justify-center shrink-0"><Icone nome="robo" className="w-4.5 h-4.5" /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-700 truncate">{a.name}</p>
                  <span className="text-[11px] text-emerald-600">Ativo</span>
                </div>
                <span className="text-slate-300 shrink-0">›</span>
              </button>
            </li>
          ))}
          {agents.length === 0 && (
            <li className="py-8 text-center text-sm text-slate-400">
              <p className="flex justify-center mb-2 text-slate-300"><Icone nome="robo" className="w-9 h-9" /></p>
              Nenhum agente ainda. Crie um pra automatizar o atendimento.
            </li>
          )}
        </ul>
      </div>

      {newAgentModalOpen && (
        <NewAgentModal
          onCreate={(name) => { setNewAgentModalOpen(false); createAgent(name); }}
          onClose={() => setNewAgentModalOpen(false)}
        />
      )}

      {/* Modal de edição do agente */}
      {editModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4" onClick={() => setEditModalOpen(false)}>
          <div
            className="bg-white rounded-2xl shadow-xl w-full max-w-4xl max-h-[88vh] overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2">
                <Icone nome="robo" className="w-4.5 h-4.5" />
                <h3 className="font-semibold text-slate-800">Editar agente</h3>
              </div>
              <button onClick={() => setEditModalOpen(false)} className="text-slate-400 hover:text-slate-600 text-xl leading-none">×</button>
            </div>

            <div className="grid md:grid-cols-[220px_minmax(0,1fr)] gap-0 overflow-y-auto thin-scroll">
              <div className="border-r border-slate-100 p-3">
                <div className="flex items-center justify-between mb-2 px-1">
                  <h4 className="font-medium text-slate-800 text-sm">Agentes</h4>
                  <button onClick={() => setNewAgentModalOpen(true)} className="text-xs text-emerald-600 hover:text-emerald-700 font-medium">+ Novo</button>
                </div>
                <ul className="space-y-0.5">
                  {agents.map((a) => (
                    <li key={a.id}>
                      <button
                        onClick={() => selectAgent(a.id)}
                        className={`w-full text-left px-2 py-2 rounded text-sm truncate ${selectedId === a.id ? "bg-emerald-50 text-emerald-700" : "text-slate-600 hover:bg-slate-50"}`}
                      >
                        {a.name}
                      </button>
                    </li>
                  ))}
                  {agents.length === 0 && <li className="text-xs text-slate-400 px-2 py-2">Nenhum agente ainda.</li>}
                </ul>
              </div>

              {selectedId ? (
        <form onSubmit={save} className="p-5 space-y-3">
          <Field label="Nome do agente" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} placeholder="Ex.: Atendimento comercial" />

          <label className="block">
            <span className="text-xs text-slate-400">Modelo Llama (texto)</span>
            <select
              value={form.textModel}
              onChange={(e) => setForm((f) => ({ ...f, textModel: e.target.value }))}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
            >
              {TEXT_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </label>

          <label className="block">
            <span className="text-xs text-slate-400">Provedor de voz (TTS)</span>
            <select
              value={form.ttsProvider}
              onChange={(e) => setForm((f) => ({ ...f, ttsProvider: e.target.value, ttsVoice: "" }))}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
            >
              {TTS_PROVIDERS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>

          {form.ttsProvider === "deepinfra" && (
            <>
              <label className="block">
                <span className="text-xs text-slate-400">Modelo de áudio/voz</span>
                <select
                  value={form.ttsModel}
                  onChange={(e) => setForm((f) => ({ ...f, ttsModel: e.target.value }))}
                  className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                >
                  {TTS_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                </select>
              </label>

              {form.ttsModel === "hexgrad/Kokoro-82M" && (
                <label className="block">
                  <span className="text-xs text-slate-400">Voz</span>
                  <select
                    value={form.ttsVoice}
                    onChange={(e) => setForm((f) => ({ ...f, ttsVoice: e.target.value }))}
                    className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
                  >
                    {KOKORO_VOICES.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                  </select>
                  <p className="text-xs text-slate-400 mt-1">
                    Esse modelo é majoritariamente treinado em inglês — em português a pronúncia pode sair com sotaque. Teste e troque a voz se não gostar.
                  </p>
                </label>
              )}
            </>
          )}

          {form.ttsProvider === "fishaudio" && (
            <Field
              label="ID da voz (reference_id)"
              value={form.ttsVoice}
              onChange={(v) => setForm((f) => ({ ...f, ttsVoice: v }))}
              placeholder="Copie da página do modelo de voz em fish.audio"
            />
          )}

          {form.ttsProvider === "elevenlabs" && (
            <Field
              label="Voice ID"
              value={form.ttsVoice}
              onChange={(v) => setForm((f) => ({ ...f, ttsVoice: v }))}
              placeholder="Copie da biblioteca de vozes em elevenlabs.io"
            />
          )}

          <label className="block">
            <span className="text-xs text-slate-400 flex items-center justify-between">
              Prompt (instruções de como este agente deve atender)
              <button
                type="button"
                onClick={() => setPromptModalOpen(true)}
                className="text-emerald-600 hover:text-emerald-700 font-medium normal-case"
              >
                ⤢ Expandir
              </button>
            </span>
            <textarea
              value={form.prompt}
              onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))}
              rows={6}
              placeholder="Ex.: Você é a assistente virtual da Controller, uma empresa de microcrédito. Responda de forma educada e objetiva…"
              className="mt-0.5 w-full text-sm border border-slate-200 rounded px-2 py-1.5 outline-none focus:border-emerald-400 resize-none"
            />
          </label>

          {promptModalOpen && (
            <PromptModal
              value={form.prompt}
              onChange={(v) => setForm((f) => ({ ...f, prompt: v }))}
              onClose={() => setPromptModalOpen(false)}
            />
          )}

          <label className="block">
            <span className="text-xs text-slate-400">Formato da resposta</span>
            <select
              value={form.modoResposta}
              onChange={(e) => setForm((f) => ({ ...f, modoResposta: e.target.value }))}
              className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
            >
              <option value="espelho">Espelhar o cliente (áudio → áudio, texto → texto)</option>
              <option value="texto">Sempre responder por texto</option>
              <option value="audio">Sempre responder por áudio</option>
            </select>
          </label>

          <div className="border-t border-slate-100 pt-3 space-y-3">
            <h3 className="text-sm font-medium text-slate-700">Funções (a IA decide sozinha quando usar)</h3>
            {(form.toolSendContact || form.toolSendTemplate || form.toolMoveStage) && form.textModel === TEXT_MODELS[0].value && (
              <p className="text-xs text-amber-600 bg-amber-50 rounded px-2 py-1.5">
                <Icone nome="alerta" className="w-3.5 h-3.5 inline-block align-text-bottom" /> O modelo "8B Instruct" (padrão) não chama funções de forma confiável — troque pro "8B Instruct Turbo" ou "70B Instruct" acima.
              </p>
            )}

            <div className="space-y-1.5">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={form.toolSendContact}
                  onChange={(e) => setForm((f) => ({ ...f, toolSendContact: e.target.checked }))}
                  className="rounded"
                />
                <span className="text-sm text-slate-700">Enviar contato (vCard)</span>
              </label>
              {form.toolSendContact && (
                <div className="pl-6 grid grid-cols-2 gap-2">
                  <Field label="Nome do contato" value={form.toolContactName} onChange={(v) => setForm((f) => ({ ...f, toolContactName: v }))} placeholder="Ex.: Suporte" />
                  <Field label="Telefone" value={form.toolContactPhone} onChange={(v) => setForm((f) => ({ ...f, toolContactPhone: v }))} placeholder="5511999998888" />
                </div>
              )}
            </div>

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.toolSendTemplate}
                onChange={(e) => setForm((f) => ({ ...f, toolSendTemplate: e.target.checked }))}
                className="rounded"
              />
              <span className="text-sm text-slate-700">Enviar mensagem pronta (inclui áudios pré-gravados)</span>
            </label>
            {form.toolSendTemplate && (
              <p className="text-xs text-slate-400 pl-6 -mt-1">
                A IA escolhe pelo título exato cadastrado em{" "}
                <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("configuracoes:tab", { detail: "mensagens" }))} className="underline text-emerald-600">
                  Mensagens prontas
                </button>. Dê títulos claros pra ela escolher certo (ex.: "Áudio explicando taxas").
              </p>
            )}

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.toolMoveStage}
                onChange={(e) => setForm((f) => ({ ...f, toolMoveStage: e.target.checked }))}
                className="rounded"
              />
              <span className="text-sm text-slate-700">Mudar a etapa do lead no funil (Kanban)</span>
            </label>

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.toolSaveCadastro}
                onChange={(e) => setForm((f) => ({ ...f, toolSaveCadastro: e.target.checked }))}
                className="rounded"
              />
              <span className="text-sm text-slate-700">Salvar dados da ficha cadastral (nome, CPF, endereço, CNPJ, placa)</span>
            </label>
            {form.toolSaveCadastro && (
              <p className="text-xs text-slate-400 pl-6 -mt-1">
                A IA só grava o que o cliente escreveu em texto — não analisa nem confere documento, isso continua sendo revisão manual.
              </p>
            )}

            <label className="block">
              <span className="text-xs text-slate-400">Parar de responder a partir de qual etapa</span>
              <select
                value={form.stopAtStageId}
                onChange={(e) => setForm((f) => ({ ...f, stopAtStageId: e.target.value }))}
                className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 bg-white outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
              >
                <option value="">— Nunca parar (sempre responde) —</option>
                {stages.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
              <p className="text-xs text-slate-400 mt-1">
                Quando o lead entrar nesta etapa (ou qualquer etapa depois dela no funil), a IA para de responder — o atendimento vira 100% humano a partir daí.
              </p>
            </label>
          </div>

          <p className="text-xs text-slate-400 border-t border-slate-100 pt-3">
            Escolha em quais números este (ou outro) agente vai atender na aba{" "}
            <button type="button" onClick={() => window.dispatchEvent(new CustomEvent("configuracoes:tab", { detail: "numeros" }))} className="underline text-emerald-600">
              Números
            </button>.
          </p>

          {agentError && <p className="text-xs text-red-500">{agentError}</p>}
          <div className="flex gap-2">
            <button
              disabled={saving}
              className="bg-emerald-500 text-white rounded-lg px-4 py-2 text-sm hover:bg-emerald-600 disabled:opacity-50"
            >
              {saving ? "Salvando…" : saved ? "Salvo ✓" : "Salvar"}
            </button>
            <button type="button" disabled={duplicando} onClick={() => duplicarAgent(selectedId)} className="text-sm text-slate-500 hover:text-slate-700 px-3 disabled:opacity-50">
              {duplicando ? "Duplicando…" : "Duplicar agente"}
            </button>
            <button type="button" onClick={() => removeAgent(selectedId)} className="text-sm text-red-400 hover:text-red-600 px-3">
              Excluir agente
            </button>
          </div>
        </form>
              ) : (
                <div className="p-5 flex items-center justify-center text-sm text-slate-400">
                  Selecione ou crie um agente para editar
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// Popup pra dar nome a um agente novo (em vez do prompt() nativo do navegador)
function NewAgentModal({ onCreate, onClose }) {
  const [name, setName] = useState("");

  function submit(e) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    onCreate(trimmed);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        className="bg-white rounded-xl w-full max-w-sm shadow-xl p-5 space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-semibold text-slate-800">Novo agente</h3>
        <label className="block">
          <span className="text-xs text-slate-400">Nome do agente</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
            placeholder="Ex.: Atendimento comercial"
            className="mt-0.5 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
          />
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="text-sm text-slate-500 hover:text-slate-700 px-3 py-1.5">
            Cancelar
          </button>
          <button
            disabled={!name.trim()}
            className="bg-emerald-500 text-white rounded-lg px-4 py-1.5 text-sm hover:bg-emerald-600 disabled:opacity-50"
          >
            Criar
          </button>
        </div>
      </form>
    </div>
  );
}

// Cabeçalho padrão de card: ícone em caixa colorida + título + subtítulo
function SectionHeader({ icon, title, subtitle }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
        <Icone nome={icon} className="w-4.5 h-4.5" />
      </span>
      <div className="min-w-0">
        <h2 className="font-semibold text-slate-800 truncate">{title}</h2>
        {subtitle && <p className="text-xs text-slate-400 truncate">{subtitle}</p>}
      </div>
    </div>
  );
}

function Field({ label, value, onChange, placeholder }) {
  return (
    <label className="block">
      <span className="text-xs font-medium text-slate-500">{label}</span>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full text-sm border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
      />
    </label>
  );
}

// Seletor com todos os estados do Brasil (checkbox múltiplo, pra um número
// poder atender mais de um estado). Armazena/recebe como string "SP,MG".
// Campo de texto da mensagem de cobrança automática, com botão de emoji
// (o mesmo picker usado em Mensagens prontas). Mantém estado local próprio
// pra poder inserir o emoji na posição do cursor e só salva ao sair do campo.
function MensagemCobrancaField({ value, onSave }) {
  const [texto, setTexto] = useState(value);
  const [showEmojis, setShowEmojis] = useState(false);
  const [emojiPos, setEmojiPos] = useState(null);
  const ref = useRef(null);

  useEffect(() => { setTexto(value); }, [value]);

  function inserirEmoji(emoji) {
    const el = ref.current;
    const start = el?.selectionStart ?? texto.length;
    const end = el?.selectionEnd ?? texto.length;
    const novo = texto.slice(0, start) + emoji + texto.slice(end);
    setTexto(novo);
    onSave(novo);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  }

  return (
    <label className="block">
      <div className="flex items-center justify-between">
        <span className="text-xs text-slate-400">Mensagem de cobrança</span>
        <div className="relative">
          <button
            type="button"
            title="Emoji"
            onClick={(e) => { setEmojiPos(posEmojiPicker(e.currentTarget.getBoundingClientRect())); setShowEmojis((v) => !v); }}
            className="w-6 h-6 rounded hover:bg-slate-200/60 text-sm text-slate-500"
          >
            🙂
          </button>
          {showEmojis && <EmojiPicker pos={emojiPos} onPick={inserirEmoji} onClose={() => setShowEmojis(false)} />}
        </div>
      </div>
      <textarea
        ref={ref}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onBlur={(e) => onSave(e.target.value)}
        placeholder="Ex.: Oi! Passando pra lembrar que sua parcela de hoje vence às 10h. Já pode fazer o pagamento?"
        rows={2}
        className="mt-0.5 w-full text-xs border border-slate-200 rounded-lg px-2.5 py-2 outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100 transition-shadow"
      />
    </label>
  );
}

function EstadosSeletor({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const saveTimer = useRef(null);
  // Estado local (não só derivado de `value`): cliques em sequência rápida
  // não podem se basear na prop antiga, senão o clique seguinte sobrescreve
  // o anterior antes do componente pai re-renderizar.
  const [selecionados, setSelecionados] = useState(() =>
    (value || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  );

  useEffect(() => {
    setSelecionados((value || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
  }, [value]);

  useEffect(() => {
    if (!open) return;
    function onClickFora(e) {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", onClickFora);
    return () => document.removeEventListener("mousedown", onClickFora);
  }, [open]);

  // Debounce: cliques rápidos em sequência só disparam 1 PATCH no final —
  // evita que 2 requisições concorrentes cheguem fora de ordem e uma
  // sobrescreva a outra no banco.
  function toggle(uf) {
    setSelecionados((atual) => {
      const novo = atual.includes(uf) ? atual.filter((s) => s !== uf) : [...atual, uf];
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => onChange(novo.join(",")), 500);
      return novo;
    });
  }

  return (
    <div className="relative mt-0.5" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full text-xs text-left border border-slate-200 rounded px-2 py-1 bg-white outline-none focus:border-emerald-400 truncate"
      >
        {selecionados.length ? selecionados.join(", ") : <span className="text-slate-400">Selecionar estados…</span>}
      </button>
      {open && (
        <div className="absolute z-20 mt-1 w-56 max-h-56 overflow-y-auto bg-white border border-slate-200 rounded-lg shadow-lg p-1.5 grid grid-cols-2 gap-x-2">
          {UF_LIST.map(({ uf, name }) => (
            <label key={uf} className="flex items-center gap-1.5 text-xs py-0.5 cursor-pointer hover:bg-slate-50 rounded px-1">
              <input
                type="checkbox"
                checked={selecionados.includes(uf)}
                onChange={() => toggle(uf)}
                className="accent-emerald-500"
              />
              <span className="truncate" title={name}>{uf}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}


function MetaCapiConfig() {
  const [f, setF] = useState({ ativo: false, datasetId: "", token: "", etapa: "Análise", evento: "LeadEmAnalise", testeCodigo: "" });
  const [temToken, setTemToken] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    fetch("/api/config/meta-capi").then((r) => r.json()).then((d) => {
      if (d && !d.error) { setF((x) => ({ ...x, ativo: d.ativo, datasetId: d.datasetId, etapa: d.etapa, evento: d.evento, testeCodigo: d.testeCodigo })); setTemToken(d.temToken); }
    }).catch(() => {});
  }, []);
  async function salvar(e) {
    e.preventDefault();
    const r = await fetch("/api/config/meta-capi", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    const d = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Salvo." : d.error || "Erro ao salvar.");
    if (r.ok && f.token) { setTemToken(true); setF((x) => ({ ...x, token: "" })); }
    setTimeout(() => setMsg(""), 2500);
  }
  const campo = "w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm";
  return (
    <form onSubmit={salvar} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 max-w-lg space-y-3">
      <div>
        <h2 className="font-semibold text-slate-800">Meta — avanço da lead no funil (Conversions API)</h2>
        <p className="text-xs text-slate-400 mt-1">Quando uma lead entra na etapa abaixo, avisa o Meta (só telefone/e-mail com hash, nunca valor nem dados financeiros) para ele aprender a trazer leads melhores.</p>
      </div>
      <label className="block text-xs text-slate-500">ID do conjunto de dados (dataset/pixel)
        <input className={campo} value={f.datasetId} onChange={(e) => setF({ ...f, datasetId: e.target.value })} inputMode="numeric" />
      </label>
      <label className="block text-xs text-slate-500">Token de acesso {temToken && <span className="text-emerald-600">(já salvo, criptografado — deixe vazio para manter)</span>}
        <input className={campo} type="password" autoComplete="new-password" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block text-xs text-slate-500">Etapa que dispara<input className={campo} value={f.etapa} onChange={(e) => setF({ ...f, etapa: e.target.value })} /></label>
        <label className="block text-xs text-slate-500">Nome do evento<input className={campo} value={f.evento} onChange={(e) => setF({ ...f, evento: e.target.value })} /></label>
      </div>
      <label className="block text-xs text-slate-500">Código de teste (aba "Eventos de teste"; vazio = envio real)
        <input className={campo} value={f.testeCodigo} onChange={(e) => setF({ ...f, testeCodigo: e.target.value })} />
      </label>
      <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.ativo} onChange={(e) => setF({ ...f, ativo: e.target.checked })} /> Enviar eventos ao Meta</label>
      <div className="flex items-center gap-3">
        <button className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-sm">Salvar</button>
        {msg && <span className="text-xs text-slate-500">{msg}</span>}
      </div>
    </form>
  );
}

// Conta bancária pela Pluggy (Open Finance): credenciais (secret criptografado, nunca volta) + "Conectar conta" (widget da Pluggy) +
// contas conectadas. As transações caem sozinhas em Lançamentos › Conciliação a cada 15 min (e na hora, pelo webhook).
const PLUGGY_SDK = "https://cdn.pluggy.ai/pluggy-connect/v2.8.2/pluggy-connect.js";
function carregarPluggySdk() {
  if (typeof window === "undefined") return Promise.reject(new Error("sem navegador"));
  if (window.PluggyConnect) return Promise.resolve();
  return new Promise((ok, falha) => {
    const s = document.createElement("script");
    s.src = PLUGGY_SDK;
    s.onload = () => ok();
    s.onerror = () => falha(new Error("Não consegui carregar o Pluggy Connect."));
    document.head.appendChild(s);
  });
}
function PluggyConfig() {
  const [d, setD] = useState({ clientId: "", temSecret: false, contas: [], bancos: [] });
  const [f, setF] = useState({ clientId: "", clientSecret: "" });
  const [bancoNovo, setBancoNovo] = useState("");
  const [msg, setMsg] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const carregar = useCallback(async () => {
    const r = await fetch("/api/config/pluggy").then((x) => x.json()).catch(() => null);
    if (r && !r.error) {
      setD(r);
      setF((x) => ({ ...x, clientId: x.clientId || r.clientId }));
      setBancoNovo((b) => b || r.bancos[0]?.id || "");
    }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);
  const aviso = (t) => { setMsg(t); setTimeout(() => setMsg(""), 8000); };
  async function salvar(e) {
    e.preventDefault();
    setOcupado(true);
    const r = await fetch("/api/config/pluggy", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    const j = await r.json().catch(() => ({}));
    setOcupado(false);
    if (!r.ok) return aviso(j.error || "Erro ao salvar.");
    setF((x) => ({ ...x, clientSecret: "" }));
    aviso(j.valido ? "Salvo — credenciais aceitas pela Pluggy." : `Salvo, mas a Pluggy recusou: ${j.aviso}`);
    carregar();
  }
  async function conectar(itemId) {
    setOcupado(true);
    try {
      const r = await fetch("/api/pluggy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao: "token", itemId }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || "Não consegui abrir a conexão.");
      await carregarPluggySdk();
      const w = new window.PluggyConnect({
        connectToken: j.accessToken,
        ...(itemId ? { updateItem: itemId } : {}),
        language: "pt",
        onSuccess: async (dados) => {
          const id = dados?.item?.id;
          aviso("Conta conectada. Buscando os lançamentos…");
          const r2 = await fetch("/api/pluggy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao: "registrar", itemId: id, bancoId: bancoNovo }) });
          const j2 = await r2.json().catch(() => ({}));
          aviso(r2.ok ? `Conectado: ${j2.contas} conta(s). Os lançamentos já estão na Conciliação.` : j2.error || "Erro ao registrar a conta.");
          carregar();
        },
        onError: (e) => aviso(`A conexão não terminou: ${e?.message || "erro"}`),
      });
      w.init();
    } catch (e) {
      aviso(e.message);
    } finally {
      setOcupado(false);
    }
  }
  async function sincronizar() {
    setOcupado(true);
    // Queda de conexão fazia o fetch lançar e o botão ficava travado em "ocupado" até recarregar a página.
    const r = await fetch("/api/pluggy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ acao: "sincronizar", atualizarBanco: true }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : { erroRede: true };
    setOcupado(false);
    if (j.erroRede) { aviso("Sem conexão com o servidor. Tente de novo."); return; }
    if (j.ocupado) aviso("Já está sincronizando, aguarde.");
    else if (j.semConfig) aviso("Preencha e salve as credenciais primeiro.");
    else aviso((j.contas || []).map((c) => (c.erro ? `${c.conta}: ${c.erro}` : `${c.conta}: ${c.novos} novo(s), ${c.casados} conferido(s)`)).join(" · ") || "Nenhuma conta ativa.");
    carregar();
  }
  async function alterar(id, dados) {
    const _r = await fetchAvisando("/api/pluggy", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...dados }) }, "salvar");

    carregar();
  }
  const campo = "w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm";
  const quando = (t) => (t ? new Date(t).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "nunca");
  const pronto = !!(d.clientId && d.temSecret);
  return (
    <div className="space-y-4 max-w-2xl">
      <form onSubmit={salvar} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3">
        <div>
          <h2 className="font-semibold text-slate-800">Conta bancária — Pluggy (Open Finance)</h2>
          <p className="text-xs text-slate-400 mt-1">Conecta a conta do banco e traz as entradas e saídas direto para Lançamentos › Conciliação (a cada 15 min), sem baixar OFX. Credenciais em dashboard.pluggy.ai › Aplicações.</p>
        </div>
        <label className="block text-xs text-slate-500">Client ID
          <input className={campo} value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} autoComplete="off" />
        </label>
        <label className="block text-xs text-slate-500">Client Secret {d.temSecret && <span className="text-emerald-600">(já salvo, criptografado — deixe vazio para manter)</span>}
          <input className={campo} type="password" autoComplete="new-password" value={f.clientSecret} onChange={(e) => setF({ ...f, clientSecret: e.target.value })} />
        </label>
        <button disabled={ocupado} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-sm disabled:opacity-50">Salvar credenciais</button>
      </form>

      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3">
        <h3 className="font-semibold text-slate-800 text-sm">Contas conectadas</h3>
        {d.contas.length === 0 && <p className="text-xs text-slate-400">Nenhuma conta conectada ainda.</p>}
        {d.contas.map((c) => (
          <div key={c.id} className={`rounded-xl border p-3 text-sm ${c.ativo ? "border-slate-200" : "border-slate-100 opacity-60"}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-slate-700">{c.nome || "Conta"}{c.numero ? ` · ${c.numero}` : ""}</span>
              {c.saldo != null && <span className="text-xs text-slate-500">saldo R$ {Number(c.saldo).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</span>}
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>Conferir na conta do sistema:</span>
              <select value={c.bancoId || ""} onChange={(e) => alterar(c.id, { bancoId: e.target.value })} className="border border-slate-200 rounded px-2 py-1 bg-white">
                <option value="">— escolha —</option>
                {d.bancos.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <span>· última sincronização: {quando(c.ultimaSync)}</span>
            </div>
            {c.ultimoErro && <p className="mt-1 text-xs text-red-600">{c.ultimoErro}</p>}
            <div className="mt-2 flex gap-3 text-xs">
              <button type="button" onClick={() => conectar(c.itemId)} className="text-emerald-700 hover:underline">Reconectar (login do banco)</button>
              <button type="button" onClick={() => alterar(c.id, { ativo: !c.ativo })} className="text-slate-500 hover:underline">{c.ativo ? "Pausar" : "Reativar"}</button>
            </div>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <select value={bancoNovo} onChange={(e) => setBancoNovo(e.target.value)} className="text-sm border border-slate-200 rounded-lg px-2 py-1.5 bg-white" title="Conta do sistema onde os lançamentos dessa conexão serão conferidos">
            {d.bancos.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <button type="button" disabled={!pronto || ocupado} onClick={() => conectar(null)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-sm disabled:opacity-50">+ Conectar conta</button>
          {d.contas.some((c) => c.ativo) && <button type="button" disabled={ocupado} onClick={sincronizar} className="px-3 py-1.5 rounded-lg border border-slate-200 text-sm text-slate-700 disabled:opacity-50">Sincronizar agora</button>}
        </div>
        {!pronto && <p className="text-xs text-amber-600">Salve o Client ID e o Client Secret para liberar o botão de conectar.</p>}
        {msg && <p className="text-xs text-slate-600">{msg}</p>}
      </div>
    </div>
  );
}

// Link de pagamento InfinitePay (Checkout Integrado): o cliente paga por Pix (QR Code ou copia e cola) no link e a baixa sai sozinha
// pelo webhook. A chave de API (inchk_...) é opcional, fica criptografada e nunca volta para a tela.
function LinkPagamentoConfig() {
  const [d, setD] = useState(null);
  const [f, setF] = useState({ handle: "", apiKey: "", autoAtivo: false, enviarChave: true, avisoPago: false, emailPadrao: "", cepPadrao: "" });
  const [msg, setMsg] = useState("");
  const carregar = useCallback(async () => {
    const r = await fetch("/api/config/infinitepay").then((x) => x.json()).catch(() => null);
    if (r && !r.error) { setD(r); setF((x) => ({ ...x, handle: r.handle, autoAtivo: r.autoAtivo, enviarChave: r.enviarChave, avisoPago: r.avisoPago, emailPadrao: r.emailPadrao, cepPadrao: r.cepPadrao })); }
  }, []);
  useEffect(() => { carregar(); }, [carregar]);
  async function salvar(e) {
    e.preventDefault();
    const r = await fetch("/api/config/infinitepay", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Salvo." : j.error || "Erro ao salvar.");
    if (r.ok) { setF((x) => ({ ...x, apiKey: "" })); carregar(); }
    setTimeout(() => setMsg(""), 4000);
  }
  const campo = "w-full border border-slate-200 rounded-lg px-2.5 py-1.5 text-sm";
  const brl = (v) => "R$ " + Number(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
  const cor = { pago: "text-emerald-600", aberto: "text-slate-500", erro: "text-red-600" };
  return (
    <div className="space-y-4 max-w-2xl">
      <form onSubmit={salvar} className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5 space-y-3">
        <div>
          <h2 className="font-semibold text-slate-800">Link de pagamento — InfinitePay</h2>
          <p className="text-xs text-slate-400 mt-1">O cliente paga por Pix (QR Code ou copia e cola) no link e a baixa sai sozinha, já lançada. Botão "Gerar link" ao lado de cada parcela na ficha do cliente. O cartão sempre aparece no link (a InfinitePay não deixa desligar).</p>
        </div>
        <label className="block text-xs text-slate-500">InfiniteTag (o @ da conta, sem o $)
          <input className={campo} value={f.handle} onChange={(e) => setF({ ...f, handle: e.target.value })} placeholder="ex.: capcred" autoComplete="off" />
        </label>
        <label className="block text-xs text-slate-500">Chave de API (opcional, começa com inchk_) {d?.temApiKey && <span className="text-emerald-600">(já salva, criptografada — deixe vazio para manter)</span>}
          <input className={campo} type="password" autoComplete="new-password" value={f.apiKey} onChange={(e) => setF({ ...f, apiKey: e.target.value })} />
          <span className="block text-[11px] text-slate-400 mt-0.5">Com a chave, o link vence no fim do dia seguinte e aceita um pagamento só.</span>
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <label className="block text-xs text-slate-500">E-mail preenchido no link (a InfinitePay exige; recibos vão para ele)
            <input className={campo} value={f.emailPadrao} onChange={(e) => setF({ ...f, emailPadrao: e.target.value })} placeholder="ex.: pagamentos@..." autoComplete="off" />
          </label>
          <label className="block text-xs text-slate-500">CEP padrão (quando o cadastro não tem CEP)
            <input className={campo} value={f.cepPadrao} onChange={(e) => setF({ ...f, cepPadrao: e.target.value })} inputMode="numeric" placeholder="00000-000" />
          </label>
        </div>
        <p className="text-[11px] text-slate-400 -mt-1">Nome e telefone vêm do cadastro; o CEP sai do endereço do cliente. Assim o cliente só toca em Continuar até o Pix.</p>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.autoAtivo} onChange={(e) => setF({ ...f, autoAtivo: e.target.checked })} /> Mandar o link sozinho junto do Pix automático do dia (perto do horário de cada cliente)</label>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.enviarChave} onChange={(e) => setF({ ...f, enviarChave: e.target.checked })} /> Continuar mandando a chave Pix junto do link</label>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.avisoPago} onChange={(e) => setF({ ...f, avisoPago: e.target.checked })} /> Avisar o cliente no WhatsApp quando o pagamento cair</label>
        <div className="flex items-center gap-3">
          <button className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-sm">Salvar</button>
          {msg && <span className="text-xs text-slate-500">{msg}</span>}
        </div>
      </form>
      {d?.ultimos?.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200/70 shadow-sm p-5">
          <h3 className="font-semibold text-slate-800 text-sm mb-2">Últimos links</h3>
          <ul className="space-y-1 text-xs">
            {d.ultimos.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center gap-2">
                <span className="text-slate-400 w-24">{new Date(l.criadoEm).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                <span className="text-slate-700 flex-1 min-w-0 truncate">{l.cliente}</span>
                <span className="text-slate-600">{brl(l.valor)}</span>
                <span className={cor[l.status] || "text-slate-500"}>{l.status}{l.metodo ? ` (${l.metodo === "credit_card" ? "cartão" : "pix"})` : ""}</span>
                <span className="text-slate-400">{l.origem === "auto" ? "automático" : "manual"}</span>
                {l.erro && <span className="text-red-500 w-full">{l.erro}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
