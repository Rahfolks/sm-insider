import { describe, expect, it } from 'vitest';
import { artworkSvg } from './art.js';
import { parseCup } from './cups.js';
import { friendliesBody, shortScorer, sideGoals, type FriendlyGame } from './friendlies.js';

const RESP = {
  compInfo: { type: 'friendly' },
  results: {
    turnDate: '2026-12-27',
    _data: { Amistoso: [{ homeName: 'Brighton &amp; Hove Albion', homeTeam: '1', homeScore: '1', awayName: 'Juventus', awayTeam: '2', awayScore: '3', fixID: '377548023', homePenScore: '0', awayPenScore: '0', played: '1' }] },
    scorers: { Amistoso: [[
      { forename: 'Manuel', surname: 'LOCATELLI', club: '2', time: '7' },
      { forename: 'Francisco', surname: 'CONCEIÇÃO', club: '2', time: '18' },
      { forename: 'Francisco', surname: 'CONCEIÇÃO', club: '2', time: '61' },
      { forename: 'Evan', surname: 'FERGUSON', club: '1', time: '75' },
    ]] },
  },
  fixtures: { turnDate: '2026-12-28', _data: { Amistoso: [{ homeName: 'Bayern', homeTeam: '3', awayName: 'Como 1907', awayTeam: '1', fixID: '377548033', played: 0 }] } },
};

describe('amistosos', () => {
  it('lê resultados com gols e a agenda do SM', () => {
    const m = parseCup(RESP, new Set(['1', '2', '3']));
    expect(m).toHaveLength(2);
    const r = m.find((x) => x.played)!;
    expect(r.comp_type).toBe('friendly');
    expect(r.home_pen).toBeNull();
    expect(r.goals).toHaveLength(4);
    expect(m.find((x) => !x.played)!.goals).toBeNull();
  });

  it('monta o texto de resultados e da agenda', () => {
    const g: FriendlyGame = { fix: 1, date: '2026-12-27', played: true, home: { id: '1', name: 'Brighton', coach: 'Fernando' }, away: { id: '2', name: 'Juventus', coach: 'Wallace' }, hs: 1, as: 3, goals: parseCup(RESP, new Set(['1', '2']))[0]!.goals!, mom: { name: 'Francisco CONCEIÇÃO', rating: 8.4, club: '2' } };
    expect(shortScorer('Francisco CONCEIÇÃO')).toBe('Conceição');
    expect(shortScorer('M.OLISE')).toBe('Olise');
    expect(shortScorer('A.SAELEMAEKERS')).toBe('Saelemaekers');
    expect(sideGoals(g, '2')).toEqual(["Locatelli 7'", "Conceição 18' 61'"]);
    const res = friendliesBody('2026-12-27', [g], 'resultados', 'tecnicos', 'Champions League');
    expect(res).toContain('*Brighton* 1 × 3 *Juventus*');
    expect(res).toContain('@Fernando × @Wallace');
    expect(res).toContain('⭐ Conceição (8,4)');
    const ag = friendliesBody('2026-12-28', [{ ...g, played: false, hs: null, as: null, date: '2026-12-28' }], 'agenda', 'nenhum', 'Champions League');
    expect(ag).toContain('SEG 28/12');
    expect(ag).not.toContain('@');
  });

  it('a arte de placares aceita 10 jogos', () => {
    const t = { name: 'Real Madrid', smId: '1' };
    const svg = artworkSvg({ kind: 'scoreboard', kicker: 'Amistosos', title: 'Resultados · 27/12', footer: 'T1', comp: 'Pré-temporada', games: Array.from({ length: 10 }, () => ({ home: t, away: t, hg: 2, ag: 1, status: 'Fim' })) });
    expect(svg.startsWith('<svg')).toBe(true);
  });
});
