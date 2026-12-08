import { prisma } from "@/lib/prisma";

// Mesmo telefone ou mesmo CPF (quando preenchido) em cadastro diferente —
// os dois jeitos mais comuns de um cliente virar dois leads sem querer.
export async function encontrarDuplicados(contact) {
  if (!contact) return [];
  // Telefone pelos últimos 8 dígitos (com ou sem 55/9º dígito) e CPF com ou sem pontuação: a comparação exata não achava o duplicado.
  const ors = [];
  const tel = String(contact.phone || "").replace(/\D/g, "");
  if (tel.length >= 8) ors.push({ phone: { endsWith: tel.slice(-8) } }, { telefonesCliente: { contains: tel.slice(-8) } });
  const cpf = String(contact.cpf || "").replace(/\D/g, "");
  if (cpf.length === 11) {
    ors.push({ cpf: cpf });
    ors.push({ cpf: `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}` });
  }
  if (!ors.length) return [];

  return prisma.contact.findMany({
    where: { OR: ors, id: { not: contact.id }, excluidoEm: null },
    select: { id: true, name: true, phone: true, cpf: true, createdAt: true, stage: { select: { name: true } } },
    orderBy: { createdAt: "asc" },
  });
}

// Move tudo de `outroId` pra `principalId` e apaga o cadastro duplicado.
// Campos vazios no principal são preenchidos com o que existir no duplicado
// (o principal nunca perde dado que já tinha).
export async function mesclarContatos(principalId, outroId, usuario) {
  const [principal, outro] = await Promise.all([
    prisma.contact.findUnique({ where: { id: principalId }, include: { tags: true } }),
    prisma.contact.findUnique({ where: { id: outroId }, include: { tags: true } }),
  ]);
  if (!principal || !outro) throw new Error("Cadastro não encontrado.");
  if (principalId === outroId) throw new Error("Não é possível mesclar um cadastro com ele mesmo.");
  // Os dois com parcelas EM ABERTO: as do duplicado iriam para o mesmo ciclo do principal e o cliente ficaria com dois planos somados
  // (cobrança em dobro e soma das parcelas divergente). Resolve as parcelas de um deles antes de mesclar.
  const [abertasP, abertasO] = await Promise.all([
    prisma.parcela.count({ where: { contactId: principalId, paid: false, renegociada: false } }),
    prisma.parcela.count({ where: { contactId: outroId, paid: false, renegociada: false } }),
  ]);
  if (abertasP && abertasO) throw new Error("Os dois cadastros têm parcelas em aberto. Quite ou renegocie as de um deles antes de mesclar (senão o cliente fica com dois planos).");

  const CAMPOS_PREENCHE_SE_VAZIO = [
    "phone", "estado", "genero", "tipoCliente", "cpf", "notes",
    "valorCapital", "pagamentoCapital", "responsavel",
  ];
  const patch = {};
  for (const campo of CAMPOS_PREENCHE_SE_VAZIO) {
    if ((principal[campo] === null || principal[campo] === undefined) && outro[campo] != null) {
      patch[campo] = outro[campo];
    }
  }
  // O número do duplicado fica guardado no principal: mensagens dele continuam caindo neste histórico.
  const so = (v) => String(v || "").replace(/\D/g, "");
  const numeros = new Set(String(principal.telefonesCliente || "").split(",").map(so).filter(Boolean));
  for (const n of [outro.phone, ...String(outro.telefonesCliente || "").split(",")].map(so)) {
    if (n.length >= 8 && n.slice(-8) !== so(principal.phone).slice(-8)) numeros.add(n);
  }
  if (numeros.size) patch.telefonesCliente = [...numeros].join(",");
  const tagIdsNovas = outro.tags.map((t) => t.id).filter((id) => !principal.tags.some((t) => t.id === id));

  // Logs de "já mandei hoje" (régua e Pix) têm chave única por contato+dia:
  // migrar direto estoura a constraint quando os dois cadastros receberam no
  // mesmo dia. Descarta só os dias que o principal já tem — perder essa marca
  // faria o cliente receber a MESMA cobrança duas vezes no dia.
  for (const modelo of ["lembreteCobrancaLog", "pixAdimplenteLog"]) {
    const jaTem = await prisma[modelo].findMany({ where: { contactId: principalId }, select: { dia: true } });
    const dias = new Set(jaTem.map((r) => r.dia.getTime()));
    const doOutro = await prisma[modelo].findMany({ where: { contactId: outroId }, select: { id: true, dia: true } });
    const colidem = doOutro.filter((r) => dias.has(r.dia.getTime())).map((r) => r.id);
    if (colidem.length) await prisma[modelo].deleteMany({ where: { id: { in: colidem } } });
  }
  // Consulta de CPF tem chave única contato+cpf+versão: se os dois cadastros consultaram o mesmo CPF, fica a do principal.
  const consultasPrincipal = await prisma.consultaDataApi.findMany({ where: { contactId: principalId }, select: { cpf: true, versao: true } });
  const chavesConsulta = new Set(consultasPrincipal.map((c) => c.cpf + "|" + c.versao));
  const consultasOutro = await prisma.consultaDataApi.findMany({ where: { contactId: outroId }, select: { id: true, cpf: true, versao: true } });
  const consultasRepetidas = consultasOutro.filter((c) => chavesConsulta.has(c.cpf + "|" + c.versao)).map((c) => c.id);
  if (consultasRepetidas.length) await prisma.consultaDataApi.deleteMany({ where: { id: { in: consultasRepetidas } } });

  await prisma.$transaction([
    prisma.message.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.parcela.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.task.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.lancamento.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.tentativaContato.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.negociacao.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.documento.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.etapaLog.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.mensagemAgendada.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    // Estes faltavam e eram apagados junto com o cadastro duplicado (Cascade):
    // os contatos de familiar/referência, o histórico de quem foi responsável,
    // o log de atribuição e as marcas de envio automático do dia.
    prisma.contatoReferencia.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.responsavelLog.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.atribuicaoLog.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.lembreteCobrancaLog.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.pixAdimplenteLog.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    // Também eram apagados (Cascade) ou desligados do cliente (SetNull) ao mesclar: os links de pagamento (o webhook da InfinitePay
    // deixava de achar a parcela), as consultas de CPF já pagas, as sessões de vídeo chamada, o suporte da IA e as menções no chat interno.
    prisma.cobrancaLink.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.consultaDataApi.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.videoChamadaSessao.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.suporteIa.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.mensagemInterna.updateMany({ where: { contactId: outroId }, data: { contactId: principalId } }),
    prisma.contact.update({
      where: { id: principalId },
      data: { ...patch, tags: { connect: tagIdsNovas.map((id) => ({ id })) } },
    }),
    prisma.contact.delete({ where: { id: outroId } }),
    prisma.auditLog.create({
      data: {
        usuario,
        acao: "mesclar_contatos",
        entidade: "Contact",
        entidadeId: principalId,
        detalhe: `Mesclou "${outro.name}" (${outro.phone || "sem telefone"}) neste cadastro.`,
      },
    }),
  ]);

  return prisma.contact.findUnique({ where: { id: principalId } });
}
