import { lastPlayedRound, roundMatches } from '@sm/core';
import { activity, must, type AppContext } from './context.js';
import { createArtwork, draftContent, recentPhrases, saveContent } from './content.js';
import { loadLeagueView } from './leagueView.js';
import { coachQuotes } from './quotes.js';
import type { LeagueRow } from './sync.js';

/**
 * Pós-jogo automático: quando uma rodada termina (todos os jogos com placar), gera um rascunho
 * por confronto, com arte, e deixa na Fila para o admin aprovar e enviar. Nada é enviado sozinho.
 * A chave externa evita gerar o mesmo confronto duas vezes.
 */
export async function autoPosJogo(ctx: AppContext, league: LeagueRow): Promise<number> {
  const flag = must(await ctx.db.from('leagues').select('auto_pos_jogo').eq('id', league.id).single(), 'liga') as { auto_pos_jogo: boolean };
  if (!flag.auto_pos_jogo) return 0;
  const view = await loadLeagueView(ctx, league);
  const quotes = await coachQuotes(ctx, league.id, view);
  let created = 0;
  for (const div of view.divisions) {
    const r = lastPlayedRound(div);
    if (r === null) continue;
    const games = roundMatches(div, r);
    if (!games.length || games.some((m) => !m.played)) continue; // rodada ainda incompleta
    for (const m of games) {
      const externalKey = `posjogo:${league.game_world_id}:${m.smId}`;
      const exists = must(await ctx.db.from('content_items').select('id').eq('external_key', externalKey).limit(1), 'pós-jogo existente') as unknown[];
      if (exists.length) continue;
      const draft = await draftContent(ctx, view, 'pos_jogo', { matchId: m.smId, avoid: await recentPhrases(ctx, league.id), duelQuotes: quotes }, 'provocativo', false, league.id);
      if (!draft.result.ok) continue;
      const saved = await saveContent(ctx, league, {
        program: 'pos_jogo',
        scope: { matchId: m.smId },
        tone: 'provocativo',
        title: draft.result.title,
        body: draft.result.body,
        data: draft.result.data,
        missing: draft.result.missing,
        externalKey,
      });
      if (!saved.created) continue;
      created++;
      try {
        await createArtwork(ctx, league, saved.id, view);
      } catch (e) {
        ctx.log.warn({ err: (e as Error).message, match: m.smId }, 'arte do pós-jogo falhou');
      }
    }
  }
  if (created) await activity(ctx, { leagueId: league.id, action: 'posjogo.drafts', entity: 'content_items', metadata: { created } });
  return created;
}
