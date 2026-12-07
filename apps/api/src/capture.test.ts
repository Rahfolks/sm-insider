import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseSnapshot } from '@sm/core';
import { applyParsed, bookmarklet, parseLeagueResponse } from './capture.js';

const load = (n: number) => JSON.parse(readFileSync(new URL(`./__fixtures__/league-div${n}.json`, import.meta.url), 'utf8'));

describe('captura pelo celular', () => {
  it('converte a resposta da liga no mesmo snapshot da extensão', () => {
    const world: Record<string, unknown> = {};
    for (const n of [1, 2]) {
      const p = parseLeagueResponse(load(n));
      expect(p.world).toBe('468069');
      applyParsed(world, p.divs);
    }
    const view = parseSnapshot({ db: { '468069': world } }, '468069');
    expect(view.divisions.map((d) => d.name).sort()).toEqual(['Divisão 1', 'Divisão 2']);
    for (const d of view.divisions) {
      expect(d.standings).toHaveLength(10);
      expect(d.matches.some((m) => m.played)).toBe(true);
    }
  });
  it('não troca dados novos por antigos', () => {
    const world: Record<string, any> = {};
    const p = parseLeagueResponse(load(1));
    applyParsed(world, p.divs);
    const before = JSON.stringify(world['Divisão 1'].rows);
    const old = parseLeagueResponse(load(1));
    for (const r of old.divs['Divisão 1']!.rows) r.games = 1;
    applyParsed(world, old.divs);
    expect(JSON.stringify(world['Divisão 1'].rows)).toBe(before);
  });
  it('atalho só relê competition-ajax.php?action=league', () => {
    const b = decodeURIComponent(bookmarklet('https://api.exemplo', 'tok'));
    expect(b.startsWith('javascript:')).toBe(true);
    expect(() => new Function(b.slice('javascript:'.length))).not.toThrow();
    expect(b).toContain("searchParams.get('action')==='league'");
    expect(b).toContain('https://api.exemplo/capture');
  });
});
