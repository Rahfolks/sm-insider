import { describe, expect, it } from 'vitest';
import { trechos, type TMatch } from './trechos.js';
import type { TeamData } from './scout.js';

const base: TMatch = { matchId: '1', home: 'Atlético Madrid', away: 'Barcelona', homeId: '1', awayId: '2', hg: 1, ag: 3, homeCoach: 'Carlo', awayCoach: 'Jeff', homePos: 9, awayPos: 7 };
const t = (o: Partial<TeamData>): TeamData => ({ poss: [50, 50], shots: [10, 10], onTarget: [3, 3], corners: [4, 4], yellow: [1, 1], red: [0, 0], pens: null, formation: [null, null], attack: [null, null], tempo: [null, null], pressing: [null, null], goals: [], stadium: null, crowd: null, ref: null, round: null, ...o });

describe('enquetes de trechos', () => {
  it('acha virada e artilheiro', () => {
    const r = trechos(base, t({ goals: [{ side: 'h', name: 'Pulisic', mins: "5'" }, { side: 'a', name: 'Yamal', mins: "30' 60'" }, { side: 'a', name: 'Silva', mins: "70'" }] }));
    expect(r.map((x) => x.kind)).toEqual(expect.arrayContaining(['virada', 'artilheiro', 'merito']));
    expect(r[0]!.options).toContain('Nada, o Jeff é monstro');
  });
  it('posse sem resultado e gol no fim', () => {
    const r = trechos({ ...base, hg: 1, ag: 1 }, t({ poss: [64, 36], shots: [18, 6], goals: [{ side: 'h', name: 'Griezmann', mins: "20'" }, { side: 'a', name: 'Lewandowski', mins: "89'" }] }));
    const k = r.map((x) => x.kind);
    expect(k).toContain('dominou');
    expect(k).toContain('fim');
    for (const x of r) for (const o of x.options) expect(o.length).toBeLessThanOrEqual(95);
  });
});
