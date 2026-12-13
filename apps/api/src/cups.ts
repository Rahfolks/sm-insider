import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from './auth.js';
import { must, type AppContext } from './context.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
export interface CupMatch {
  sm_fix_id: number;
  comp_type: string;
  comp_name: string;
  round_name: string | null;
  match_date: string | null;
  home_id: string;
  away_id: string;
  home_name: string;
  away_name: string;
  home_score: number | null;
  away_score: number | null;
  home_pen: number | null;
  away_pen: number | null;
  played: boolean;
  note: string | null;
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const clean = (s: unknown) => String(s ?? '').replace(/&[a-z]+;/g, ' ').replace(/<[^>]+>/g, '').trim();

/** Lê uma resposta de copa do SM (competition-ajax.php?action=leaguecup|smfacup|supercup) e devolve os jogos dos clubes da liga. */
export function parseCup(data: Any, clubIds: Set<string>): CupMatch[] {
  const type = String(data?.compInfo?.type ?? '');
  if (!type || type === 'league') return [];
  const out: CupMatch[] = [];
  for (const block of [data?.results, data?.fixtures]) {
    if (!block?._data || typeof block._data !== 'object') continue;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(block.turnDate ?? '')) ? String(block.turnDate) : null;
    for (const [tourn, list] of Object.entries(block._data as Record<string, Any[]>)) {
      if (!Array.isArray(list)) continue;
      for (const m of list) {
        const h = String(m?.homeTeam ?? ''), a = String(m?.awayTeam ?? '');
        const id = num(m?.fixID);
        if (!id || !h || !a || (!clubIds.has(h) && !clubIds.has(a))) continue;
        const played = String(m?.played ?? '0') === '1';
        out.push({
          // nas copas SMFA a chave é o grupo ("Group A"); o nome da copa vem em tournName
          sm_fix_id: id, comp_type: type, comp_name: clean(block.tournName) || clean(tourn), round_name: (clean(block.tournName) && clean(tourn) && clean(tourn) !== clean(block.tournName) ? [clean(tourn), clean(block.roundName)].filter(Boolean).join(' · ') : clean(block.roundName)) || null, match_date: date,
          home_id: h, away_id: a, home_name: clean(m.homeName), away_name: clean(m.awayName),
          home_score: played ? num(m.homeScore) : null, away_score: played ? num(m.awayScore) : null,
          home_pen: played && (num(m.homePenScore) || num(m.awayPenScore)) ? num(m.homePenScore) : null,
          away_pen: played && (num(m.homePenScore) || num(m.awayPenScore)) ? num(m.awayPenScore) : null,
          played, note: m?._msg ? clean(m._msg) : null,
        });
      }
    }
  }
  return out;
}

export async function ingestCups(ctx: AppContext, leagueId: string, raw: Array<{ url?: unknown; data?: unknown }>) {
  const { data: clubs } = await ctx.db.from('clubs').select('sm_club_id').eq('league_id', leagueId);
  const ids = new Set((clubs ?? []).map((c) => String(c.sm_club_id)));
  const rows = raw.flatMap((r) => parseCup(r.data, ids)).map((m) => ({ ...m, league_id: leagueId, updated_at: new Date().toISOString() }));
  const uniq = [...new Map(rows.map((r) => [r.sm_fix_id, r])).values()];
  if (uniq.length) must(await ctx.db.from('cup_matches').upsert(uniq, { onConflict: 'league_id,sm_fix_id' }), 'copas');
  return { matches: uniq.length, comps: [...new Set(uniq.map((u) => u.comp_name))] };
}

export function registerCups(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/cups', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    const { data } = await ctx.db.from('cup_matches').select('*').eq('league_id', id).order('match_date', { ascending: false });
    const by = new Map<string, CupMatch[]>();
    for (const m of (data ?? []) as CupMatch[]) by.set(m.comp_name, [...(by.get(m.comp_name) ?? []), m]);
    return { comps: [...by].map(([name, matches]) => ({ name, type: matches[0]!.comp_type, matches })) };
  });
}
