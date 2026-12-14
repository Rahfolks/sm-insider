import { dedupeKey, lastPlayedRound, roundMatches } from '@sm/core';
import { activity, must, type AppContext } from './context.js';
import { createArtwork, draftContent, recentPhrases, saveContent } from './content.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/** Intervalo entre as edições das divisões quando o envio é automático (não chega tudo de uma vez). */
const GAP_MIN = 15;

/**
 * Diário da Bola automático: roda depois de cada sincronização. Quando todos os jogos da rodada
 * de uma divisão têm placar, gera a edição daquela divisão (uma vez só, pela chave externa).
 *   fila   → rascunho com arte na Fila, para aprovar
 *   enviar → aprovado e agendado para o grupo oficial (as travas de envio do publicador continuam valendo)
 */
export async function autoDiario(ctx: AppContext, league: LeagueRow): Promise<number> {
  const flag = must(await ctx.db.from('leagues').select('auto_diario').eq('id', league.id).single(), 'liga') as { auto_diario: 'off' | 'fila' | 'enviar' | null };
  const mode = flag.auto_diario ?? 'off';
  if (mode === 'off') return 0;
  const view = await loadLeagueView(ctx, league);
  const group = mode === 'enviar'
    ? ((must(await ctx.db.from('wa_groups').select('id,name').eq('league_id', league.id).eq('kind', 'official').eq('allowed', true).not('jid', 'is', null).limit(1), 'grupo oficial') as Array<{ id: string; name: string }>)[0] ?? null)
    : null;
  let created = 0;
  for (const div of view.divisions) {
    const r = lastPlayedRound(div);
    if (r === null) continue;
    const games = roundMatches(div, r);
    if (!games.length || games.some((m) => !m.played)) continue; // rodada ainda incompleta
    // rodada antiga (ligou a opção depois): não manda jornal velho
    const last = games.map((m) => m.date).filter(Boolean).sort().at(-1);
    if (last && Date.now() - new Date(`${last}T23:59:59Z`).getTime() > 3 * 86400_000) continue;
    const externalKey = `diario:${league.game_world_id}:${div.name}:${r}`;
    const exists = must(await ctx.db.from('content_items').select('id').eq('external_key', externalKey).limit(1), 'diário existente') as unknown[];
    if (exists.length) continue;
    const draft = await draftContent(ctx, view, 'jornal_da_rodada', { division: div.name, avoid: await recentPhrases(ctx, league.id) }, 'provocativo', false, league.id);
    if (!draft.result.ok) continue;
    const send = mode === 'enviar' && !!group;
    const saved = await saveContent(ctx, league, {
      program: 'jornal_da_rodada',
      scope: { division: div.name },
      tone: 'provocativo',
      title: draft.result.title,
      body: draft.result.body,
      data: { ...draft.result.data, auto: true },
      missing: draft.result.missing,
      status: send ? 'approved' : 'draft',
      externalKey,
    });
    if (!saved.created) continue;
    try {
      await createArtwork(ctx, league, saved.id, view);
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message, division: div.name }, 'arte do Diário falhou');
    }
    if (send) {
      const at = new Date(Date.now() + created * GAP_MIN * 60_000).toISOString();
      const ins = await ctx.db.from('publications').insert({ league_id: league.id, content_id: saved.id, group_id: group!.id, mode: 'live', status: 'scheduled', scheduled_at: at, with_art: true, dedupe_key: dedupeKey(saved.id, group!.id, 1) });
      if (ins.error) await activity(ctx, { leagueId: league.id, action: 'diario.blocked', entity: 'content_items', entityId: saved.id, metadata: { error: ins.error.message } });
      else await ctx.db.from('content_items').update({ status: 'scheduled' }).eq('id', saved.id);
    }
    created++;
  }
  if (created) await activity(ctx, { leagueId: league.id, action: mode === 'enviar' ? 'diario.auto_sent' : 'diario.drafts', entity: 'content_items', metadata: { created, group: group?.name ?? null } });
  return created;
}
