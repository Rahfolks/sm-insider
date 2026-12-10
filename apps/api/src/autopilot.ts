import { autopilotAction, dedupeKey, dueRules, externalKey, nextRound, programByKey, zonedParts, type AutopilotMode, type GenScope, type Tone } from '@sm/core';
import { activity, must, type AppContext } from './context.js';
import { createArtwork, draftContent, recentPhrases, saveContent } from './content.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

type Rule = { id: string; weekday: number; run_at: string; group_id: string | null; programs: { key: string; default_tone: Tone } };

/**
 * Autopilot: roda a cada ciclo e executa as regras que venceram.
 *   off/paused → nada · awaiting_approval → só rascunho · test → envio simulado · active → fila real
 * Dedupe por external_key: cada (programa, escopo) é gerado no máximo uma vez por dia.
 */
export async function runAutopilot(ctx: AppContext) {
  const states = must(await ctx.db.from('autopilot_state').select('league_id,mode,kill_switch_at,leagues(id,name,game_world_id,season,timezone)'), 'autopilot') as unknown as Array<{
    league_id: string;
    mode: AutopilotMode;
    kill_switch_at: string | null;
    leagues: LeagueRow;
  }>;
  for (const s of states) {
    const action = autopilotAction(s.mode);
    if (action === 'skip' || s.kill_switch_at) continue;
    const league = s.leagues;
    const rules = must(await ctx.db.from('autopilot_rules').select('id,weekday,run_at,group_id,programs(key,default_tone)').eq('league_id', league.id).eq('enabled', true), 'regras') as unknown as Rule[];
    const due = dueRules(rules, new Date(), league.timezone);
    if (!due.length) continue;

    const view = await loadLeagueView(ctx, league);
    const today = zonedParts(new Date(), league.timezone).date;
    for (const r of due) {
      const prog = programByKey(r.programs.key);
      if (!prog) continue;
      // escopos: uma geração por divisão; Cara a Cara = um por jogo da próxima rodada
      const scopes: GenScope[] =
        prog.scope === 'match'
          ? view.divisions.flatMap((d) => {
              const nr = nextRound(d);
              return nr === null ? [] : d.matches.filter((m) => m.round === nr).map((m) => ({ matchId: m.smId }));
            })
          : prog.scope === 'division_or_all' || prog.scope === 'league'
            ? [{ division: '*' }]
            : view.divisions.map((d) => ({ division: d.name }));

      for (const scope of scopes) {
        const key = externalKey(league.game_world_id, today, prog.key, scope.matchId ?? scope.division ?? '*');
        const draft = await draftContent(ctx, view, prog.key, { ...scope, avoid: await recentPhrases(ctx, league.id) }, r.programs.default_tone, true, league.id);
        if (!draft.result.ok) {
          await activity(ctx, { leagueId: league.id, action: 'autopilot.skipped', entity: 'autopilot_rules', entityId: r.id, metadata: { program: prog.key, reason: draft.result.reason } });
          continue;
        }
        const g = draft.result;
        const saved = await saveContent(ctx, league, {
          program: prog.key,
          scope,
          tone: r.programs.default_tone,
          title: g.title,
          body: g.body,
          data: { ...g.data, questions: g.questions, poll: g.poll, autopilot: r.id },
          missing: g.missing,
          status: action === 'draft' ? 'draft' : 'approved',
          externalKey: key,
        });
        if (!saved.created || action === 'draft' || !r.group_id) continue;
        await createArtwork(ctx, league, saved.id, view).catch((e: Error) => ctx.log.warn({ err: e.message }, 'arte do autopilot falhou'));
        const ins = await ctx.db.from('publications').insert({
          league_id: league.id,
          content_id: saved.id,
          group_id: r.group_id,
          mode: action === 'publish' ? 'live' : 'simulation',
          status: 'pending',
          dedupe_key: dedupeKey(saved.id, r.group_id, 1),
        });
        if (ins.error) await activity(ctx, { leagueId: league.id, action: 'autopilot.blocked', entity: 'content_items', entityId: saved.id, metadata: { error: ins.error.message } });
      }
    }
  }
}
