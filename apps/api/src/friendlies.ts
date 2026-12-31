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
  home: { id: string; name: string; coach: string | null; div?: string | null };
  away: { id: string; name: string; coach: string | null; div?: string | null };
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
  const { data: cl } = await ctx.db.from('clubs').select('sm_club_id,division').eq('league_id', leagueId);
  const divOf = new Map(((cl ?? []) as Array<{ sm_club_id: number; division: string | null }>).map((c) => [String(c.sm_club_id), (c.division ?? '').match(/\d+/)?.[0] ?? null]));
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
    home: { id: r.home_id, name: r.home_name, coach: coaches.get(r.home_id)?.name ?? null, div: divOf.get(r.home_id) ?? null },
    away: { id: r.away_id, name: r.away_name, coach: coaches.get(r.away_id)?.name ?? null, div: divOf.get(r.away_id) ?? null },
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

/* Perguntas de pré-temporada: uma por técnico, provocativas, sem repetir no mesmo post. {opp} = adversário, {gf}/{ga} = gols. */
const Q = {
  pre: [
    'Contra o {opp}: vai testar esquema novo ou já entra pra ganhar?',
    'Vai poupar os titulares ou mostrar hoje o time da estreia?',
    'O {opp} é teste de verdade ou sparring pra ganhar confiança?',
    'Qual reforço você quer ver em campo hoje contra o {opp}?',
    'Perder amistoso dói ou é só ajuste de pré-temporada?',
    'Crava o placar contra o {opp}. Valendo a zoeira do grupo.',
    'O time já tem cara ou ainda está se montando?',
    'Se perder pro {opp} hoje, a culpa vai ser da pré-temporada?',
    'Entrosamento ou individualidade: o que decide o amistoso de hoje?',
    'Vai jogar pra testar ou pra provocar o {opp} desde já?',
  ],
  winBig: [
    '{gf} a {ga} no {opp} em amistoso. Já pede música ou ainda é só ajuste de esquema?',
    'Goleada na pré-temporada: o time já está pronto ou o {opp} nem desfez a mala?',
    '{gf} gols num amistoso. Vai guardar algum pra quando valer ponto?',
    'Com esse placar contra o {opp}, quem perde a vaga quando a liga começar?',
    'Passeio no amistoso. Confiança ou empolgação demais antes da estreia?',
    'O {opp} serviu de sparring. Qual peça do esquema ainda não te convenceu mesmo assim?',
  ],
  win: [
    'Venceu o {opp} no amistoso. O esquema já encaixou ou foi na individualidade?',
    '{gf} a {ga}: dá pra tirar conclusão ou é cedo pra comemorar?',
    'Saiu com a vitória. Qual reforço mais te surpreendeu no teste?',
    'Venceu sem forçar ou já mostrou o time que vai usar na estreia?',
    'Amistoso ganho é amistoso esquecido. O que ainda falta ajustar antes de valer ponto?',
    'Ganhou do {opp}. O time está no ponto ou ainda falta perna?',
  ],
  draw: [
    'Empate em {gf} a {ga} com o {opp}. Faltou entrosamento ou poupou titular?',
    'Nem venceu nem perdeu: o time está em obra ou esse já é o teto?',
    'Empatou com o {opp}. Na estreia esse placar serve?',
    'Dividiu o placar no amistoso. Quem não passou no teste hoje?',
    'Empate na pré-temporada. Mais preocupado com o ataque ou com a defesa?',
    '{gf} a {ga}: amistoso morno ou os dois escondendo o jogo?',
  ],
  loss: [
    'Perdeu pro {opp} no amistoso. É só ajuste ou já acendeu a luz amarela?',
    '{gf} a {ga} pro {opp}. Vai culpar a pré-temporada ou o esquema?',
    'Derrota no teste. Quem sai do time depois dessa?',
    'O {opp} levou a melhor. Dá pra dormir tranquilo antes da estreia?',
    'Amistoso não vale ponto, mas vale zoeira. Como você responde ao {opp}?',
    'Perdeu porque estava testando ou porque o time ainda não sabe o que joga?',
  ],
  lossBig: [
    'Levou {ga} do {opp}. Era amistoso ou treino de goleiro?',
    '{gf} a {ga}: o time ainda está de férias ou a defesa nem se apresentou?',
    'Goleada sofrida na pré-temporada. Vai mexer no esquema ou na escalação?',
    '{ga} gols contra em amistoso. Quanto tempo até a diretoria ligar?',
    'Tomou um passeio do {opp}. Ainda dá pra chamar de teste?',
    'Depois dessa, o mercado virou prioridade?',
  ],
};
const seedOf = (n: number) => () => ((n = (n * 1103515245 + 12345) & 0x7fffffff), n / 0x7fffffff);

/** Pergunta para cada lado do jogo, sem repetir modelo no mesmo post. */
export function friendlyQuestions(games: FriendlyGame[], mode: 'agenda' | 'resultados') {
  const used = new Set<string>();
  const pick = (pool: string[], seed: number) => {
    const rnd = seedOf(seed);
    const order = pool.map((q) => [rnd(), q] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const q = order.find((x) => !used.has(x)) ?? order[0]!;
    used.add(q);
    return q;
  };
  const fill = (q: string, opp: string, gf: number | null, ga: number | null) => q.replaceAll('{opp}', opp).replaceAll('{gf}', String(gf ?? 0)).replaceAll('{ga}', String(ga ?? 0));
  const out = new Map<number, { home: string; away: string }>();
  for (const g of games) {
    const side = (me: 'home' | 'away') => {
      const opp = me === 'home' ? g.away.name : g.home.name;
      if (mode === 'agenda' || !g.played) return fill(pick(Q.pre, g.fix * 2 + (me === 'home' ? 0 : 1)), opp, null, null);
      const gf = me === 'home' ? g.hs! : g.as!, ga = me === 'home' ? g.as! : g.hs!;
      const pool = gf - ga >= 3 ? Q.winBig : gf > ga ? Q.win : gf === ga ? Q.draw : ga - gf >= 3 ? Q.lossBig : Q.loss;
      return fill(pick(pool, g.fix * 2 + (me === 'home' ? 0 : 1)), opp, gf, ga);
    };
    out.set(g.fix, { home: side('home'), away: side('away') });
  }
  return out;
}

export function friendliesBody(date: string, games: FriendlyGame[], mode: 'agenda' | 'resultados', tags: 'tecnicos' | 'nenhum', compName: string, questions = true) {
  const at = (c: string | null) => (c ? (tags === 'tecnicos' ? `@${c}` : c) : null);
  const qs = questions ? friendlyQuestions(games, mode) : null;
  const ask = (g: FriendlyGame) => {
    const q = qs?.get(g.fix);
    if (!q) return '';
    return [g.home.coach ? `\n   🎙️ ${at(g.home.coach)}, ${q.home.charAt(0).toLowerCase()}${q.home.slice(1)}` : '', g.away.coach ? `\n   🎙️ ${at(g.away.coach)}, ${q.away.charAt(0).toLowerCase()}${q.away.slice(1)}` : ''].join('');
  };
  const head = `🤝 *${compName.toLocaleUpperCase('pt-BR')} · PRÉ-TEMPORADA*\n_Amistosos · ${weekday(date)} ${ddmm(date)} · ${mode === 'agenda' ? 'Jogos do dia' : 'Resultados'}_\n`;
  if (mode === 'agenda') {
    const lines = games.map((g) => {
      const coaches = qs ? '' : (g.home.coach || g.away.coach ? `\n   ${[at(g.home.coach) ?? '—', at(g.away.coach) ?? '—'].join(' × ')}` : '');
      return `🏟️ *${g.home.name}* × *${g.away.name}*${coaches}${ask(g)}`;
    });
    return `${head}\n${lines.join('\n\n')}\n\n👇 Os times ainda estão se ajustando. Quem chega mais pronto? Manda o palpite aqui.`;
  }
  const played = games.filter((g) => g.played);
  const goals = played.reduce((t, g) => t + (g.hs ?? 0) + (g.as ?? 0), 0);
  const big = [...played].sort((a, b) => Math.abs((b.hs ?? 0) - (b.as ?? 0)) - Math.abs((a.hs ?? 0) - (a.as ?? 0)))[0];
  const lines = played.map((g) => {
    const hg = sideGoals(g, g.home.id), ag = sideGoals(g, g.away.id);
    const scorers = hg.length || ag.length ? `\n   ⚽ ${[hg.join(', '), ag.join(', ')].filter(Boolean).join(' · ')}` : '';
    const mom = g.mom ? `\n   ⭐ ${shortScorer(g.mom.name)}${g.mom.rating ? ` (${String(g.mom.rating).replace('.', ',')})` : ''}` : '';
    const coaches = qs ? '' : (g.home.coach || g.away.coach ? `\n   ${[at(g.home.coach) ?? '—', at(g.away.coach) ?? '—'].join(' × ')}` : '');
    return `*${g.home.name}* ${g.hs} × ${g.as} *${g.away.name}*${coaches}${scorers}${mom}${ask(g)}`;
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
        division: z.enum(['1', '2']).default('1'),
        questions: z.boolean().default(true),
        mentionAll: z.boolean().default(false),
        art: z.boolean().default(true),
      })
      .parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const { days } = await loadFriendlies(ctx, id);
    const day = days.find((d) => d.date === b.date);
    if (!day) throw new HttpError(404, 'Não há amistosos nesse dia. Sincronize o SM e tente de novo.');
    const style: 'ucl' | 'uel' = b.division === '2' ? 'uel' : 'ucl';
    const hasDiv = day.games.some((g) => g.home.div || g.away.div);
    // cada jogo entra uma vez: no post da divisão do mandante (os dois técnicos são marcados)
    const ofDiv = day.games.filter((g) => !hasDiv || (g.home.div ?? g.away.div) === b.division);
    const games = b.mode === 'resultados' ? ofDiv.filter((g) => g.played) : ofDiv;
    if (!games.length) throw new HttpError(400, b.mode === 'resultados' ? 'Os amistosos desse dia ainda não têm resultado.' : 'Não há jogos nesse dia.');
    const br = (league as LeagueRow & { branding?: { title?: string; divisions?: Record<string, { title?: string }> } }).branding;
    const compName = br?.divisions?.[b.division]?.title ?? br?.title ?? league.name;
    const body = friendliesBody(b.date, games, b.mode, b.tags, compName, b.questions);
    const title = `Amistosos · ${compName} · ${b.mode === 'agenda' ? 'Jogos do dia' : 'Resultados'} · ${ddmm(b.date)}`;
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
        division: b.division,
        amistosos: {
          mode: b.mode,
          date: b.date,
          style,
          comp: compName,
          games: games.map((g) => ({ home: g.home.name, homeId: g.home.id, away: g.away.name, awayId: g.away.id, hs: g.hs, as: g.as, played: g.played, homeGoals: sideGoals(g, g.home.id), awayGoals: sideGoals(g, g.away.id) })),
        },
        topic: { key: `amistosos:${b.date}:${b.mode}:${b.division}`, title, kind: 'amistosos', coachIds: [...new Set(games.flatMap((g) => [coaches.get(g.home.id)?.id, coaches.get(g.away.id)?.id]).filter(Boolean))] },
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
  /** Post de um confronto: arte de cabeçalho de partida (estilo da divisão do mandante) e pergunta para cada técnico. */
  app.post('/leagues/:id/friendlies/:fix/post', async (req) => {
    const { id, fix } = req.params as { id: string; fix: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ tags: z.enum(['tecnicos', 'nenhum']).default('tecnicos'), questions: z.boolean().default(true), art: z.boolean().default(true) }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const { days } = await loadFriendlies(ctx, id);
    const g = days.flatMap((d) => d.games).find((x) => x.fix === Number(fix));
    if (!g) throw new HttpError(404, 'Amistoso não encontrado. Sincronize o SM e tente de novo.');
    const division = (g.home.div ?? g.away.div) === '2' ? '2' : '1';
    const style: 'ucl' | 'uel' = division === '2' ? 'uel' : 'ucl';
    const br = (league as LeagueRow & { branding?: { title?: string; divisions?: Record<string, { title?: string }> } }).branding;
    const compName = br?.divisions?.[division]?.title ?? br?.title ?? league.name;
    // estádio: do relatório do jogo; antes do jogo, o último em que o mandante jogou em casa
    const { data: rep } = await ctx.db.from('match_reports').select('data').eq('league_id', id).eq('sm_fix_id', g.fix).maybeSingle();
    const rd = (rep?.data ?? null) as { stadium?: string; poss?: [number, number]; crowd?: string | number | null } | null;
    let venue = rd?.stadium ?? null;
    const poss = Array.isArray(rd?.poss) && rd!.poss.every((x) => Number.isFinite(Number(x))) && Number(rd!.poss[0]) + Number(rd!.poss[1]) > 0 ? ([Number(rd!.poss[0]), Number(rd!.poss[1])] as [number, number]) : null;
    const crowd = rd?.crowd ? String(rd.crowd).replace(/,/g, '.') : null;
    if (!venue) {
      const { data: last } = await ctx.db.from('match_reports').select('data').eq('league_id', id).eq('home_club', g.home.id).order('match_date', { ascending: false }).limit(1).maybeSingle();
      venue = (last?.data as { stadium?: string } | null)?.stadium ?? null;
    }
    const at = (c: string | null) => (c ? (b.tags === 'tecnicos' ? `@${c}` : c) : null);
    const q = b.questions ? friendlyQuestions([g], g.played ? 'resultados' : 'agenda').get(g.fix) : null;
    const hg = sideGoals(g, g.home.id), ag = sideGoals(g, g.away.id);
    const head = [`🤝 *${compName.toLocaleUpperCase('pt-BR')} · PRÉ-TEMPORADA*`, `_Amistoso · ${weekday(g.date)} ${ddmm(g.date)}${venue ? ` · ${venue}` : ''}_`];
    const match = [
      g.played ? `*${g.home.name}* ${g.hs} × ${g.as} *${g.away.name}*` : `*${g.home.name}* × *${g.away.name}*`,
      !q && (g.home.coach || g.away.coach) ? `${at(g.home.coach) ?? '—'} × ${at(g.away.coach) ?? '—'}` : '',
      g.played && (hg.length || ag.length) ? `⚽ ${[hg.join(', '), ag.join(', ')].filter(Boolean).join(' · ')}` : '',
      g.mom ? `⭐ Melhor em campo: ${shortScorer(g.mom.name)}${g.mom.rating ? ` (${String(g.mom.rating).replace('.', ',')})` : ''}` : '',
    ];
    const asks = q ? [g.home.coach ? `🎙️ ${at(g.home.coach)}, ${q.home.charAt(0).toLowerCase()}${q.home.slice(1)}` : '', g.away.coach ? `🎙️ ${at(g.away.coach)}, ${q.away.charAt(0).toLowerCase()}${q.away.slice(1)}` : ''] : [];
    const tail = g.played ? [] : ['👇 Os times ainda estão se ajustando. Quem chega mais pronto? Palpite aqui.'];
    const lines = [head, match, asks, tail].map((blk) => blk.filter(Boolean).join('\n')).filter(Boolean);
    const body = lines.join('\n\n');
    const title = `Amistoso · ${g.home.name} × ${g.away.name} · ${ddmm(g.date)}`;
    const coaches = await coachIndex(ctx, id);
    const saved = await saveContent(ctx, league, {
      program: 'amistosos',
      scope: {},
      tone: 'provocativo',
      title,
      body,
      data: {
        plain: true,
        division,
        confronto: {
          style,
          top: `${weekday(g.date).charAt(0)}${weekday(g.date).slice(1).toLowerCase()} ${ddmm(g.date)} • Amistoso • Pré-temporada`,
          venue,
          home: { name: g.home.name, id: g.home.id, goals: hg, coach: g.home.coach },
          away: { name: g.away.name, id: g.away.id, goals: ag, coach: g.away.coach },
          hs: g.played ? g.hs : null,
          as: g.played ? g.as : null,
          mom: g.mom ? `${shortScorer(g.mom.name)}${g.mom.rating ? ` (${String(g.mom.rating).replace('.', ',')})` : ''}` : null,
          poss: g.played ? poss : null,
          crowd: g.played ? crowd : null,
          footer: `${compName} · Pré-temporada`,
        },
        topic: { key: `amistoso:${g.fix}`, title, kind: 'amistosos', coachIds: [coaches.get(g.home.id)?.id, coaches.get(g.away.id)?.id].filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    let art: string | null = null;
    if (b.art)
      art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
        ctx.log.warn({ err: (e as Error).message }, 'arte do amistoso falhou');
        return null;
      }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art };
  });
}
