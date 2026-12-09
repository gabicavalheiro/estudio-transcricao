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
