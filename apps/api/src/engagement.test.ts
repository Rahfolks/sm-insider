import { describe, expect, it } from 'vitest';
import { scoreOf, tierOf } from './engagement.js';
describe('engajamento', () => {
  it('pesa resposta, voto e palpite acima de mensagem e limita o flood', () => {
    expect(scoreOf({ messages: 100, replies: 0, votes: 0, picks: 0 })).toBe(40);
    expect(scoreOf({ messages: 2, replies: 1, votes: 2, picks: 1 })).toBe(2 + 3 + 4 + 2);
  });
  it('classifica relativo ao mais ativo', () => {
    expect(tierOf(0, true, 50)).toBe('sumido');
    expect(tierOf(10, false, 50)).toBe('sem_numero');
    expect(tierOf(40, true, 50)).toBe('fogo');
    expect(tierOf(15, true, 50)).toBe('ativo');
    expect(tierOf(5, true, 50)).toBe('morno');
  });
});
