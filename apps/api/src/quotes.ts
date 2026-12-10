import type { CoachQuote, LeagueView } from '@sm/core';
import { must, type AppContext } from './context.js';

/**
 * Falas reais dos técnicos: respostas às mensagens do Insider capturadas no grupo (últimos 45 dias).
 * Só entram técnicos ativos e falas feitas durante o vínculo atual (nada do técnico anterior
 * é atribuído ao novo, e quem saiu da liga não é citado).
 */
export async function coachQuotes(ctx: AppContext, leagueId: string, view: LeagueView, days = 45): Promise<CoachQuote[]> {
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const rows = must(
    await ctx.db.from('wa_messages').select('id,text,received_at,coaches(name,active)').eq('league_id', leagueId).eq('hidden', false).not('coach_id', 'is', null).gte('received_at', since).order('received_at', { ascending: false }).limit(300),
    'falas',
  ) as unknown as Array<{ id: number; text: string; received_at: string; coaches: { name: string; active: boolean } | null }>;
  const out: CoachQuote[] = [];
  for (const r of rows) {
    if (!r.coaches?.active || !r.text?.trim()) continue;
    const c = view.coaches.find((x) => x.name === r.coaches!.name);
    if (!c?.smClubId || (c.since && r.received_at.slice(0, 10) < c.since)) continue;
    out.push({ id: String(r.id), coach: c.name, smClubId: c.smClubId, text: r.text, at: r.received_at });
  }
  return out;
}
