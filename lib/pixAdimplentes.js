import { prisma } from "@/lib/prisma";
import { ufFromPhone } from "@/lib/ddd";
import { atingiuLimite, atingiuLimiteHora } from "@/lib/aquecimento";
import { gerarPixCopiaECola } from "@/lib/pix";

function hojeUTC() {
  const hoje = new Date().toLocaleDateString("en-CA");
  return new Date(hoje + "T00:00:00.000Z");
}

// Mensagem FIXA do Pix automático, sempre neste padrão (nunca texto digitado à mão):
//   <chave>
//   Segue a chave Pix
//   <recebedor>.
//   Banco <banco>
// A chave vai sozinha na primeira linha pra o cliente copiar exatamente.
export function montarMensagemPix(cfg) {
  const chave = String(cfg.pixChave || "").trim();
  const nome = String(cfg.pixNomeRecebedor || "").trim().replace(/\.$/, "");
  const banco = String(cfg.pixBanco || "Infinitepay").trim();
  if (!chave || !nome) return null;
  return [chave, "Segue a chave Pix", nome + ".", "Banco " + banco].join("\n");
}

// Mensagem diária automática com o Pix pra quem tem parcela vencendo no dia e MENOS de 3 parcelas atrasadas. Com 3 ou mais atrasadas
// fica de fora: esse é trabalho do cobrador (fila de cobrança/régua), não dessa automação.
// Falhas de envio do dia por contato: como a rotina agora repete até 20h, desiste depois de 3 falhas pra não insistir o dia inteiro.
const MAX_ATRASADAS = 3; // recebe o Pix quem tem menos de 3 parcelas atrasadas
const falhasPix = new Map();
let rodandoPix = false; // o envio leva minutos (pausa entre clientes): impede duas rodadas ao mesmo tempo
export async function enviarPixAdimplentes() {
  if (rodandoPix) return;
  rodandoPix = true;
  try {
    await enviarPixAdimplentesInterno();
  } finally {
    rodandoPix = false;
  }
}

async function enviarPixAdimplentesInterno() {
  const cfg = await prisma.config.findUnique({ where: { id: "singleton" } });
  if (!cfg?.pixAdimplentesAtivo || !cfg?.pixChave) return;

  // Hora recalculada a cada cliente: a pausa entre mensagens leva minutos, e a janela tem que valer na hora do envio, não na do início da rodada.
  const minutoAgora = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  // Quem não tem horário de recebimento próprio segue o horário geral: envia entre 16:00 e 17:00 (e não só numa janela de 5 min): se o servidor
  // reiniciou (deploy) ou algum cliente ficou de fora, a rodada seguinte completa — quem já recebeu está no log e não recebe de novo.
  const geralOk = () => { const t = minutoAgora(); return t >= 16 * 60 && t <= 17 * 60; };
  // Quem tem horário de recebimento próprio (não-uber) recebe o Pix 30 min ANTES desse horário (mesma janela de recuperação até 20h).
  const horaMin = (hhmm) => { const [x, y] = String(hhmm || "").split(":").map(Number); return Number.isFinite(x) ? x * 60 + (y || 0) : null; };
  const janelaProprio = (contact) => {
    if (!contact.tipoCliente || contact.tipoCliente === "uber") return null;
    const hr = horaMin(contact.horarioRecebimento);
    if (hr == null) return null;
    const alvo = Math.max(0, hr - 30);
    const t = minutoAgora();
    return t >= alvo && t <= Math.max(20 * 60, alvo + 120);
  };

  const recebimento = await prisma.stage.findFirst({ where: { name: "Recebimento" } });
  if (!recebimento) return;

  const hoje = hojeUTC();
  const diasAntes = Math.max(0, cfg.pixAdimplentesDiasAntes ?? 0);
  const limiteFuturo = new Date(hoje);
  limiteFuturo.setUTCDate(limiteFuturo.getUTCDate() + diasAntes + 1); // exclusivo

  const contatos = await prisma.contact.findMany({
    where: {
      stageId: recebimento.id,
      excluidoEm: null,
      // Tem parcela vencendo dentro da janela (hoje, ou hoje+diasAntes)...
      parcelas: { some: { paid: false, renegociada: false, dueDate: { gte: hoje, lt: limiteFuturo } } },
      // (parcela vencida: tolera até 2 — quem tem 3 ou mais é trabalho do cobrador; contado no laço abaixo)
      // "Não perturbe" (item 98) pausa qualquer automação, mesmo pra adimplente.
      OR: [{ naoPerturbarAte: null }, { naoPerturbarAte: { lte: new Date() } }],
    },
    include: { parcelas: { where: { paid: false, renegociada: false }, orderBy: { dueDate: "asc" } } },
  });
  if (!contatos.length) return;

  const numeros = await prisma.whatsappNumber.findMany({ where: { estadosCobranca: { not: null } } });
  if (!numeros.length) return;

  const { sendWhatsappText } = await import("@/lib/evolution");
  const { pareceBloqueado } = await import("@/lib/bloqueio");

  // 1 query pra todos em vez de 1 por contato (mesmo ajuste do lembreteCobranca).
  const jaEnviados = new Set(
    (await prisma.pixAdimplenteLog.findMany({
      where: { contactId: { in: contatos.map((c) => c.id) }, dia: hoje },
      select: { contactId: true },
    })).map((l) => l.contactId)
  );

  let enviouAlgum = false;
  const avisouLimite = new Set();
  for (const contact of contatos) {
    const parcela = contact.parcelas[0];
    if (!parcela) continue;
    if (contact.parcelas.filter((x) => x.dueDate < hoje).length >= MAX_ATRASADAS) continue;
    const proprio = janelaProprio(contact);
    if (!(proprio === null ? geralOk() : proprio)) continue;
    if (jaEnviados.has(contact.id)) continue;
    if ((falhasPix.get(`${contact.id}:${hoje.toISOString()}`) || 0) >= 3) continue;

    if (await pareceBloqueado(contact.id)) continue;

    // Número da região (estadosCobranca). Cliente de estado sem número cadastrado (BA, MG, CE, PE...) ou de DDD desconhecido NÃO pode
    // ficar sem Pix: usa o número em que a conversa dele está (o último usado) e, se não houver, o primeiro número de cobrança.
    const uf = ufFromPhone(contact.phone);
    // "Cobrando por" fixado no card manda sobre o DDD.
    let numero = contact.numeroCobranca ? numeros.find((n) => n.instance === contact.numeroCobranca) || null : null;
    if (!numero) numero = uf ? numeros.find((n) => (n.estadosCobranca || "").split(",").map((s) => s.trim().toUpperCase()).includes(uf)) : null;
    if (!numero) {
      const ultima = await prisma.message.findFirst({ where: { contactId: contact.id, instance: { in: numeros.map((n) => n.instance) } }, orderBy: { createdAt: "desc" }, select: { instance: true } });
      numero = numeros.find((n) => n.instance === ultima?.instance) || numeros[0];
    }
    if (!numero) continue;
    // Número com Pix pausado (recém-reconectado): não manda nem por outro número — o cliente recebe quando a pausa acabar.
    if (numero.pixPausadoAte && numero.pixPausadoAte > new Date()) continue;

    if (await atingiuLimite(numero)) {
      if (!avisouLimite.has(numero.instance)) {
        avisouLimite.add(numero.instance);
        console.warn(`[pixAdimplentes] ${numero.label}: limite de aquecimento atingido, pulando envios`);
      }
      continue;
    }
    if (await atingiuLimiteHora(numero)) {
      if (!avisouLimite.has(numero.instance + ":hora")) {
        avisouLimite.add(numero.instance + ":hora");
        console.warn(`[pixAdimplentes] ${numero.label}: teto por hora atingido, pulando envios`);
      }
      continue;
    }

    let pixPayload;
    try {
      pixPayload = gerarPixCopiaECola({
        chave: cfg.pixChave,
        nome: cfg.pixNomeRecebedor,
        cidade: cfg.pixCidade,
        valor: parcela.amount,
        txid: `p${parcela.number}${parcela.id.slice(-8)}`,
      });
    } catch {
      continue; // chave Pix mal configurada — não trava a checagem inteira por isso
    }

    const mensagem = montarMensagemPix(cfg);
    // Trava final: a 1ª linha TEM que ser exatamente a chave cadastrada. Se não for, não envia.
    if (!mensagem || mensagem.split("\n")[0] !== String(cfg.pixChave).trim()) {
      console.error("[pixAdimplentes] mensagem fora do padrão — envio bloqueado");
      return;
    }

    // De 1 a 3 minutos (sorteado) entre uma mensagem e outra: intervalo fixo e igual vira padrão de robô e ajuda a bloquear o número. A pausa vem ANTES de reservar: se o servidor reiniciar
    // durante a espera, o cliente não fica marcado como "enviado" sem ter recebido.
    if (enviouAlgum) await new Promise((r) => setTimeout(r, (60 + Math.floor(Math.random() * 121)) * 1000));
    enviouAlgum = true;
    if (!(proprio === null ? geralOk() : janelaProprio(contact))) continue; // a pausa passou do fim da janela (16:00 às 17:00 para quem não tem horário próprio)

    const { esperarFolga, marcarEnvio } = await import("@/lib/ritmoEnvio");
    await esperarFolga(numero.instance, 45 * 1000); // não cola com o último envio automático (lembrete etc.) do mesmo número
    // "Reserva" o envio do dia ANTES de mandar: a restrição única (contato + dia) garante que, mesmo com duas
    // rodadas ou dois servidores ao mesmo tempo (deploy), só uma consegue mandar. Se o envio falhar, libera.
    try {
      await prisma.pixAdimplenteLog.create({ data: { contactId: contact.id, dia: hoje } });
    } catch {
      continue; // já reservado/enviado por outra rodada
    }

    const { semEmoji } = await import("@/lib/evolution");
    const mensagemFinal = semEmoji(mensagem); // cobrança nunca usa emoji
    // Link de pagamento InfinitePay (Configurações › Conta bancária): gera o link da parcela e manda junto (ou no lugar) da chave.
    // Falhou o link: segue só com a chave, como sempre foi — o cliente nunca fica sem como pagar.
    let linkPg = null;
    if (cfg.infinitepayAutoAtivo && cfg.infinitepayHandle) {
      try {
        const LP = await import("@/lib/linkPagamentoServidor");
        linkPg = await LP.gerarLink({ contactId: contact.id, parcelaIds: [parcela.id], origem: "auto", usuario: null });
      } catch (e) {
        console.error("[pixAdimplentes] link InfinitePay:", e.message);
      }
    }
    if (linkPg && cfg.infinitepayEnviarChave === false) {
      const LP = await import("@/lib/linkPagamentoServidor");
      const r = await LP.enviarLinkWhatsapp({ ...linkPg, instancia: numero.instance });
      marcarEnvio(numero.instance);
      if (!r.ok) {
        const chaveFalha = `${contact.id}:${hoje.toISOString()}`;
        falhasPix.set(chaveFalha, (falhasPix.get(chaveFalha) || 0) + 1);
        await prisma.pixAdimplenteLog.deleteMany({ where: { contactId: contact.id, dia: hoje } }).catch(() => {});
      }
      continue;
    }
    const result = await sendWhatsappText(contact.phone, mensagemFinal, numero.instance);
    marcarEnvio(numero.instance);
    await (await import("@/lib/salvarEnviada")).salvarEnviada({
      enviadoPor: "Automático",
      contactId: contact.id,
      body: mensagemFinal,
      kind: "text",
      fromMe: true,
      status: result.simulated ? "simulado" : result.ok ? "enviado" : "erro",
      instance: numero.instance,
    }, result);
    if (!result.ok) {
      const chaveFalha = `${contact.id}:${hoje.toISOString()}`;
      falhasPix.set(chaveFalha, (falhasPix.get(chaveFalha) || 0) + 1);
      await prisma.pixAdimplenteLog.deleteMany({ where: { contactId: contact.id, dia: hoje } }).catch(() => {});
    } else if (linkPg) {
      // Chave enviada: o link vai logo em seguida, numa mensagem própria (a da chave continua com a chave sozinha na 1ª linha).
      await new Promise((r) => setTimeout(r, 4000));
      const LP = await import("@/lib/linkPagamentoServidor");
      await LP.enviarLinkWhatsapp({ ...linkPg, instancia: numero.instance }).catch((e) => console.error("[pixAdimplentes] envio do link:", e.message));
    }
  }
}
