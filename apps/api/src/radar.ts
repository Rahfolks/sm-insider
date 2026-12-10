import { roundRadar, type LeagueView, type RadarDivision } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from './auth.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { leagueContacts } from './mentions.js';
import { coachQuotes } from './quotes.js';
import type { LeagueRow } from './sync.js';

/*
 * Radar da Rodada: o contexto de cada partida (mesmo motor do Cara a Cara) com a nota de potencial
 * de resenha. Guardado em match_contexts a cada sincronização e devolvido com a situação de
 * marcações, geração e publicação de cada jogo.
 */

async function compute(ctx: AppContext, league: LeagueRow, view: LeagueView) {
  const quotes = await coachQuotes(ctx, league.id, view);
  return { last: roundRadar(view, { which: 'last', quotes }), next: roundRadar(view, { which: 'next', quotes }) };
}

async function store(ctx: AppContext, leagueId: string, divs: RadarDivision[]) {
  const rows = divs.flatMap((d) =>
    d.items.map((i) => ({
      league_id: leagueId,
      sm_match_id: i.matchId,
      division: i.division,
      round: i.round,
      played: i.played,
      potential: i.potential,
      headline: i.headline,
      summary: i.summary,
      reasons: i.reasons,
      facts: i.facts,
      recommended: i.recommended,
      updated_at: new Date().toISOString(),
    })),
  );
  if (rows.length) must(await ctx.db.from('match_contexts').upsert(rows, { onConflict: 'league_id,sm_match_id,played' }), 'contexto das partidas');
}

/** Recalcula e guarda o contexto das partidas (chamado depois de cada sincronização). */
export async function refreshRadar(ctx: AppContext, league: LeagueRow): Promise<number> {
  const view = await loadLeagueView(ctx, league);
  const r = await compute(ctx, league, view);
  await store(ctx, league.id, [...r.last, ...r.next]);
  return [...r.last, ...r.next].reduce((a, d) => a + d.items.length, 0);
}

export function registerRadar(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/radar', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const q = z.object({ which: z.enum(['last', 'next']).default('last') }).parse(req.query);
    const league = must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const r = await compute(ctx, league, view);
    await store(ctx, id, [...r.last, ...r.next]);
    const divs = q.which === 'next' ? r.next : r.last;

    // marcações: técnico ativo do clube com número validado
    const coaches = must(await ctx.db.from('coaches').select('id,name').eq('league_id', id).eq('active', true), 'técnicos') as Array<{ id: string; name: string }>;
    const contacts = await leagueContacts(ctx, id);
    const tagOf = (clubId: string, played: boolean, date: string | null) => {
      const cur = view.coaches.find((c) => c.smClubId === clubId);
      const name = cur?.name;
      if (!name) return { coach: null, status: 'sem_tecnico' as const };
      // jogo de antes da troca: o técnico atual não é marcado (o conteúdo diz "técnico do Clube")
      if (played && date && cur?.since && date.slice(0, 10) < cur.since) return { coach: null, status: 'anterior' as const };
      const co = coaches.find((c) => c.name === name);
      const ct = co ? contacts.get(co.id) : undefined;
      return { coach: name, status: !ct ? ('sem_numero' as const) : ct.optOut ? ('opt_out' as const) : ('ok' as const) };
    };

    // geração e publicação: conteúdos dos últimos 21 dias ligados ao jogo
    const since = new Date(Date.now() - 21 * 86400_000).toISOString();
    const content = must(
      await ctx.db.from('content_items').select('id,status,scope,data_snapshot,programs(key,name),publications(status)').eq('league_id', id).gte('created_at', since).limit(500),
      'conteúdos',
    ) as unknown as Array<{ id: string; status: string; scope: { matchId?: string } | null; data_snapshot: { match?: string; idea?: string; mode?: string } | null; programs: { key: string; name: string } | null; publications: Array<{ status: string }> }>;
    const linked = (smId: string) =>
      content
        .filter((c) => c.status !== 'rejected' && (c.scope?.matchId === smId || c.data_snapshot?.match === smId || (c.data_snapshot?.idea ?? '').split(':')[1] === smId))
        .map((c) => ({
          id: c.id,
          program: c.programs?.key ?? '',
          name: c.programs?.name ?? '',
          mode: c.data_snapshot?.mode ?? null,
          status: c.status,
          sent: (c.publications ?? []).some((p) => p.status === 'sent'),
          scheduled: (c.publications ?? []).some((p) => p.status === 'scheduled' || p.status === 'pending'),
        }));

    return {
      which: q.which,
      divisions: divs.map((d) => ({
        ...d,
        items: d.items.map((i) => {
          const made = linked(i.matchId);
          return {
            ...i,
            tags: { home: tagOf(i.home.id, i.played, i.date), away: tagOf(i.away.id, i.played, i.date) },
            content: made,
            status: made.some((c) => c.sent) ? 'publicado' : made.some((c) => c.scheduled) ? 'agendado' : made.length ? 'gerado' : 'pendente',
          };
        }),
      })),
    };
  });
}
