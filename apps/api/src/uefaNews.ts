import { cleanHeadline } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';
import { collectTrends } from './trends.js';

/*
 * Notícias reais da UEFA Champions League e da UEFA Europa League, separadas por competição e ligadas aos clubes da liga e aos técnicos que os comandam.
 * Só título, link, data e palavras-chave da fonte; o texto do post é do app e sempre cita a fonte.
 */

/* A UEFA.com recusa leitura automática (HTTP 403) a partir do servidor; as páginas de cada competição na ESPN Brasil abrem.
 * O sitemap da UEFA fica cadastrado, mas desligado, para religar se um dia liberar. */
export const UEFA_SOURCES = [
  { comp: 'ucl', name: 'ESPN · Champions League', url: 'https://www.espn.com.br/futebol/liga/_/nome/uefa.champions', active: true },
  { comp: 'uel', name: 'ESPN · Europa League', url: 'https://www.espn.com.br/futebol/liga/_/nome/uefa.europa', active: true },
] as const;
const COMP_NAME: Record<string, string> = { ucl: 'Champions League', uel: 'Europa League' };

type ItemRow = { id: string; title: string; url: string | null; source_name?: string | null; published_at: string | null; created_at: string; comp: string | null; matches: Array<{ player: string; smClubId: string; club: string }> | null; clubs: Array<{ smClubId: string; club: string }> | null };
export interface NewsLink { smClubId: string; club: string; coach: string | null; coachId: string | null; division: string | null; players: string[] }

const isUclLeague = (l: LeagueRow) => (l as LeagueRow & { branding?: { theme?: string } }).branding?.theme === 'ucl';

/** Liga no tema Champions: cadastra as duas fontes da UEFA uma vez (ficam visíveis em Fontes de notícias). */
export async function ensureUefaSources(ctx: AppContext, league: LeagueRow) {
  if (!isUclLeague(league)) return false;
  await ctx.db.from('trend_sources').upsert(UEFA_SOURCES.map((s) => ({ league_id: league.id, name: s.name, url: s.url, comp: s.comp, active: s.active })), { onConflict: 'league_id,url', ignoreDuplicates: true });
  return true;
}

/** Junta clubes citados e jogadores do elenco citados, com o técnico e a divisão de cada clube. */
export function linksOf(it: Pick<ItemRow, 'matches' | 'clubs'>, coaches: Map<string, { id: string; name: string }>, divOf: Map<string, string | null>): NewsLink[] {
  const by = new Map<string, NewsLink>();
  const add = (smClubId: string, club: string, player?: string) => {
    const l = by.get(smClubId) ?? { smClubId, club, coach: coaches.get(smClubId)?.name ?? null, coachId: coaches.get(smClubId)?.id ?? null, division: divOf.get(smClubId) ?? null, players: [] };
    const pp = player ? prettyPlayer(player) : '';
    if (pp && !l.players.includes(pp)) l.players.push(pp);
    by.set(smClubId, l);
  };
  for (const c of it.clubs ?? []) add(String(c.smClubId), c.club);
  for (const m of it.matches ?? []) if (m.smClubId) add(String(m.smClubId), m.club, m.player);
  return [...by.values()];
}

const Q_CLUB = [
  'o {club} da vida real está na manchete da UEFA. O seu no SM vai dar o que falar ou só assistir?',
  'a vida real já fez a parte dela no {club}. Qual vai ser a desculpa se não render no nosso grupo?',
  'com essa notícia, a torcida do {club} vai cobrar o mesmo nível aqui. Aguenta a pressão?',
  'se essa manchete do {club} fosse no SM, ela seria sua?',
  'o {club} da UEFA está no holofote. O seu acompanha ou destoa?',
  '{club} na notícia, técnico na berlinda. Vai responder em campo?',
  'a UEFA falou do {club}. E no grupo, quem fala é o resultado ou a resenha?',
];
const Q_PLAYER = [
  '{player} apareceu na manchete da UEFA. No seu {club} ele vai jogar ou esquentar banco?',
  'o mundo está falando de {player}. Ele é titular absoluto no seu {club} ou você ainda não descobriu?',
  '{player} em alta na vida real. Vai vender no pico ou segurar no elenco?',
  'se {player} render no SM o que rende na UEFA, o seu {club} vira favorito?',
];
/** "K.MBAPPÉ" / "Harry KANE" → "Mbappé" / "Kane" */
export const prettyPlayer = (n: string) => {
  const base = n.trim().replace(/^\p{L}{1,2}\.\s*/u, '');
  const caps = base.split(/\s+/).filter((p) => p === p.toUpperCase() && /\p{L}/u.test(p)).join(' ') || base;
  return caps.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
};
const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);

/** Uma pergunta por técnico, sem repetir modelo no mesmo post. */
export function newsQuestions(itemId: string, links: NewsLink[]) {
  const used = new Set<string>();
  return links.map((l, i) => {
    const pool = l.players.length ? Q_PLAYER : Q_CLUB;
    const start = hash(`${itemId}:${l.smClubId}:${i}`) % pool.length;
    let q = pool[start]!;
    for (let k = 0; k < pool.length && used.has(q); k++) q = pool[(start + k) % pool.length]!;
    used.add(q);
    return { link: l, text: q.replaceAll('{club}', l.club).replaceAll('{player}', l.players[0] ?? '') };
  });
}

export function newsBody(comp: string, title: string, url: string | null, links: NewsLink[], questions: Array<{ link: NewsLink; text: string }>, tags: 'tecnicos' | 'nenhum', source = 'UEFA.com') {
  const at = (c: string | null) => (c ? (tags === 'tecnicos' ? `@${c}` : c) : null);
  const divLabel = (d: string | null) => (d === '2' ? '2ª divisão · Europa League' : d === '1' ? '1ª divisão · Champions League' : null);
  const lines = [
    `🗞️ *${(COMP_NAME[comp] ?? comp).toLocaleUpperCase('pt-BR')} · VIDA REAL*`,
    `*${title}*`,
    url ? `🔗 ${url}` : '',
    `_Fonte: ${source}_`,
  ].filter(Boolean);
  const group = links.length
    ? ['⚽ *No nosso grupo*', ...links.map((l) => `• *${l.club}*${l.coach ? ` · ${at(l.coach)}` : ''}${divLabel(l.division) ? ` _(${divLabel(l.division)})_` : ''}${l.players.length ? `\n   👤 ${l.players.join(', ')} no elenco` : ''}`)]
    : [];
  const asks = questions.filter((q) => q.link.coach).map((q) => `🎙️ ${at(q.link.coach)}, ${q.text}`);
  return [lines.join('\n'), group.join('\n'), asks.join('\n')].filter(Boolean).join('\n\n');
}

async function context(ctx: AppContext, leagueId: string) {
  const coaches = await coachIndex(ctx, leagueId);
  const { data: cl } = await ctx.db.from('clubs').select('sm_club_id,name,division,crest_url').eq('league_id', leagueId);
  const clubs = (cl ?? []) as Array<{ sm_club_id: number | string; name: string; division: string | null; crest_url: string | null }>;
  const divOf = new Map(clubs.map((c) => [String(c.sm_club_id), (c.division ?? '').match(/\d+/)?.[0] ?? null]));
  return { coaches, clubs, divOf };
}

export function registerUefaNews(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/uefa-news', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'coach');
    const comp = z.enum(['ucl', 'uel']).parse((req.query as { comp?: string }).comp ?? 'ucl');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const ready = await ensureUefaSources(ctx, league);
    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    const rows = must(
      await ctx.db.from('trend_items').select('id,title,url,source_name,published_at,created_at,comp,matches,clubs').eq('league_id', id).eq('kind', 'noticia').or(comp === 'ucl' ? 'comp.eq.ucl,and(comp.is.null,title.ilike.*Champions*)' : 'comp.eq.uel,and(comp.is.null,title.ilike.*Europa League*),and(comp.is.null,title.ilike.*Liga Europa*)').gte('created_at', since).order('published_at', { ascending: false, nullsFirst: false }).limit(120),
      'notícias',
    ) as ItemRow[];
    const { coaches, clubs, divOf } = await context(ctx, id);
    const { data: me } = await ctx.db.from('coaches').select('id').eq('league_id', id).eq('profile_id', u.id).maybeSingle();
    const { data: src } = await ctx.db.from('trend_sources').select('last_status,last_error,last_checked_at,last_count').eq('league_id', id).eq('comp', comp).eq('active', true).limit(1).maybeSingle();
    return {
      ready,
      source: src ?? null,
      me: (me as { id: string } | null)?.id ?? null,
      coaches: clubs
        .map((c) => ({ smClubId: String(c.sm_club_id), club: c.name, crest: c.crest_url, division: divOf.get(String(c.sm_club_id)) ?? null, coach: coaches.get(String(c.sm_club_id))?.name ?? null, coachId: coaches.get(String(c.sm_club_id))?.id ?? null }))
        .sort((a, b) => (a.division ?? '9').localeCompare(b.division ?? '9') || a.club.localeCompare(b.club)),
      items: rows.map((r) => ({ id: r.id, title: cleanHeadline(r.title), url: r.url, source: (r.source_name ?? 'Fonte externa').replace(/\s·.*$/, ''), published: r.published_at ?? r.created_at, links: linksOf(r, coaches, divOf) })),
    };
  });

  app.post('/leagues/:id/uefa-news/refresh', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    if (!(await ensureUefaSources(ctx, league))) throw new HttpError(400, 'As notícias da UEFA ficam nas ligas com o tema Champions League.');
    return collectTrends(ctx, league);
  });

  /** Post da notícia: link da UEFA, os clubes da liga ligados a ela e uma pergunta para cada técnico. */
  app.post('/leagues/:id/uefa-news/:itemId/post', async (req) => {
    const { id, itemId } = req.params as { id: string; itemId: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ coaches: z.array(z.string()).max(20).optional(), tags: z.enum(['tecnicos', 'nenhum']).default('tecnicos'), questions: z.boolean().default(true) }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const it = must(await ctx.db.from('trend_items').select('id,title,url,source_name,published_at,created_at,comp,matches,clubs').eq('league_id', id).eq('id', itemId).single(), 'notícia') as ItemRow;
    const { coaches, divOf } = await context(ctx, id);
    let links = linksOf(it, coaches, divOf);
    // clubes escolhidos na tela (inclusive um técnico que a notícia não cita, para personalizar)
    if (b.coaches?.length) {
      const pick = new Set(b.coaches);
      const extra = [...coaches.entries()].filter(([smId]) => pick.has(smId) && !links.some((l) => l.smClubId === smId));
      const { data: cn } = extra.length ? await ctx.db.from('clubs').select('sm_club_id,name').eq('league_id', id).in('sm_club_id', extra.map(([s]) => s)) : { data: [] };
      const nameOf = new Map(((cn ?? []) as Array<{ sm_club_id: number | string; name: string }>).map((c) => [String(c.sm_club_id), c.name]));
      links = [...links.filter((l) => pick.has(l.smClubId)), ...extra.map(([smId, c]) => ({ smClubId: smId, club: nameOf.get(smId) ?? smId, coach: c.name, coachId: c.id, division: divOf.get(smId) ?? null, players: [] }))];
    }
    const comp = it.comp ?? 'ucl';
    const title = cleanHeadline(it.title);
    const qs = b.questions ? newsQuestions(it.id, links) : [];
    const body = newsBody(comp, title, it.url, links, qs, b.tags, (it.source_name ?? 'Fonte externa').replace(/\s·.*$/, ''));
    const first = links[0];
    const saved = await saveContent(ctx, league, {
      program: 'giro_europeu',
      scope: {},
      tone: 'provocativo',
      title: `Futebol real: ${title}`.slice(0, 200),
      body,
      data: { plain: true, clubs: links.map((l) => l.smClubId), division: first?.division ?? (comp === 'uel' ? '2' : '1'), uefa: { comp, itemId: it.id, url: it.url }, topic: { key: `uefa:${it.id}`, title, kind: 'futebol_real', coachIds: links.map((l) => l.coachId).filter(Boolean) } },
      missing: [],
      actorId: u.id,
    });
    let art: string | null = null;
    art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'arte da notícia falhou');
      return null;
    }))?.signedUrl ?? null;
    return { id: saved.id, title: `Futebol real: ${title}`, body, art };
  });
}
