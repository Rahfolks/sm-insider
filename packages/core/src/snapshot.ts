import { z } from 'zod';
import type { CoachEntry, DivisionView, FormResult, LeagueView, Match, Player, StandingRow, StandingsSnapshot } from './types.js';

/*
 * Formato gravado em public.sm_snapshots.payload pela extensão Football Intelligence (app anterior).
 * Inspecionado em 06/12/2026:
 *   payload.db[gameWorldId][divisionName] = { rows, results, fixtures, players, history, currentRound, resultDate }
 *   payload.coachRoster = [{ name, club, contact }]
 * O schema é tolerante: campos novos são ignorados e campos ausentes viram null, nunca valores inventados.
 */

const num = z.union([z.number(), z.string()]).transform((v) => (v === '' ? NaN : Number(v)));
const optNum = z.union([z.number(), z.string(), z.null()]).optional().transform((v) => (v === null || v === undefined || v === '' ? null : Number(v)));
const id = z.union([z.string(), z.number()]).transform(String);

const RowSchema = z.object({
  id: id,
  name: z.string(),
  pos: num,
  pts: num,
  games: num,
  wins: num,
  draws: num,
  losses: num,
  gf: num,
  ga: num,
  form: z.array(z.union([z.number(), z.string()])).optional().default([]),
});

const GoalSchema = z.object({
  club: id.optional(),
  name: z.string().optional().default(''),
  minute: optNum,
});

const MatchSchema = z.object({
  id: id,
  home: z.string(),
  away: z.string(),
  homeId: id,
  awayId: id,
  hs: optNum,
  as: optNum,
  round: optNum,
  date: z.string().nullable().optional(),
  played: z.boolean().optional(),
  goals: z.array(GoalSchema).optional().default([]),
});

const PlayerSchema = z.object({
  id: id,
  name: z.string(),
  club: z.string().optional().default(''),
  games: optNum,
  goals: optNum,
  rating: optNum,
});

const HistorySchema = z.object({
  rows: z.array(RowSchema).default([]),
  importedAt: z.string().optional(),
});

const DivisionSchema = z.object({
  rows: z.array(RowSchema).default([]),
  results: z.array(MatchSchema).default([]),
  fixtures: z.array(MatchSchema).default([]),
  players: z.array(PlayerSchema).default([]),
  history: z.array(HistorySchema).default([]),
  currentRound: optNum,
  resultDate: z.string().nullable().optional(),
});

const RosterSchema = z.array(
  z.object({ name: z.string(), club: z.string().optional().default('') }).passthrough(),
);

export const SnapshotSchema = z
  .object({
    db: z.record(z.string(), z.record(z.string(), z.unknown())).default({}),
    coachRoster: z.unknown().optional(),
  })
  .passthrough();

export class SnapshotError extends Error {}

function formFromPoints(values: Array<number | string>): FormResult[] {
  return values
    .map((v) => Number(v))
    .filter((v) => v === 0 || v === 1 || v === 3)
    .map((v) => (v === 3 ? 'V' : v === 1 ? 'E' : 'D'));
}

function toRow(r: z.infer<typeof RowSchema>): StandingRow {
  return {
    smClubId: r.id,
    name: r.name,
    position: r.pos,
    played: r.games,
    won: r.wins,
    drawn: r.draws,
    lost: r.losses,
    gf: r.gf,
    ga: r.ga,
    points: r.pts,
    form: formFromPoints(r.form),
  };
}

function toMatch(m: z.infer<typeof MatchSchema>, division: string): Match {
  const played = m.played ?? (m.hs !== null && m.as !== null);
  return {
    smId: m.id,
    division,
    round: m.round ?? 0,
    date: m.date ?? null,
    homeId: m.homeId,
    awayId: m.awayId,
    home: m.home,
    away: m.away,
    homeGoals: played ? m.hs : null,
    awayGoals: played ? m.as : null,
    played,
    goals: m.goals.map((g) => ({ smClubId: g.club ?? '', player: g.name, minute: g.minute })),
  };
}

export function parseDivision(name: string, raw: unknown): DivisionView {
  const parsed = DivisionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SnapshotError(`Divisão "${name}" com formato inesperado: ${parsed.error.issues[0]?.path.join('.')} ${parsed.error.issues[0]?.message}`);
  }
  const d = parsed.data;
  const standings = d.rows.map(toRow).sort((a, b) => a.position - b.position);
  const clubByName = new Map(standings.map((r) => [r.name, r.smClubId]));

  // results (jogados) têm prioridade sobre fixtures (agenda) quando o mesmo jogo aparece nos dois
  const byId = new Map<string, Match>();
  for (const f of d.fixtures) byId.set(String(f.id), toMatch(f, name));
  for (const r of d.results) byId.set(String(r.id), toMatch(r, name));
  const matches = [...byId.values()].sort((a, b) => a.round - b.round || (a.date ?? '').localeCompare(b.date ?? ''));

  const players: Player[] = d.players.map((p) => ({
    smId: p.id,
    name: p.name,
    clubName: p.club,
    smClubId: clubByName.get(p.club) ?? null,
    games: p.games ?? 0,
    goals: p.goals ?? 0,
    rating: p.rating,
  }));

  const history: StandingsSnapshot[] = d.history
    .map((h) => {
      const rows = h.rows.map(toRow).sort((a, b) => a.position - b.position);
      return { round: Math.max(0, ...rows.map((r) => r.played)), capturedAt: h.importedAt ?? null, standings: rows };
    })
    .filter((h) => h.standings.length > 0)
    .sort((a, b) => a.round - b.round);

  return {
    name,
    currentRound: d.currentRound,
    resultDate: d.resultDate ?? null,
    standings,
    history,
    matches,
    players,
  };
}

/** Converte o snapshot da extensão em uma visão normalizada da liga. */
export function parseSnapshot(payload: unknown, gameWorldId: string | number): LeagueView {
  const gw = String(gameWorldId);
  const top = SnapshotSchema.safeParse(payload);
  if (!top.success) throw new SnapshotError('Snapshot sem o objeto "db".');
  const world = top.data.db[gw];
  if (!world) throw new SnapshotError(`Game world ${gw} não está no snapshot.`);

  const divisions = Object.entries(world)
    .map(([name, raw]) => parseDivision(name, raw))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));

  const clubByName = new Map<string, string>();
  divisions.forEach((d) => d.standings.forEach((r) => clubByName.set(r.name, r.smClubId)));

  const roster = RosterSchema.safeParse(top.data.coachRoster ?? []);
  // Contatos (telefones) NÃO entram na visão: só nome e clube.
  const coaches: CoachEntry[] = roster.success
    ? roster.data.map((c) => ({ name: c.name, club: c.club, smClubId: clubByName.get(c.club) ?? null }))
    : [];

  return { gameWorldId: gw, divisions, coaches };
}

/** Extrai os contatos do roster separadamente, para gravação criptografada e restrita. */
export function extractContacts(payload: unknown): Array<{ name: string; club: string; contact: string }> {
  const p = payload as { coachRoster?: unknown } | null;
  if (!p || !Array.isArray(p.coachRoster)) return [];
  return p.coachRoster
    .filter((c): c is { name: string; club?: string; contact?: unknown } => !!c && typeof (c as { name?: unknown }).name === 'string')
    .filter((c) => typeof c.contact === 'string' && c.contact.trim() !== '')
    .map((c) => ({ name: c.name, club: c.club ?? '', contact: String(c.contact).trim() }));
}
