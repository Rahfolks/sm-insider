/*
 * Mercado da Bola, Tomou uma Facada? e Coletiva de imprensa.
 * As transferências vêm do mercado capturado pela extensão (payload.autoMarket[gw]).
 * Status do jogo: 9 = concluída, 3 = aceita (ainda não concluída).
 */
import type { LeagueView, StandingRow } from './types.js';

export interface Transfer {
  id: string;
  player: string;
  age: number | null;
  rating: number | null;
  fromName: string;
  toName: string;
  /** smClubId quando o clube é da liga. */
  fromId: string | null;
  toId: string | null;
  /** Valor de mercado e valor pago (unidades do jogo). */
  value: number | null;
  amount: number | null;
  /** Jogadores incluídos na troca. */
  offers: string[];
  status: 'concluida' | 'aceita';
  date: string | null;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(fc|cf|sc|ac|as|ssc|afc)\b/g, '')
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Casa o nome do clube no mercado ("Bayern München") com o clube da liga ("Bayern"). */
export function matchClub(name: string, clubs: Array<{ smClubId: string; name: string }>): string | null {
  const n = norm(name);
  if (!n) return null;
  const exact = clubs.find((c) => norm(c.name) === n);
  if (exact) return exact.smClubId;
  const part = clubs.filter((c) => {
    const k = norm(c.name);
    return k.length >= 4 && (n.startsWith(k + ' ') || k.startsWith(n + ' ') || n.split(' ')[0] === k.split(' ')[0] && k.split(' ')[0]!.length >= 5);
  });
  return part.length === 1 ? part[0]!.smClubId : null;
}

/** "E.PALACIOS" → "E. Palacios" */
export const playerName = (n: string) =>
  n
    .replace(/\./g, '. ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (w.length > 1 && !w.endsWith('.') && w === w.toUpperCase() ? w.charAt(0) + w.slice(1).toLocaleLowerCase('pt-BR') : w))
    .join(' ');

/** Normaliza o mercado capturado. Só entram negócios que envolvem clubes da liga. */
export function parseMarket(payload: unknown, gameWorldId: string | number, league: LeagueView): Transfer[] {
  const list = (payload as { autoMarket?: Record<string, unknown> } | null)?.autoMarket?.[String(gameWorldId)];
  if (!Array.isArray(list)) return [];
  const clubs = league.divisions.flatMap((d) => d.standings.map((r) => ({ smClubId: r.smClubId, name: r.name })));
  const num = (x: unknown) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
  const out: Transfer[] = [];
  for (const raw of list as Array<Record<string, unknown>>) {
    const status = Number(raw.status);
    if (status !== 9 && status !== 3) continue;
    const fromName = String(raw.from ?? '');
    const toName = String(raw.to ?? '');
    const fromId = matchClub(fromName, clubs);
    const toId = matchClub(toName, clubs);
    if (!fromId && !toId) continue;
    out.push({
      id: String(raw.id ?? `${raw.playerId}-${raw.date}`),
      player: playerName(String(raw.name ?? '')),
      age: num(raw.age),
      rating: num(raw.rating),
      fromName: fromId ? clubs.find((c) => c.smClubId === fromId)!.name : fromName,
      toName: toId ? clubs.find((c) => c.smClubId === toId)!.name : toName,
      fromId,
      toId,
      value: num(raw.value),
      amount: num(raw.amount),
      offers: Array.isArray(raw.offers) ? (raw.offers as unknown[]).map((o) => playerName(String(o))) : [],
      status: status === 9 ? 'concluida' : 'aceita',
      date: raw.date ? String(raw.date) : null,
    });
  }
  return out;
}

/** 18377798 → "18,4 mi" */
export const money = (v: number | null) => (v === null ? '—' : v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : String(v));

/** Ágio sobre o valor de mercado, em %. null quando não há como comparar (troca, valor zerado). */
export function premium(t: Transfer): number | null {
  if (!t.value || !t.amount || t.offers.length) return null;
  return Math.round((t.amount / t.value - 1) * 100);
}

export function clubRow(league: LeagueView, smClubId: string): StandingRow | undefined {
  for (const d of league.divisions) {
    const r = d.standings.find((x) => x.smClubId === smClubId);
    if (r) return r;
  }
  return undefined;
}
