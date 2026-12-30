import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { cupStage, type CupMatch } from './cups.js';
import { loadLeagueView } from './leagueView.js';
import { posLabel, prettyName, roundAwards, type PosGroup } from './rodada.js';
import type { LeagueRow } from './sync.js';

type N2 = [number | null, number | null];
export interface TeamData {
  poss: N2; shots: N2; onTarget: N2; corners: N2; yellow: N2; red: N2; pens: N2 | null;
  formation: [string | null, string | null]; attack: [string | null, string | null]; tempo: [string | null, string | null]; pressing: [string | null, string | null];
  goals: Array<{ side: 'h' | 'a'; name: string; mins: string }>; stadium: string | null; crowd: string | null; ref: string | null; round: string | null;
}
type PS = { sm_club_id: string; name: string; rating: number; minutes: number; goals: number; assists: number; mom: boolean; yellow: number; red: number };
interface Ctx { homeId: string; awayId: string; home: string; away: string; hs: number; as: number }

export function scoutStats(t: TeamData) {
  const out: Array<{ label: string; h: number; a: number; unit?: string }> = [];
  const add = (label: string, v: N2, unit?: string) => {
    if (v?.[0] === null || v?.[1] === null || v === undefined) return;
    out.push({ label, h: v[0]!, a: v[1]!, ...(unit ? { unit } : {}) });
  };
  add('Posse de bola', t.poss, '%');
  add('Finalizações', t.shots);
  add('Chutes no alvo', t.onTarget);
  add('Escanteios', t.corners);
  if (t.yellow?.[0] !== null && t.red?.[0] !== null) out.push({ label: 'Cartões', h: (t.yellow[0] ?? 0) + (t.red[0] ?? 0), a: (t.yellow[1] ?? 0) + (t.red[1] ?? 0) });
  return out;
}

/** Leitura do jogo a partir dos números (sem IA, sem inventar). */
export function scoutVerdict(c: Ctx, t: TeamData): string | null {
  const [ph, pa] = t.poss ?? [null, null];
  const [oh, oa] = t.onTarget ?? [null, null];
  const pens = t.pens && t.pens[0] !== null && t.pens[1] !== null && t.pens[0] !== t.pens[1] ? t.pens : null;
  const w = c.hs > c.as ? 'h' : c.as > c.hs ? 'a' : pens ? (pens[0]! > pens[1]! ? 'h' : 'a') : null;
  const name = (s: 'h' | 'a') => (s === 'h' ? c.home : c.away);
  const other = (s: 'h' | 'a') => (s === 'h' ? 'a' : 'h');
  const val = (v: N2, s: 'h' | 'a') => (s === 'h' ? v[0] : v[1]);
  if (pens && w) return `${c.hs}×${c.as} no tempo normal e ${name(w)} levou nos pênaltis (${pens[0]}–${pens[1]}): coração forte ou sorte grande?`;
  if (w && ph !== null && pa !== null) {
    const pw = val(t.poss, w)!, pl = val(t.poss, other(w))!;
    if (pw < pl) return `${name(w)} teve só ${pw}% da bola e venceu assim mesmo: ${name(other(w))} ficou com a posse e sem o resultado.`;
  }
  if (w && oh !== null && oa !== null) {
    const ow = val(t.onTarget, w)!, ol = val(t.onTarget, other(w))!;
    if (ow < ol) return `${name(other(w))} acertou mais o gol (${ol} a ${ow}) e voltou de mãos vazias. Faltou pontaria ou sobrou goleiro?`;
    if (ow - ol >= 3) return `${name(w)} não deixou dúvida: ${ow} chutes no alvo contra ${ol}.`;
    return `${name(w)} venceu um jogo apertado: ${ow} chutes no alvo contra ${ol}.`;
  }
  if (!w && ph !== null && pa !== null && ph !== pa) {
    const more = ph > pa ? 'h' : 'a';
    return `${name(more)} teve ${val(t.poss, more)}% da bola e não passou do ${c.hs}×${c.as}.`;
  }
  return null;
}

/** Destaques: craque do jogo, melhor do outro lado e o bagre (pior nota com 45+ minutos). */
export function scoutHighlights(c: Ctx, ps: PS[]) {
  const ok = ps.filter((p) => p.rating > 0 && p.rating <= 10).map((p) => ({ ...p, name: prettyName(p.name) }));
  const club = (id: string) => (String(id) === c.homeId ? c.home : c.away);
  const line = (p: PS) => [p.goals ? `${p.goals} gol${p.goals > 1 ? 's' : ''}` : '', p.assists ? `${p.assists} assist.` : '', `${p.minutes} min`].filter(Boolean).join(' · ');
  const out: Array<{ tag: string; name: string; club: string; clubId: string; nota: number | null; line: string; tone: 'gold' | 'green' | 'red' }> = [];
  const mom = ok.find((p) => p.mom) ?? [...ok].sort((a, b) => b.rating - a.rating || b.goals - a.goals)[0];
  if (mom) out.push({ tag: 'Craque do jogo', name: mom.name, club: club(mom.sm_club_id), clubId: String(mom.sm_club_id), nota: Number(mom.rating), line: line(mom), tone: 'gold' });
  const otherId = mom && String(mom.sm_club_id) === c.homeId ? c.awayId : c.homeId;
  const best = ok.filter((p) => String(p.sm_club_id) === otherId && p !== mom).sort((a, b) => b.rating - a.rating || b.goals - a.goals)[0];
  if (best) out.push({ tag: `Melhor do ${club(otherId)}`, name: best.name, club: club(otherId), clubId: otherId, nota: Number(best.rating), line: line(best), tone: 'green' });
  const worst = ok.filter((p) => p.minutes >= 45 && p !== mom && p !== best).sort((a, b) => a.rating - b.rating || b.red - a.red)[0];
  if (worst) out.push({ tag: 'Bagre do jogo', name: worst.name, club: club(worst.sm_club_id), clubId: String(worst.sm_club_id), nota: Number(worst.rating), line: worst.red ? `expulso · ${worst.minutes} min` : line(worst), tone: 'red' });
  return out;
}

const COMP: Record<string, string> = { league: 'Liga', leaguecup: 'Os Donos da Bola Cup', smfacup: 'SMFA Champions Cup', supercup: 'SMFA Super Cup', smfashield: 'SMFA Shield' };

export function scoutBody(c: Ctx & { label: string; coachH: string | null; coachA: string | null }, t: TeamData, hl: ReturnType<typeof scoutHighlights>, verdict: string | null) {
  const pair = (v: N2) => `${v[0]} × ${v[1]}`;
  const L: string[] = [`📊 *SCOUT DA PARTIDA · ${c.label.toUpperCase()}*`, `*${c.home} ${c.hs}×${c.as} ${c.away}*${t.pens && t.pens[0] !== null ? ` · pênaltis ${t.pens[0]}–${t.pens[1]}` : ''}`];
  if (c.coachH || c.coachA) L.push(`${c.coachH ? `@${c.coachH}` : c.home} × ${c.coachA ? `@${c.coachA}` : c.away}`);
  L.push('');
  const gh = t.goals.filter((g) => g.side === 'h').map((g) => `${g.name} ${g.mins}`.trim());
  const ga = t.goals.filter((g) => g.side === 'a').map((g) => `${g.name} ${g.mins}`.trim());
  if (gh.length || ga.length) L.push(`⚽ ${gh.join(', ') || '—'} × ${ga.join(', ') || '—'}`);
  if (t.poss?.[0] !== null) L.push(`📈 Posse: ${t.poss[0]}% × ${t.poss[1]}%`);
  if (t.shots?.[0] !== null) L.push(`🎯 Finalizações: ${t.shots[0]} (${t.onTarget[0]} no alvo) × ${t.shots[1]} (${t.onTarget[1]} no alvo)`);
  if (t.corners?.[0] !== null) L.push(`🚩 Escanteios: ${pair(t.corners)}`);
  if (t.yellow?.[0] !== null) L.push(`🟨 Amarelos: ${pair(t.yellow)}${(t.red?.[0] ?? 0) + (t.red?.[1] ?? 0) ? ` · 🟥 Vermelhos: ${pair(t.red)}` : ''}`);
  if (t.formation?.[0] || t.formation?.[1]) L.push(`🧠 Tática: ${[t.formation[0], t.attack[0]?.toLowerCase()].filter(Boolean).join(' ')} × ${[t.formation[1], t.attack[1]?.toLowerCase()].filter(Boolean).join(' ')}`);
  L.push('');
  const icon = { gold: '⭐', green: '🔥', red: '🧱' } as const;
  for (const h of hl) L.push(`${icon[h.tone]} ${h.tag}: *${h.name}* (${h.club}) · nota ${h.nota}`);
  if (verdict) L.push('', `📌 ${verdict}`);
  return L.join('\n');
}

type DP = { sm_player_id: string; sm_club_id: string; name: string; pos_code: number; pos_group: PosGroup; rating: number; minutes: number; goals: number; assists: number; mom: boolean; yellow: number; red: number };

/** Frase de resenha do destaque, só com números do jogo. */
export function destaqueLine(p: { name: string; rating: number; goals: number; assists: number; minutes: number; mom: boolean }, coach: string | null, rival: string | null, won: boolean | null) {
  const first = p.name.split(' ').slice(-1)[0] ?? p.name;
  const c = coach ? `@${coach}` : 'o técnico';
  const r = rival ? `@${rival}` : 'o rival';
  const opts: string[] = [];
  if (p.goals >= 2) opts.push(`${p.goals} gols e nota ${p.rating}: ${r} vai sonhar com o ${first} hoje.`, `${first} fez ${p.goals} e ${c} posa de gênio. Quem escalou foi o técnico ou o craque se escalou sozinho?`);
  if (p.goals === 1) opts.push(`Gol, nota ${p.rating} e a placa na mão de ${r}.`, `${first} resolveu e ${c} já vai dizer que foi treino.`);
  if (p.assists > 0 && !p.goals) opts.push(`${p.assists} assistência${p.assists > 1 ? 's' : ''} e nota ${p.rating}: o garçom do jogo serviu e ${r} pagou a conta.`);
  if (!p.goals && !p.assists) opts.push(`Sem gol e sem assistência, mas nota ${p.rating}: tem jogador que decide sem aparecer no placar.`);
  if (won === false) opts.push(`Nota ${p.rating} no time que não venceu: ${first} jogou sozinho e ${c} vai ter que explicar o resto.`);
  if (p.mom) opts.push(`Craque do jogo com nota ${p.rating}. ${r}, aceita que dói menos.`);
  return opts[Math.floor(Math.random() * opts.length)] ?? null;
}

export function registerScout(app: FastifyInstance, ctx: AppContext) {
  /** Jogadores da partida (para escolher o destaque), da maior nota para a menor. */
  app.get('/leagues/:id/match/:fix/players', async (req) => {
    const { id, fix } = req.params as { id: string; fix: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    const { data } = await ctx.db.from('match_player_stats').select('sm_player_id,sm_club_id,name,pos_code,pos_group,rating,minutes,goals,assists,mom').eq('league_id', id).eq('sm_fix_id', Number(fix));
    const list = ((data ?? []) as DP[]).filter((p) => p.rating > 0 && p.rating <= 10).map((p) => ({ id: String(p.sm_player_id), club: String(p.sm_club_id), name: prettyName(p.name), pos: posLabel(p.pos_code, p.pos_group), rating: Number(p.rating), goals: p.goals, assists: p.assists, minutes: p.minutes, mom: p.mom }));
    // maior nota oficial do relatório do SM primeiro; empate: craque do jogo, depois gols
    list.sort((a, b) => b.rating - a.rating || Number(b.mom) - Number(a.mom) || b.goals - a.goals || b.assists - a.assists);
    return { players: list };
  });

  /** Arte do destaque da partida: carta grande do jogador, números do jogo, placar e frase de resenha. */
  app.post('/leagues/:id/destaque/:fix', async (req) => {
    const { id, fix } = req.params as { id: string; fix: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ player: z.string().max(20).optional(), audience: z.enum(['tecnicos', 'nenhum']).default('tecnicos') }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const { data: ps } = await ctx.db.from('match_player_stats').select('sm_player_id,sm_club_id,name,pos_code,pos_group,rating,minutes,goals,assists,mom,yellow,red,round_number,comp').eq('league_id', id).eq('sm_fix_id', Number(fix));
    const all = ((ps ?? []) as Array<DP & { round_number: number | null; comp: string }>).filter((p) => p.rating > 0 && p.rating <= 10);
    if (!all.length) throw new HttpError(400, 'Ainda não tenho as notas dessa partida. Sincronize o SM depois do jogo.');
    const pick = b.player ? all.find((p) => String(p.sm_player_id) === b.player) : [...all].sort((x, y) => y.rating - x.rating || Number(y.mom) - Number(x.mom) || y.goals - x.goals || y.assists - x.assists)[0];
    if (!pick) throw new HttpError(404, 'Jogador não encontrado nessa partida.');
    const { data: cup } = await ctx.db.from('cup_matches').select('*').eq('league_id', id).eq('sm_fix_id', Number(fix)).maybeSingle();
    const cm = cup as CupMatch | null;
    const { data: rep } = await ctx.db.from('match_reports').select('home_club,away_club,home_score,away_score,data,comp').eq('league_id', id).eq('sm_fix_id', Number(fix)).maybeSingle();
    const homeId = cm?.home_id ?? (rep ? String(rep.home_club) : null);
    const awayId = cm?.away_id ?? (rep ? String(rep.away_club) : null);
    if (!homeId || !awayId) throw new HttpError(400, 'Não achei o placar dessa partida. Sincronize o SM.');
    const { data: clubs } = await ctx.db.from('clubs').select('sm_club_id,name').eq('league_id', id).in('sm_club_id', [homeId, awayId]);
    const nm = (cid: string) => (cm ? (cm.home_id === cid ? cm.home_name : cm.away_name) : (clubs ?? []).find((x) => String(x.sm_club_id) === cid)?.name ?? 'Clube');
    const hs = cm?.home_score ?? (rep ? Number(rep.home_score) : 0), as = cm?.away_score ?? (rep ? Number(rep.away_score) : 0);
    const pens = cm && cm.home_pen !== null && cm.away_pen !== null ? `${cm.home_pen}–${cm.away_pen}` : (rep?.data as TeamData | undefined)?.pens?.[0] != null ? `${(rep!.data as TeamData).pens![0]}–${(rep!.data as TeamData).pens![1]}` : null;
    const club = String(pick.sm_club_id), rivalId = club === homeId ? awayId : homeId;
    const coaches = await coachIndex(ctx, id);
    const coach = b.audience === 'tecnicos' ? coaches.get(club)?.name ?? null : null;
    const rival = b.audience === 'tecnicos' ? coaches.get(rivalId)?.name ?? null : null;
    const mine = club === homeId ? hs : as, theirs = club === homeId ? as : hs;
    const won = mine > theirs ? true : mine < theirs ? false : pens ? (club === homeId ? Number(pens.split('–')[0]) > Number(pens.split('–')[1]) : Number(pens.split('–')[1]) > Number(pens.split('–')[0])) : null;
    const name = prettyName(pick.name);
    const pos = posLabel(pick.pos_code, pick.pos_group);
    const label = cm ? `${cupStage(cm.round_name)} · ${cm.comp_name}` : `${COMP[String(all[0]!.comp)] ?? 'Liga'}${all[0]!.round_number ? ` · Rodada ${all[0]!.round_number}` : ''}`;
    const line = destaqueLine({ name, rating: Number(pick.rating), goals: pick.goals, assists: pick.assists, minutes: pick.minutes, mom: pick.mom }, coach, rival, won);
    const stat = [pick.goals ? `${pick.goals} gol${pick.goals > 1 ? 's' : ''}` : '', pick.assists ? `${pick.assists} assistência${pick.assists > 1 ? 's' : ''}` : '', `${pick.minutes} min`].filter(Boolean).join(' · ');
    const body = [
      `⭐ *DESTAQUE DA PARTIDA · ${label.toUpperCase()}*`,
      `*${name}* (${pos}) · ${nm(club)}${coach ? ` · @${coach}` : ''}`,
      `Nota oficial *${pick.rating}* · ${stat}${pick.mom ? ' · craque do jogo' : ''}`,
      `${nm(homeId)} ${hs}×${as} ${nm(awayId)}${pens ? ` (pênaltis ${pens})` : ''}`,
      ...(line ? ['', line] : []),
    ].join('\n');
    const saved = await saveContent(ctx, league, {
      program: 'destaque_partida',
      scope: {},
      tone: 'provocativo',
      title: `Destaque: ${name} · ${nm(homeId)} ${hs}×${as} ${nm(awayId)}`.slice(0, 160),
      body,
      data: {
        plain: true,
        destaque: { kicker: `Destaque da partida · ${label}`, footer: `${label} · Temporada ${league.season}`, line, player: { name, pos, rating: Number(pick.rating), goals: pick.goals, assists: pick.assists, minutes: pick.minutes, mom: pick.mom, club: nm(club), clubId: club, coach }, match: { home: nm(homeId), away: nm(awayId), homeId, awayId, score: `${hs}×${as}`, pens } },
        topic: { key: `destaque:${fix}:${pick.sm_player_id}`, title: `Destaque · ${name}`, kind: 'destaque', coachIds: [coaches.get(club)?.id, coaches.get(rivalId)?.id].filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });

  /** Arte do Craque da Rodada: o melhor do Time da Rodada (maior Nota Donos), carta grande com nota oficial e Nota Donos. */
  app.post('/leagues/:id/rodada-awards/craque-card', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ round: z.number().int().min(1).max(60).optional(), player: z.number().int().optional(), audience: z.enum(['tecnicos', 'nenhum']).default('tecnicos'), division: z.enum(['1', '2']).optional() }).parse(req.body ?? {});
    const a = await roundAwards(ctx, id, b.round, b.division);
    if (!a || !a.team.length) throw new HttpError(404, 'Sem notas suficientes para montar o Time dessa rodada. Sincronize o SM.');
    const pick = (b.player ? a.team.find((p) => p.sm_player_id === b.player) : null) ?? a.craque;
    const fix = Number((pick as unknown as { sm_fix_id: number }).sm_fix_id);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const { data: rep } = await ctx.db.from('match_reports').select('home_club,away_club,home_score,away_score').eq('league_id', id).eq('sm_fix_id', fix).maybeSingle();
    const club = String(pick.sm_club_id), rivalId = String(pick.opp_club_id);
    const homeId = rep ? String(rep.home_club) : club, awayId = rep ? String(rep.away_club) : rivalId;
    const hs = rep ? Number(rep.home_score) : pick.team_goals, as = rep ? Number(rep.away_score) : pick.opp_goals;
    const { data: clubs } = await ctx.db.from('clubs').select('sm_club_id,name').eq('league_id', id).in('sm_club_id', [homeId, awayId]);
    const nm = (cid: string) => (clubs ?? []).find((x) => String(x.sm_club_id) === cid)?.name ?? 'Clube';
    const coaches = await coachIndex(ctx, id);
    const coach = b.audience === 'tecnicos' ? coaches.get(club)?.name ?? null : null;
    const rival = b.audience === 'tecnicos' ? coaches.get(rivalId)?.name ?? null : null;
    const won = pick.team_goals > pick.opp_goals ? true : pick.team_goals < pick.opp_goals ? false : null;
    const name = prettyName(pick.name);
    const pos = posLabel((pick as unknown as { pos_code?: number }).pos_code ?? 0, pick.pos_group as PosGroup);
    const line = destaqueLine({ name, rating: Number(pick.rating), goals: pick.goals, assists: pick.assists, minutes: pick.minutes, mom: pick.mom }, coach, rival, won);
    const second = a.team.filter((p) => p.sm_player_id !== pick.sm_player_id).sort((x, y) => y.nota - x.nota)[0];
    const stat = [pick.goals ? `${pick.goals} gol${pick.goals > 1 ? 's' : ''}` : '', pick.assists ? `${pick.assists} assistência${pick.assists > 1 ? 's' : ''}` : '', `${pick.minutes} min`].filter(Boolean).join(' · ');
    const body = [
      `🏆 *CRAQUE DA RODADA ${a.round}*`,
      `*${name}* (${pos}) · ${nm(club)}${coach ? ` · @${coach}` : ''}`,
      `Nota oficial *${pick.rating}* · Nota Donos *${pick.nota}* · ${stat}${pick.mom ? ' · craque do jogo' : ''}`,
      `${nm(homeId)} ${hs}×${as} ${nm(awayId)}`,
      second ? `_Melhor do Time da Rodada (${a.formation}). Segundo lugar: ${prettyName(second.name)}, Nota Donos ${second.nota}._` : `_Melhor do Time da Rodada (${a.formation})._`,
      ...(line ? ['', line] : []),
    ].join('\n');
    const saved = await saveContent(ctx, league, {
      program: 'craque_rodada_card', scope: {}, tone: 'provocativo', title: `Craque da Rodada ${a.round}: ${name}`.slice(0, 160), body,
      data: {
        plain: true,
        ...(b.division ? { division: b.division } : {}),
        destaque: { kicker: `Craque da Rodada ${a.round}`, footer: `Time da Rodada ${a.round} · ${a.formation} · Temporada ${league.season}`, line, gold: true, player: { name, pos, rating: Number(pick.rating), goals: pick.goals, assists: pick.assists, minutes: pick.minutes, mom: pick.mom, club: nm(club), clubId: club, coach, donos: pick.nota }, match: { home: nm(homeId), away: nm(awayId), homeId, awayId, score: `${hs}×${as}`, pens: null } },
        topic: { key: `craque_card:${a.round}:${pick.sm_player_id}`, title: `Craque da Rodada · ${name}`, kind: 'craque', coachIds: [coaches.get(club)?.id].filter(Boolean) },
      },
      missing: [], actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });

  /** Scout visual de uma partida já disputada (copa ou liga): arte com os números do relatório do SM e texto editável. */
  app.post('/leagues/:id/scout/:fix', async (req) => {
    const { id, fix } = req.params as { id: string; fix: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ art: z.boolean().default(true), audience: z.enum(['tecnicos', 'nenhum']).default('tecnicos') }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const { data: rep } = await ctx.db.from('match_reports').select('*').eq('league_id', id).eq('sm_fix_id', Number(fix)).maybeSingle();
    if (!rep) throw new HttpError(400, 'Ainda não tenho o relatório dessa partida. Sincronize o SM depois do jogo (o favorito agora traz os números).');
    const t = rep.data as TeamData;
    const { data: cup } = await ctx.db.from('cup_matches').select('*').eq('league_id', id).eq('sm_fix_id', Number(fix)).maybeSingle();
    const cm = cup as CupMatch | null;
    const { data: clubs } = await ctx.db.from('clubs').select('sm_club_id,name').eq('league_id', id).in('sm_club_id', [rep.home_club, rep.away_club]);
    const nm = (cid: string) => (cm ? (cm.home_id === cid ? cm.home_name : cm.away_name) : (clubs ?? []).find((x) => String(x.sm_club_id) === cid)?.name ?? 'Clube');
    const c: Ctx = { homeId: String(rep.home_club), awayId: String(rep.away_club), home: nm(String(rep.home_club)), away: nm(String(rep.away_club)), hs: Number(rep.home_score), as: Number(rep.away_score) };
    const { data: ps } = await ctx.db.from('match_player_stats').select('sm_club_id,name,rating,minutes,goals,assists,mom,yellow,red,round_number').eq('league_id', id).eq('sm_fix_id', Number(fix));
    const coaches = await coachIndex(ctx, id);
    const coachH = b.audience === 'tecnicos' ? coaches.get(c.homeId)?.name ?? null : null;
    const coachA = b.audience === 'tecnicos' ? coaches.get(c.awayId)?.name ?? null : null;
    const round = (ps ?? [])[0]?.round_number as number | undefined;
    const label = cm ? `${cupStage(cm.round_name)} · ${cm.comp_name}` : `${COMP[String(rep.comp)] ?? 'Liga'}${round ? ` · Rodada ${round}` : ''}`;
    const hl = scoutHighlights(c, (ps ?? []) as PS[]);
    const verdict = scoutVerdict(c, t);
    const body = scoutBody({ ...c, label, coachH, coachA }, t, hl, verdict);
    const tactic = (i: 0 | 1) => [t.formation?.[i], t.attack?.[i]?.toLowerCase(), t.pressing?.[i] ? `pressão ${t.pressing[i]!.toLowerCase()}` : null].filter(Boolean).join(' · ') || null;
    const saved = await saveContent(ctx, league, {
      program: 'scout_partida',
      scope: {},
      tone: 'provocativo',
      title: `Scout: ${c.home} ${c.hs}×${c.as} ${c.away}`.slice(0, 160),
      body,
      data: {
        plain: true,
        scout: {
          kicker: `Scout da partida · ${label}`,
          footer: `${label} · Temporada ${league.season}`,
          venue: [t.stadium, t.crowd ? `${t.crowd} torcedores` : null, t.ref ? `árbitro ${t.ref}` : null].filter(Boolean).join(' · ') || null,
          verdict,
          home: { id: c.homeId, name: c.home, coach: coachH, score: c.hs, pen: t.pens?.[0] ?? null, goals: t.goals.filter((g) => g.side === 'h').map(({ name, mins }) => ({ name, mins })), tactic: tactic(0) },
          away: { id: c.awayId, name: c.away, coach: coachA, score: c.as, pen: t.pens?.[1] ?? null, goals: t.goals.filter((g) => g.side === 'a').map(({ name, mins }) => ({ name, mins })), tactic: tactic(1) },
          stats: scoutStats(t),
          highlights: hl,
        },
        topic: { key: `scout:${fix}`, title: `Scout · ${c.home} × ${c.away}`, kind: 'scout', coachIds: [coaches.get(c.homeId)?.id, coaches.get(c.awayId)?.id].filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    let art: string | null = null;
    if (b.art) art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });

  /** Quais partidas já têm scout disponível (relatório com números). */
  app.get('/leagues/:id/scout', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    const { data } = await ctx.db.from('match_reports').select('sm_fix_id').eq('league_id', id);
    return { fixes: (data ?? []).map((x) => Number(x.sm_fix_id)) };
  });
}
