import type { DivisionView, FormResult, LeagueView, Match, Player, StandingRow } from './types.js';

export const formPoints = (form: FormResult[], last = 5): number =>
  form.slice(-last).reduce((s, r) => s + (r === 'V' ? 3 : r === 'E' ? 1 : 0), 0);

export const pct = (row: StandingRow): number => (row.played ? row.points / (3 * row.played) : 0);

export const goalDiff = (row: StandingRow): number => row.gf - row.ga;

export function findDivision(league: LeagueView, name: string): DivisionView | undefined {
  return league.divisions.find((d) => d.name === name);
}

export function clubDivision(league: LeagueView, smClubId: string): DivisionView | undefined {
  return league.divisions.find((d) => d.standings.some((r) => r.smClubId === smClubId));
}

export function rowOf(div: DivisionView, smClubId: string): StandingRow | undefined {
  return div.standings.find((r) => r.smClubId === smClubId);
}

export const playedMatches = (div: DivisionView): Match[] => div.matches.filter((m) => m.played);
export const upcomingMatches = (div: DivisionView): Match[] => div.matches.filter((m) => !m.played);

/** Última rodada com jogos disputados. */
export function lastPlayedRound(div: DivisionView): number | null {
  const r = playedMatches(div).map((m) => m.round);
  return r.length ? Math.max(...r) : null;
}

/** Próxima rodada com jogos ainda não disputados. */
export function nextRound(div: DivisionView): number | null {
  const r = upcomingMatches(div).map((m) => m.round);
  return r.length ? Math.min(...r) : null;
}

export const roundMatches = (div: DivisionView, round: number): Match[] => div.matches.filter((m) => m.round === round);

export function headToHead(div: DivisionView, a: string, b: string): Match[] {
  return playedMatches(div).filter((m) => (m.homeId === a && m.awayId === b) || (m.homeId === b && m.awayId === a));
}

export interface PowerEntry {
  row: StandingRow;
  rank: number;
  score: number;
  formPts: number;
  /** Positivo = subiu. null quando não há ranking anterior para comparar. */
  delta: number | null;
}

/**
 * Power Ranking: 50% aproveitamento, 35% forma (últimos 5), 15% saldo por jogo.
 * Usa só dados capturados; força de elenco entra quando houver elencos completos sincronizados.
 */
export function powerRanking(standings: StandingRow[]): Array<Omit<PowerEntry, 'delta'>> {
  return standings
    .map((row) => {
      const fp = formPoints(row.form);
      const sgPerGame = row.played ? goalDiff(row) / row.played : 0;
      const sgNorm = Math.max(0, Math.min(1, (sgPerGame + 2) / 4));
      const score = 0.5 * pct(row) + 0.35 * (fp / 15) + 0.15 * sgNorm;
      return { row, score, formPts: fp };
    })
    .sort((a, b) => b.score - a.score || a.row.position - b.row.position)
    .map((e, i) => ({ ...e, rank: i + 1 }));
}

export function powerRankingWithDelta(div: DivisionView): PowerEntry[] {
  const now = powerRanking(div.standings);
  const prevSnap = [...div.history].reverse().find((h) => h.round < Math.max(0, ...div.standings.map((r) => r.played)));
  const prev = prevSnap ? powerRanking(prevSnap.standings) : null;
  return now.map((e) => {
    const p = prev?.find((x) => x.row.smClubId === e.row.smClubId);
    return { ...e, delta: p ? p.rank - e.rank : null };
  });
}

/** Variação de posição na tabela em relação ao snapshot anterior. */
export function positionDelta(div: DivisionView, smClubId: string): number | null {
  const now = rowOf(div, smClubId);
  if (!now) return null;
  const prevSnap = [...div.history].reverse().find((h) => h.round < now.played);
  const prev = prevSnap?.standings.find((r) => r.smClubId === smClubId);
  return prev ? prev.position - now.position : null;
}

export function topScorers(players: Player[], n = 10): Player[] {
  return [...players].sort((a, b) => b.goals - a.goals || (b.rating ?? 0) - (a.rating ?? 0)).slice(0, n);
}

/** Melhor média de nota com mínimo de jogos para não premiar quem jogou uma vez. */
export function bestRated(players: Player[], minGames = 3): Player | undefined {
  return [...players].filter((p) => p.rating !== null && p.games >= minGames).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))[0];
}

export function winnerOf(m: Match): string | null {
  if (!m.played || m.homeGoals === null || m.awayGoals === null) return null;
  if (m.homeGoals > m.awayGoals) return m.homeId;
  if (m.awayGoals > m.homeGoals) return m.awayId;
  return null;
}

/**
 * Zebra: vitória do clube pior colocado sobre o melhor colocado.
 * A colocação usada é a do snapshot anterior à rodada, quando existir.
 */
export function biggestUpset(div: DivisionView, round: number): { match: Match; gap: number } | null {
  const before = [...div.history].reverse().find((h) => h.round < round)?.standings ?? div.standings;
  const pos = (id: string) => before.find((r) => r.smClubId === id)?.position ?? null;
  let best: { match: Match; gap: number } | null = null;
  for (const m of roundMatches(div, round)) {
    const w = winnerOf(m);
    if (!w) continue;
    const l = w === m.homeId ? m.awayId : m.homeId;
    const pw = pos(w);
    const pl = pos(l);
    if (pw === null || pl === null) continue;
    const gap = pw - pl; // vencedor estava mais abaixo
    if (gap > 0 && (!best || gap > best.gap)) best = { match: m, gap };
  }
  return best;
}
