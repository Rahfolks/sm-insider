import { describe, expect, it } from 'vitest';
import { commitOf, DEFAULT_POTS, drawPlan, effectiveRevealed, seeded } from './sorteio.js';

const pots = DEFAULT_POTS.map((p, i) => p.map((name, j) => ({ name, smClubId: `${i}${j}` })));
const coaches = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, name: `Técnico ${i}` }));

describe('sorteio', () => {
  it('cada técnico pega um clube e cada pote manda 2 para cada divisão', () => {
    const r = drawPlan(pots, coaches, {}, seeded('abc'));
    expect(r).toHaveLength(20);
    expect(new Set(r.map((p) => p.coachId)).size).toBe(20);
    expect(new Set(r.map((p) => p.smClubId)).size).toBe(20);
    for (let pot = 1; pot <= 5; pot++) {
      const inPot = r.filter((p) => p.pot === pot);
      expect(inPot.filter((p) => p.division === 1)).toHaveLength(2);
      expect(inPot.filter((p) => p.division === 2)).toHaveLength(2);
    }
    // ordem da cerimônia: Divisão 1 inteira (pote 1 ao 5), depois Divisão 2
    expect(r.slice(0, 10).every((p) => p.division === 1)).toBe(true);
    expect(r.slice(0, 10).map((p) => p.pot)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(r.slice(10).map((p) => p.pot)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(r.map((p) => p.n)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
  it('mesma semente, mesmo sorteio; o código lacrado confere', () => {
    const a = drawPlan(pots, coaches, {}, seeded('xyz'));
    const b = drawPlan(pots, coaches, {}, seeded('xyz'));
    expect(a).toEqual(b);
    expect(commitOf(a, 'xyz')).toBe(commitOf(b, 'xyz'));
    expect(commitOf(a, 'xyz')).not.toBe(commitOf(a, 'outra'));
  });
  it('respeita quem não pode reassumir o clube', () => {
    for (let s = 0; s < 30; s++) {
      const r = drawPlan(pots, coaches, { c0: ['00', '01', '02'] }, seeded(`s${s}`));
      expect(['00', '01', '02']).not.toContain(r.find((p) => p.coachId === 'c0')!.smClubId);
    }
  });
  it('recusa quando o número de clubes e técnicos não bate', () => {
    expect(() => drawPlan(pots, coaches.slice(0, 19), {}, seeded('a'))).toThrow();
  });
  it('modo automático abre uma bolinha a cada intervalo', () => {
    const t0 = Date.parse('2026-12-22T12:00:00Z');
    const d = { status: 'locked' as const, result: drawPlan(pots, coaches, {}, seeded('q')), revealed: 2, auto_every: 8, revealed_at: new Date(t0).toISOString() };
    expect(effectiveRevealed(d, t0 + 7_000)).toBe(2);
    expect(effectiveRevealed(d, t0 + 17_000)).toBe(4);
    expect(effectiveRevealed(d, t0 + 999_000)).toBe(20);
  });
});

import { divisionBrand } from './content.js';
describe('identidade por divisão', () => {
  const b = { theme: 'ucl', line1: 'CHAMPIONS', line2: 'LEAGUE', divisions: { '1': { theme: 'ucl' }, '2': { theme: 'uel', line1: 'EUROPA', line2: 'LEAGUE' } } };
  it('Divisão 2 usa a Europa League e Divisão 1 a Champions', () => {
    expect(divisionBrand(b, { division: 'Divisão 2' }, null, null).theme).toBe('uel');
    expect(divisionBrand(b, {}, { division: 'Divisão 1' }, null).theme).toBe('ucl');
    expect(divisionBrand(b, {}, null, null).theme).toBe('ucl');
  });
});

describe('commit-reveal com configuração', () => {
  const pots = DEFAULT_POTS.map((p, i) => p.map((name, j) => ({ name, smClubId: `${i}${j}` })));
  const coaches = Array.from({ length: 20 }, (_, i) => ({ id: `c${i}`, name: `T${i}` }));
  it('hash da configuração muda com qualquer alteração e entra no código lacrado', async () => {
    const { configHashOf } = await import('./sorteio.js');
    const base = { title: 'x', coaches, pots };
    const h1 = configHashOf(base);
    expect(configHashOf({ ...base, coaches: coaches.slice().reverse() })).not.toBe(h1);
    const r = drawPlan(pots, coaches, {}, seeded('k'));
    expect(commitOf(r, 'k', h1)).not.toBe(commitOf(r, 'k', 'outro'));
  });
});
