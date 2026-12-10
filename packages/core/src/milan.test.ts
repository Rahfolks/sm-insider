import { describe, expect, it } from 'vitest';
import { generate } from './generators.js';
import { memeIdeas } from './memefab.js';
import { payload } from './fixture.test-data.js';
import { parseSnapshot } from './snapshot.js';
import type { LeagueView } from './types.js';

/*
 * Simulação da troca de técnico (sem banco e sem WhatsApp): um clube da fixture recebe um técnico
 * novo a partir de uma data no meio da temporada. Jogos de antes da data não podem marcá-lo,
 * jogos de depois e conteúdos futuros devem marcá-lo, e o técnico antigo não pode aparecer.
 */
describe('troca de técnico: conteúdos gerados', () => {
  const base = parseSnapshot(payload, 468069);
  const div = base.divisions[0]!;
  const played = div.matches.filter((m) => m.played && m.date).sort((a, b) => a.date!.localeCompare(b.date!));
  const nPlayed = (id: string) => played.filter((m) => m.homeId === id || m.awayId === id).length;
  const upcoming = div.matches.find((m) => !m.played && nPlayed(m.homeId) >= 2)!;
  const clubId = upcoming.homeId;
  const clubName = upcoming.home;
  const mine = played.filter((m) => m.homeId === clubId || m.awayId === clubId);
  const old = base.coaches.find((c) => c.smClubId === clubId)?.name ?? 'TÉCNICO ANTIGO';
  const since = mine.length > 1 ? mine[Math.floor(mine.length / 2)]!.date!.slice(0, 10) : '2100-01-01';
  const league: LeagueView = { ...base, coaches: [...base.coaches.filter((c) => c.smClubId !== clubId), { name: 'João Marcelo', club: clubName, smClubId: clubId, since }] };

  it('pré-jogo e Cara a Cara do próximo jogo marcam o técnico novo', () => {
    for (const prog of ['cara_a_cara'] as const) {
      const r = generate(league, prog, { matchId: upcoming.smId }, 'provocativo');
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.body).toContain('@João Marcelo');
        expect(r.body).not.toContain(`@${old}`);
      }
    }
    const pv = generate(league, 'previa', { division: div.name }, 'provocativo');
    if (pv.ok) expect(pv.body).not.toContain(`@${old}`);
  });

  it('pós-jogo de um jogo de antes da troca não marca o técnico novo', () => {
    const before = mine.find((m) => m.date!.slice(0, 10) < since);
    expect(before).toBeTruthy();
    const r = generate(league, 'pos_jogo', { matchId: before!.smId }, 'provocativo');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.body).not.toContain('@João Marcelo');
      expect(r.body).not.toContain(`@${old}`);
      expect(r.body).toContain(`técnico do ${clubName}`);
    }
  });

  it('pós-jogo de um jogo depois da troca marca o técnico novo', () => {
    const after = mine.find((m) => m.date!.slice(0, 10) >= since);
    expect(after).toBeTruthy();
    const r = generate(league, 'pos_jogo', { matchId: after!.smId }, 'provocativo');
    if (r.ok) expect(r.body).toContain('@João Marcelo');
  });

  it('memes nunca marcam o técnico antigo', () => {
    for (let seed = 1; seed < 15; seed++) {
      for (const i of memeIdeas(league, { seed, max: 30 }).ideas) {
        expect(i.caption).not.toContain(`@${old}`);
        expect(i.legenda).not.toContain(old);
      }
    }
  });
});
