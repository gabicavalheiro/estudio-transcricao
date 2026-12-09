// Remove loops típicos do Whisper sem reescrever o restante da transcrição.
export function limparTranscricao(texto) {
  let limpo = String(texto || '').replace(/\s+/g, ' ').trim();

  // Ex.: "91,000,000,00,00,00,..." vira "91,000,000,00".
  limpo = limpo.replace(/\b\d[\d.,]*\d\b/g, token => {
    if (!token.includes(',')) return token;
    const partes = token.split(',');
    if (partes.length < 8) return token;
    const resultado = [];
    let repeticoes = 0;
    for (const parte of partes) {
      if (parte === resultado.at(-1)) {
        repeticoes++;
        if (repeticoes >= 2) continue;
      } else {
        repeticoes = 0;
      }
      resultado.push(parte);
    }
    return resultado.length < partes.length ? resultado.join(',') : token;
  });

  // Colapsa frases ou palavras repetidas muitas vezes em sequência.
  const palavras = limpo.split(' ').filter(Boolean);
  const normalizar = palavra => palavra.toLocaleLowerCase('pt-BR').replace(/[^\p{L}\p{N}]/gu, '');
  let mudou = true;
  while (mudou) {
    mudou = false;
    for (let tamanho = 6; tamanho >= 1 && !mudou; tamanho--) {
      for (let inicio = 0; inicio + tamanho * 4 <= palavras.length; inicio++) {
        const trecho = palavras.slice(inicio, inicio + tamanho).map(normalizar).join(' ');
        if (!trecho.trim()) continue;
        let repeticoes = 1;
        while (inicio + tamanho * (repeticoes + 1) <= palavras.length &&
               palavras.slice(inicio + tamanho * repeticoes, inicio + tamanho * (repeticoes + 1)).map(normalizar).join(' ') === trecho) {
          repeticoes++;
        }
        if (repeticoes >= 4) {
          palavras.splice(inicio + tamanho, tamanho * (repeticoes - 1));
          mudou = true;
          break;
        }
      }
    }
  }

  return palavras.join(' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/([.!?])\1{2,}/g, '$1')
    .trim();
}

export function analisarRoteiro(texto) {
  const rotulos = { 'TÍTULO':'title', 'TITULO':'title', 'OBJETIVO':'objective', 'INSTRUTOR':'intro',
    'CLIENTE':'customer', 'VENDEDOR':'seller', 'COMENTÁRIO':'close', 'COMENTARIO':'close',
    'PRÁTICA':'task', 'PRATICA':'task' };
  const partes = {};
  let atual = null;
  for (const linha of String(texto || '').split(/\r?\n/)) {
    const m = linha.match(/^\s*[#*\-\s]*(TÍTULO|TITULO|OBJETIVO|INSTRUTOR|CLIENTE|VENDEDOR|COMENTÁRIO|COMENTARIO|PRÁTICA|PRATICA)\s*:\s*(.*)$/i);
    if (m) { atual = rotulos[m[1].toUpperCase()]; partes[atual] = m[2]; }
    else if (atual && linha.trim()) partes[atual] += ' ' + linha.trim();
  }
  for (const chave of Object.keys(partes)) {
    partes[chave] = partes[chave].replace(/\s+/g, ' ').replace(/^[“"]|[”"]$/g, '').trim();
  }
  const obrigatorias = ['title','objective','intro','customer','seller','close','task'];
  return obrigatorias.every(chave => partes[chave]) ? partes : null;
}
