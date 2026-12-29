import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { loadAnunciados, loadReforcos, money, playerLabel, type Anunciado } from './reforcos.js';
import type { LeagueRow } from './sync.js';

/*
 * Power Ranking da pré-temporada: antes de a bola rolar, a força de cada clube vem do elenco (já contando os reforços
 * pendentes e os fechados no grupo, e tirando quem está de saída), dos destaques e do que fez na janela de transferências.
 * Separado por divisão. Pesos: elenco 45%, destaques 20%, qualidade dos reforços 20%, dinheiro investido 15%.
 */

export const PESOS = { elenco: 0.45, destaques: 0.2, reforcos: 0.2, gasto: 0.15 };

type Player = { name: string; rating: number };
export interface PowerRow {
  rank: number;
  smId: string;
  name: string;
  division: string;
  coach: { id: string; name: string } | null;
  score: number;
  elenco: number;
  destaques: Player[];
  arrivals: number;
  spent: number;
  topArrival: Player | null;
  parts: { elenco: number; destaques: number; reforcos: number; gasto: number };
  note: string;
  raw: number;
}

const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const nk = (n: string) => n.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/Ø/g, 'O');

/** Normaliza para 0–100 entre todos os clubes da liga (mín → 0, máx → 100). */
function scale(vals: number[]): (v: number) => number {
  const lo = Math.min(...vals), hi = Math.max(...vals);
  return (v) => (hi > lo ? ((v - lo) / (hi - lo)) * 100 : 50);
}

export async function computePowerPre(ctx: AppContext, leagueId: string) {
  const [r, ann, cl, pl, tr] = await Promise.all([
    loadReforcos(ctx, leagueId),
    loadAnunciados(ctx, leagueId).catch(() => new Map<string, Anunciado[]>()),
    ctx.db.from('clubs').select('id,sm_club_id').eq('league_id', leagueId),
    ctx.db.from('players').select('name,club_id,sm_rating').eq('league_id', leagueId).limit(4000),
    ctx.db.from('transfers').select('player_name,from_club_id,to_club_id,offers,status').eq('league_id', leagueId).like('sm_ref', 'at:%').eq('status', 'aceita'),
  ]);
  const idOf = new Map(((cl.data ?? []) as Array<{ id: string; sm_club_id: number }>).map((c) => [String(c.sm_club_id), c.id]));
  const players = (pl.data ?? []) as Array<{ name: string; club_id: string | null; sm_rating: number | null }>;
  // saídas pendentes: o jogador ainda aparece no elenco, mas já tem oferta aceita para outro clube (ou foi dado em troca)
  const leaving = new Set<string>();
  for (const t of (tr.data ?? []) as Array<{ player_name: string; from_club_id: string | null; to_club_id: string | null; offers: unknown; status?: string }>) {
    if (t.status && t.status !== 'aceita') continue;
    if (t.from_club_id) leaving.add(`${t.from_club_id}|${nk(t.player_name)}`);
    for (const o of Array.isArray(t.offers) ? (t.offers as string[]) : []) if (t.to_club_id) leaving.add(`${t.to_club_id}|${nk(o)}`);
  }
  const base = r.clubs.map((c) => {
    const cid = idOf.get(c.smId) ?? '';
    const squad = new Map<string, Player>();
    for (const p of players) if (p.club_id === cid && p.sm_rating !== null && !leaving.has(`${cid}|${nk(p.name)}`)) squad.set(nk(p.name), { name: playerLabel(p.name), rating: Number(p.sm_rating) });
    const extra: Player[] = [
      ...c.arrivals.filter((a) => a.status === 'aceita' && a.rating !== null).map((a) => ({ name: a.label, rating: a.rating! })),
      ...(ann.get(c.smId) ?? []).filter((a) => a.rating !== null).map((a) => ({ name: a.label, rating: a.rating! })),
    ];
    for (const e of extra) squad.set(nk(e.name) + '#in', e);
    const list = [...squad.values()].sort((a, b) => b.rating - a.rating);
    const arrivalsAll = [...c.arrivals.map((a) => ({ name: a.label, rating: a.rating ?? 0 })), ...(ann.get(c.smId) ?? []).map((a) => ({ name: a.label, rating: a.rating ?? 0 }))].sort((a, b) => b.rating - a.rating);
    const spent = c.arrivals.reduce((s, a) => s + (a.fee ?? 0), 0);
    return {
      c,
      elenco: avg(list.slice(0, 11).map((p) => p.rating)),
      destaquesAvg: avg(list.slice(0, 3).map((p) => p.rating)),
      destaques: list.slice(0, 3),
      reforcosQ: arrivalsAll.length ? avg(arrivalsAll.slice(0, 5).map((p) => p.rating)) * Math.min(1, 0.6 + arrivalsAll.length * 0.08) : 0,
      arrivals: arrivalsAll.length,
      topArrival: arrivalsAll[0] ?? null,
      spent,
    };
  });
  const sE = scale(base.map((b) => b.elenco)), sD = scale(base.map((b) => b.destaquesAvg)), sR = scale(base.map((b) => b.reforcosQ)), sG = scale(base.map((b) => Math.sqrt(b.spent)));
  const rows: PowerRow[] = base.map((b) => {
    const parts = { elenco: sE(b.elenco), destaques: sD(b.destaquesAvg), reforcos: sR(b.reforcosQ), gasto: sG(Math.sqrt(b.spent)) };
    const score = parts.elenco * PESOS.elenco + parts.destaques * PESOS.destaques + parts.reforcos * PESOS.reforcos + parts.gasto * PESOS.gasto;
    return { rank: 0, smId: b.c.smId, name: b.c.name, division: b.c.division, coach: b.c.coach, score: Math.round(score), raw: score, elenco: Math.round(b.elenco * 10) / 10, destaques: b.destaques, arrivals: b.arrivals, spent: b.spent, topArrival: b.topArrival, parts, note: '' };
  });
  for (const dv of [...new Set(rows.map((x) => x.division))]) {
    const list = rows.filter((x) => x.division === dv).sort((a, b) => b.raw - a.raw);
    const maxSpent = Math.max(...list.map((x) => x.spent));
    const maxElenco = Math.max(...list.map((x) => x.elenco));
    const maxArr = Math.max(...list.map((x) => x.arrivals));
    list.forEach((x, i) => {
      x.rank = i + 1;
      const facts: string[] = [];
      if (x.elenco === maxElenco) facts.push('elenco mais forte da divisão');
      if (x.spent === maxSpent && x.spent > 0) facts.push(`maior investimento da janela (${money(x.spent)})`);
      if (x.arrivals === maxArr && x.arrivals > 0) facts.push(`quem mais contratou (${x.arrivals})`);
      if (!x.arrivals) facts.push('ainda não foi ao mercado: aposta no elenco original');
      if (x.topArrival && x.topArrival.rating >= 92 && facts.length < 2) facts.push(`reforço de peso: ${x.topArrival.name} (${x.topArrival.rating})`);
      if (!facts.length) facts.push(x.arrivals >= 5 && x.parts.reforcos >= 60 ? 'mercado forte, elenco ainda em ajuste' : x.parts.elenco >= 60 ? 'base sólida, pouco barulho no mercado' : x.arrivals <= 2 ? 'mercado tímido até aqui, precisa reagir' : 'precisa crescer na pré-temporada');
      x.note = facts.slice(0, 2).join(' · ');
    });
  }
  return { rows, to: r.to };
}

const MEDAL = ['🥇', '🥈', '🥉'];
const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

export function powerBody(rows: PowerRow[], o: { compName: string; division: string; tags: boolean; to: string | null }) {
  const icon = o.division === '2' ? '🟠' : '🔵';
  const L = [`${icon} *POWER RANKING · ${o.compName.toUpperCase()}*`, `_Pré-temporada · elenco, destaques e mercado${o.to ? ` até ${ddmm(o.to)}` : ''}_`, ''];
  for (const x of rows) {
    const who = x.coach ? (o.tags ? `@${x.coach.name}` : x.coach.name) : 'sem técnico';
    L.push(`${MEDAL[x.rank - 1] ?? `*${x.rank}º*`} *${x.name}* (${who}) — ${x.score} pts`);
    L.push(`⭐ ${x.destaques.map((p) => `${p.name} ${p.rating}`).join(' · ')}`);
    L.push(`📥 ${x.arrivals} reforço${x.arrivals === 1 ? '' : 's'}${x.spent ? ` · 💰 ${money(x.spent)}` : ''}${x.topArrival && x.arrivals ? ` · top: ${x.topArrival.name} (${x.topArrival.rating})` : ''}`);
    L.push(`_${x.note.charAt(0).toUpperCase()}${x.note.slice(1)}_`, '');
  }
  L.push('📊 _Nota de 0 a 100: elenco (média dos 11 melhores, já com reforços pendentes e fechados) 45% · destaques (3 melhores) 20% · qualidade dos reforços 20% · dinheiro investido 15%._');
  L.push('', '🗳️ Concorda com o ranking? Quem está acima ou abaixo do que deveria?');
  return L.join('\n').trim();
}

export function registerPowerPre(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/power-pre', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    const r = await computePowerPre(ctx, id);
    return { ...r, pesos: PESOS };
  });

  app.post('/leagues/:id/power-pre/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ division: z.enum(['1', '2']).default('1'), tags: z.boolean().default(true), art: z.boolean().default(true) }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { branding?: { theme?: string; title?: string; divisions?: Record<string, { title?: string }> } };
    const { rows, to } = await computePowerPre(ctx, id);
    const list = rows.filter((x) => x.division === b.division).sort((a, c) => a.rank - c.rank);
    if (!list.length) throw new HttpError(400, 'Nenhum clube nessa divisão.');
    const br = league.branding;
    const compName = br?.divisions?.[b.division]?.title ?? br?.title ?? league.name;
    const style: 'ucl' | 'uel' = b.division === '2' && br?.theme === 'ucl' ? 'uel' : 'ucl';
    const body = powerBody(list, { compName, division: b.division, tags: b.tags, to });
    const title = `Power Ranking · ${compName} · pré-temporada${to ? ` · ${ddmm(to)}` : ''}`;
    const saved = await saveContent(ctx, league, {
      program: 'power_ranking',
      scope: {},
      tone: 'analitico',
      title,
      body,
      data: {
        plain: true,
        division: b.division,
        powerPre: { style, comp: compName, date: to ? `Até ${ddmm(to)}` : '', rows: list.map((x) => ({ rank: x.rank, club: x.smId, name: x.name, coach: x.coach?.name ?? null, score: x.score, star: x.destaques[0] ?? null, arrivals: x.arrivals, spent: x.spent ? money(x.spent) : '0' })) },
        topic: { key: `power_pre:${b.division}:${to ?? ''}`, title, kind: 'power_ranking', coachIds: list.map((x) => x.coach?.id).filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    await ctx.db.from('power_rankings').insert({ league_id: id, division: b.division, entries: list.map((x) => ({ club: x.smId, pos: x.rank, score: x.score, note: x.note, kind: 'pre' })), content_id: saved.id });
    let art: string | null = null;
    if (b.art)
      art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
        ctx.log.warn({ err: (e as Error).message }, 'arte do power ranking falhou');
        return null;
      }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art };
  });
}
