import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Gênio Tático: escada de selos inspirada nas conquistas do SM, medida pelos pontos que o técnico soma
 * (vitória 3, empate 1). Na pré-temporada contam os amistosos. A raridade de cada selo vem da fatia de
 * técnicos da liga que já o têm. Cada nível novo fica guardado com a data e se já foi anunciado no grupo.
 */

export const TIERS = [
  { n: 1, name: 'Táticas da liga de domingo', short: 'Liga de domingo', pts: 4 },
  { n: 2, name: 'Táticas de amador', short: 'Amador', pts: 8 },
  { n: 3, name: 'Táticas de semi-pro', short: 'Semi-pro', pts: 10 },
  { n: 4, name: 'Táticas de pro', short: 'Pro', pts: 12 },
  { n: 5, name: 'Táticas de classe mundial', short: 'Classe mundial', pts: 16 },
  { n: 6, name: 'Táticas de lendário', short: 'Lendário', pts: 22 },
] as const;

export function rarity(share: number) {
  if (share > 0.5) return 'Vulgar';
  if (share > 0.25) return 'Invulgar';
  if (share > 0.1) return 'Raro';
  return 'Muito raro';
}
export const tierOf = (pts: number) => [...TIERS].reverse().find((t) => pts >= t.pts) ?? null;

export interface GenioRow {
  smId: string;
  name: string;
  division: string;
  coach: { id: string; name: string } | null;
  j: number;
  v: number;
  e: number;
  d: number;
  pts: number;
  tier: number;
  next: { n: number; short: string; pts: number; falta: number } | null;
}

export async function computeGenio(ctx: AppContext, leagueId: string, season = 'pre') {
  const [cl, ms, coaches, bd] = await Promise.all([
    ctx.db.from('clubs').select('sm_club_id,name,division').eq('league_id', leagueId),
    ctx.db.from('cup_matches').select('home_id,away_id,home_score,away_score,played,match_date').eq('league_id', leagueId).eq('comp_type', 'friendly').eq('played', true),
    coachIndex(ctx, leagueId),
    ctx.db.from('genio_badges').select('club_sm_id,tier,points,unlocked_at,announced_content_id').eq('league_id', leagueId).eq('season_key', season),
  ]);
  const clubs = (cl.data ?? []) as Array<{ sm_club_id: number; name: string; division: string | null }>;
  const rows = new Map<string, GenioRow>();
  for (const c of clubs) rows.set(String(c.sm_club_id), { smId: String(c.sm_club_id), name: c.name, division: (c.division ?? '').match(/\d+/)?.[0] ?? '1', coach: coaches.get(String(c.sm_club_id)) ?? null, j: 0, v: 0, e: 0, d: 0, pts: 0, tier: 0, next: null });
  let lastDate = '';
  for (const m of (ms.data ?? []) as Array<{ home_id: string; away_id: string; home_score: number | null; away_score: number | null; match_date: string | null }>) {
    if (m.home_score === null || m.away_score === null) continue;
    if (m.match_date && m.match_date > lastDate) lastDate = m.match_date;
    for (const [id, gf, ga] of [[m.home_id, m.home_score, m.away_score], [m.away_id, m.away_score, m.home_score]] as const) {
      const r = rows.get(String(id));
      if (!r) continue;
      r.j++;
      if (gf > ga) (r.v++, (r.pts += 3));
      else if (gf === ga) (r.e++, (r.pts += 1));
      else r.d++;
    }
  }
  const list = [...rows.values()];
  for (const r of list) {
    r.tier = tierOf(r.pts)?.n ?? 0;
    const nx = TIERS.find((t) => t.pts > r.pts);
    r.next = nx ? { n: nx.n, short: nx.short, pts: nx.pts, falta: nx.pts - r.pts } : null;
  }
  // grava os níveis novos (cada nível alcançado vira um selo com data); os antigos ficam como estão
  const have = new Set(((bd.data ?? []) as Array<{ club_sm_id: string; tier: number }>).map((b) => `${b.club_sm_id}|${b.tier}`));
  const ins = list.flatMap((r) => TIERS.filter((t) => t.n <= r.tier && !have.has(`${r.smId}|${t.n}`)).map((t) => ({ league_id: leagueId, season_key: season, club_sm_id: r.smId, tier: t.n, points: r.pts })));
  if (ins.length) await ctx.db.from('genio_badges').upsert(ins, { onConflict: 'league_id,season_key,club_sm_id,tier', ignoreDuplicates: true });
  const { data: badges } = await ctx.db.from('genio_badges').select('club_sm_id,tier,points,unlocked_at,announced_content_id').eq('league_id', leagueId).eq('season_key', season);
  const all = (badges ?? []) as Array<{ club_sm_id: string; tier: number; points: number; unlocked_at: string; announced_content_id: string | null }>;
  // raridade: fatia dos técnicos com aquele nível (ou acima)
  const total = list.length || 1;
  const tiers = TIERS.map((t) => {
    const holders = list.filter((r) => r.tier >= t.n).length;
    return { ...t, holders, share: holders / total, rarity: rarity(holders / total) };
  });
  // desbloqueios ainda não anunciados: só o nível mais alto de cada clube
  const pending = list
    .map((r) => {
      const top = all.filter((b) => b.club_sm_id === r.smId && b.tier === r.tier && !b.announced_content_id)[0];
      return top ? { club: r, tier: tiers[r.tier - 1]!, unlockedAt: top.unlocked_at } : null;
    })
    .filter((x): x is { club: GenioRow; tier: (typeof tiers)[number]; unlockedAt: string } => !!x)
    .sort((a, b) => b.tier.n - a.tier.n || b.club.pts - a.club.pts);
  list.sort((a, b) => b.pts - a.pts || b.v - a.v || a.name.localeCompare(b.name));
  return { rows: list, tiers, pending, lastDate: lastDate || null };
}

const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

export function unlockBody(items: Array<{ club: GenioRow; tier: { n: number; name: string; pts: number; holders: number; rarity: string } }>, chase: GenioRow[], o: { tags: boolean }) {
  const at = (r: GenioRow) => (r.coach ? (o.tags ? `@${r.coach.name}` : r.coach.name) : r.name);
  const L = ['♞ *GÊNIO TÁTICO · NOVOS SELOS*', '_Pré-temporada: pontos somados nos amistosos_', ''];
  for (const { club, tier } of items) {
    L.push(`🔓 ${at(club)} (${club.name}) desbloqueou *${tier.name}*`);
    L.push(`   ${club.pts} pts em ${club.j} jogos (${club.v}V ${club.e}E ${club.d}D) · selo *${tier.rarity}*: ${tier.holders === 1 ? 'só ele tem' : `${tier.holders} técnicos têm`}`);
  }
  if (chase.length) {
    L.push('', '👀 *Na cola do próximo selo*');
    for (const r of chase) L.push(`• ${at(r)} — falta${r.next!.falta > 1 ? 'm' : ''} ${r.next!.falta} pt${r.next!.falta > 1 ? 's' : ''} para *${r.next!.short}*`);
  }
  L.push('', '🎙️ Prancheta afiada ou sorte de pré-temporada? Resenha liberada.');
  return L.join('\n').trim();
}

export function muralBody(list: GenioRow[], tiers: Array<{ n: number; short: string; rarity: string; holders: number }>, o: { compName: string; tags: boolean; poll: boolean; lastDate: string | null }) {
  const at = (r: GenioRow) => (r.coach ? (o.tags ? `@${r.coach.name}` : r.coach.name) : 'sem técnico');
  const L = [`♞ *GÊNIO TÁTICO · ${o.compName.toUpperCase()}*`, `_Selos da pré-temporada${o.lastDate ? ` até ${ddmm(o.lastDate)}` : ''} · pontos nos amistosos_`, ''];
  list.forEach((r, i) => {
    const t = r.tier ? tiers[r.tier - 1]! : null;
    L.push(`${i + 1}. *${r.name}* (${at(r)}) — ${r.pts} pt${r.pts === 1 ? '' : 's'} · ${t ? `♞ *${t.short}* _(${t.rarity})_` : 'sem selo ainda'}${r.next ? ` · falta${r.next.falta > 1 ? 'm' : ''} ${r.next.falta} para ${r.next.short}` : ' · 👑 nível máximo'}`);
  });
  L.push('', '📜 *Níveis*: Liga de domingo 4 · Amador 8 · Semi-pro 10 · Pro 12 · Classe mundial 16 · Lendário 22 pts. Raridade = quantos técnicos da liga já têm o selo.');
  if (o.poll) L.push('', '🗳️ Todo mundo vota: quem chega primeiro ao *Lendário*? 👇');
  return L.join('\n').trim();
}

export function registerGenio(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/genio', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    const g = await computeGenio(ctx, id);
    return { ...g, pending: g.pending.map((p) => ({ smId: p.club.smId, name: p.club.name, coach: p.club.coach?.name ?? null, tier: p.tier.n, tierName: p.tier.name, rarity: p.tier.rarity, pts: p.club.pts, unlockedAt: p.unlockedAt })) };
  });

  /** Post dos selos desbloqueados e ainda não anunciados (arte de emblema do maior desbloqueio). */
  app.post('/leagues/:id/genio/unlocks/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ clubs: z.array(z.string()).max(20).optional(), tags: z.boolean().default(true), mentionAll: z.boolean().default(false) }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { branding?: { theme?: string } };
    const g = await computeGenio(ctx, id);
    const items = g.pending.filter((p) => !b.clubs?.length || b.clubs.includes(p.club.smId));
    if (!items.length) throw new HttpError(400, 'Nenhum selo novo para anunciar.');
    const chase = g.rows.filter((r) => r.next && r.next.falta <= 2 && !items.some((i) => i.club.smId === r.smId)).slice(0, 4);
    const body = unlockBody(items, chase, { tags: b.tags });
    const main = items[0]!;
    const style: 'ucl' | 'uel' = main.club.division === '2' && league.branding?.theme === 'ucl' ? 'uel' : 'ucl';
    const title = items.length === 1 ? `Gênio Tático · ${main.club.name} desbloqueou ${main.tier.name}` : `Gênio Tático · ${items.length} novos selos`;
    const saved = await saveContent(ctx, league, {
      program: 'genio_tatico',
      scope: {},
      tone: 'provocativo',
      title,
      body,
      data: {
        plain: true,
        mentionAll: b.mentionAll,
        division: main.club.division,
        genioUnlock: { style, tier: main.tier.n, tierName: main.tier.name, rarity: main.tier.rarity, holders: main.tier.holders, club: main.club.smId, clubName: main.club.name, coach: main.club.coach?.name ?? null, pts: main.club.pts, record: `${main.club.v}V ${main.club.e}E ${main.club.d}D`, others: items.slice(1, 4).map((i) => `${i.club.coach?.name ?? i.club.name} · ${i.tier.short}`) },
        topic: { key: `genio:unlock:${items.map((i) => `${i.club.smId}-${i.tier.n}`).join(',')}`, title, kind: 'genio_tatico', coachIds: items.map((i) => i.club.coach?.id).filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    for (const i of items) await ctx.db.from('genio_badges').update({ announced_content_id: saved.id }).eq('league_id', id).eq('season_key', 'pre').eq('club_sm_id', i.club.smId).lte('tier', i.tier.n).is('announced_content_id', null);
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'arte do gênio tático falhou');
      return null;
    }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art, poll: null };
  });

  /** Mural de selos da divisão + enquete "quem chega primeiro ao Lendário?". */
  app.post('/leagues/:id/genio/mural/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ division: z.enum(['1', '2']).default('1'), tags: z.boolean().default(true), mentionAll: z.boolean().default(true), poll: z.boolean().default(true) }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { branding?: { theme?: string; title?: string; divisions?: Record<string, { title?: string }> } };
    const g = await computeGenio(ctx, id);
    const list = g.rows.filter((r) => r.division === b.division);
    if (!list.length) throw new HttpError(400, 'Nenhum clube nessa divisão.');
    const br = league.branding;
    const compName = br?.divisions?.[b.division]?.title ?? br?.title ?? league.name;
    const style: 'ucl' | 'uel' = b.division === '2' && br?.theme === 'ucl' ? 'uel' : 'ucl';
    const chasers = list.filter((r) => r.tier < 6).sort((a, c) => c.pts - a.pts).slice(0, 8);
    const poll = b.poll && chasers.length >= 2 ? { question: 'Quem chega primeiro ao Lendário?', options: chasers.map((r) => `${r.coach?.name ?? r.name} · ${r.name}`.slice(0, 100)) } : null;
    const body = muralBody(list, g.tiers, { compName, tags: b.tags, poll: !!poll, lastDate: g.lastDate });
    const title = `Gênio Tático · ${compName}`;
    const saved = await saveContent(ctx, league, {
      program: 'genio_tatico',
      scope: {},
      tone: 'provocativo',
      title,
      body,
      data: {
        plain: true,
        mentionAll: b.mentionAll,
        division: b.division,
        ...(poll ? { poll } : {}),
        genioMural: { style, comp: compName, date: g.lastDate ? `Até ${ddmm(g.lastDate)}` : '', rows: list.map((r) => ({ club: r.smId, name: r.name, coach: r.coach?.name ?? null, pts: r.pts, tier: r.tier, tierShort: r.tier ? TIERS[r.tier - 1]!.short : null, rarity: r.tier ? g.tiers[r.tier - 1]!.rarity : null, next: r.next ? `${r.next.falta} p/ ${r.next.short}` : null })) },
        topic: { key: `genio:mural:${b.division}:${g.lastDate ?? ''}`, title, kind: 'genio_tatico', coachIds: list.map((r) => r.coach?.id).filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'arte do mural gênio tático falhou');
      return null;
    }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art, poll };
  });
}
