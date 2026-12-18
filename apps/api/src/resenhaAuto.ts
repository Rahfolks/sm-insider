import { dedupeKey, lastPlayedRound, roundMatches } from '@sm/core';
import { cobrancaBody, cobrancaData } from './cobranca.js';
import { activity, must, type AppContext } from './context.js';
import { createArtwork, saveContent } from './content.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';
import { autoChoose, roundData, trechosPost } from './trechos.js';

/*
 * Resenha automática: roda depois de cada sincronização. Quando a rodada de uma divisão fecha
 * (todos os jogos com placar, no máximo 3 dias atrás), monta:
 *   1) a Cobrança do Bolão daquela rodada (se teve palpite);
 *   2) as Enquetes da Rodada com os 3 lances mais quentes.
 * Modo: off (nada) · fila (rascunho para aprovar) · enviar (agenda sozinho no grupo oficial).
 * Proteções: uma vez por divisão e rodada (chave externa), nada entre 23h e 9h (vai para as 10h),
 * 20 min entre um post e outro, e o limite diário de envios do publicador continua valendo.
 */

const GAP_MIN = 20;

/** Próximo horário permitido no fuso da liga (sem posts entre 23h e 9h). */
export function nextAllowed(at: Date, tz = 'America/Sao_Paulo'): Date {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hour12: false }).format(at)) % 24;
  if (hour >= 9 && hour < 23) return at;
  const add = hour >= 23 ? 24 - hour + 10 : 10 - hour; // até as 10h
  const d = new Date(at.getTime() + add * 3600_000);
  d.setUTCMinutes(0, 0, 0);
  return d;
}

export async function autoResenha(ctx: AppContext, league: LeagueRow & { timezone?: string | null }): Promise<number> {
  const flag = must(await ctx.db.from('leagues').select('auto_resenha').eq('id', league.id).single(), 'liga') as { auto_resenha: 'off' | 'fila' | 'enviar' | null };
  const mode = flag.auto_resenha ?? 'off';
  if (mode === 'off') return 0;
  const view = await loadLeagueView(ctx, league);
  const group = mode === 'enviar'
    ? ((must(await ctx.db.from('wa_groups').select('id,name').eq('league_id', league.id).eq('kind', 'official').eq('allowed', true).not('jid', 'is', null).limit(1), 'grupo oficial') as Array<{ id: string; name: string }>)[0] ?? null)
    : null;
  const send = mode === 'enviar' && !!group;
  let slot = nextAllowed(new Date(), league.timezone ?? 'America/Sao_Paulo');
  let created = 0;

  const queue = async (program: string, division: string, round: number, title: string, body: string, data: Record<string, unknown>, key: string) => {
    const externalKey = `${key}:${league.game_world_id}:${division}:${round}`;
    const byKey = must(await ctx.db.from('content_items').select('id').eq('external_key', externalKey).limit(1), 'existente') as unknown[];
    const byTitle = must(await ctx.db.from('content_items').select('id').eq('league_id', league.id).eq('title', title).neq('status', 'rejected').limit(1), 'existente') as unknown[];
    if (byKey.length || byTitle.length) return; // já foi (automático ou feito na mão)
    const saved = await saveContent(ctx, league, { program, scope: { division }, tone: 'provocativo', title, body, data: { ...data, auto: true }, missing: [], status: send ? 'approved' : 'draft', externalKey });
    if (!saved.created) return;
    created++;
    const withArt = program === 'enquete_trechos';
    if (withArt) await createArtwork(ctx, league, saved.id, view).catch((e: Error) => ctx.log.warn({ err: e.message }, 'arte da enquete falhou'));
    if (!send) return;
    const ins = await ctx.db.from('publications').insert({ league_id: league.id, content_id: saved.id, group_id: group!.id, mode: 'live', status: 'scheduled', scheduled_at: slot.toISOString(), with_art: withArt, dedupe_key: dedupeKey(saved.id, group!.id, 1) });
    if (ins.error) await activity(ctx, { leagueId: league.id, action: 'resenha.blocked', entity: 'content_items', entityId: saved.id, metadata: { error: ins.error.message } });
    else await ctx.db.from('content_items').update({ status: 'scheduled' }).eq('id', saved.id);
    slot = nextAllowed(new Date(slot.getTime() + GAP_MIN * 60_000), league.timezone ?? 'America/Sao_Paulo');
  };

  for (const div of view.divisions) {
    const r = lastPlayedRound(div);
    if (r === null) continue;
    const games = roundMatches(div, r);
    if (!games.length || games.some((m) => !m.played)) continue;
    const last = games.map((m) => m.date).filter(Boolean).sort().at(-1);
    if (last && Date.now() - new Date(`${last}T23:59:59Z`).getTime() > 3 * 86400_000) continue; // rodada velha
    // 1) cobrança do bolão
    try {
      const d = await cobrancaData(ctx, league, div.name, r);
      if (d.matches.length && d.picks.length) {
        const body = cobrancaBody({ round: r, division: div.name }, d.matches, d.picks, d.coaches, d.absent);
        await queue('bolao_cobranca', div.name, r, `Cobrança do Bolão R${r} · ${div.name}`, body, { plain: true, topic: { key: `cobranca:${div.name}:${r}`, title: `Cobrança do Bolão R${r}`, kind: 'bolao' } }, 'cobranca:auto');
      }
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message, division: div.name }, 'cobrança automática falhou');
    }
    // 2) enquetes com os lances da rodada
    try {
      const d = await roundData(ctx, league, div.name, r);
      const chosen = autoChoose(d.items, 3);
      if (chosen.length) {
        const { body, polls, enquete } = trechosPost(r, div.name, chosen, 'tecnicos');
        await queue('enquete_trechos', div.name, r, `Enquetes da Rodada ${r} · ${div.name}`, body, { plain: true, polls, enquete, topic: { key: `trechos:${div.name}:${r}`, title: `Enquetes da Rodada ${r}`, kind: 'enquete' } }, 'trechos:auto');
      }
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message, division: div.name }, 'enquetes automáticas falharam');
    }
  }
  if (created) await activity(ctx, { leagueId: league.id, action: send ? 'resenha.auto_sent' : 'resenha.drafts', entity: 'content_items', metadata: { created, group: group?.name ?? null } });
  return created;
}
