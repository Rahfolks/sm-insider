import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import type { CupMatch } from './cups.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Amistosos da pré-temporada: vêm do SM pela mesma sincronização das copas (competition-ajax.php?action=friendly,
 * com os dias anteriores e os próximos) e ficam em cup_matches com comp_type = 'friendly'.
 * Daqui sai a agenda do dia ou os resultados, em texto para o grupo e na arte de placares.
 */

export interface FriendlyGame {
  fix: number;
  date: string | null;
  played: boolean;
  home: { id: string; name: string; coach: string | null };
  away: { id: string; name: string; coach: string | null };
  hs: number | null;
  as: number | null;
  goals: Array<{ name: string; minute: number | null; club: string }>;
  mom: { name: string; rating: number | null; club: string } | null;
}

const WEEK = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
export const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
export const weekday = (d: string | null) => (d ? WEEK[new Date(`${d}T12:00:00Z`).getUTCDay()] ?? '' : '');
/** "Francisco CONCEIÇÃO" → "Conceição" (sobrenome em caixa normal). */
export const shortScorer = (n: string) => {
  const parts = n.trim().replace(/^\p{L}{1,2}\.\s*/u, '').split(/\s+/);
  const last = parts.filter((p) => p === p.toUpperCase() && /\p{L}/u.test(p)).join(' ') || parts.at(-1) || n;
  return last.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
};
/** Gols de um lado agrupados por jogador: "Conceição 18' 61'". */
export function sideGoals(g: FriendlyGame, clubId: string): string[] {
  const by = new Map<string, number[]>();
  for (const x of g.goals.filter((x) => x.club === clubId)) by.set(shortScorer(x.name), [...(by.get(shortScorer(x.name)) ?? []), ...(x.minute !== null ? [x.minute] : [])]);
  return [...by].map(([n, mins]) => `${n}${mins.length ? ' ' + mins.sort((a, b) => a - b).map((m) => `${m}'`).join(' ') : ''}`);
}

export async function loadFriendlies(ctx: AppContext, leagueId: string) {
  const { data } = await ctx.db.from('cup_matches').select('*').eq('league_id', leagueId).eq('comp_type', 'friendly').order('match_date', { ascending: true });
  const rows = (data ?? []) as Array<CupMatch & { updated_at?: string }>;
  const coaches = await coachIndex(ctx, leagueId);
  const fixes = rows.filter((r) => r.played).map((r) => r.sm_fix_id);
  const moms = new Map<number, { name: string; rating: number | null; club: string }>();
  if (fixes.length) {
    const { data: st } = await ctx.db.from('match_player_stats').select('sm_fix_id,name,rating,sm_club_id').eq('league_id', leagueId).eq('mom', true).in('sm_fix_id', fixes);
    for (const s of (st ?? []) as Array<{ sm_fix_id: number; name: string; rating: number | null; sm_club_id: number | string }>) moms.set(Number(s.sm_fix_id), { name: s.name, rating: s.rating, club: String(s.sm_club_id) });
  }
  const games: FriendlyGame[] = rows.map((r) => ({
    fix: r.sm_fix_id,
    date: r.match_date,
    played: r.played,
    home: { id: r.home_id, name: r.home_name, coach: coaches.get(r.home_id)?.name ?? null },
    away: { id: r.away_id, name: r.away_name, coach: coaches.get(r.away_id)?.name ?? null },
    hs: r.home_score,
    as: r.away_score,
    goals: r.goals ?? [],
    mom: moms.get(r.sm_fix_id) ?? null,
  }));
  const byDay = new Map<string, FriendlyGame[]>();
  for (const g of games) byDay.set(g.date ?? '', [...(byDay.get(g.date ?? '') ?? []), g]);
  const days = [...byDay].filter(([d]) => d).map(([date, list]) => ({ date, played: list.every((g) => g.played), games: list }));
  const updatedAt = rows.reduce<string | null>((a, r) => (r.updated_at && (!a || r.updated_at > a) ? r.updated_at : a), null);
  return { updatedAt, days };
}

export function friendliesBody(date: string, games: FriendlyGame[], mode: 'agenda' | 'resultados', tags: 'tecnicos' | 'nenhum', leagueName: string) {
  const who = (s: FriendlyGame['home']) => (s.coach ? (tags === 'tecnicos' ? ` (@${s.coach})` : ` (${s.coach})`) : '');
  const head = `🤝 *AMISTOSOS · ${weekday(date)} ${ddmm(date)}*\n_${mode === 'agenda' ? 'Os jogos de hoje na pré-temporada' : 'Resultados da pré-temporada'} da ${leagueName}_\n`;
  if (mode === 'agenda') {
    const lines = games.map((g) => `🏟️ ${g.home.name}${who(g.home)}\n     ×\n     ${g.away.name}${who(g.away)}`);
    return `${head}\n${lines.join('\n\n')}\n\n👇 Quem passa o rodo no amistoso de hoje? Manda o palpite aqui.`;
  }
  const played = games.filter((g) => g.played);
  const goals = played.reduce((t, g) => t + (g.hs ?? 0) + (g.as ?? 0), 0);
  const big = [...played].sort((a, b) => Math.abs((b.hs ?? 0) - (b.as ?? 0)) - Math.abs((a.hs ?? 0) - (a.as ?? 0)))[0];
  const lines = played.map((g) => {
    const hg = sideGoals(g, g.home.id), ag = sideGoals(g, g.away.id);
    const scorers = hg.length || ag.length ? `\n   ⚽ ${[hg.join(', '), ag.join(', ')].filter(Boolean).join(' · ')}` : '';
    const mom = g.mom ? `\n   ⭐ ${shortScorer(g.mom.name)}${g.mom.rating ? ` (${String(g.mom.rating).replace('.', ',')})` : ''}` : '';
    return `*${g.home.name}* ${g.hs} × ${g.as} *${g.away.name}*${who(g.home) || who(g.away) ? `\n   ${[g.home.coach, g.away.coach].map((c) => (c ? (tags === 'tecnicos' ? `@${c}` : c) : '—')).join(' × ')}` : ''}${scorers}${mom}`;
  });
  const fact = big && Math.abs((big.hs ?? 0) - (big.as ?? 0)) >= 3 ? `\n\n🔥 Maior goleada: ${big.home.name} ${big.hs} × ${big.as} ${big.away.name}. Amistoso, mas a zoeira vale igual.` : '';
  return `${head}\n${lines.join('\n\n')}\n\n📊 ${played.length} jogos · ${goals} gols${fact}`;
}

export function registerFriendlies(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/friendlies', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    return loadFriendlies(ctx, id);
  });

  /** Post do dia (agenda ou resultados): texto com os técnicos marcados e arte de placares no tema da liga. */
  app.post('/leagues/:id/friendlies/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        mode: z.enum(['agenda', 'resultados']),
        tags: z.enum(['tecnicos', 'nenhum']).default('tecnicos'),
        mentionAll: z.boolean().default(false),
        art: z.boolean().default(true),
      })
      .parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const { days } = await loadFriendlies(ctx, id);
    const day = days.find((d) => d.date === b.date);
    if (!day) throw new HttpError(404, 'Não há amistosos nesse dia. Sincronize o SM e tente de novo.');
    const games = b.mode === 'resultados' ? day.games.filter((g) => g.played) : day.games;
    if (!games.length) throw new HttpError(400, b.mode === 'resultados' ? 'Os amistosos desse dia ainda não têm resultado.' : 'Não há jogos nesse dia.');
    const body = friendliesBody(b.date, games, b.mode, b.tags, league.name);
    const title = `Amistosos · ${b.mode === 'agenda' ? 'Agenda' : 'Resultados'} · ${ddmm(b.date)}`;
    const coaches = await coachIndex(ctx, id);
    const saved = await saveContent(ctx, league, {
      program: 'amistosos',
      scope: {},
      tone: 'provocativo',
      title,
      body,
      data: {
        plain: true,
        mentionAll: b.mentionAll,
        division: '1',
        amistosos: {
          mode: b.mode,
          date: b.date,
          games: games.map((g) => ({ home: g.home.name, homeId: g.home.id, away: g.away.name, awayId: g.away.id, hs: g.hs, as: g.as, played: g.played, homeGoals: sideGoals(g, g.home.id), awayGoals: sideGoals(g, g.away.id) })),
        },
        topic: { key: `amistosos:${b.date}:${b.mode}`, title, kind: 'amistosos', coachIds: [...new Set(games.flatMap((g) => [coaches.get(g.home.id)?.id, coaches.get(g.away.id)?.id]).filter(Boolean))] },
      },
      missing: [],
      actorId: u.id,
    });
    let art: string | null = null;
    if (b.art)
      art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
        ctx.log.warn({ err: (e as Error).message }, 'arte dos amistosos falhou');
        return null;
      }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art };
  });
}
