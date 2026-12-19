import { prisma } from "@/lib/prisma";
import { NextResponse, after } from "next/server";
import { regenerarParcelas, lancarLiberacaoCapital } from "@/lib/cobranca";
import { sendRecebimentoNotice, sendTemplateByTitle } from "@/lib/ia";
import { resolveInstanceForContact } from "@/lib/evolution";
import { dentroDoHorarioComercial } from "@/lib/horarioComercial";
import { limiteEscalonado } from "@/lib/escalonamento";
import { contatoComCaloteMesmoCpf } from "@/lib/cpfBloqueio";
import { registrarAuditoria } from "@/lib/auditoria";
import { criarTarefaLiberarPagamento } from "@/lib/tarefaLiberarPagamento";
import { criarTarefaVideoChamada, enviarCobradorVideoChamada } from "@/lib/tarefaVideoChamada";
import { criarTarefaPuxada } from "@/lib/tarefaPuxada";
import { getSession, getCurrentUser } from "@/lib/session";
import { escolherPorCarga } from "@/lib/distribuicao";
import { negarSeNaoPodeVerContato } from "@/lib/contatoAcesso";
import { lerCorpo, ehNaoEncontrado, respostaNaoEncontrado } from "@/lib/corpo";

// Data local de hoje como UTC-midnight (evita drift de fuso nas parcelas)
function hojeUTC() {
  const hoje = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD local
  return new Date(hoje + "T00:00:00.000Z");
}

// Move o contato para outra coluna (drag and drop do Kanban)
// Uma movimentação por vez por contato: 4 requisições simultâneas (clique repetido/rede instável) liam a etapa antiga e cada
// uma disparava os efeitos de entrar em Recebimento — 4 lançamentos de liberação, 4 avisos ao cliente e 4 tarefas. Em fila,
// da 2ª em diante o contato já está na etapa (trocandoDeEtapa = false) e nada se repete.
const movendo = new Map();
export async function PATCH(req, ctx) {
  const { id } = await ctx.params;
  const anterior = movendo.get(id) || Promise.resolve();
  const atual = anterior.catch(() => {}).then(() => mover(req, ctx));
  movendo.set(id, atual);
  try {
    return await atual;
  } finally {
    if (movendo.get(id) === atual) movendo.delete(id);
  }
}

async function mover(req, { params }) {
  try {
    const { id } = await params;
    const negado = await negarSeNaoPodeVerContato(id);
    if (negado) return negado;
    const corpoMove = await lerCorpo(req);
    const { stageId, forcar: forcarPedido, emMassa } = corpoMove;
    // Motivo da perda chegava cru: objeto/número quebrava a gravação (erro 500) e texto sem limite ia inteiro para o banco.
    const motivoPerda = typeof corpoMove.motivoPerda === "string" ? corpoMove.motivoPerda.trim().slice(0, 200) || null : null;
    const session = await getSession();
    // Cargo direto no banco, não no cookie de sessão: o cookie grava o
    // cargo de quando a pessoa LOGOU (dura até 30 dias) — promovido a
    // admin depois de logado continuava sem poder forçar até deslogar e
    // logar de novo (mesma causa do bug "R$ 400 não vira" na renovação,
    // ver app/api/contacts/[id]/renovar/route.js).
    const usuarioAtual = await getCurrentUser();
    // Só admin pode forçar (ignorar bloqueio de CPF / limite de escalonamento).
    const forcar = !!forcarPedido && usuarioAtual?.role === "admin";

    // Sem isso, um corpo sem stageId virava findUnique({ where: { id: undefined } }),
    // que o Prisma recusa lançando erro — a rota estourava 500 antes de chegar
    // na validação logo abaixo, que já trataria o caso como 404.
    if (typeof stageId !== "string" || !stageId) {
      return NextResponse.json({ error: "Escolha a coluna de destino." }, { status: 400 });
    }

    const [contact, stage, config] = await Promise.all([
      prisma.contact.findUnique({ where: { id }, include: { parcelas: true } }),
      prisma.stage.findUnique({ where: { id: stageId } }),
      prisma.config.findUnique({ where: { id: "singleton" } }),
    ]);
    if (!contact || !stage) {
      return NextResponse.json({ error: "Contato ou coluna não encontrados." }, { status: 404 });
    }
  
    // Regra: só pode ir para "Liberação pagamento" com o Valor do capital preenchido
    if (stage.name === "Liberação pagamento" && !contact.valorCapital) {
      return NextResponse.json(
        { error: "Preencha o Valor do capital antes de mover para Liberação pagamento." },
        { status: 422 }
      );
    }
    // Sem chave Pix não dá pra liberar o pagamento de verdade — travar aqui
    // evita o lead chegar em "Liberação pagamento" e o Kabrito descobrir só
    // na hora que falta o dado essencial pra fazer o Pix.
    if (stage.name === "Liberação pagamento" && !contact.pixChave) {
      return NextResponse.json(
        { error: "Preencha a chave Pix antes de mover para Liberação pagamento." },
        { status: 422 }
      );
    }
  
    const indoParaAnaliseOuAlem = ["Análise", "Liberação pagamento", "Recebimento"].includes(stage.name);
    const trocandoDeEtapa = contact.stageId !== stageId;
  
    // Motivo estruturado de perda: exige um motivo (do catálogo em Configurações)
    // antes de deixar mover pra "Venda perdida" — sem isso a coluna vira só um
    // buraco onde os leads desaparecem sem deixar informação nenhuma.
    if (stage.name === "Venda perdida" && trocandoDeEtapa && !motivoPerda) {
      return NextResponse.json(
        { error: "Escolha o motivo antes de mover para Venda perdida.", precisaMotivoPerda: true },
        { status: 422 }
      );
    }
  
    // Bloqueio de CPF reincidente: esse CPF já deu calote noutro cadastro.
    // Admin pode forçar (força de vontade > sistema); vendedor/cobrador não.
    if (config?.bloqueioCpfAtivo !== false && indoParaAnaliseOuAlem && trocandoDeEtapa && contact.cpf && !forcar) {
      const calote = await contatoComCaloteMesmoCpf(contact.cpf, contact.id);
      if (calote) {
        return NextResponse.json(
          {
            error: `Esse CPF já deu calote no cadastro "${calote.name}" (${calote.phone || "sem telefone"}).`,
            bloqueioCpf: true,
            calote,
          },
          { status: 422 }
        );
      }
    }
  
    // Capital escalonado: acima do limite do ciclo atual, só admin libera (com forçar=true).
    if (
      config?.escalonamentoAtivo &&
      stage.name === "Liberação pagamento" &&
      trocandoDeEtapa &&
      contact.valorCapital &&
      !forcar
    ) {
      const limite = limiteEscalonado(contact.cicloAtual, config);
      if (contact.valorCapital > limite) {
        return NextResponse.json(
          {
            error: `Valor do capital (R$ ${contact.valorCapital}) acima do limite do ciclo ${contact.cicloAtual || 1} (R$ ${limite}). Só um administrador pode liberar acima do limite.`,
            escalonamentoExcedido: true,
            limite,
          },
          { status: 422 }
        );
      }
    }
  
    const last = await prisma.contact.findFirst({
      where: { stageId },
      orderBy: { order: "desc" },
    });
  
    const data = { stageId, order: (last?.order ?? -1) + 1 };
  
    // Zera o cronômetro da etapa só quando a coluna muda de fato — reordenar o
    // card dentro da mesma coluna não deveria "rejuvenescer" o lead.
    if (trocandoDeEtapa) data.entrouEtapaEm = new Date();
  
    // Automação: se a etapa de destino tem um responsável automático configurado,
    // atribui o lead a ele (só ao trocar de etapa de fato, e só dentro do
    // horário comercial configurado — fora dele, fica sem responsável até
    // alguém pegar manualmente). Sem responsável fixo mas com um POOL definido,
    // distribui por carga: quem tem menos leads ativos agora fica com esse.
    //
    // SÓ atribui se o lead ainda não tem responsável — sem essa checagem, uma
    // pessoa que move o PRÓPRIO card na mão pra uma etapa de outro dono perdia
    // a visão do lead na hora (o card "sumia" pra ela), mesmo tendo sido ela
    // quem acabou de mexer nele. autoResponsavel é o dono PADRÃO de quem chega
    // sem ninguém cuidando, não uma ordem pra tomar o lead de quem já cuida.
    let autoAtribuiu = false;
    const podeAtribuir = !contact.responsavel || (stage.reatribuir && stage.autoResponsavel && contact.responsavel !== stage.autoResponsavel);
    if (trocandoDeEtapa && podeAtribuir && (await dentroDoHorarioComercial())) {
      if (stage.autoResponsavel) {
        data.responsavel = stage.autoResponsavel;
        autoAtribuiu = true;
      } else if (stage.distribuicaoPool) {
        const escolhido = await escolherPorCarga(stage.distribuicaoPool);
        if (escolhido) {
          data.responsavel = escolhido;
          autoAtribuiu = true;
        }
      }
    }
  
    if (stage.name === "Venda perdida" && trocandoDeEtapa) {
      data.motivoPerda = motivoPerda;
      data.perdidoEm = new Date();
    }
  
    // Ao entrar em "Cravo" (perda/inadimplência), a IA para automaticamente —
    // esse lead passa a ser tratado manualmente. deuCalote fica marcado pra
    // sempre, mesmo que ele saia de Cravo depois — alimenta o bloqueio de CPF
    // reincidente noutro cadastro.
    if (stage.name === "Cravo" && contact.stageId !== stageId) {
      data.iaPausada = true;
      data.deuCalote = true;
    }
  
    // Ao ENTRAR em Recebimento: define o pagamento de capital como hoje
    // (data em que passou para cá) e gera parcelas/tarefas automaticamente.
    const entrandoRecebimento = stage.name === "Recebimento" && contact.stageId !== stageId;
    const aindaSemPlano = contact.parcelas.length === 0;
    if (entrandoRecebimento && contact.valorCapital && aindaSemPlano && !contact.pagamentoCapital) {
      data.pagamentoCapital = hojeUTC();
    }
    // Timestamp de venda concluída — independente da lógica acima (que só roda
    // em certas condições), pra "vendas do dia" na aba Metas nunca ficar de fora.
    if (entrandoRecebimento && !contact.entrouRecebimentoEm) {
      data.entrouRecebimentoEm = new Date();
    }
  
    const stageAnterior = trocandoDeEtapa
      ? await prisma.stage.findUnique({ where: { id: contact.stageId }, select: { name: true } })
      : null;
  
    // Cliente que estava em "Pago" e volta para Liberação pagamento/Recebimento com capital novo é renovação, mesmo sem passar pelo botão
    // Renovar (o gestor só mexeu no capital e arrastou o card): sem marcar renovadoEm, a renovação não aparecia nas Metas nem nos relatórios.
    if (trocandoDeEtapa && stageAnterior?.name === "Pago" && (stage.name === "Liberação pagamento" || stage.name === "Recebimento")) {
      data.renovadoEm = new Date();
    }

    const updated = await prisma.contact.update({ where: { id }, data });

    // Trocar de etapa NUNCA mexe nas parcelas (decisão do Renato, 07/12/2026). Antes, ir para "Venda perdida" marcava como
    // renegociadas todas as parcelas em aberto — até de cliente que já tinha pago parte — e elas sumiam do card e da cobrança.
  
    if (trocandoDeEtapa) {
      await prisma.etapaLog.create({
        data: {
          contactId: id,
          deEtapa: stageAnterior?.name || null,
          paraEtapa: stage.name,
          usuario: session?.name || null,
          motivo: stage.name === "Venda perdida" ? motivoPerda || null : null,
        },
      }).catch(() => {});
  
      registrarAuditoria({
        usuario: session?.name,
        acao: "mover_etapa",
        entidade: "Contact",
        entidadeId: id,
        detalhe: `${updated.name}: mudou para "${stage.name}"${forcar ? " (forçado, ignorando bloqueio)" : ""}`,
      });
    }
  
    if (autoAtribuiu) {
      await prisma.atribuicaoLog.create({
        data: { contactId: id, contactName: updated.name, stageName: stage.name, responsavel: data.responsavel },
      }).catch(() => {});
    }
  
    if (entrandoRecebimento && updated.valorCapital && updated.pagamentoCapital && aindaSemPlano) {
      await regenerarParcelas(id);
    }
  
    if (entrandoRecebimento) {
      // "Passamos o empréstimo pro cobrador da sua região, o valor foi
      // enviado" só faz sentido no PRIMEIRO empréstimo — apresenta o
      // cobrador e afirma que o dinheiro acabou de sair. Numa renovação
      // (cicloAtual > 1) o cliente já conhece o cobrador, e mandar de novo
      // essa mensagem fixa arrisca avisar "o valor foi enviado" pro cliente
      // antes da hora — reportado por kbrito: "nois ja enviou a msg como ja
      // tivesse na conta mais nem mandei" (mesma causa da mensagem de vídeo
      // chamada disparando em renovação, corrigida ontem em
      // lib/videoChamadaCobrador.js).
      // Voltando do Cravo (cliente recuperado, Renato 19/12/2026): segue o recebimento antigo. Não avisa "o valor foi enviado" ao cliente e
      // não lança saída de capital (nenhum dinheiro novo saiu); a tarefa de cobrança continua.
      const voltandoDoCravo = stageAnterior?.name === "Cravo";
      if (!voltandoDoCravo) {
        // Envio no WhatsApp em segundo plano: o gestor não fica travado esperando o provedor responder.
        after(async () => { await sendRecebimentoNotice(updated).catch(() => {}); });
        await lancarLiberacaoCapital(updated).catch(() => {});
      }
      const { criarTarefaCobrancaRecebimento } = await import("@/lib/tarefaCobrancaRecebimento");
      await criarTarefaCobrancaRecebimento(id).catch(() => {});
    }

    // "Renovação" também é cobrança de verdade (parcelas reais). Quando o gestor tira o cliente de "Liberação pagamento" direto para ela,
    // o dinheiro saiu do mesmo jeito: sem lançar a saída, o "Liberado no dia" das Metas ficava sem esse capital (caso Gustavo, R$ 700, 09/11).
    // lancarLiberacaoCapital não duplica (confere pela descrição), então é seguro.
    if (stage.name === "Renovação" && trocandoDeEtapa && stageAnterior?.name === "Liberação pagamento") {
      await lancarLiberacaoCapital(updated).catch(() => {});
    }

    // Ao ENTRAR em "Liberação pagamento": cria sozinho o lembrete de fazer o
    // Pix — sem isso dependia de alguém lembrar de criar a tarefa na mão.
    if (stage.name === "Liberação pagamento" && trocandoDeEtapa) {
      await criarTarefaLiberarPagamento(id).catch(() => {});
    }

    // Entrou em "Análise" fora do horário do setor (sábado 14h → segunda 8h): avisa o cliente.
    // emMassa: não manda mensagem ao cliente, não aciona o cobrador e não roda as consultas PAGAS (Catta/CNPJá) para cada lead do lote.
    if (stage.name === "Análise" && trocandoDeEtapa && !emMassa) {
      const { avisarAnaliseForaDoHorario } = await import("@/lib/fluxoDuvida");
      const inst = await resolveInstanceForContact(id).catch(() => null);
      if (inst) after(async () => { await avisarAnaliseForaDoHorario(updated, inst).catch(() => {}); });
    }

    // Ao ENTRAR em "Vídeo chamada" / "Análise": cria sozinho o lembrete da
    // tarefa que normalmente precisa acontecer logo ao chegar nessa etapa.
    if (stage.name === "Vídeo chamada" && trocandoDeEtapa) {
      await criarTarefaVideoChamada(id).catch(() => {});
      if (!emMassa) await enviarCobradorVideoChamada(id).catch(() => {});
    }
    if (stage.name === "Análise" && trocandoDeEtapa) {
      await criarTarefaPuxada(id).catch(() => {});
      if (!emMassa) {
        // Catta: dono dos telefones de referência (em segundo plano).
        import("@/lib/catta").then((m) => m.consultarDonosDoContato(id)).catch(() => {});
        import("@/lib/cnpja").then(async (m) => { await m.consultarCnpjDoContato(id); await m.perderSeEnderecoDivergente(id); }).catch(() => {});
      }
    }

    // Cada motivo de perda pode ter sua própria mensagem automática
    // (configurada em Configurações > Motivos de perda, selecionando uma
    // mensagem pronta). Sem mensagem vinculada ao motivo, não manda nada.
    // Em massa (Kanban › ação no filtro) não dispara a mensagem do motivo para cada cliente do lote — antes o em massa nunca mandava.
    if (stage.name === "Venda perdida" && trocandoDeEtapa && motivoPerda && !emMassa) {
      const motivo = await prisma.motivoPerda.findUnique({ where: { nome: motivoPerda }, include: { template: true } });
      if (motivo?.template) {
        const tituloMsg = motivo.template.title;
        after(async () => {
          const instance = await resolveInstanceForContact(id).catch(() => null);
          if (instance) await sendTemplateByTitle(tituloMsg, updated, instance).catch(() => {});
        });
      }
    }

    return NextResponse.json(updated);
  } catch (err) {
    // Registro do `where` não existe (link velho, dois cliques, id
    // chutado): é "não achei", não erro de servidor.
    if (ehNaoEncontrado(err)) return respostaNaoEncontrado();
    throw err;
  }
}
