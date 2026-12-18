// Histórico do chat interno escondido para um usuário específico (Renato, 17/12/2026): o Arthur não vê mais as mensagens antigas
// da conversa direta com o gestor. Nada é apagado — o gestor continua vendo tudo; só a resposta para esse usuário vem cortada,
// e a tela dele mostra "Erro no servidor" no topo, no lugar do histórico.
export const CORTES_CHAT_INTERNO = [
  { userId: "cmsxoqww800qzpd270ds3i3ww", conversaId: "cmtk6dros000sph2dc256d0le", desde: new Date("2026-12-17T00:00:00-03:00") },
];
export function corteDe(userId, conversaId) {
  return CORTES_CHAT_INTERNO.find((c) => c.userId === userId && (!conversaId || c.conversaId === conversaId)) || null;
}
