import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { loadReforcos, money } from './reforcos.js';
import type { LeagueRow } from './sync.js';

/*
 * Ranking de gastos da janela: quanto cada clube investiu em transferências no jogo (pago + ofertas aceitas
 * que faltam concluir), quanto arrecadou vendendo, o saldo, quantos reforços e a contratação mais cara.
 */

export interface GastoRow {
  rank: number;
  smId: string;
  name: string;
  division: string;
  coach: { id: string; name: string } | null;
  total: number;
  pago: number;
  pendente: number;
  vendas: number;
  saldo: number;
  arrivals: number;
  top: { name: string; fee: number } | null;
}

export async function computeGastos(ctx: AppContext, leagueId: string) {
  const [r, cl, tr] = await Promise.all([
    loadReforcos(ctx, leagueId),
    ctx.db.from('clubs').select('id,sm_club_id').eq('league_id', leagueId),
    ctx.db.from('transfers').select('from_club_id,fee,status').eq('league_id', leagueId).like('sm_ref', 'at:%').limit(4000),
  ]);
  const smOf = new Map(((cl.data ?? []) as Array<{ id: string; sm_club_id: number }>).map((c) => [c.id, String(c.sm_club_id)]));
  const vendas = new Map<string, number>();
  for (const t of (tr.data ?? []) as Array<{ from_club_id: string | null; fee: number | string | null; status: string | null }>) {
    const sm = t.from_club_id ? smOf.get(t.from_club_id) : undefined;
    if (sm && t.fee) vendas.set(sm, (vendas.get(sm) ?? 0) + Number(t.fee));
  }
  const rows: GastoRow[] = r.clubs.map((c) => {
    const paid = c.arrivals.filter((a) => a.status === 'concluida').reduce((s, a) => s + (a.fee ?? 0), 0);
    const pend = c.arrivals.filter((a) => a.status === 'aceita').reduce((s, a) => s + (a.fee ?? 0), 0);
    const top = [...c.arrivals].filter((a) => (a.fee ?? 0) > 0).sort((a, b) => (b.fee ?? 0) - (a.fee ?? 0))[0];
    const v = vendas.get(c.smId) ?? 0;
    return { rank: 0, smId: c.smId, name: c.name, division: c.division, coach: c.coach, total: paid + pend, pago: paid, pendente: pend, vendas: v, saldo: v - (paid + pend), arrivals: c.arrivals.length, top: top ? { name: top.label, fee: top.fee ?? 0 } : null };
  });
  return { rows, to: r.to };
}

/** Ordena e numera (geral ou por divisão). */
export function rankGastos(rows: GastoRow[], division: 'all' | '1' | '2') {
  const list = rows.filter((x) => division === 'all' || x.division === division).sort((a, b) => b.total - a.total || b.arrivals - a.arrivals || a.name.localeCompare(b.name));
  return list.map((x, i) => ({ ...x, rank: i + 1 }));
}

const MEDAL = ['🥇', '🥈', '🥉'];
const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const signed = (v: number) => (v > 0 ? `+${money(v)}` : v < 0 ? `−${money(-v)}` : '0');

/** Bloco que explica como ler o ranking (vai no post e na tela). */
export function comoLer(division: 'all' | '1' | '2', compName: string) {
  const recorte = division === 'all' ? `todos os 20 clubes da liga (as duas divisões juntas)` : `só os clubes da ${compName}`;
  return [
    'ℹ️ *Como ler o ranking*',
    '💰 *Gasto*: tudo o que o clube pagou em transferências no jogo, somando as já concluídas e as ofertas aceitas que ainda faltam concluir. Trocas sem dinheiro não entram no valor.',
    '📤 *Vendas*: o que o clube recebeu vendendo jogadores para outros clubes da liga.',
    '⚖️ *Saldo*: vendas menos gasto. Negativo = investiu mais do que arrecadou.',
    `🔎 *Recorte*: ${recorte}, com os valores do jogo na data indicada.`,
  ].join('\n');
}

export function gastosBody(list: GastoRow[], o: { compName: string; tags: boolean; to: string | null; poll: boolean; division?: 'all' | '1' | '2'; explain?: boolean }) {
  const L = [`💰 *QUEM MAIS GASTOU · ${o.compName.toUpperCase()}*`, `_Janela de transferências${o.to ? ` até ${ddmm(o.to)}` : ''} · valores do jogo_`, ''];
  const spent = list.filter((x) => x.total > 0);
  const zero = list.filter((x) => x.total <= 0);
  for (const x of spent) {
    const who = x.coach ? (o.tags ? `@${x.coach.name}` : x.coach.name) : 'sem técnico';
    L.push(`${MEDAL[x.rank - 1] ?? `*${x.rank}º*`} *${x.name}* (${who}) — *${money(x.total)}*${x.pendente ? ` _(${money(x.pendente)} em ofertas aceitas)_` : ''}`);
    L.push(`📥 ${x.arrivals} reforço${x.arrivals === 1 ? '' : 's'}${x.top ? ` · 💸 mais caro: ${x.top.name} (${money(x.top.fee)})` : ''}${x.vendas ? ` · 📤 vendas ${money(x.vendas)}` : ''} · saldo ${signed(x.saldo)}`);
    L.push('');
  }
  if (zero.length) L.push(`🔒 Sem gastos na janela: ${zero.map((x) => x.name).join(' · ')}`, '');
  const total = list.reduce((s, x) => s + x.total, 0);
  if (total) L.push(`📊 Total movimentado: *${money(total)}*`);
  if (o.explain !== false) L.push('', comoLer(o.division ?? 'all', o.compName));
  if (o.poll && spent.length >= 2) L.push('', '🗳️ Gastar muito é gastar bem? Todo mundo vota: quem fez o melhor negócio na janela? 👇');
  return L.join('\n').trim();
}

export function registerGastos(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/gastos', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    return computeGastos(ctx, id);
  });

  app.post('/leagues/:id/gastos/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ division: z.enum(['all', '1', '2']).default('all'), tags: z.boolean().default(true), poll: z.boolean().default(true), mentionAll: z.boolean().default(true), explain: z.boolean().default(true) }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { branding?: { theme?: string; title?: string; divisions?: Record<string, { title?: string }> } };
    const { rows, to } = await computeGastos(ctx, id);
    const list = rankGastos(rows, b.division);
    if (!list.some((x) => x.total > 0)) throw new HttpError(400, 'Nenhum gasto sincronizado ainda. Rode a sincronização com o SM aberto.');
    const br = league.branding;
    const compName = b.division === 'all' ? br?.title ?? league.name : br?.divisions?.[b.division]?.title ?? br?.title ?? league.name;
    const style: 'ucl' | 'uel' = b.division === '2' && br?.theme === 'ucl' ? 'uel' : 'ucl';
    const body = gastosBody(list, { compName, tags: b.tags, to, poll: b.poll, division: b.division, explain: b.explain });
    const spent = list.filter((x) => x.total > 0);
    const poll = b.poll && spent.length >= 2 ? { question: 'Quem fez o melhor negócio na janela?', options: spent.slice(0, 12).map((x) => x.name) } : null;
    const title = `Quem mais gastou · ${compName}${to ? ` · até ${ddmm(to)}` : ''}`;
    const saved = await saveContent(ctx, league, {
      program: 'reforcos',
      scope: {},
      tone: 'jornalistico',
      title,
      body,
      data: {
        plain: true,
        mentionAll: b.mentionAll,
        division: b.division === 'all' ? null : b.division,
        ...(poll ? { poll } : {}),
        gastosRank: { style, comp: compName, date: to ? `Até ${ddmm(to)}` : '', max: spent[0]?.total ?? 0, rows: spent.slice(0, 10).map((x) => ({ rank: x.rank, club: x.smId, name: x.name, coach: x.coach?.name ?? null, total: x.total, totalTxt: money(x.total), arrivals: x.arrivals, top: x.top ? `${x.top.name} ${money(x.top.fee)}` : null, pending: x.pendente > 0 })) },
        topic: { key: `gastos:${b.division}:${to ?? ''}`, title, kind: 'reforcos', coachIds: spent.map((x) => x.coach?.id).filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'arte do ranking de gastos falhou');
      return null;
    }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art, poll };
  });
}
