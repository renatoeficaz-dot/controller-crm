// "Enviar por" padrão da conversa: o número que MAIS mandou mensagem para o cliente (empate → o usado por último).
// Se nunca enviamos nada, o que mais recebeu dele. Só considera números que ainda existem na lista.
export function numeroMaisUsado(messages, numbers) {
  const validos = new Set((numbers || []).map((n) => n.instance));
  const contar = (filtro) => {
    const c = new Map();
    (messages || []).forEach((m, i) => {
      if (!m.instance || !validos.has(m.instance) || !filtro(m)) return;
      const a = c.get(m.instance) || { n: 0, ult: -1 };
      c.set(m.instance, { n: a.n + 1, ult: i });
    });
    let melhor = null;
    for (const [inst, v] of c) if (!melhor || v.n > melhor.n || (v.n === melhor.n && v.ult > melhor.ult)) melhor = { inst, ...v };
    return melhor?.inst || null;
  };
  return contar((m) => m.fromMe) || contar(() => true);
}
