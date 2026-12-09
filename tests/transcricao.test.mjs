import assert from 'node:assert/strict';
import test from 'node:test';
import { limparTranscricao } from '../gratuito/texto.js';

test('remove loop numérico longo', () => {
  const entrada = 'No início, se vendia o que é 91,000,000,00,00,00,00,00,00,00,00,00 percebe?';
  assert.equal(limparTranscricao(entrada), 'No início, se vendia o que é 91,000,000,00,00 percebe?');
});

test('colapsa frase repetida em loop', () => {
  const entrada = 'a gente vai fazer a conta a gente vai fazer a conta a gente vai fazer a conta a gente vai fazer a conta depois continua';
  assert.equal(limparTranscricao(entrada), 'a gente vai fazer a conta depois continua');
});

test('preserva repetição normal curta', () => {
  assert.equal(limparTranscricao('muito muito bom. Sim, sim.'), 'muito muito bom. Sim, sim.');
});

test('normaliza espaços e pontuação', () => {
  assert.equal(limparTranscricao('  Resup   vende revestimento .  '), 'Resup vende revestimento.');
});
