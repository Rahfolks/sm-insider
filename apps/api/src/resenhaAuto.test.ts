import { describe, expect, it } from 'vitest';
import { nextAllowed } from './resenhaAuto.js';
import { autoChoose, trechos } from './trechos.js';

describe('resenha automática', () => {
  it('não posta de madrugada: joga para as 10h de Brasília', () => {
    const late = new Date('2026-12-20T04:30:00Z'); // 01:30 em SP
    expect(nextAllowed(late).toISOString()).toBe('2026-12-20T13:00:00.000Z');
    const day = new Date('2026-12-20T15:00:00Z'); // 12h em SP
    expect(nextAllowed(day).toISOString()).toBe(day.toISOString());
  });
  it('escolhe só jogos com lance de verdade, o mais quente primeiro', () => {
    const base = { homeId: '1', awayId: '2', homeCoach: 'A', awayCoach: 'B', homePos: null, awayPos: null };
    const m1 = { ...base, matchId: 'a', home: 'X', away: 'Y', hg: 1, ag: 0 };
    const m2 = { ...base, matchId: 'b', home: 'Z', away: 'W', hg: 4, ag: 0 };
    const items = [m1, m2].map((m) => ({ ...m, trechos: trechos(m, null) }));
    const c = autoChoose(items, 3);
    expect(c.map((x) => x.it.matchId)).toEqual(['b']); // 1×0 sem lance fica de fora
    expect(c[0]!.tr.kind).toBe('goleada');
  });
});
