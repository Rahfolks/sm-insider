import { describe, expect, it } from 'vitest';
import { bestEleven, notaDonos, posGroup, reportRows, type PStat } from './rodada.js';

const P = (o: Partial<PStat>): PStat => ({ sm_player_id: Math.random() * 1e6 | 0, sm_club_id: '1', opp_club_id: '2', name: 'X', pos_group: 'MID', rating: 6, minutes: 90, goals: 0, assists: 0, yellow: 0, red: 0, mom: false, team_goals: 1, opp_goals: 1, sub_on: false, ...o });
describe('time da rodada', () => {
  it('mapeia posições do SM', () => {
    expect([1, 4, 16, 64, 32, 256, 512, 2048, 1024, 16384].map(posGroup)).toEqual(['GK', 'DEF', 'DEF', 'DEF', 'MID', 'MID', 'MID', 'MID', 'ATT', 'ATT']);
  });
  it('dá bônus para gol de zagueiro, jogo sem sofrer gol e craque', () => {
    expect(notaDonos(P({ pos_group: 'DEF', rating: 7, goals: 1, opp_goals: 0, team_goals: 1 }))).toBe(70 + 8 + 4 + 1);
    expect(notaDonos(P({ pos_group: 'ATT', rating: 9, goals: 2, mom: true, team_goals: 3, opp_goals: 0 }))).toBe(90 + 12 + 4 + 1);
  });
  it('monta 11 com a formação de maior soma e ignora quem não jogou', () => {
    const ps = [P({ pos_group: 'GK', rating: 7 }), ...Array.from({ length: 5 }, (_, i) => P({ pos_group: 'DEF', rating: 6 + (i % 2) })), ...Array.from({ length: 5 }, () => P({ pos_group: 'MID', rating: 7 })), ...Array.from({ length: 4 }, () => P({ pos_group: 'ATT', rating: 8 })), P({ pos_group: 'ATT', rating: 10, minutes: 5 })];
    const { best } = bestEleven(ps);
    expect(best?.players).toHaveLength(11);
    expect(best?.formation).toBe('3-4-3');
    expect(best?.players.some((p) => p.minutes === 5)).toBe(false);
  });
  it('lê o relatório: pula quem não entrou (nota 12) e liga gol/assist pelo id da partida', () => {
    const rows = reportRows({ fix: '9', date: '2026-12-13', comp: 'league', home: { club: '1', score: 2 }, away: { club: '2', score: 0 }, mom: 'm1', goals: { m1: 2 }, assists: { m2: 1 }, yc: {}, rc: null, subsOn: [], inj: [],
      h: [{ mid: 'm1', pid: '100', name: 'HAALAND', pos: 16384, rating: 9, min: 90 }, { mid: 'm2', pid: '101', name: 'DE BRUYNE', pos: 2048, rating: 8, min: 90 }, { mid: 'm3', pid: '102', name: 'RESERVA', pos: 4, rating: 12, min: 0 }], a: [] });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ sm_player_id: 100, goals: 2, mom: true, pos_group: 'ATT', name: 'Haaland', team_goals: 2, opp_goals: 0 });
    expect(rows[1]).toMatchObject({ assists: 1, name: 'De Bruyne' });
  });
});
import { prettyName } from './rodada.js';
describe('nomes', () => {
  it('arruma caixa alta do SM', () => {
    expect(prettyName('Víctor OSIMHEN')).toBe('Víctor Osimhen');
    expect(prettyName('M.GIBBS-WHITE')).toBe('M. Gibbs-White');
    expect(prettyName('Doué')).toBe('Doué');
  });
});
