import type { DivisionView, Match } from '@sm/core';
import { describe, expect, it } from 'vitest';
import { ANGLES, matchFacts, ruleRumor, setoristaBody } from './setorista.js';

const row = (id: string, name: string, position: number, points: number, ga: number) => ({ smClubId: id, name, position, played: 11, won: 3, drawn: 2, lost: 6, gf: 12, ga, points, form: ['D', 'V', 'D', 'E', 'D'] as Array<'V' | 'E' | 'D'> });
const m = (round: number, h: string, a: string, hg: number | null, ag: number | null): Match => ({ smId: `${round}${h}${a}`, division: 'Divisão 1', round, date: '2026-12-17', homeId: h, awayId: a, home: h === '1' ? 'Barcelona' : 'PSG', away: a === '1' ? 'Barcelona' : 'PSG', homeGoals: hg, awayGoals: ag, played: hg !== null, goals: [] });
const div = { name: 'Divisão 1', currentRound: 11, resultDate: null, history: [], players: [], standings: [row('2', 'PSG', 1, 25, 8), row('1', 'Barcelona', 7, 12, 20)], matches: [m(3, '2', '1', 3, 0), m(12, '1', '2', null, null)] } as unknown as DivisionView;
const tag = (id: string) => (id === '1' ? '@Jeff' : '@Rafa');

describe('plantão do setorista por confronto', () => {
  const game = div.matches[1]!;
  it('fatos reais do confronto', () => {
    const f = matchFacts(div, game, tag).join('\n');
    expect(f).toContain('Barcelona (mandante, técnico @Jeff) × PSG (visitante, técnico @Rafa)');
    expect(f).toContain('PSG é o LÍDER');
    expect(f).toContain('Já se enfrentaram nesta temporada (rodada 3): PSG 3×0 Barcelona.');
    expect(f).toContain('Diferença na tabela: 13 pts');
  });
  it('boato de reserva mira o time pior e marca técnico, um ângulo por jogo', () => {
    for (const a of ANGLES) {
      const r = ruleRumor(div, game, a, tag, 0.1);
      expect(r.target).toBe('1');
      expect(r.tag).toBe(a.tag);
      expect(`${r.manchete} ${r.boato}`).toMatch(/@Jeff|@Rafa/);
    }
    const body = setoristaBody('Divisão 1', 12, [{ ...ruleRumor(div, game, ANGLES[0], tag, 0.1), home: 'Barcelona', away: 'PSG' }]);
    expect(body).toContain('⚔️ *Barcelona × PSG*');
    expect(body).toContain('Boatos 100% inventados');
  });
});
