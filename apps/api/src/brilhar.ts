import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { loadReforcos, playerLabel, shortPos } from './reforcos.js';
import type { LeagueRow } from './sync.js';

/*
 * "Quem vai brilhar?": um craque por clube da divisão (10 opções, dentro do limite de 12 da enquete do WhatsApp).
 * O app sugere o jogador de maior overall do elenco (já contando reforços com oferta aceita e sem quem está de saída);
 * o editor pode trocar por outro jogador do clube antes de gerar.
 */

type Cand = { name: string; label: string; pos: string; rating: number; isNew: boolean };
export interface ClubCands {
  smId: string;
  name: string;
  division: string;
  coach: { id: string; name: string } | null;
  candidates: Cand[];
}

const nk = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/Ø/g, 'O');

export async function loadBrilhar(ctx: AppContext, leagueId: string): Promise<ClubCands[]> {
  const [r, cl, pl, tr] = await Promise.all([
    loadReforcos(ctx, leagueId),
    ctx.db.from('clubs').select('id,sm_club_id').eq('league_id', leagueId),
    ctx.db.from('players').select('name,club_id,sm_rating,position').eq('league_id', leagueId).limit(4000),
    ctx.db.from('transfers').select('player_name,from_club_id,to_club_id,offers,status').eq('league_id', leagueId).like('sm_ref', 'at:%').eq('status', 'aceita'),
  ]);
  const idOf = new Map(((cl.data ?? []) as Array<{ id: string; sm_club_id: number }>).map((c) => [String(c.sm_club_id), c.id]));
  const leaving = new Set<string>();
  for (const t of (tr.data ?? []) as Array<{ player_name: string; from_club_id: string | null; to_club_id: string | null; offers: unknown; status?: string }>) {
    if (t.status && t.status !== 'aceita') continue;
    if (t.from_club_id) leaving.add(`${t.from_club_id}|${nk(t.player_name)}`);
    for (const o of Array.isArray(t.offers) ? (t.offers as string[]) : []) if (t.to_club_id) leaving.add(`${t.to_club_id}|${nk(o)}`);
  }
  const players = (pl.data ?? []) as Array<{ name: string; club_id: string | null; sm_rating: number | null; position: string | null }>;
  return r.clubs.map((c) => {
    const cid = idOf.get(c.smId) ?? '';
    const newNames = new Set(c.arrivals.map((a) => nk(a.player)));
    const map = new Map<string, Cand>();
    for (const p of players)
      if (p.club_id === cid && p.sm_rating !== null && !leaving.has(`${cid}|${nk(p.name)}`))
        map.set(nk(p.name), { name: p.name, label: playerLabel(p.name), pos: shortPos(p.position ?? ''), rating: Number(p.sm_rating), isNew: newNames.has(nk(p.name)) });
    for (const a of c.arrivals)
      if (a.status === 'aceita' && a.rating !== null && !map.has(nk(a.player))) map.set(nk(a.player), { name: a.player, label: a.label, pos: a.pos, rating: a.rating, isNew: true });
    const candidates = [...map.values()].sort((a, b) => b.rating - a.rating || Number(b.isNew) - Number(a.isNew)).slice(0, 8);
    return { smId: c.smId, name: c.name, division: c.division, coach: c.coach, candidates };
  });
}

export function brilharBody(picks: Array<{ club: ClubCands; cand: Cand }>, o: { compName: string; tags: boolean }) {
  const L = [`✨ *QUEM VAI BRILHAR NA ${o.compName.toUpperCase()}?*`, '_Um craque por clube. Vota no que você acha que vai decidir a temporada_ 👇', ''];
  for (const { club, cand } of picks) {
    const who = club.coach ? (o.tags ? `@${club.coach.name}` : club.coach.name) : 'sem técnico';
    L.push(`⭐ *${cand.label}* (${[cand.pos, cand.rating].filter(Boolean).join(', ')}) — ${club.name} · ${who}${cand.isNew ? ' 🆕' : ''}`);
  }
  if (picks.some((p) => p.cand.isNew)) L.push('', '🆕 = reforço da janela');
  L.push('', '🗳️ Todo mundo vota: quem vai ser o craque da temporada?');
  return L.join('\n').trim();
}

export function registerBrilhar(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/brilhar', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    return { clubs: await loadBrilhar(ctx, id) };
  });

  app.post('/leagues/:id/brilhar/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        division: z.enum(['1', '2']).default('1'),
        picks: z.record(z.string(), z.string()).default({}),
        tags: z.boolean().default(true),
        mentionAll: z.boolean().default(true),
      })
      .parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { branding?: { theme?: string; title?: string; divisions?: Record<string, { title?: string }> } };
    const clubs = (await loadBrilhar(ctx, id)).filter((c) => c.division === b.division && c.candidates.length);
    if (clubs.length < 2) throw new HttpError(400, 'Elencos ainda não sincronizados nessa divisão.');
    const picks = clubs.slice(0, 12).map((club) => ({ club, cand: club.candidates.find((x) => x.name === b.picks[club.smId]) ?? club.candidates[0]! })).sort((a, c) => c.cand.rating - a.cand.rating || a.club.name.localeCompare(c.club.name));
    const br = league.branding;
    const compName = br?.divisions?.[b.division]?.title ?? br?.title ?? league.name;
    const style: 'ucl' | 'uel' = b.division === '2' && br?.theme === 'ucl' ? 'uel' : 'ucl';
    const body = brilharBody(picks, { compName, tags: b.tags });
    const poll = { question: `Quem vai brilhar na ${compName}?`, options: picks.map((p) => `${p.cand.label} · ${p.club.name}`.slice(0, 100)) };
    const title = `Quem vai brilhar · ${compName}`;
    const saved = await saveContent(ctx, league, {
      program: 'enquete',
      scope: {},
      tone: 'provocativo',
      title,
      body,
      data: {
        plain: true,
        mentionAll: b.mentionAll,
        division: b.division,
        poll,
        brilhar: { style, comp: compName, picks: picks.map((p) => ({ club: p.club.smId, clubName: p.club.name, coach: p.club.coach?.name ?? null, player: p.cand.label, pos: p.cand.pos, rating: p.cand.rating, isNew: p.cand.isNew })) },
        topic: { key: `brilhar:${b.division}`, title, kind: 'enquete', coachIds: picks.map((p) => p.club.coach?.id).filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'arte do quem vai brilhar falhou');
      return null;
    }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art, poll };
  });
}
