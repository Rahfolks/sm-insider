import { describe, expect, it } from 'vitest';
import { composeMarketDay, looksLikeMarket } from './mercadoDia.js';

describe('Mercado do Dia', () => {
  it('pega anúncio de negociação e ignora conversa comum', () => {
    expect(looksLikeMarket('Vendo Palacios, 82 de rating, aceito proposta')).toBe(true);
    expect(looksLikeMarket('Procuro um zagueiro até 30M')).toBe(true);
    expect(looksLikeMarket('Alguém quer trocar um volante por lateral?')).toBe(true);
    expect(looksLikeMarket('Aston acerta com Ritsu Doan para compor seu elenco.')).toBe(true);
    expect(looksLikeMarket('Marquinhos tbm está pra negócios!')).toBe(true);
    expect(looksLikeMarket('kkkkk que goleada ontem')).toBe(false);
    expect(looksLikeMarket('bom dia')).toBe(false);
  });
  it('monta a mensagem por tipo, marcando quem é técnico', () => {
    const body = composeMarketDay(
      '2026-12-14',
      [
        { p: 'P1', kind: 'vende', text: 'Palacios na vitrine, aceita proposta' },
        { p: 'P2', kind: 'procura', text: 'quer um zagueiro' },
      ],
      [
        { key: 'P1', name: 'João Marcelo', club: 'Milan', tag: '@João Marcelo' },
        { key: 'P2', name: 'Zé', club: null, tag: null },
      ],
      null,
    );
    expect(body).toContain('MERCADO DO DIA');
    expect(body).toContain('📤 *NA VITRINE*\n• @João Marcelo (Milan): Palacios na vitrine');
    expect(body).toContain('🔎 *PROCURANDO REFORÇO*\n• *Zé*: quer um zagueiro');
    expect(body).not.toContain('TROCA NA MESA');
  });
});

import { suggestMarketPoll } from './mercadoDia.js';
describe('Enquete do Mercado do Dia', () => {
  it('sugere os clubes do dia, fechados primeiro, sem repetir', () => {
    const people = [
      { key: 'P1', name: 'A', club: 'Roma', tag: null },
      { key: 'P2', name: 'B', club: 'Chelsea', tag: null },
    ];
    const poll = suggestMarketPoll(
      [
        { p: 'P1', kind: 'procura', text: 'x' },
        { p: 'P2', kind: 'fechado', text: 'y' },
        { p: 'P1', kind: 'vende', text: 'z' },
      ],
      people,
    );
    expect(poll?.options).toEqual(['Chelsea', 'Roma']);
    expect(suggestMarketPoll([{ p: 'P1', kind: 'vende', text: 'x' }], people)).toBeNull();
  });
});
