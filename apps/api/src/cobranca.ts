import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { appPicks, contactIndex } from './bolao.js';
import { coachIndex } from './central.js';
import { saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Cobrança do Bolão: depois do jogo, cruza quem votou (enquete) ou cravou placar (link) com o resultado
 * e devolve no grupo, marcando quem errou, quem apostou contra o próprio time e quem acertou sozinho.
 * Só usa votos reais; nada é inventado.
 */

export type Pick = 'H' | 'D' | 'A';
export interface CMatch { matchId: string; home: string; away: string; homeId: string; awayId: string; hg: number; ag: number }
export interface CPick { coachId: string; name: string; matchId: string; pick: Pick; score?: { h: number; a: number } }
export interface CCoach { id: string; name: string; clubId: string | null }

const resOf = (h: number, a: number): Pick => (h > a ? 'H' : h === a ? 'D' : 'A');
const hash = (s: string) => parseInt(createHash('sha1').update(s).digest('hex').slice(0, 8), 16);
const pickOne = <T>(arr: T[], seed: string): T => arr[hash(seed) % arr.length]!;
const tag = (n: string) => `@${n}`;
const list = (ns: string[]) => (ns.length <= 1 ? ns.join('') : `${ns.slice(0, -1).join(', ')} e ${ns[ns.length - 1]}`);

/** Frases por situação. Sempre com o número/nome real; variam por jogo para não repetir. */
const T = {
  traitorRight: [(c: string, club: string) => `🐍 ${c} votou contra o próprio ${club} e acertou. Conhece bem o elenco que tem.`, (c: string, club: string) => `🐍 ${c} apostou contra o ${club} e o ${club} perdeu mesmo. Pelo menos no bolão ele pontuou.`],
  traitorWrong: [(c: string, club: string) => `🐍 ${c} votou contra o próprio ${club}… e o ${club} não perdeu. O elenco viu a enquete?`, (c: string, club: string) => `🐍 ${c} não confiou no ${club}. O ${club} confiou mais nele do que ele no time.`],
  faithWrong: [(c: string, club: string, sc: string) => `🙈 ${c} cravou o ${club} e saiu com ${sc}. Fé não entra em campo.`, (c: string, club: string, sc: string) => `🙈 ${c} votou no próprio ${club}. Placar final: ${sc}. Fica pra próxima.`],
  exact: [(cs: string, sc: string) => `🎯 ${cs} cravou o ${sc} no link. Vidente ou combinado?`, (cs: string, sc: string) => `🎯 ${cs} acertou o placar exato, ${sc}. Três pontos no bolso.`],
  lone: [(c: string) => `🔮 Só ${c} acertou esse. O resto do grupo foi no seco.`, (c: string) => `🔮 Uma pessoa acertou: ${c}. Quem errou pode pedir dica pra ele.`],
  zebra: [(pct: number, ns: string) => `🦓 ${pct}% erraram, entre eles ${ns}.`, (pct: number, ns: string) => `🦓 Zebra: ${pct}% do bolão foi no lado errado. ${ns}, cadê a análise?`],
  ghost: [(a: string, b: string) => `🤐 Nem ${a} nem ${b} palpitaram no próprio jogo. Com medo do resultado?`],
  ghostOne: [(a: string) => `🤐 ${a} não palpitou no próprio jogo. Sabia o que vinha?`],
};

export interface CLine { text: string; score: number; names: string[]; kind: string }

/** Candidatos de provocação de um jogo, com peso (quanto mais pessoal, mais vale). */
export function cobrancaCandidates(m: CMatch, picks: CPick[], coaches: CCoach[], used: Set<string> = new Set(), reserved: Set<string> = new Set()): CLine[] {
  const res = resOf(m.hg, m.ag);
  const ps = picks.filter((p) => p.matchId === m.matchId);
  const sc = `${m.hg}×${m.ag}`;
  const coachOf = (clubId: string) => coaches.find((c) => c.clubId === clubId);
  const out: CLine[] = [];
  const seed = m.matchId;
  for (const [clubId, club, side] of [[m.homeId, m.home, 'H'], [m.awayId, m.away, 'A']] as const) {
    const c = coachOf(clubId);
    const p = c && ps.find((x) => x.coachId === c.id);
    if (!c || !p) continue;
    const against: Pick = side === 'H' ? 'A' : 'H';
    if (p.pick === against) out.push({ kind: 'traitor', score: 10, names: [c.name], text: pickOne(p.pick === res ? T.traitorRight : T.traitorWrong, seed + side)(tag(c.name), club) });
    else if (p.pick === side && res !== side) out.push({ kind: 'faith', score: 7, names: [c.name], text: pickOne(T.faithWrong, seed + side)(tag(c.name), club, sc) });
  }
  const exact = ps.filter((p) => p.score && p.score.h === m.hg && p.score.a === m.ag);
  if (exact.length) out.push({ kind: 'exact', score: 8, names: exact.map((p) => p.name), text: pickOne(T.exact, seed + 'x')(list(exact.map((p) => tag(p.name))), sc) });
  const right = ps.filter((p) => p.pick === res), wrong = ps.filter((p) => p.pick !== res);
  if (right.length === 1 && ps.length >= 3 && !exact.length) out.push({ kind: 'lone', score: 6, names: [right[0]!.name], text: pickOne(T.lone, seed + 'l')(tag(right[0]!.name)) });
  if (ps.length >= 3 && wrong.length / ps.length >= 0.6) {
    const pct = Math.round((100 * wrong.length) / ps.length);
    const fresh = wrong.map((p) => p.name).filter((n) => !used.has(n) && !reserved.has(n) && !out.some((l) => l.names.includes(n))).slice(0, 3);
    out.push({ kind: 'zebra', score: fresh.length ? 5 : 2, names: fresh, text: fresh.length ? pickOne(T.zebra, seed + 'z')(pct, list(fresh.map(tag))) : `🦓 ${pct}% do bolão errou esse (${wrong.length} de ${ps.length}).` });
  }
  const hc = coachOf(m.homeId), ac = coachOf(m.awayId);
  const voted = new Set(ps.map((p) => p.coachId));
  if (hc && ac && !voted.has(hc.id) && !voted.has(ac.id) && ps.length >= 2) out.push({ kind: 'ghost', score: 4, names: [hc.name, ac.name], text: pickOne(T.ghost, seed)(tag(hc.name), tag(ac.name)) });
  return out.sort((a, b) => b.score - a.score);
}

/** Até 2 provocações por jogo, sem repetir quem já foi citado e com no máximo um "nem palpitaram" por post. */
export function cobrancaLines(m: CMatch, picks: CPick[], coaches: CCoach[], used: Set<string> = new Set(), state = { ghost: 0 }, reserved: Set<string> = new Set()): string[] {
  const chosen: string[] = [];
  for (const l of cobrancaCandidates(m, picks, coaches, used, reserved)) {
    if (chosen.length >= 2) break;
    if (l.kind === 'ghost' && state.ghost >= 1) continue;
    if (l.kind !== 'exact' && l.names.length && l.names.every((n) => used.has(n))) continue;
    chosen.push(l.text);
    l.names.forEach((n) => used.add(n));
    if (l.kind === 'ghost') state.ghost++;
  }
  return chosen;
}

export function roundScores(matches: CMatch[], picks: CPick[]) {
  const t = new Map<string, { name: string; pts: number; right: number; wrong: number }>();
  for (const p of picks) {
    const m = matches.find((x) => x.matchId === p.matchId);
    if (!m) continue;
    const r = t.get(p.coachId) ?? { name: p.name, pts: 0, right: 0, wrong: 0 };
    if (p.score && p.score.h === m.hg && p.score.a === m.ag) r.pts += 3;
    else if (p.pick === resOf(m.hg, m.ag)) r.pts += 1;
    if (p.pick === resOf(m.hg, m.ag)) r.right++;
    else r.wrong++;
    t.set(p.coachId, r);
  }
  return [...t.entries()].map(([id, r]) => ({ id, ...r }));
}

export function cobrancaBody(head: { round: number; division: string }, matches: CMatch[], picks: CPick[], coaches: CCoach[], absent: string[]) {
  // jogos com as provocações mais pessoais primeiro; no máximo 4 jogos para o post não virar textão
  const ranked = [...matches].sort((a, b) => (cobrancaCandidates(b, picks, coaches)[0]?.score ?? 0) - (cobrancaCandidates(a, picks, coaches)[0]?.score ?? 0));
  const used = new Set<string>(), state = { ghost: 0 };
  // quem tem provocação pessoal (traiu, confiou e perdeu, cravou) não é gasto em lista de zebra
  const reserved = new Set(matches.flatMap((m) => cobrancaCandidates(m, picks, coaches).filter((l) => ['traitor', 'faith', 'exact'].includes(l.kind)).flatMap((l) => l.names)));
  const blocks: string[] = [];
  for (const m of ranked) {
    if (blocks.length >= 4) break;
    const ls = cobrancaLines(m, picks, coaches, used, state, reserved);
    if (!ls.length) continue;
    blocks.push(`⚽ *${m.home} ${m.hg}×${m.ag} ${m.away}*\n${ls.join('\n')}`);
  }
  const sc = roundScores(matches, picks);
  const best = [...sc].sort((a, b) => b.pts - a.pts || b.right - a.right)[0];
  const cold = [...sc].filter((r) => r.wrong >= 2 && r.right === 0).sort((a, b) => b.wrong - a.wrong)[0] ?? [...sc].filter((r) => r.wrong >= 2).sort((a, b) => b.wrong - a.wrong || a.pts - b.pts)[0];
  const foot: string[] = [];
  if (best && best.pts > 0) foot.push(`🏅 Vidente da rodada: ${tag(best.name)}, ${best.pts} ${best.pts === 1 ? 'ponto' : 'pontos'} no bolão.`);
  if (cold && cold.id !== best?.id) foot.push(`🥶 Pé-frio: ${tag(cold.name)}, ${cold.wrong} ${cold.wrong === 1 ? 'erro' : 'erros'}${cold.right ? ` e ${cold.right} acerto${cold.right > 1 ? 's' : ''}` : ' e nenhum acerto'}.`);
  if (absent.length) foot.push(`📵 Não palpitaram: ${list(absent.slice(0, 6).map(tag))}${absent.length > 6 ? ` e mais ${absent.length - 6}` : ''}. Na próxima não tem desculpa.`);
  return [
    `📣 *COBRANÇA DO BOLÃO · RODADA ${head.round} · ${head.division.toUpperCase()}*`,
    blocks.length ? blocks.join('\n\n') : '_Ninguém se comprometeu nessa rodada. Ou todo mundo acertou, ou ninguém teve coragem._',
    foot.join('\n'),
    '👇 Quem errou pode se explicar aqui.',
  ].filter(Boolean).join('\n\n').replace(/ \.\./g, ' .');
}

/** Junta resultado, votos das enquetes e palpites do link de uma rodada do bolão. */
export async function cobrancaData(ctx: AppContext, league: LeagueRow, division: string, round: number) {
  const view = await loadLeagueView(ctx, league);
  const all = new Map(view.divisions.flatMap((d) => d.matches).map((m) => [m.smId, m]));
  const polls = must(await ctx.db.from('wa_polls').select('id,options,meta').eq('league_id', league.id).eq('meta->>kind', 'bolao').eq('meta->>division', division).eq('meta->>round', String(round)), 'bolão') as Array<{ id: string; options: string[]; meta: { matchId: string } }>;
  const { data: br } = await ctx.db.from('bolao_rounds').select('match_ids').eq('league_id', league.id).eq('division', division).eq('round', round).maybeSingle();
  const ids = [...new Set([...polls.map((p) => p.meta.matchId), ...(((br?.match_ids ?? []) as string[]))])];
  const matches: CMatch[] = ids
    .map((id) => all.get(id))
    .filter((m): m is NonNullable<typeof m> => !!m && m.played && m.homeGoals !== null && m.awayGoals !== null)
    .map((m) => ({ matchId: m.smId, home: m.home, away: m.away, homeId: m.homeId, awayId: m.awayId, hg: m.homeGoals!, ag: m.awayGoals! }));
  const coachesIdx = await coachIndex(ctx, league.id);
  const coaches: CCoach[] = [...coachesIdx].map(([clubId, c]) => ({ id: c.id, name: c.name, clubId }));
  const name = new Map(coaches.map((c) => [c.id, c.name]));
  const picks = new Map<string, CPick>();
  // 1) enquetes
  if (polls.length) {
    const contacts = await contactIndex(ctx, league.id);
    const votes = must(await ctx.db.from('wa_poll_votes').select('poll_id,voter,options').in('poll_id', polls.map((p) => p.id)), 'votos') as Array<{ poll_id: string; voter: string; options: string[] }>;
    for (const v of votes) {
      const p = polls.find((x) => x.id === v.poll_id)!;
      const who = contacts.get(v.voter.replace(/:\d+@/, '@'));
      const idx = p.options.indexOf(v.options[0] ?? '');
      if (!who || idx < 0) continue;
      picks.set(`${who.coachId}|${p.meta.matchId}`, { coachId: who.coachId, name: name.get(who.coachId) ?? who.name, matchId: p.meta.matchId, pick: (['H', 'D', 'A'] as const)[idx]! });
    }
  }
  // 2) link (placar vale mais que o voto)
  for (const [coachId, ms] of await appPicks(ctx, league.id)) {
    for (const [mid, s] of ms) {
      if (!ids.includes(mid)) continue;
      picks.set(`${coachId}|${mid}`, { coachId, name: name.get(coachId) ?? 'Técnico', matchId: mid, pick: resOf(s.h, s.a), score: s });
    }
  }
  const pl = [...picks.values()];
  const inDiv = new Set(view.divisions.find((d) => d.name === division)?.standings.map((s) => s.smClubId) ?? []);
  const voters = new Set(pl.map((p) => p.coachId));
  const absent = coaches.filter((c) => c.clubId && (inDiv.size ? inDiv.has(c.clubId) : true) && !voters.has(c.id)).map((c) => c.name);
  return { matches, picks: pl, coaches, absent, pending: ids.length - matches.length };
}

export function registerCobranca(app: FastifyInstance, ctx: AppContext) {
  /** Rodadas do bolão com jogos já disputados. */
  app.get('/leagues/:id/bolao/cobranca', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const { data } = await ctx.db.from('bolao_rounds').select('division,round,created_at').eq('league_id', id).order('created_at', { ascending: false }).limit(12);
    const { data: polls } = await ctx.db.from('wa_polls').select('meta,created_at').eq('league_id', id).eq('meta->>kind', 'bolao').order('created_at', { ascending: false }).limit(60);
    const seen = new Map<string, { division: string; round: number }>();
    for (const r of data ?? []) seen.set(`${r.division}|${r.round}`, { division: r.division as string, round: r.round as number });
    for (const p of polls ?? []) {
      const m = p.meta as { division: string; round: number };
      seen.set(`${m.division}|${m.round}`, { division: m.division, round: Number(m.round) });
    }
    return { rounds: [...seen.values()].sort((a, b) => b.round - a.round || a.division.localeCompare(b.division)).slice(0, 8) };
  });

  app.post('/leagues/:id/bolao/cobranca', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ division: z.string().max(60), round: z.number().int().min(1).max(80) }).parse(req.body);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const d = await cobrancaData(ctx, league, b.division, b.round);
    if (!d.matches.length) throw new HttpError(400, 'Os jogos desse bolão ainda não têm resultado. Sincronize depois da rodada.');
    if (!d.picks.length) throw new HttpError(400, 'Ninguém palpitou nesse bolão (nem enquete nem link).');
    const body = cobrancaBody({ round: b.round, division: b.division }, d.matches, d.picks, d.coaches, d.absent);
    const saved = await saveContent(ctx, league, {
      program: 'bolao_cobranca', scope: { division: b.division }, tone: 'provocativo', title: `Cobrança do Bolão R${b.round} · ${b.division}`, body,
      data: { plain: true, topic: { key: `cobranca:${b.division}:${b.round}`, title: `Cobrança do Bolão R${b.round}`, kind: 'bolao' } },
      missing: [], actorId: u.id,
    });
    return { id: saved.id, body, picks: d.picks.length, pending: d.pending };
  });
}
