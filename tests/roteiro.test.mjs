import assert from 'node:assert/strict';
import test from 'node:test';
import { analisarRoteiro } from '../gratuito/texto.js';

test('separa as sete seções do roteiro gerado em uma chamada', () => {
  const secoes = analisarRoteiro([
    'TÍTULO: Entender antes de orçar',
    'OBJETIVO: Identificar a necessidade do cliente antes de enviar o orçamento',
    'INSTRUTOR: Antes do preço, entenda o uso. Isso evita indicar o revestimento errado.',
    'CLIENTE: Olá! Quero um orçamento de piso para a sala.',
    'VENDEDOR: Posso ajudar! A sala recebe sol direto durante o dia?',
    'COMENTÁRIO: Confira o uso antes de fechar. A indicação muda conforme o ambiente.',
    'PRÁTICA: Revise uma conversa e marque a pergunta que faltou.',
  ].join('\n'));
  assert.equal(secoes.title, 'Entender antes de orçar');
  assert.equal(secoes.customer, 'Olá! Quero um orçamento de piso para a sala.');
  assert.equal(secoes.task, 'Revise uma conversa e marque a pergunta que faltou.');
});

test('aceita rótulos sem acento e texto em mais de uma linha', () => {
  const secoes = analisarRoteiro('TITULO: Teste\nOBJETIVO: Testar\nINSTRUTOR: Primeira frase.\nSegunda frase.\nCLIENTE: Oi\nVENDEDOR: Olá\nCOMENTARIO: Cuidado\nPRATICA: Faça');
  assert.equal(secoes.intro, 'Primeira frase. Segunda frase.');
});

test('retorna null quando falta seção, para usar o caminho antigo', () => {
  assert.equal(analisarRoteiro('TÍTULO: Só isso'), null);
});
