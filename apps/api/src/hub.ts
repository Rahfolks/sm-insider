import type { LeagueView } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from './auth.js';
import { coachIndex, MARKET, sc, type Suggestion } from './central.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { COMPETITIONS, loadReal, realConfigured, teamKey, type RealMatch, type RealRow } from './realFootball.js';
import type { LeagueRow } from './sync.js';

/*
 * Central › Campeonatos: o "ESPN" da liga. Por campeonato: notícias (com miniatura da fonte),
 * resultados, próximos jogos e tabela. Cada time real que também existe na liga aparece ligado ao
 * clube e ao técnico, para a enquete poder marcar quem tem aquele clube.
 */

export interface LigaLink { smClubId: string; club: string; coachId: string | null; coach: string | null; position: number | null; division: string | null }

const norm = (t: string) => ` ${t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
const DROP = /\b(fc|cf|afc|ssc|ac|as|sc|cd|rc|club|de)\b/g;
/** Apelidos que aparecem nas manchetes em português. */
const EXTRA: Record<string, string[]> = {
  parissaintgermain: ['psg'],
  internazionale: ['inter de milao', 'inter'],
  atleticomadrid: ['atletico de madrid', 'atletico madrid', 'atleti'],
  manchestercity: ['man city', 'manchester city'],
  manchesterunited: ['man united', 'manchester united'],
  tottenhamhotspur: ['tottenham', 'spurs'],
  newcastleunited: ['newcastle'],
  napoli: ['napoli'],
  milan: ['milan'],
  roma: ['roma'],
  porto: ['porto'],
  bayern: ['bayern de munique', 'bayern'],
  dortmund: ['borussia dortmund', 'dortmund'],
  realmadrid: ['real madrid'],
  barcelona: ['barcelona', 'barca'],
  juventus: ['juventus', 'juve'],
  astonvilla: ['aston villa'],
  liverpool: ['liverpool'],
  chelsea: ['chelsea'],
  arsenal: ['arsenal'],
};

export function ligaIndex(view: LeagueView, coaches: Map<string, { id: string; name: string }>) {
  const clubs = view.divisions.flatMap((d) => d.standings.map((r) => ({ smClubId: r.smClubId, club: r.name, position: r.position, division: d.name })));
  const byKey = new Map<string, LigaLink>();
  const variants: Array<{ v: string; link: LigaLink }> = [];
  for (const c of clubs) {
    const co = coaches.get(c.smClubId);
    const link: LigaLink = { smClubId: c.smClubId, club: c.club, coachId: co?.id ?? null, coach: co?.name ?? null, position: c.position, division: c.division };
    const k = teamKey(c.club);
    byKey.set(k, link);
    const vs = new Set([norm(c.club).trim(), norm(c.club).replace(DROP, ' ').replace(/\s+/g, ' ').trim(), ...(EXTRA[k] ?? [])]);
    for (const v of vs) if (v.length >= 3) variants.push({ v: ` ${v} `, link });
  }
  variants.sort((a, b) => b.v.length - a.v.length);
  return {
    /** Clubes da liga citados num texto (manchete). */
    mentioned(text: string): LigaLink[] {
      const t = norm(text);
      const out: LigaLink[] = [];
      for (const { v, link } of variants) if (t.includes(v) && !out.includes(link)) out.push(link);
      return out.slice(0, 3);
    },
    /** O time real é um clube da liga? */
    team(name: string): LigaLink | null {
      return byKey.get(teamKey(name)) ?? null;
    },
  };
}

type HubNews = { id: string; title: string; url: string | null; source: string | null; at: string; image: string | null; links: LigaLink[]; market: boolean };

export async function buildHub(ctx: AppContext, league: LeagueRow, view: LeagueView) {
  const coaches = await coachIndex(ctx, league.id);
  const liga = ligaIndex(view, coaches);
  const real = realConfigured() ? await loadReal(ctx).catch(() => null) : null;
  const since = new Date(Date.now() - 4 * 864e5).toISOString();
  const items = must(await ctx.db.from('trend_items').select('id,title,url,source_name,published_at,created_at,image_url,comp').eq('league_id', league.id).eq('kind', 'noticia').gte('created_at', since).order('created_at', { ascending: false }).limit(400), 'notícias') as Array<{ id: string; title: string; url: string | null; source_name: string | null; published_at: string | null; created_at: string; image_url: string | null; comp: string | null }>;

  // cada manchete vai para o campeonato da fonte; sem fonte específica, para o campeonato do time citado
  const teamsOf = new Map<string, string[]>();
  for (const c of COMPETITIONS) teamsOf.set(c.code, (real?.tables[c.code] ?? []).map((r) => norm(r.team).trim()).filter((x) => x.length >= 4));
  const compOf = (title: string, fixed: string | null): string | null => {
    if (fixed) return fixed;
    const t = norm(title);
    let best: string | null = null;
    let hits = 0;
    for (const [code, teams] of teamsOf) {
      const h = teams.filter((x) => t.includes(` ${x} `)).length;
      if (h > hits) {
        hits = h;
        best = code;
      }
    }
    return best;
  };
  const seen = new Set<string>();
  const news = new Map<string, HubNews[]>();
  const channels = new Map<string, HubNews[]>();
  for (const it of items) {
    const key = it.title.toLowerCase().slice(0, 80);
    if (seen.has(key)) continue;
    seen.add(key);
    const channel = it.source_name?.match(/^(.+?)\s*·\s*YouTube$/)?.[1];
    if (channel) {
      const cl = channels.get(channel) ?? [];
      if (cl.length < 8) cl.push({ id: it.id, title: it.title, url: it.url, source: channel, at: it.published_at ?? it.created_at, image: it.image_url, links: liga.mentioned(it.title), market: MARKET.test(it.title) });
      channels.set(channel, cl);
      continue;
    }
    const code = compOf(it.title, it.comp) ?? 'OUTROS';
    const list = news.get(code) ?? [];
    if (list.length >= 12) continue;
    list.push({ id: it.id, title: it.title, url: it.url, source: it.source_name, at: it.published_at ?? it.created_at, image: it.image_url, links: liga.mentioned(it.title), market: MARKET.test(it.title) });
    news.set(code, list);
  }

  const withLinks = (m: RealMatch) => ({ ...m, homeLiga: liga.team(m.home), awayLiga: liga.team(m.away) });
  const now = Date.now();
  const comps = COMPETITIONS.map((c) => {
    const ms = (real?.matches ?? []).filter((m) => m.comp === c.code);
    const results = ms.filter((m) => m.status === 'FINISHED').sort((a, b) => Date.parse(b.utcDate) - Date.parse(a.utcDate)).slice(0, 10).map(withLinks);
    const live = ms.filter((m) => ['IN_PLAY', 'PAUSED'].includes(m.status)).map(withLinks);
    const upcoming = ms.filter((m) => ['TIMED', 'SCHEDULED'].includes(m.status) && Date.parse(m.utcDate) > now).sort((a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate)).slice(0, 10).map(withLinks);
    const table = (real?.tables[c.code] ?? []).map((r: RealRow) => ({ ...r, liga: liga.team(r.team) }));
    return { code: c.code, name: c.name, short: c.short, emblem: real?.emblems?.[c.code] ?? null, live, results, upcoming, table, news: news.get(c.code) ?? [] };
  });
  const strip = comps
    .flatMap((c) => [...c.live, ...c.results.filter((m) => now - Date.parse(m.utcDate) < 36 * 3600_000), ...c.upcoming.filter((m) => Date.parse(m.utcDate) - now < 36 * 3600_000)].map((m) => ({ ...m, compName: c.short, emblem: c.emblem })))
    .sort((a, b) => Math.abs(Date.parse(a.utcDate) - now) - Math.abs(Date.parse(b.utcDate) - now))
    .slice(0, 24);
  return { configured: realConfigured(), fetchedAt: real?.fetchedAt ?? null, error: real?.error ?? null, strip, comps, others: news.get('OUTROS') ?? [], channels: [...channels].map(([name, items]) => ({ name, items })) };
}

const tagOf = (l: LigaLink) => (l.coach ? `@${l.coach}` : `técnico do ${l.club}`);
const ligaTxt = (ls: LigaLink[]) => ls.map((l) => `Na liga Donos da Bola, o ${l.club} é do ${tagOf(l)}${l.position ? ` (${l.position}º da ${l.division})` : ''}.`).join(' ');

/** Sugestão criada a partir de um card do hub (notícia ou jogo), para a Central montar a enquete. */
export async function hubSuggestion(ctx: AppContext, league: LeagueRow, key: string): Promise<Suggestion | null> {
  const view = await loadLeagueView(ctx, league);
  const coaches = await coachIndex(ctx, league.id);
  const liga = ligaIndex(view, coaches);
  const toCoaches = (ls: LigaLink[]) => ls.map((l) => ({ id: l.coachId, name: l.coach ?? l.club, tag: tagOf(l) }));
  if (key.startsWith('hubnews:')) {
    const { data: it } = await ctx.db.from('trend_items').select('id,title,url,source_name,published_at,created_at,comp,image_url').eq('league_id', league.id).eq('id', key.slice(8)).maybeSingle();
    if (!it) return null;
    const links = liga.mentioned(it.title as string);
    const comp = COMPETITIONS.find((c) => c.code === it.comp)?.name;
    const market = MARKET.test(it.title as string);
    return {
      key,
      category: market ? 'mercado' : 'futebol_real',
      title: it.title as string,
      why: links.length ? ligaTxt(links) : 'Notícia do futebol real.',
      facts: `Notícia real (${it.source_name ?? 'fonte'}${comp ? `, ${comp}` : ''}): ${it.title}${links.length ? `\n${ligaTxt(links)}` : ''}`,
      division: links[0]?.division ?? null,
      clubs: links.map((l) => l.smClubId),
      coaches: toCoaches(links),
      players: [],
      source: { name: (it.source_name as string) ?? 'Fonte', url: (it.url as string) ?? null, at: (it.published_at as string) ?? (it.created_at as string), image: (it.image_url as string) ?? null },
      score: sc(60),
      scoreWhy: ['notícia escolhida no hub'],
      audience: 'geral',
      comp: (it.comp as string) ?? null,
    };
  }
  if (key.startsWith('rmatch:')) {
    const id = Number(key.slice(7));
    const real = await loadReal(ctx);
    const m = real.matches.find((x) => x.id === id);
    if (!m) return null;
    const comp = COMPETITIONS.find((c) => c.code === m.comp)!;
    const pos = (t: string) => real.tables[m.comp]?.find((r) => teamKey(r.team) === teamKey(t))?.position ?? null;
    const a = pos(m.home);
    const b = pos(m.away);
    const links = [liga.team(m.home), liga.team(m.away)].filter((x): x is LigaLink => !!x);
    const done = m.status === 'FINISHED';
    const when = new Date(m.utcDate).toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
    return {
      key,
      category: done ? 'real_pos' : 'real_pre',
      title: done ? `${comp.name}: ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}` : `${comp.name}: ${m.home}${a ? ` (${a}º)` : ''} × ${m.away}${b ? ` (${b}º)` : ''}`,
      why: `${done ? 'Encerrado' : when}.${links.length ? ` ${ligaTxt(links)}` : ''}`,
      facts: `${comp.name}${m.matchday ? `, rodada ${m.matchday}` : ''}: ${m.home}${a ? ` (${a}º)` : ''} ${done ? `${m.homeGoals}x${m.awayGoals}` : 'x'} ${m.away}${b ? ` (${b}º)` : ''}${done ? '' : `, ${when} (Brasília)`}. ${ligaTxt(links)}`.trim(),
      division: links[0]?.division ?? null,
      clubs: links.map((l) => l.smClubId),
      coaches: toCoaches(links),
      players: [],
      source: { name: `${comp.name} · football-data.org`, url: null, at: m.utcDate },
      score: sc(60),
      scoreWhy: ['jogo escolhido no hub'],
      audience: 'geral',
      comp: m.comp,
    };
  }
  return null;
}

export function registerHub(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/hub', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    return buildHub(ctx, league, view);
  });
}
