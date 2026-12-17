import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { gptJson, gptTextReady } from './gptText.js';
import { loadLeagueView } from './leagueView.js';
import { prettyName } from './rodada.js';
import type { LeagueRow } from './sync.js';

export interface Upd {
  id: string; smPlayerId: number; name: string; kind: 'rating' | 'value' | 'club'; old: number | null; new: number | null;
  club: string; smClubId: string | null; coach: string | null; oldClub: string | null; oldSmClubId: string | null; oldCoach: string | null; at: string; posted: boolean;
}

const money = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace('.', ',')}M` : `${Math.round(v / 1e3)}mil`);

export async function listUpdates(ctx: AppContext, leagueId: string, days: number, onlyNew: boolean, latest = false): Promise<Upd[]> {
  let since = new Date(Date.now() - days * 864e5).toISOString();
  if (latest) {
    // só o último lote: tudo que a leitura de elencos mais recente detectou (janela de 15 min antes dela)
    const { data: top } = await ctx.db.from('player_updates').select('detected_at').eq('league_id', leagueId).order('detected_at', { ascending: false }).limit(1);
    if (top?.[0]) since = new Date(new Date(top[0].detected_at as string).getTime() - 15 * 60_000).toISOString();
  }
  let q = ctx.db.from('player_updates').select('id,sm_player_id,name,kind,old_value,new_value,club_id,old_club_id,detected_at,posted_at').eq('league_id', leagueId).gte('detected_at', since).order('detected_at', { ascending: false }).limit(500);
  if (onlyNew) q = q.is('posted_at', null);
  const { data } = await q;
  const { data: clubs } = await ctx.db.from('clubs').select('id,name,sm_club_id').eq('league_id', leagueId);
  const { data: ten } = await ctx.db.from('club_tenures').select('club_id,coaches(name)').eq('league_id', leagueId).is('ended_at', null);
  const C = new Map((clubs ?? []).map((c) => [c.id as string, { name: c.name as string, sm: String(c.sm_club_id) }]));
  const coachOf = new Map(((ten ?? []) as unknown as Array<{ club_id: string; coaches: { name: string } | null }>).map((t) => [t.club_id, t.coaches?.name ?? null]));
  // a mesma mudança detectada duas vezes (capturas seguidas) aparece uma vez: fica a mais recente por jogador e tipo
  const seen = new Set<string>();
  const out: Upd[] = [];
  for (const u of data ?? []) {
    const k = `${u.sm_player_id}|${u.kind}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const c = C.get(u.club_id as string), oc = u.old_club_id ? C.get(u.old_club_id as string) : null;
    out.push({
      id: u.id as string, smPlayerId: Number(u.sm_player_id), name: prettyName(String(u.name)), kind: u.kind as Upd['kind'],
      old: u.old_value === null ? null : Number(u.old_value), new: u.new_value === null ? null : Number(u.new_value),
      club: c?.name ?? '', smClubId: c?.sm ?? null, coach: coachOf.get(u.club_id as string) ?? null,
      oldClub: oc?.name ?? null, oldSmClubId: oc?.sm ?? null, oldCoach: u.old_club_id ? coachOf.get(u.old_club_id as string) ?? null : null,
      at: u.detected_at as string, posted: !!u.posted_at,
    });
  }
  return out;
}

/** Separa em subiram, caíram, valorizaram/desvalorizaram e trocas, ordenando pelos maiores movimentos. */
export function groupUpdates(list: Upd[]) {
  const r = list.filter((u) => u.kind === 'rating' && u.old !== null && u.new !== null);
  const up = r.filter((u) => u.new! > u.old!).sort((a, b) => b.new! - b.old! - (a.new! - a.old!) || b.new! - a.new!);
  const down = r.filter((u) => u.new! < u.old!).sort((a, b) => a.new! - a.old! - (b.new! - b.old!) || b.old! - a.old!);
  const v = list.filter((u) => u.kind === 'value' && u.old && u.new);
  const valueUp = v.filter((u) => u.new! > u.old!).sort((a, b) => b.new! - b.old! - (a.new! - a.old!));
  const valueDown = v.filter((u) => u.new! < u.old!).sort((a, b) => a.new! - a.old! - (b.new! - b.old!));
  const moves = list.filter((u) => u.kind === 'club');
  // técnico com mais "subidas" e com mais "quedas"
  const tally = (xs: Upd[]) => [...xs.reduce((m, u) => (u.coach ? m.set(u.coach, (m.get(u.coach) ?? 0) + 1) : m), new Map<string, number>())].sort((a, b) => b[1] - a[1])[0] ?? null;
  return { up, down, valueUp, valueDown, moves, bestCoach: tally(up), worstCoach: tally(down) };
}

export function registerAtualizacoes(app: FastifyInstance, ctx: AppContext) {
  /** Post do valor de mercado: valorizaram e desvalorizaram, mesma arte, texto editável na tela. */
  const postValor = async (_req: unknown, id: string, actorId: string, list: Upd[], g: ReturnType<typeof groupUpdates>, art: boolean) => {
    if (!g.valueUp.length && !g.valueDown.length) throw new HttpError(404, 'Nenhuma mudança de valor de mercado nas atualizações escolhidas.');
    const tag = (c: string | null) => (c ? ` · @${c}` : '');
    const pct = (x: Upd) => Math.round(((x.new! - x.old!) / x.old!) * 100);
    const vrow = (x: Upd) => `• *${x.name}* · ${x.club}${tag(x.coach)}\n   ${money(x.old!)} → *${money(x.new!)}* (${pct(x) > 0 ? '+' : ''}${pct(x)}%)`;
    const total = (xs: Upd[]) => xs.reduce((s2, x) => s2 + (x.new! - x.old!), 0);
    const byCoach = [...[...g.valueUp, ...g.valueDown].reduce((m, x) => (x.coach ? m.set(x.coach, (m.get(x.coach) ?? 0) + (x.new! - x.old!)) : m), new Map<string, number>())].sort((a, b2) => b2[1] - a[1]);
    let quip = '';
    if (gptTextReady().ok) {
      try {
        const facts = [
          g.valueUp[0] ? `Maior valorização: ${g.valueUp[0].name} (${g.valueUp[0].club}, @${g.valueUp[0].coach ?? '?'}) de ${money(g.valueUp[0].old!)} para ${money(g.valueUp[0].new!)}.` : '',
          g.valueDown[0] ? `Maior desvalorização: ${g.valueDown[0].name} (${g.valueDown[0].club}, @${g.valueDown[0].coach ?? '?'}) de ${money(g.valueDown[0].old!)} para ${money(g.valueDown[0].new!)}.` : '',
          byCoach[0] ? `Elenco que mais valorizou: @${byCoach[0][0]} (+${money(byCoach[0][1])}).` : '',
        ].filter(Boolean).join('\n');
        const r = await gptJson<{ text: string }>(ctx, id, {
          purpose: 'atualizacoes-valor', maxTokens: 250,
          instructions: 'Escreva 1 ou 2 frases curtas (até 220 caracteres), debochadas, de resenha de grupo de WhatsApp de liga de Soccer Manager, sobre a mudança no valor de mercado dos jogadores. Use os números, cite os técnicos com @Nome exatamente como no pacote. Sem clichês, sem ofensa pessoal, no máximo 1 emoji. Responda {"text": "..."}.',
          input: facts,
        });
        quip = r.data.text?.trim() ?? '';
      } catch {
        /* sem frase */
      }
    }
    const blocks = ['💰 *VALOR DE MERCADO*\n_Quem ficou mais caro e quem ficou mais barato no Soccer Manager_'];
    if (quip) blocks.push(quip);
    if (g.valueUp.length) blocks.push(`🟢 *VALORIZARAM* (+${money(total(g.valueUp))} no total)\n${g.valueUp.slice(0, 15).map(vrow).join('\n')}${g.valueUp.length > 15 ? `\n_+${g.valueUp.length - 15} jogadores valorizaram_` : ''}`);
    if (g.valueDown.length) blocks.push(`🔴 *DESVALORIZARAM* (-${money(Math.abs(total(g.valueDown)))} no total)\n${g.valueDown.slice(0, 15).map(vrow).join('\n')}${g.valueDown.length > 15 ? `\n_+${g.valueDown.length - 15} jogadores desvalorizaram_` : ''}`);
    if (byCoach[0] && byCoach[0][1] > 0) blocks.push(`📈 Elenco que mais valorizou: @${byCoach[0][0]} (+${money(byCoach[0][1])})`);
    const last = byCoach[byCoach.length - 1];
    if (last && last[1] < 0) blocks.push(`📉 Elenco que mais perdeu valor: @${last[0]} (-${money(Math.abs(last[1]))})`);
    const body = blocks.join('\n\n');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const pick = (x: Upd) => ({ name: x.name, club: x.club, smClubId: x.smClubId, coach: x.coach, old: x.old, new: x.new });
    const saved = await saveContent(ctx, league, {
      program: 'atualizacoes', scope: {}, tone: 'provocativo', title: `Valor de mercado · ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`, body,
      data: { plain: true, atualizacoes: { mode: 'valor', up: g.valueUp.slice(0, 40).map(pick), down: g.valueDown.slice(0, 40).map(pick) }, updateIds: list.map((x) => x.id), topic: { key: `valor:${Date.now()}`, title: 'Valor de mercado', kind: 'atualizacoes' } },
      missing: [], actorId, externalKey: `valor:${id}:${Date.now()}`,
    });
    must(await ctx.db.from('player_updates').update({ posted_at: new Date().toISOString() }).in('id', list.map((x) => x.id)), 'marcar');
    let artUrl: string | null = null;
    if (art) artUrl = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art: artUrl };
  };

  app.get('/leagues/:id/player-updates', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const q = z.object({ days: z.coerce.number().int().min(1).max(60).default(7), onlyNew: z.coerce.boolean().default(false), latest: z.coerce.boolean().default(false) }).parse(req.query);
    const list = await listUpdates(ctx, id, q.days, q.onlyNew, q.latest);
    const { data: last } = await ctx.db.from('players').select('squad_synced_at').eq('league_id', id).order('squad_synced_at', { ascending: false, nullsFirst: false }).limit(1);
    return { lastSquadSync: last?.[0]?.squad_synced_at ?? null, total: list.length, ...groupUpdates(list) };
  });

  app.post('/leagues/:id/player-updates/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ days: z.number().int().min(1).max(60).default(7), latest: z.boolean().default(false), ids: z.array(z.string().uuid()).max(80).default([]), art: z.boolean().default(true), focus: z.enum(['nota', 'valor']).default('nota') }).parse(req.body);
    const all = await listUpdates(ctx, id, b.days, false, b.latest);
    const picked = b.ids.length ? all.filter((x) => b.ids.includes(x.id)) : all.filter((x) => !x.posted);
    // post das notas (com trocas de clube) ou post só do valor de mercado
    const list = picked.filter((x) => (b.focus === 'valor' ? x.kind === 'value' : x.kind !== 'value'));
    const g = groupUpdates(list);
    if (b.focus === 'valor') return postValor(req, id, u.id, list, g, b.art);
    if (!g.up.length && !g.down.length && !g.moves.length) throw new HttpError(404, 'Nenhuma atualização de jogador para postar. Sincronize os elencos com o Soccer Manager.');
    const tag = (c: string | null) => (c ? ` · @${c}` : '');
    const row = (x: Upd, arrow: string) => `• *${x.name}* · ${x.club}${tag(x.coach)}\n   ${x.old} ${arrow} *${x.new}* (${x.new! > x.old! ? '+' : ''}${x.new! - x.old!})`;
    let quip = '';
    if (gptTextReady().ok && (g.up[0] || g.down[0])) {
      try {
        const facts = [
          g.up[0] ? `Maior alta: ${g.up[0].name} (${g.up[0].club}, @${g.up[0].coach ?? '?'}) de ${g.up[0].old} para ${g.up[0].new}.` : '',
          g.down[0] ? `Maior queda: ${g.down[0].name} (${g.down[0].club}, @${g.down[0].coach ?? '?'}) de ${g.down[0].old} para ${g.down[0].new}.` : '',
          g.bestCoach ? `Técnico com mais jogadores em alta: @${g.bestCoach[0]} (${g.bestCoach[1]}).` : '',
          g.worstCoach ? `Técnico com mais jogadores em queda: @${g.worstCoach[0]} (${g.worstCoach[1]}).` : '',
        ].filter(Boolean).join('\n');
        const r = await gptJson<{ text: string }>(ctx, id, {
          purpose: 'atualizacoes',
          maxTokens: 250,
          instructions: 'Escreva 1 ou 2 frases curtas (até 220 caracteres no total), debochadas, de resenha de grupo de WhatsApp de liga de Soccer Manager, sobre a atualização de notas dos jogadores. Use os números e cite os técnicos com @Nome exatamente como no pacote. Sem clichês, sem ofensa pessoal, no máximo 1 emoji. Responda {"text": "..."}.',
          input: facts,
        });
        quip = r.data.text?.trim() ?? '';
      } catch {
        /* sem frase */
      }
    }
    const blocks = ['📊 *ATUALIZAÇÃO DOS JOGADORES*\n_O que mudou no Soccer Manager desde a última leitura dos elencos_'];
    if (quip) blocks.push(quip);
    if (g.up.length) blocks.push(`🟢 *SUBIRAM*\n${g.up.slice(0, 15).map((x) => row(x, '↗')).join('\n')}${g.up.length > 15 ? `\n_+${g.up.length - 15} jogadores subiram_` : ''}`);
    if (g.down.length) blocks.push(`🔴 *CAÍRAM*\n${g.down.slice(0, 15).map((x) => row(x, '↘')).join('\n')}${g.down.length > 15 ? `\n_+${g.down.length - 15} jogadores caíram_` : ''}`);
    if (g.moves.length) blocks.push(`🔁 *TROCARAM DE CLUBE NA LIGA*\n${g.moves.slice(0, 15).map((x) => `• *${x.name}* · ${x.oldClub ?? '?'}${x.oldCoach ? ` (@${x.oldCoach})` : ''} → ${x.club}${x.coach ? ` (@${x.coach})` : ''}`).join('\n')}`);
    if (g.bestCoach && g.bestCoach[1] >= 2) blocks.push(`📈 Quem mais ganhou com a atualização: @${g.bestCoach[0]} (${g.bestCoach[1]} jogadores em alta)`);
    if (g.worstCoach && g.worstCoach[1] >= 2) blocks.push(`📉 Quem mais perdeu: @${g.worstCoach[0]} (${g.worstCoach[1]} jogadores em queda)`);
    const body = blocks.join('\n\n');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const pick = (x: Upd) => ({ name: x.name, club: x.club, smClubId: x.smClubId, coach: x.coach, old: x.old, new: x.new });
    const saved = await saveContent(ctx, league, {
      program: 'atualizacoes', scope: {}, tone: 'provocativo', title: `Atualização dos jogadores · ${new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`, body,
      data: { plain: true, atualizacoes: { mode: 'nota', up: g.up.slice(0, 40).map(pick), down: g.down.slice(0, 40).map(pick) }, updateIds: list.map((x) => x.id), topic: { key: `atualizacoes:${Date.now()}`, title: 'Atualização dos jogadores', kind: 'atualizacoes' } },
      missing: [], actorId: u.id, externalKey: `atualizacoes:${id}:${Date.now()}`,
    });
    must(await ctx.db.from('player_updates').update({ posted_at: new Date().toISOString() }).in('id', list.map((x) => x.id)), 'marcar');
    let art: string | null = null;
    if (b.art && (g.up.length || g.down.length)) art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });
}
