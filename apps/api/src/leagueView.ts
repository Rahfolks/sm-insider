import type { DivisionView, FormResult, LeagueView, Match, StandingRow } from '@sm/core';
import { must, type AppContext } from './context.js';
import type { LeagueRow } from './sync.js';

/** smId do jogo → % de palpites em casa / empate / fora e total. */
export type Bolao = Record<string, { h: number; d: number; a: number; n: number }>;

type Std = { competition_id: string; round_number: number; club_id: string; position: number; played: number; won: number; drawn: number; lost: number; gf: number; ga: number; points: number; form: string | null };

/** Monta a visão da liga a partir das tabelas normalizadas (fonte da verdade para geradores e telas). */
export async function loadLeagueView(ctx: AppContext, league: LeagueRow): Promise<LeagueView & { league: LeagueRow; lastSync: string | null; crests: Record<string, string>; bolao: Bolao }> {
  const L = league.id;
  const [comps, clubs, std, matches, players, coaches, tenures, events, lastRun, preds, trs] = await Promise.all([
    ctx.db.from('competitions').select('id,name').eq('league_id', L).eq('season', league.season).eq('type', 'league'),
    ctx.db.from('clubs').select('id,sm_club_id,name,division,crest_url').eq('league_id', L),
    ctx.db.from('standings').select('competition_id,round_number,club_id,position,played,won,drawn,lost,gf,ga,points,form').eq('league_id', L).limit(5000),
    ctx.db.from('matches').select('id,sm_match_id,round_id,round_number,match_date,home_club_id,away_club_id,home_goals,away_goals,status,rounds!inner(competition_id)').eq('league_id', L).limit(5000),
    ctx.db.from('players').select('sm_player_id,name,club_id,games,goals,rating').eq('league_id', L),
    ctx.db.from('coaches').select('id,name').eq('league_id', L).eq('active', true),
    ctx.db.from('club_tenures').select('coach_id,club_id,started_at').eq('league_id', L).eq('season', league.season).is('ended_at', null),
    ctx.db.from('match_events').select('match_id,player_name,club_id,minute').eq('league_id', L).eq('type', 'goal').limit(5000),
    ctx.db.from('sync_runs').select('finished_at').eq('league_id', L).eq('status', 'success').order('finished_at', { ascending: false }).limit(1),
    ctx.db.from('predictions').select('home_goals,away_goals,matches!inner(sm_match_id)').eq('league_id', L).limit(5000),
    ctx.db.from('transfers').select('sm_ref,player_name,from_club_id,to_club_id,from_name,to_name,fee,market_value,rating_at,age_at,offers,status,deal_date').eq('league_id', L).limit(500),
  ]);
  const optOut = new Set(((await ctx.db.from('coach_contacts').select('coach_id').eq('league_id', L).eq('opt_out', true)).data ?? []).map((r) => (r as { coach_id: string }).coach_id));
  const C = must(comps, 'competições') as Array<{ id: string; name: string }>;
  const CL = must(clubs, 'clubes') as Array<{ id: string; sm_club_id: number; name: string; division: string; crest_url: string | null }>;
  const S = must(std, 'classificação') as Std[];
  const M = must(matches, 'jogos') as Array<Record<string, unknown>>;
  const P = must(players, 'jogadores') as Array<{ sm_player_id: number; name: string; club_id: string | null; games: number; goals: number; rating: number | null }>;
  const CO = must(coaches, 'treinadores') as Array<{ id: string; name: string }>;
  const T = must(tenures, 'vínculos') as Array<{ coach_id: string; club_id: string; started_at: string | null }>;
  const E = must(events, 'gols') as Array<{ match_id: string; player_name: string | null; club_id: string | null; minute: number | null }>;

  const club = new Map(CL.map((c) => [c.id, c]));
  const sm = (uuid: string) => String(club.get(uuid)?.sm_club_id ?? '');
  const toRow = (s: Std): StandingRow => ({
    smClubId: sm(s.club_id),
    name: club.get(s.club_id)?.name ?? '?',
    position: s.position,
    played: s.played,
    won: s.won,
    drawn: s.drawn,
    lost: s.lost,
    gf: s.gf,
    ga: s.ga,
    points: s.points,
    form: (s.form ?? '').split('').filter((x): x is FormResult => x === 'V' || x === 'E' || x === 'D'),
  });

  const divisions: DivisionView[] = C.map((comp) => {
    const rows = S.filter((s) => s.competition_id === comp.id);
    const roundsAvail = [...new Set(rows.map((r) => r.round_number))].sort((a, b) => a - b);
    const latest = roundsAvail.at(-1);
    const standings = rows.filter((r) => r.round_number === latest).map(toRow).sort((a, b) => a.position - b.position);
    const history = roundsAvail.slice(0, -1).map((round) => ({ round, capturedAt: null, standings: rows.filter((r) => r.round_number === round).map(toRow).sort((a, b) => a.position - b.position) }));
    const divClubs = new Set(CL.filter((c) => c.division === comp.name).map((c) => c.id));
    const ms: Match[] = M.filter((m) => (m.rounds as { competition_id: string }).competition_id === comp.id)
      .map((m) => ({
        smId: String(m.sm_match_id),
        division: comp.name,
        round: Number(m.round_number ?? 0),
        date: (m.match_date as string | null) ?? null,
        homeId: sm(m.home_club_id as string),
        awayId: sm(m.away_club_id as string),
        home: club.get(m.home_club_id as string)?.name ?? '?',
        away: club.get(m.away_club_id as string)?.name ?? '?',
        homeGoals: (m.home_goals as number | null) ?? null,
        awayGoals: (m.away_goals as number | null) ?? null,
        played: m.status === 'finished',
        goals: E.filter((e) => e.match_id === m.id).map((e) => ({ smClubId: e.club_id ? sm(e.club_id) : '', player: e.player_name ?? '', minute: e.minute })),
      }))
      .sort((a, b) => a.round - b.round);
    const ps = P.filter((p) => p.club_id && divClubs.has(p.club_id)).map((p) => ({
      smId: String(p.sm_player_id),
      name: p.name,
      clubName: club.get(p.club_id!)?.name ?? '',
      smClubId: sm(p.club_id!),
      games: p.games ?? 0,
      goals: p.goals ?? 0,
      rating: p.rating === null ? null : Number(p.rating),
    }));
    return { name: comp.name, currentRound: latest ?? null, resultDate: null, standings, history, matches: ms, players: ps };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));

  const coachName = new Map(CO.map((c) => [c.id, c.name]));
  // só vínculos abertos de técnicos ativos; `since` evita atribuir jogos antigos ao técnico novo
  const coachList = T.filter((t) => coachName.has(t.coach_id)).map((t) => ({ name: coachName.get(t.coach_id)!, club: club.get(t.club_id)?.name ?? '', smClubId: sm(t.club_id), since: t.started_at }));

  const bolao: Bolao = {};
  const tally = new Map<string, [number, number, number]>();
  for (const p of (preds.data ?? []) as unknown as Array<{ home_goals: number; away_goals: number; matches: { sm_match_id: number } }>) {
    const k = String(p.matches.sm_match_id);
    const t = tally.get(k) ?? [0, 0, 0];
    t[p.home_goals > p.away_goals ? 0 : p.home_goals === p.away_goals ? 1 : 2]++;
    tally.set(k, t);
  }
  for (const [k, [h, d, a]] of tally) {
    const n = h + d + a;
    const ph = Math.round((h / n) * 100);
    const pd = Math.round((d / n) * 100);
    bolao[k] = { h: ph, d: pd, a: 100 - ph - pd, n };
  }

  const transfers = ((trs.data ?? []) as Array<Record<string, unknown>>).map((t) => ({
    id: String(t.sm_ref),
    player: String(t.player_name),
    age: (t.age_at as number | null) ?? null,
    rating: t.rating_at === null ? null : Number(t.rating_at),
    fromName: String(t.from_name ?? ''),
    toName: String(t.to_name ?? ''),
    fromId: t.from_club_id ? sm(t.from_club_id as string) : null,
    toId: t.to_club_id ? sm(t.to_club_id as string) : null,
    value: t.market_value === null ? null : Number(t.market_value),
    amount: t.fee === null ? null : Number(t.fee),
    offers: Array.isArray(t.offers) ? (t.offers as string[]) : [],
    status: (t.status === 'aceita' ? 'aceita' : 'concluida') as 'aceita' | 'concluida',
    date: (t.deal_date as string | null) ?? null,
  }));

  return {
    league,
    bolao,
    transfers,
    gameWorldId: String(league.game_world_id),
    divisions,
    coaches: coachList,
    optOutClubs: T.filter((t) => optOut.has(t.coach_id)).map((t) => sm(t.club_id)).filter((x): x is string => !!x),
    // nome do clube → URL do escudo (servido pelo PWA em /crests/<id>.png)
    crests: Object.fromEntries(CL.filter((c) => c.crest_url).map((c) => [c.name, c.crest_url as string])),
    lastSync: ((lastRun.data ?? [])[0] as { finished_at?: string } | undefined)?.finished_at ?? null,
  };
}
