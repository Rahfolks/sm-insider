import { describe, expect, it } from 'vitest';
import { reportTeam } from './rodada.js';
import { scoutBody, scoutHighlights, scoutStats, scoutVerdict, type TeamData } from './scout.js';

const rep = {
  fix: '1', date: '2026-12-08', comp: 'leaguecup', home: { club: '10', score: 2 }, away: { club: '20', score: 1 }, mom: 'm1', goals: { m1: 2, m2: 1 }, assists: {}, yc: {}, rc: {}, subsOn: [], inj: [],
  h: [{ mid: 'm1', pid: '1', name: 'Benjamin SESKO', pos: 16384, rating: 9, min: 90 }], a: [{ mid: 'm2', pid: '2', name: 'E. TAPSOBA', pos: 4, rating: 7, min: 90 }],
  tm: { poss: [58, 42], shots: [10, 10], onT: [7, 4], corners: [7, 4], yc: [0, 1], rc: [0, 1], pens: null, form: ['4-2-3-1 B', '4-4-2'], attack: ['Ofensivo', 'Misto'], tempo: [], press: [], gt: { h: [['m1'], ['75, 81']], a: [['m2'], ['65']] }, stadium: "St James' Park", crowd: '57,910', ref: 'Peter Walton' },
};
const c = { homeId: '10', awayId: '20', home: 'Newcastle United', away: 'SSC Napoli', hs: 2, as: 1 };

describe('scout da partida', () => {
  const t = reportTeam(rep as never) as unknown as TeamData;
  it('lê os números e os gols com minuto do relatório', () => {
    expect(t.poss).toEqual([58, 42]);
    expect(t.goals).toEqual([{ side: 'h', name: 'Benjamin Sesko', mins: "75' 81'" }, { side: 'a', name: 'E. Tapsoba', mins: "65'" }]);
    expect(scoutStats(t).map((s) => s.label)).toEqual(['Posse de bola', 'Finalizações', 'Chutes no alvo', 'Escanteios', 'Cartões']);
    expect(scoutStats(t).at(-1)).toEqual({ label: 'Cartões', h: 0, a: 2 });
  });
  it('leitura do jogo só com números reais', () => {
    expect(scoutVerdict(c, t)).toBe('Newcastle United não deixou dúvida: 7 chutes no alvo contra 4.');
    expect(scoutVerdict(c, { ...t, poss: [40, 60] })).toContain('teve só 40% da bola e venceu');
  });
  it('texto com destaques e técnicos', () => {
    const hl = scoutHighlights(c, [{ sm_club_id: '10', name: 'Benjamin Sesko', rating: 9, minutes: 90, goals: 2, assists: 0, mom: true, yellow: 0, red: 0 }, { sm_club_id: '20', name: 'Tapsoba', rating: 7, minutes: 90, goals: 1, assists: 0, mom: false, yellow: 0, red: 0 }, { sm_club_id: '10', name: 'U. Simón', rating: 5, minutes: 90, goals: 0, assists: 0, mom: false, yellow: 0, red: 0 }]);
    expect(hl.map((h) => h.tag)).toEqual(['Craque do jogo', 'Melhor do SSC Napoli', 'Bagre do jogo']);
    const body = scoutBody({ ...c, label: 'Semifinal · Cup', coachH: 'LF', coachA: 'Gui' }, t, hl, scoutVerdict(c, t));
    expect(body).toContain('@LF × @Gui');
    expect(body).toContain("⚽ Benjamin Sesko 75' 81' × E. Tapsoba 65'");
    expect(body).toContain('🎯 Finalizações: 10 (7 no alvo) × 10 (4 no alvo)');
  });
});

import { destaqueLine } from './scout.js';
it('frase do destaque usa só os números do jogo e marca o rival', () => {
  for (let i = 0; i < 20; i++) {
    const l = destaqueLine({ name: 'Lamine Yamal', rating: 9, goals: 1, assists: 0, minutes: 60, mom: true }, 'Jeff', 'Everton', true)!;
    expect(l).toBeTruthy();
    expect((l.match(/\d+/g) ?? []).every((n) => ['9', '1', '60'].includes(n))).toBe(true);
  }
});
