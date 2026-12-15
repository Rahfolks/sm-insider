import { describe, expect, it } from 'vitest';
import { parseCup } from './cups.js';
describe('copas', () => {
  it('lê resultados com pênaltis e próximos jogos só dos clubes da liga', () => {
    const d = {
      compInfo: { type: 'leaguecup' },
      results: { turnDate: '2026-12-08', roundName: 'Semi Final', _data: { 'Os Donos da Bola Cup': [
        { homeName: 'Barcelona', homeTeam: '1', homeScore: '1', awayName: 'Internazionale', awayTeam: '2', awayScore: '1', fixID: '10', homePenScore: '5', awayPenScore: '4', played: '1', _msg: 'Barcelona vence por 5 - 4 nos pênaltis.' },
        { homeName: 'Fora', homeTeam: '8', homeScore: '1', awayName: 'Outro', awayTeam: '9', awayScore: '0', fixID: '11', played: '1' },
      ] } },
      fixtures: { turnDate: '2026-12-15', roundName: 'Final', _data: { 'Os Donos da Bola Cup': [{ homeName: 'Barcelona', homeTeam: '1', awayName: 'Newcastle', awayTeam: '3', fixID: '12', played: 0 }] } },
    };
    const r = parseCup(d, new Set(['1', '2', '3']));
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ sm_fix_id: 10, home_score: 1, away_score: 1, home_pen: 5, away_pen: 4, played: true, round_name: 'Semi Final', match_date: '2026-12-08' });
    expect(r[1]).toMatchObject({ sm_fix_id: 12, played: false, home_score: null, round_name: 'Final' });
    expect(parseCup({ compInfo: { type: 'league' } }, new Set(['1']))).toEqual([]);
  });
});

import { cupPost } from './cups.js';
describe('enquete da final', () => {
  const base = { comp_type: 'leaguecup', comp_name: 'Os Donos da Bola Cup', note: null, home_pen: null, away_pen: null } as const;
  const final = { ...base, sm_fix_id: 9, round_name: 'Final', match_date: '2026-12-15', home_id: '1', away_id: '2', home_name: 'Barcelona', away_name: 'Newcastle United', home_score: null, away_score: null, played: false };
  const semi = { ...base, sm_fix_id: 8, round_name: 'Semi Final', match_date: '2026-12-08', home_id: '1', away_id: '3', home_name: 'Barcelona', away_name: 'Internazionale', home_score: 1, away_score: 1, home_pen: 5, away_pen: 4, played: true };
  it('marca os técnicos, mostra o caminho e monta a enquete da taça', () => {
    const p = cupPost(final, [final, semi], new Map([['1', { name: 'Rafa' }], ['2', { name: 'Leo' }]]), 'Taça não aceita desculpa', 'tecnicos');
    expect(p.stage).toBe('Final');
    expect(p.body).toContain('@Rafa');
    expect(p.body).toContain('@Leo');
    expect(p.body).toContain('✅ 1×1 Internazionale (5–4 pên.) · Semifinal');
    expect(p.question).toBe('🏆 Os Donos da Bola Cup: quem levanta a taça?');
    expect(p.options).toEqual(['🏆 Barcelona', '🏆 Newcastle United', '🧤 Só nos pênaltis']);
  });
});
