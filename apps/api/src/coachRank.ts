import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Técnicos da liga pelos números do próprio Soccer Manager:
 * - "Melhores técnicos" do game world (club-ajax-mobile.php?action=GWBestManagers): pontos, média por jogo e jogos;
 * - "Histórico" de cada temporada (action=GWHistory&sid=…): quem levantou cada taça.
 * O sync (favorito automático / tarefa agendada) traz essas páginas junto das tabelas.
 */

type Arr = Array<string | number | null>;
export interface BestRaw { pics?: Record<string, string | null>; custID: Arr; custName: Arr; clubID: Arr; clubName: Arr; points: Arr; avgPoints: Arr; numGames: Arr; SetupID?: string | number }
export interface HonoursRaw { custID: Arr; custName: Arr; clubID: Arr; clubName: Arr; compName: Arr }
export interface Season { id: string; name: string; honours: HonoursRaw }

/** Peso de cada taça só para desempatar (liga vale mais que supercopa). */
export function trophyWeight(comp: string): number {
  const c = comp.toLowerCase();
  if (/eliminat/.test(c)) return 3;
  if (/divis[aã]o 1/.test(c)) return 10;
  if (/divis[aã]o 2/.test(c)) return 6;
  if (/champions/.test(c)) return 6;
  if (/cup|copa|ta[cç]a/.test(c) && !/super/.test(c)) return 5;
  if (/shield/.test(c) && !/charity/.test(c)) return 3;
  return 2; // Charity Shield, Super Cup
}

const s = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

export interface CoachRow {
  custId: string; pic: string | null; smName: string; coach: string; clubId: string; club: string;
  points: number; avg: number; games: number; rank: number;
  titles: Array<{ comp: string; season: string; club: string }>; weight: number;
}

/** Junta ranking oficial e taças por técnico (custID). Só entram os técnicos atuais da liga. */
export function buildCoachTable(best: BestRaw, seasons: Season[], names: Map<string, string> = new Map()): CoachRow[] {
  const rows: CoachRow[] = (best.custID ?? []).map((id, i) => ({
    custId: s(id), pic: best.pics?.[s(id)] ?? null, smName: s(best.custName[i]), coach: names.get(s(best.clubID[i])) ?? s(best.custName[i]).replace(/\s*\.$/, ''),
    clubId: s(best.clubID[i]), club: s(best.clubName[i]),
    points: Number(best.points[i]) || 0, avg: Number(best.avgPoints[i]) || 0, games: Number(best.numGames[i]) || 0, rank: 0, titles: [], weight: 0,
  }));
  const byId = new Map(rows.map((r) => [r.custId, r]));
  for (const se of seasons) {
    const h = se.honours;
    (h?.custID ?? []).forEach((id, i) => {
      const r = byId.get(s(id));
      if (!r) return;
      const comp = s(h.compName[i]);
      r.titles.push({ comp, season: se.name, club: s(h.clubName[i]) });
      r.weight += trophyWeight(comp);
    });
  }
  rows.sort((a, b) => b.points - a.points || b.avg - a.avg);
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}

export function titleLeaders(rows: CoachRow[]) {
  const top = [...rows].filter((r) => r.titles.length).sort((a, b) => b.titles.length - a.titles.length || b.weight - a.weight || b.points - a.points).slice(0, 3);
  const bottom = [...rows].sort((a, b) => a.titles.length - b.titles.length || a.weight - b.weight || a.points - b.points || b.games - a.games).slice(0, 3);
  return { top, bottom };
}

const shortSeason = (n: string) => n.replace(/temporada\s*/i, 'T');
const titleList = (r: CoachRow, max = 6) => {
  const grouped = new Map<string, string[]>();
  for (const t of r.titles) grouped.set(t.comp, [...(grouped.get(t.comp) ?? []), shortSeason(t.season)]);
  return [...grouped].slice(0, max).map(([c, ss]) => `${c}${ss.length > 1 ? ` ×${ss.length}` : ''} (${ss.join(', ')})`).join(' · ');
};
const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const avgTxt = (n: number) => n.toFixed(2).replace('.', ',');

export function rankingBody(rows: CoachRow[], tag: (r: CoachRow) => string) {
  const medal = ['🥇', '🥈', '🥉'];
  const lines = rows.map((r) => `${medal[r.rank - 1] ?? `${r.rank}.`} *${tag(r)}* · ${r.club}\n   ${r.points} pts · ${avgTxt(r.avg)} por jogo · ${r.games} jogos${r.titles.length ? ` · 🏆 ${r.titles.length}` : ''}`);
  const first = rows[0], last = rows[rows.length - 1];
  const gap = first && rows[1] ? first.points - rows[1].points : 0;
  const bestAvg = [...rows].filter((r) => r.games >= 10).sort((a, b) => b.avg - a.avg)[0];
  const facts = [
    first ? `${tag(first)} lidera com ${first.points} pontos${gap > 0 ? `, ${gap} à frente de ${tag(rows[1]!)}` : ''}.` : '',
    bestAvg && bestAvg !== first ? `Melhor média com 10+ jogos: ${tag(bestAvg)}, ${avgTxt(bestAvg.avg)} pontos por jogo.` : '',
    last && last !== first ? `Lá embaixo, ${tag(last)} soma ${pl(last.points, 'ponto', 'pontos')} em ${pl(last.games, 'jogo', 'jogos')}.` : '',
  ].filter(Boolean);
  return [
    '🧠 *RANKING DOS TÉCNICOS · DONOS DA BOLA*',
    '_Pontos de técnico no Soccer Manager, somando todas as temporadas neste game world. 🏆 = títulos._',
    lines.join('\n'),
    facts.join('\n'),
    '👇 Quem discorda do próprio lugar, que responda em campo.',
  ].filter(Boolean).join('\n\n');
}

export function titlesBody(mode: 'top' | 'bottom', list: CoachRow[], tag: (r: CoachRow) => string, ties: CoachRow[] = []) {
  if (mode === 'top') {
    const medal = ['🥇', '🥈', '🥉'];
    return [
      '🏆 *OS DONOS DAS TAÇAS*',
      '_Os 3 técnicos com mais títulos na história do Donos da Bola (dados do Soccer Manager)._',
      list.map((r, i) => `${medal[i]} *${tag(r)}* · ${r.club}\n   ${pl(r.titles.length, 'título', 'títulos')}: ${titleList(r)}`).join('\n\n'),
      ties.length ? `_Também com ${pl(list[list.length - 1]!.titles.length, 'título', 'títulos')}: ${ties.map(tag).join(', ')}. O 3º lugar ficou com quem tem a taça mais pesada._` : '',
      list[0] ? `Quem quiser tirar ${tag(list[0])} do topo sabe o caminho: taça na mão, não print de tabela.` : '',
    ].filter(Boolean).join('\n\n');
  }
  return [
    '🪦 *A FILA DO TÍTULO*',
    '_Os 3 técnicos com menos títulos e menos pontos no game world (dados do Soccer Manager)._',
    list.map((r, i) => `${i + 1}. *${tag(r)}* · ${r.club}\n   ${r.titles.length ? `${pl(r.titles.length, 'título', 'títulos')}: ${titleList(r, 3)}` : 'nenhuma taça'} · ${pl(r.points, 'ponto', 'pontos')} em ${pl(r.games, 'jogo', 'jogos')}`).join('\n\n'),
    'A estante está vazia, mas a temporada ainda não acabou. Ou acabou?',
  ].join('\n\n');
}

export async function loadCoachData(ctx: AppContext, leagueId: string) {
  const { data } = await ctx.db.from('league_history').select('best,seasons,updated_at').eq('league_id', leagueId).maybeSingle();
  if (!data?.best) return null;
  const coaches = await coachIndex(ctx, leagueId);
  const names = new Map([...coaches].map(([club, c]) => [club, c.name] as const));
  const rows = buildCoachTable(data.best as BestRaw, ((data.seasons ?? []) as Season[]).sort((a, b) => Number(a.id) - Number(b.id)), names);
  return { rows, ...titleLeaders(rows), updatedAt: data.updated_at as string, seasons: ((data.seasons ?? []) as Season[]).length, coaches };
}

/** Lê as páginas de técnicos/histórico que vieram no sync e guarda (uma linha por liga). */
export async function ingestHistory(ctx: AppContext, leagueId: string, gw: string, raw: Array<{ url?: unknown; data?: unknown }>) {
  let best: BestRaw | null = null;
  const seasons: Season[] = [];
  for (const r of raw) {
    const url = String(r.url ?? '');
    const d = r.data as Record<string, unknown> | null;
    if (!d) continue;
    if (/action=GWBestManagers/.test(url) && d.CurrManagers) {
      const cm = d.CurrManagers as BestRaw;
      if (String(cm.SetupID ?? gw) === gw) best = { ...cm, pics: (d.ProfilePics ?? {}) as Record<string, string | null> };
    } else if (/action=GWHistory/.test(url) && d.Honours && String(d.SetupID ?? gw) === gw) {
      const sid = String(d.season ?? new URL(url).searchParams.get('sid') ?? '');
      const ids = ((d.SeasonID ?? []) as Arr).map(String), names = (d.SeasonName ?? []) as Arr;
      seasons.push({ id: sid, name: s(names[ids.indexOf(sid)]) || `Temporada ${sid}`, honours: d.Honours as HonoursRaw });
    }
  }
  if (!best && !seasons.length) return null;
  const patch: Record<string, unknown> = { league_id: leagueId, updated_at: new Date().toISOString() };
  if (best) patch.best = best;
  if (seasons.length) patch.seasons = seasons;
  must(await ctx.db.from('league_history').upsert(patch, { onConflict: 'league_id' }), 'histórico');
  return { managers: best?.custID?.length ?? 0, seasons: seasons.length };
}

export function registerCoachRank(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/tecnicos', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const d = await loadCoachData(ctx, id);
    if (!d) throw new HttpError(404, 'Ainda não tenho o ranking de técnicos do SM. Rode a sincronização (favorito automático ou a tarefa agendada) com o SM aberto na liga.');
    const { coaches: _c, ...rest } = d;
    return rest;
  });

  /** Post com arte: ranking geral (top 10 na arte), os 3 com mais títulos ou os 3 da fila do título. */
  app.post('/leagues/:id/tecnicos/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ mode: z.enum(['ranking', 'top', 'bottom']), audience: z.enum(['tecnicos', 'nenhum']).default('tecnicos') }).parse(req.body ?? {});
    const d = await loadCoachData(ctx, id);
    if (!d) throw new HttpError(404, 'Sem ranking de técnicos ainda. Sincronize com o SM.');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { season: number };
    const tag = (r: CoachRow) => (b.audience === 'tecnicos' && d.coaches.get(r.clubId) ? `@${r.coach}` : r.coach);
    const list = b.mode === 'ranking' ? d.rows : b.mode === 'top' ? d.top : d.bottom;
    if (!list.length) throw new HttpError(400, b.mode === 'top' ? 'Nenhum técnico atual tem título ainda.' : 'Sem técnicos para listar.');
    const third = d.top[2];
    const ties = b.mode === 'top' && third ? d.rows.filter((r) => !d.top.includes(r) && r.titles.length === third.titles.length) : [];
    const body = b.mode === 'ranking' ? rankingBody(list, tag) : titlesBody(b.mode, list, tag, ties);
    const title = b.mode === 'ranking' ? 'Ranking dos técnicos' : b.mode === 'top' ? 'Os donos das taças' : 'A fila do título';
    const pack = (r: CoachRow) => ({ pic: r.pic && /^[\w.-]+\.(jpe?g|png|gif|webp)$/i.test(r.pic) ? r.pic : null, coach: r.coach.replace(/\s*\.$/, ''), club: r.club, clubId: r.clubId, points: r.points, avg: r.avg, games: r.games, rank: r.rank, titles: r.titles.length, list: titleList(r, 4), comps: r.titles.map((t) => t.comp) });
    const saved = await saveContent(ctx, league, {
      program: 'tecnicos_ranking', scope: {}, tone: 'provocativo', title, body,
      data: {
        plain: true,
        tecnicos: { mode: b.mode, season: league.season, rows: (b.mode === 'ranking' ? list.slice(0, 10) : list).map(pack), total: list.length },
        topic: { key: `tecnicos:${b.mode}:${new Date().toISOString().slice(0, 10)}`, title, kind: 'tecnicos', coachIds: list.slice(0, 3).map((r) => d.coaches.get(r.clubId)?.id).filter(Boolean) },
      },
      missing: [], actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });
}
