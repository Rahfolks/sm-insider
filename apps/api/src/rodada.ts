import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { gptJson, gptTextReady } from './gptText.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
export type PosGroup = 'GK' | 'DEF' | 'MID' | 'ATT';

/** Posição do SM (máscara de bits): 1 goleiro; laterais e zagueiros; volante/meias; pontas e centroavante. */
export function posGroup(code: number): PosGroup {
  if (code === 1) return 'GK';
  if (code === 32 || code === 256 || code === 512 || code === 2048) return 'MID';
  if (code >= 1024) return 'ATT';
  if (code > 1) return 'DEF';
  return 'MID';
}

/** Sigla de posição em português a partir do código do SM. */
export function posLabel(code: number, g: PosGroup): string {
  const m: Record<number, string> = { 1: 'GOL', 2: 'LD', 4: 'ZAG', 8: 'LE', 16: 'LE', 64: 'LD', 128: 'ALA', 32: 'VOL', 256: 'MC', 512: 'MC', 2048: 'MEI', 1024: 'PE', 4096: 'PD', 8192: 'SA', 16384: 'ATA' };
  return m[code] ?? { GK: 'GOL', DEF: 'ZAG', MID: 'MC', ATT: 'ATA' }[g];
}

export interface Report {
  fix: string; date: string | null; comp: string | null;
  home: { club: string; score: number }; away: { club: string; score: number };
  mom: string; goals: Record<string, number>; assists: Record<string, number>; yc: Record<string, number>; rc: Record<string, number> | null;
  subsOn: string[]; inj: string[];
  h: Array<{ mid: string; pid: string; name: string; pos: number; rating: number; min: number; img?: string }>;
  a: Array<{ mid: string; pid: string; name: string; pos: number; rating: number; min: number; img?: string }>;
  /** estatísticas de time do relatório (posse, finalizações, tática...) */
  tm?: Any;
}

const nums = (v: unknown) => (Array.isArray(v) ? v.slice(0, 2).map((x) => (Number.isFinite(Number(x)) ? Number(x) : null)) : [null, null]);
const strs = (v: unknown) => (Array.isArray(v) ? v.slice(0, 2).map((x) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 40) : null)) : [null, null]);

/** Dados de time do relatório, já com os gols (nome + minutos) de cada lado. */
export function reportTeam(r: Report) {
  const t = r.tm;
  if (!t || typeof t !== 'object') return null;
  const goals: Array<{ side: 'h' | 'a'; name: string; mins: string }> = [];
  for (const side of ['h', 'a'] as const) {
    const [ids, times] = Array.isArray(t.gt?.[side]) ? t.gt[side] : [[], []];
    const list = side === 'h' ? r.h : r.a;
    (Array.isArray(ids) ? ids : []).forEach((mid: unknown, i: number) => {
      const p = (list ?? []).find((x) => x.mid === String(mid));
      const mins = String((Array.isArray(times) ? times[i] : '') ?? '').split(',').map((x) => x.trim()).filter((x) => /^\d{1,3}$/.test(x)).map((x) => `${x}'`).join(' ');
      if (p) goals.push({ side, name: prettyName(titleCase(p.name || '')), mins });
    });
  }
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 80) : null);
  return {
    poss: nums(t.poss), shots: nums(t.shots), onTarget: nums(t.onT), corners: nums(t.corners), yellow: nums(t.yc), red: nums(t.rc),
    pens: t.pens ? nums(t.pens) : null, formation: strs(t.form), attack: strs(t.attack), tempo: strs(t.tempo), pressing: strs(t.press),
    goals, stadium: s(t.stadium), crowd: s(t.crowd), ref: s(t.ref), round: s(t.round),
  };
}

/** "Víctor OSIMHEN" / "M.GIBBS-WHITE" → "Víctor Osimhen" / "M. Gibbs-White". */
export const prettyName = (n: string) =>
  n.replace(/\.(?=\S)/g, '. ').split(/\s+/).map((w) => (w.length > 1 && w === w.toUpperCase() ? w.toLowerCase().replace(/(^|[-'])([a-zà-ú])/g, (_m, a: string, b: string) => a + b.toUpperCase()) : w)).join(' ').trim();
const titleCase = (s: string) => s.toLowerCase().replace(/(^|[\s'-])([a-zà-ú])/g, (_m, a: string, b: string) => a + b.toUpperCase());

/** Linhas de nota por jogador de um relatório do SM (só quem entrou em campo). */
export function reportRows(r: Report) {
  const rows: Array<Record<string, unknown>> = [];
  for (const [side, list, team, opp] of [['h', r.h, r.home, r.away], ['a', r.a, r.away, r.home]] as const) {
    void side;
    for (const p of list ?? []) {
      if (!p.pid || !Number.isFinite(p.rating) || p.rating > 10 || p.rating <= 0) continue; // 12 = não jogou
      rows.push({
        sm_fix_id: Number(r.fix), comp: r.comp ?? 'league', match_date: r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null,
        sm_player_id: Number(p.pid), sm_club_id: team.club, opp_club_id: opp.club, name: titleCase(p.name || '').trim() || `Jogador ${p.pid}`,
        pos_code: p.pos, pos_group: posGroup(p.pos), rating: p.rating, minutes: p.min || 0,
        goals: r.goals?.[p.mid] ?? 0, assists: r.assists?.[p.mid] ?? 0, yellow: r.yc?.[p.mid] ?? 0, red: r.rc?.[p.mid] ?? 0,
        mom: r.mom === p.mid, sub_on: (r.subsOn ?? []).includes(p.mid), injured: (r.inj ?? []).includes(p.mid),
        team_goals: Number(team.score), opp_goals: Number(opp.score),
        photo: p.img && /^[\w-]+\.(png|jpe?g|webp)$/i.test(p.img) ? p.img : null,
      });
    }
  }
  return rows;
}

export async function ingestReports(ctx: AppContext, leagueId: string, reports: Report[]) {
  if (!reports.length) return { matches: 0, players: 0 };
  const fixIds = reports.map((r) => Number(r.fix)).filter(Boolean);
  const { data: ms } = await ctx.db.from('matches').select('sm_match_id,round_number').eq('league_id', leagueId).in('sm_match_id', fixIds);
  const round = new Map((ms ?? []).map((m) => [Number(m.sm_match_id), m.round_number as number]));
  const { data: names } = await ctx.db.from('players').select('sm_player_id,name').eq('league_id', leagueId);
  const nameOf = new Map((names ?? []).map((p) => [Number(p.sm_player_id), p.name as string]));
  const rows = reports.flatMap(reportRows).map((r) => ({
    ...r, league_id: leagueId, round_number: round.get(r.sm_fix_id as number) ?? null,
    name: nameOf.get(r.sm_player_id as number) || r.name, updated_at: new Date().toISOString(),
  }));
  for (let i = 0; i < rows.length; i += 400) must(await ctx.db.from('match_player_stats').upsert(rows.slice(i, i + 400), { onConflict: 'league_id,sm_fix_id,sm_player_id' }), 'notas');
  const teams = reports.map((r) => ({ r, t: reportTeam(r) })).filter((x) => x.t && Number(x.r.fix)).map(({ r, t }) => ({
    league_id: leagueId, sm_fix_id: Number(r.fix), comp: r.comp ?? 'league', match_date: r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null,
    home_club: String(r.home.club), away_club: String(r.away.club), home_score: Number(r.home.score), away_score: Number(r.away.score), data: t, updated_at: new Date().toISOString(),
  }));
  if (teams.length) must(await ctx.db.from('match_reports').upsert(teams, { onConflict: 'league_id,sm_fix_id' }), 'relatórios');
  return { matches: reports.length, players: rows.length };
}

/* ---------- Time e Craque da Rodada ---------- */

export interface PStat {
  sm_player_id: number; sm_club_id: string; opp_club_id: string; name: string; pos_group: PosGroup; rating: number;
  minutes: number; goals: number; assists: number; yellow: number; red: number; mom: boolean; team_goals: number; opp_goals: number; sub_on: boolean;
}

/**
 * Nota Donos: a nota do SM manda (x10), e o resto é o que a resenha lembra:
 * gol vale 6 (zagueiro/goleiro 8), assistência 3, craque da partida 4, não sofrer gol 4 (goleiro e defesa), vitória 1,
 * amarelo -1, vermelho -6. Entrou do banco só conta se tiver jogado 20 minutos ou decidido.
 */
export function notaDonos(p: PStat): number {
  const goal = p.pos_group === 'DEF' || p.pos_group === 'GK' ? 8 : 6;
  let s = Number(p.rating) * 10 + p.goals * goal + p.assists * 3 + (p.mom ? 4 : 0) - p.yellow - p.red * 6;
  if ((p.pos_group === 'GK' || p.pos_group === 'DEF') && p.opp_goals === 0 && p.minutes >= 60) s += 4;
  if (p.team_goals > p.opp_goals) s += 1;
  return Math.round(s * 10) / 10;
}

const FORMATIONS: Record<string, Record<PosGroup, number>> = {
  '4-3-3': { GK: 1, DEF: 4, MID: 3, ATT: 3 },
  '4-4-2': { GK: 1, DEF: 4, MID: 4, ATT: 2 },
  '3-4-3': { GK: 1, DEF: 3, MID: 4, ATT: 3 },
  '3-5-2': { GK: 1, DEF: 3, MID: 5, ATT: 2 },
  '4-5-1': { GK: 1, DEF: 4, MID: 5, ATT: 1 },
};

/** Monta o melhor 11 testando as formações e ficando com a de maior soma. Elegível: 20+ minutos ou gol/assistência. */
export function bestEleven(stats: PStat[]) {
  const ok = stats.filter((p) => p.minutes >= 20 || p.goals || p.assists || p.mom);
  const scored = ok.map((p) => ({ ...p, nota: notaDonos(p) })).sort((a, b) => b.nota - a.nota || b.rating - a.rating);
  let best: { formation: string; players: typeof scored; total: number } | null = null;
  for (const [f, need] of Object.entries(FORMATIONS)) {
    const pick: typeof scored = [];
    for (const g of ['GK', 'DEF', 'MID', 'ATT'] as PosGroup[]) pick.push(...scored.filter((p) => p.pos_group === g).slice(0, need[g]));
    if (pick.length < 11) continue;
    const total = pick.reduce((s, p) => s + p.nota, 0);
    if (!best || total > best.total) best = { formation: f, players: pick, total };
  }
  return { best, scored };
}

export async function roundAwards(ctx: AppContext, leagueId: string, round?: number, division?: string) {
  let r = round;
  if (!r) {
    const { data } = await ctx.db.from('match_player_stats').select('round_number').eq('league_id', leagueId).eq('comp', 'league').not('round_number', 'is', null).order('round_number', { ascending: false }).limit(1);
    r = (data?.[0]?.round_number as number | undefined) ?? undefined;
  }
  if (!r) return null;
  const { data } = await ctx.db.from('match_player_stats').select('*').eq('league_id', leagueId).eq('comp', 'league').eq('round_number', r);
  let stats = ((data ?? []) as Any[]).map((x) => ({ ...x, rating: Number(x.rating), name: prettyName(String(x.name)) })) as PStat[];
  // só os clubes de uma divisão (ligas com Champions e Europa League)
  if (division) {
    const { data: cl } = await ctx.db.from('clubs').select('sm_club_id,division').eq('league_id', leagueId);
    const ids = new Set(((cl ?? []) as Array<{ sm_club_id: number; division: string | null }>).filter((c) => ((c.division ?? '').match(/\d+/)?.[0] ?? '1') === division).map((c) => String(c.sm_club_id)));
    stats = stats.filter((x) => ids.has(String(x.sm_club_id)));
  }
  if (!stats.length) return null;
  const { best, scored } = bestEleven(stats);
  const craque = scored[0]!;
  const bagre = [...scored].filter((p) => p.minutes >= 60).sort((a, b) => a.nota - b.nota)[0] ?? null;
  const team = best?.players ?? [];
  const byClub = new Map<string, number>();
  for (const p of team) byClub.set(p.sm_club_id, (byClub.get(p.sm_club_id) ?? 0) + 1);
  const topClub = [...byClub].sort((a, b) => b[1] - a[1])[0] ?? null;
  // seleção do "fiasco": as 3 piores notas de quem jogou o jogo todo
  const fiasco = [...scored].filter((p) => p.minutes >= 80).sort((a, b) => a.nota - b.nota).slice(0, 3);
  // os 4 candidatos a craque para a votação
  const candidates = scored.slice(0, 4);
  // matches played this round
  const games = new Set(stats.map((s) => `${(s as Any).sm_fix_id}`)).size;
  return { round: r, games, formation: best?.formation ?? null, team, craque, bagre, fiasco, candidates, topClub: topClub ? { smClubId: topClub[0], players: topClub[1] } : null, total: best ? Math.round(best.total) : 0 };
}

export function registerRodada(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/rodada-awards', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const q = z.object({ round: z.coerce.number().int().min(1).max(60).optional(), division: z.enum(['1', '2']).optional() }).parse(req.query);
    const a = await roundAwards(ctx, id, q.round, q.division);
    if (!a) throw new HttpError(404, 'Ainda não há notas de jogadores para essa rodada. Sincronize com o Soccer Manager (os relatórios das partidas vêm junto).');
    const { data: rounds } = await ctx.db.from('match_player_stats').select('round_number').eq('league_id', id).eq('comp', 'league').not('round_number', 'is', null);
    const view = await loadLeagueView(ctx, must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow);
    const clubName = (sid: string) => view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === sid)?.name ?? '';
    const coach = (sid: string) => view.coaches.find((c) => c.smClubId === sid)?.name ?? null;
    const dress = <T extends PStat & { nota: number }>(p: T) => ({ ...p, club: clubName(p.sm_club_id), coach: coach(p.sm_club_id), opp: clubName(p.opp_club_id) });
    return {
      ...a,
      team: a.team.map(dress), craque: dress(a.craque), bagre: a.bagre ? dress(a.bagre) : null, fiasco: a.fiasco.map(dress), candidates: a.candidates.map(dress),
      topClub: a.topClub ? { ...a.topClub, club: clubName(a.topClub.smClubId), coach: coach(a.topClub.smClubId) } : null,
      rounds: [...new Set((rounds ?? []).map((x) => x.round_number as number))].sort((x, y) => y - x),
    };
  });

  /** Post do Time da Rodada: arte do campo + texto com craque, técnico da rodada e (opcional) o bagre. */
  app.post('/leagues/:id/rodada-awards/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ round: z.number().int().min(1).max(60), bagre: z.boolean().default(true), art: z.boolean().default(true), division: z.enum(['1', '2']).optional() }).parse(req.body);
    const a = await roundAwards(ctx, id, b.round, b.division);
    if (!a || !a.team.length) throw new HttpError(404, 'Sem notas suficientes para montar o time dessa rodada.');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { season: number };
    const view = await loadLeagueView(ctx, league);
    const clubName = (sid: string) => view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === sid)?.name ?? '';
    const coach = (sid: string) => view.coaches.find((c) => c.smClubId === sid)?.name ?? null;
    const tag = (sid: string) => (coach(sid) ? ` · @${coach(sid)}` : '');
    // uma linha por jogador: nome em negrito, clube, técnico marcado, nota e os ícones do jogo
    const icons = (p: PStat) => `${'⚽'.repeat(Math.min(p.goals, 4))}${'🅰️'.repeat(Math.min(p.assists, 3))}${p.mom ? '⭐' : ''}`;
    const line = (p: PStat & { nota: number }) => `• *${p.name}* · ${clubName(p.sm_club_id)}${tag(p.sm_club_id)}\n   nota ${p.rating}${icons(p) ? `  ${icons(p)}` : ''}`;
    const G: Record<PosGroup, string> = { GK: '🧤', DEF: '🛡️', MID: '🎩', ATT: '🎯' };
    const c = a.craque;
    const facts = [
      `Craque: ${c.name} (${clubName(c.sm_club_id)}, técnico @${coach(c.sm_club_id) ?? '?'}), nota ${c.rating}, ${c.goals} gols, ${c.assists} assistências, ${c.mom ? 'craque da partida, ' : ''}placar ${c.team_goals}x${c.opp_goals} contra ${clubName(c.opp_club_id)}.`,
      a.topClub ? `Clube com mais jogadores no time: ${clubName(a.topClub.smClubId)} (${a.topClub.players}), técnico @${coach(a.topClub.smClubId) ?? '?'}.` : '',
      a.bagre ? `Pior nota de quem jogou 60+ min: ${a.bagre.name} (${clubName(a.bagre.sm_club_id)}, técnico @${coach(a.bagre.sm_club_id) ?? '?'}), nota ${a.bagre.rating}, placar ${a.bagre.team_goals}x${a.bagre.opp_goals}.` : '',
    ].filter(Boolean).join('\n');
    let quips = { craque: '', tecnico: '', bagre: '' };
    if (gptTextReady().ok) {
      try {
        const r = await gptJson<{ craque: string; tecnico: string; bagre: string }>(ctx, id, {
          purpose: 'time-rodada',
          maxTokens: 400,
          instructions: 'Você escreve legendas curtíssimas (até 110 caracteres cada) e debochadas para o Time da Rodada de uma liga de Soccer Manager no WhatsApp. Use os números do pacote, cite os técnicos com @Nome exatamente como no pacote, sem clichês ("monstro", "voando", "sem palavras", "mito"), sem ofensa pessoal, no máximo 1 emoji cada. "bagre" é zoeira com quem foi pior: brinca com o jogo, não com a pessoa. Responda {"craque": "...", "tecnico": "...", "bagre": "..."}.',
          input: facts,
        });
        quips = { craque: r.data.craque?.trim() ?? '', tecnico: r.data.tecnico?.trim() ?? '', bagre: r.data.bagre?.trim() ?? '' };
      } catch {
        /* sem legenda */
      }
    }
    const GN: Record<PosGroup, string> = { GK: 'GOLEIRO', DEF: 'DEFESA', MID: 'MEIO-CAMPO', ATT: 'ATAQUE' };
    const blocks: string[] = [
      `⭐ *TIME DA RODADA ${a.round}*\n_Formação ${a.formation}_`,
      ...(['GK', 'DEF', 'MID', 'ATT'] as PosGroup[]).map((g) => `${G[g]} *${GN[g]}*\n${a.team.filter((p) => p.pos_group === g).map(line).join('\n')}`),
      `🏆 *CRAQUE DA RODADA*\n*${c.name}* · ${clubName(c.sm_club_id)}${tag(c.sm_club_id)}\nnota ${c.rating}${icons(c) ? `  ${icons(c)}` : ''} · ${c.team_goals}×${c.opp_goals} contra ${clubName(c.opp_club_id)}${quips.craque ? `\n${quips.craque}` : ''}`,
    ];
    if (a.topClub && a.topClub.players >= 2) blocks.push(`🧠 *TÉCNICO DA RODADA*\n${coach(a.topClub.smClubId) ? `@${coach(a.topClub.smClubId)}` : clubName(a.topClub.smClubId)} · emplacou ${a.topClub.players} jogadores no time${quips.tecnico ? `\n${quips.tecnico}` : ''}`);
    if (b.bagre && a.bagre) blocks.push(`🐟 *BAGRE DA RODADA*\n*${a.bagre.name}* · ${clubName(a.bagre.sm_club_id)}${tag(a.bagre.sm_club_id)}\nnota ${a.bagre.rating} · ${a.bagre.team_goals}×${a.bagre.opp_goals} contra ${clubName(a.bagre.opp_club_id)}${quips.bagre ? `\n${quips.bagre}` : ''}`);
    blocks.push('_⚽ gol · 🅰️ assistência · ⭐ craque da partida_\n_Nota do Soccer Manager; gol, assistência, craque da partida e jogo sem sofrer gol dão bônus na escalação._');
    // linha em branco entre os blocos para ler fácil no WhatsApp
    const body = blocks.join('\n\n');
    const tr = {
      round: a.round, formation: a.formation ?? '', craque: `${c.name} · ${clubName(c.sm_club_id)}`,
      coachLine: a.topClub && a.topClub.players >= 2 && coach(a.topClub.smClubId) ? `Técnico da rodada: @${coach(a.topClub.smClubId)} (${a.topClub.players} no time)` : null,
      players: a.team.map((p) => ({ name: p.name, smClubId: p.sm_club_id, club: clubName(p.sm_club_id), nota: p.nota, rating: p.rating, goals: p.goals, assists: p.assists, mom: p.mom, minutes: p.minutes, pos: posLabel((p as PStat & { pos_code?: number }).pos_code ?? 0, p.pos_group), group: p.pos_group, craque: p.sm_player_id === c.sm_player_id })),
    };
    const saved = await saveContent(ctx, league, {
      program: 'time_rodada', scope: {}, tone: 'provocativo', title: `Time da Rodada ${a.round}${b.division ? ` · ${(league as { branding?: { divisions?: Record<string, { title?: string }> } }).branding?.divisions?.[b.division]?.title ?? `Divisão ${b.division}`}` : ''}`, body,
      data: { plain: true, timeRodada: { ...tr, division: b.division ?? null }, ...(b.division ? { division: b.division } : {}), topic: { key: `time_rodada:${a.round}:${b.division ?? 'all'}`, title: `Time da Rodada ${a.round}`, kind: 'time_rodada' } },
      missing: [], actorId: u.id, externalKey: `time_rodada:${id}:${a.round}:${Date.now()}`,
    });
    let art: string | null = null;
    if (b.art) art = (await createArtwork(ctx, league, saved.id, view).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });
}
