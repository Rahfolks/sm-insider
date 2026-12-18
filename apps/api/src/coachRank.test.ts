import { describe, expect, it } from 'vitest';
import { buildCoachTable, rankingBody, titleLeaders, titlesBody, trophyWeight } from './coachRank.js';

const best = { custID: ['1', '2', '3', '4'], custName: ['Ana .', 'Bia', 'Caio', 'Duda'], clubID: ['10', '20', '30', '40'], clubName: ['Real', 'Arsenal', 'Inter', 'Milan'], points: ['250', '196', '148', '1'], avgPoints: ['3.39', '2.61', '2.31', '0.33'], numGames: ['74', '75', '64', '3'] };
const seasons = [
  { id: '1', name: 'Temporada 1', honours: { custID: ['2', '1', '9'], custName: [], clubID: [], clubName: ['Arsenal', 'Real', 'X'], compName: ['Divisão 1', 'SMFA Champions Cup', 'Divisão 2'] } },
  { id: '2', name: 'Temporada 2', honours: { custID: ['1', '1', '3'], custName: [], clubID: [], clubName: ['Real', 'Real', 'Inter'], compName: ['Divisão 1', 'SMFA Super Cup', 'Divisão 2'] } },
];

describe('técnicos', () => {
  it('soma títulos por técnico atual e ignora ex-técnicos', () => {
    const rows = buildCoachTable(best, seasons, new Map([['10', 'Ana']]));
    expect(rows.map((r) => [r.coach, r.titles.length, r.rank])).toEqual([['Ana', 3, 1], ['Bia', 1, 2], ['Caio', 1, 3], ['Duda', 0, 4]]);
    const { top, bottom } = titleLeaders(rows);
    expect(top.map((r) => r.coach)).toEqual(['Ana', 'Bia', 'Caio']); // Divisão 1 pesa mais que Divisão 2
    expect(bottom[0]!.coach).toBe('Duda');
    expect(trophyWeight('Divisão 2 Eliminatória')).toBeLessThan(trophyWeight('Divisão 2'));
  });
  it('monta os textos com marcação e plural certo', () => {
    const rows = buildCoachTable(best, seasons);
    const tag = (r: { coach: string }) => `@${r.coach}`;
    const rk = rankingBody(rows, tag);
    expect(rk).toContain('🥇 *@Ana* · Real');
    expect(rk).toContain('@Duda soma 1 ponto em 3 jogos');
    const t = titlesBody('top', titleLeaders(rows).top, tag);
    expect(t).toContain('SMFA Champions Cup (T1)');
    expect(titlesBody('bottom', titleLeaders(rows).bottom, tag)).toContain('nenhuma taça');
  });
});
