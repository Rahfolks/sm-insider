import { describe, expect, it } from 'vitest';
import { craqueCandidates } from './craque.js';
import type { LeagueView, Match } from './types.js';

const m = (id: string, round: number, home: [string, string, number], away: [string, string, number], goals: Array<[string, string, number]>): Match => ({
  smId: id, division: 'D1', round, date: '2026-12-10', homeId: home[0], home: home[1], awayId: away[0], away: away[1], homeGoals: home[2], awayGoals: away[2], played: true,
  goals: goals.map(([club, player, minute]) => ({ smClubId: club, player, minute })),
});
const row = (id: string, name: string, position: number, points: number) => ({ smClubId: id, name, position, points, played: 9, won: 3, drawn: 0, lost: 0, gf: 10, ga: 5, form: [] });
const view = {
  divisions: [{
    name: 'D1',
    standings: [row('1', 'Líder', 1, 25), row('2', 'Lanterna', 4, 3), row('3', 'Meio', 2, 15), row('4', 'Outro', 3, 10)],
    matches: [
      m('a', 10, ['2', 'Lanterna', 1], ['1', 'Líder', 0], [['2', 'Zé Zebra', 70]]),
      m('b', 10, ['3', 'Meio', 4], ['4', 'Outro', 1], [['3', 'Hat Trick', 10], ['3', 'Hat Trick', 30], ['3', 'Hat Trick', 50], ['3', 'Coadjuvante', 60], ['4', 'Honra', 80]]),
    ],
    players: [],
    history: [],
  }],
  coaches: [{ name: 'Fulano', club: 'Lanterna', smClubId: '2' }],
} as unknown as LeagueView;

describe('Craque da Rodada', () => {
  it('prioriza hat-trick e gol único da zebra contra o líder, com motivo e 1 por clube', () => {
    const r = craqueCandidates(view);
    expect(r.candidates.map((c) => c.player).slice(0, 2).sort()).toEqual(['Hat Trick', 'Zé Zebra']);
    const zebra = r.candidates.find((c) => c.player === 'Zé Zebra')!;
    expect(zebra.reasons).toEqual(expect.arrayContaining(['gol único da vitória', 'vitória de zebra', 'venceu o líder']));
    expect(zebra.coach).toBe('@Fulano');
    expect(new Set(r.candidates.map((c) => c.smClubId)).size).toBe(r.candidates.length);
    expect(r.candidates.some((c) => c.player === 'Coadjuvante')).toBe(false);
  });
});
