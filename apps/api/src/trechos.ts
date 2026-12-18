import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import type { TeamData } from './scout.js';
import type { LeagueRow } from './sync.js';

/*
 * Enquetes com trechos da rodada anterior: cada jogo vira uma enquete sobre um momento real dele
 * (virada, gol no fim, posse sem resultado, goleada, zebra, expulsão, artilheiro do jogo).
 * Os números vêm do relatório oficial da partida no SM. As opções põem um técnico contra o outro.
 */

export interface TMatch { matchId: string; home: string; away: string; homeId: string; awayId: string; hg: number; ag: number; homeCoach: string | null; awayCoach: string | null; homePos: number | null; awayPos: number | null }
export interface Trecho { kind: string; context: string; question: string; options: string[] }

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const who = (coach: string | null, club: string) => coach ?? club;

/** Linha do tempo dos gols ("9' 25'" vira dois gols). */
export function timeline(t: TeamData | null): Array<{ side: 'h' | 'a'; min: number; name: string }> {
  const out: Array<{ side: 'h' | 'a'; min: number; name: string }> = [];
  for (const g of t?.goals ?? []) for (const m of (g.mins || '').match(/\d+/g) ?? []) out.push({ side: g.side, min: Number(m), name: g.name });
  return out.sort((a, b) => a.min - b.min);
}

export function trechos(m: TMatch, t: TeamData | null): Trecho[] {
  const res: Trecho[] = [];
  const sc = `${m.hg}×${m.ag}`;
  const hc = who(m.homeCoach, m.home), ac = who(m.awayCoach, m.away);
  const winH = m.hg > m.ag, draw = m.hg === m.ag;
  const [W, L, wc, lc] = winH ? [m.home, m.away, hc, ac] : [m.away, m.home, ac, hc];
  const tl = timeline(t);
  const head = `${m.home} ${sc} ${m.away}`;
  // 1) virada
  if (!draw && tl.length >= 3 && tl[0]!.side !== (winH ? 'h' : 'a')) {
    res.push({ kind: 'virada', context: `${L} abriu o placar aos ${tl[0]!.min}' e entregou a virada 😬`, question: `${head}: ${L} tava ganhando e entregou o jogo. O ${lc} amarelou?`, options: [`Amarelou feio, ${lc} é frouxo`, `Nada, o ${wc} é monstro`, 'Sorte de quem não sabe jogar'] });
  }
  // 2) gol decisivo no fim
  const last = tl[tl.length - 1];
  if (last && last.min >= 82) {
    const before = { h: tl.filter((g) => g !== last && g.side === 'h').length, a: tl.filter((g) => g !== last && g.side === 'a').length };
    const changed = Math.sign(before.h - before.a) !== Math.sign(m.hg - m.ag);
    if (changed) {
      const scorer = last.side === 'h' ? m.home : m.away;
      const sc2 = last.side === 'h' ? hc : ac, oc = last.side === 'h' ? ac : hc;
      res.push({ kind: 'fim', context: `${last.name} marcou aos ${last.min}' e mudou o resultado.`, question: `${head}: gol aos ${last.min}'. O ${sc2} é gênio ou o ${oc} dormiu no ponto?`, options: [`${sc2} é gênio`, `${oc} dormiu no ponto`, `Roubo, o ${scorer} não merecia`] });
    }
  }
  // 3) dominou e não venceu
  const [ph, pa] = t?.poss ?? [null, null];
  const [sh, sa] = t?.shots ?? [null, null];
  for (const [side, team, coach, rival, rc, p, s, s2, g, g2] of [['h', m.home, hc, m.away, ac, ph, sh, sa, m.hg, m.ag], ['a', m.away, ac, m.home, hc, pa, sa, sh, m.ag, m.hg]] as const) {
    void side;
    if (p === null || s === null || s2 === null) continue;
    if (g <= g2 && (p >= 58 || (s >= 10 && s >= s2 * 1.6))) {
      res.push({ kind: 'dominou', context: `${team} teve ${p}% de posse e ${s} chutes contra ${s2}… e ${g < g2 ? 'perdeu' : 'só empatou'} 🤡`, question: `${head}: ${p}% de posse, ${s} chutes e ${g < g2 ? 'perdeu' : 'não ganhou'}. O que falta pro ${coach}?`, options: ['Um atacante que saiba chutar', `Coragem, o ${coach} é medroso`, `Nada, o ${rc} deu aula de retranca`] });
    }
  }
  // 4) goleada
  if (Math.abs(m.hg - m.ag) >= 3) res.push({ kind: 'goleada', context: `${W} passou o carro: ${sc}. sem dó.`, question: `${head}: o ${W} passou o carro. E agora, ${lc}?`, options: [`${lc} pede demissão`, `${lc} pede desculpa pro grupo`, `Aula do ${wc}, só aceita`] });
  // 5) zebra pela tabela
  if (!draw && m.homePos && m.awayPos) {
    const [wp, lp] = winH ? [m.homePos, m.awayPos] : [m.awayPos, m.homePos];
    if (wp - lp >= 4) res.push({ kind: 'zebra', context: `${W} (${wp}º) venceu ${L} (${lp}º).`, question: `${head}: o ${wp}º bateu o ${lp}º. Quem passa mais vergonha?`, options: [`${lc}, sem dúvida`, `Ninguém, o ${wc} é bom mesmo`, 'A tabela, que mente'] });
  }
  // 6) expulsão
  const [rh, ra] = t?.red ?? [0, 0];
  if ((rh ?? 0) + (ra ?? 0) > 0) {
    const homeRed = (rh ?? 0) > 0;
    const team = homeRed ? m.home : m.away, coach = homeRed ? hc : ac, rival = homeRed ? ac : hc;
    const g = homeRed ? m.hg : m.ag, g2 = homeRed ? m.ag : m.hg;
    res.push(g < g2
      ? { kind: 'expulsao', context: `${team} teve jogador expulso e perdeu.`, question: `${head}: ${team} ficou com 10 e perdeu. Desculpa ou incompetência?`, options: [`Desculpa esfarrapada do ${coach}`, `Incompetência do ${coach} mesmo`, 'O juiz que roubou'] }
      : { kind: 'expulsao', context: `${team} teve jogador expulso e mesmo assim ${g > g2 ? 'venceu' : 'empatou'}.`, question: `${head}: ${team} ${g > g2 ? 'ganhou' : 'empatou'} com um a menos. O ${rival} é tão ruim assim?`, options: [`É, o ${rival} é ruim`, `Não, o ${coach} é gênio`, 'Sorte pura'] });
  }
  // 7) artilheiro do jogo
  const byName = new Map<string, { n: number; side: 'h' | 'a' }>();
  for (const g of tl) byName.set(g.name, { n: (byName.get(g.name)?.n ?? 0) + 1, side: g.side });
  const star = [...byName].sort((a, b) => b[1].n - a[1].n)[0];
  if (star && star[1].n >= 2) {
    const team = star[1].side === 'h' ? m.home : m.away, coach = star[1].side === 'h' ? hc : ac;
    res.push({ kind: 'artilheiro', context: `${star[0]} fez ${star[1].n} gols pelo ${team}.`, question: `${head}: ${star[0]} fez ${star[1].n}. Sem ele o time do ${coach} é o quê?`, options: ['Time de várzea', `Continua bom, o ${coach} sabe montar time`, 'A defesa rival que é ruim'] });
  }
  // 8) venceu com menos chances
  if (!draw && sh !== null && sa !== null) {
    const [ws, ls] = winH ? [sh, sa] : [sa, sh];
    if (ls >= ws + 4) res.push({ kind: 'eficiencia', context: `${W} venceu com ${ws} chutes contra ${ls}.`, question: `${head}: ${W} chutou ${ws} vezes e ganhou. ${lc}, cadê a pontaria?`, options: [`${wc} é eficiente demais`, `${lc} é ruim de mira`, 'Sorte, só sorte'] });
  }
  // 9) jogo pegado
  const [yh, ya] = t?.yellow ?? [0, 0];
  if ((yh ?? 0) + (ya ?? 0) >= 6) res.push({ kind: 'pegado', context: `${(yh ?? 0) + (ya ?? 0)} cartões amarelos no jogo.`, question: `${head}: ${(yh ?? 0) + (ya ?? 0)} amarelos. Foi jogo ou briga de bar?`, options: ['Briga de bar', `Time do ${hc} só sabe bater`, `Time do ${ac} é cai-cai`] });
  // 10) empate com gols / fallback
  if (draw && m.hg >= 2) res.push({ kind: 'empate', context: `Empate de ${sc} com gol para os dois lados.`, question: `${head}: quem saiu chorando desse empate?`, options: [`${hc} chorando`, `${ac} chorando`, 'Os dois, empate é derrota'] });
  res.push({ kind: 'merito', context: draw ? `Empate em ${sc}.` : `${W} venceu por ${sc}.`, question: draw ? `${head}: empate bom pra quem?` : `${head}: o ${lc} vai arrumar desculpa pra essa?`, options: draw ? [`Bom pro ${hc}, que tava perdido`, `Bom pro ${ac}, que tava perdido`, 'Ruim pros dois, que vergonha'] : ['Já arrumou, é o técnico mais chorão da liga', `Não, o ${wc} foi melhor e ponto`, 'Placar mentiu, foi roubo'] });
  return res.map((r) => ({ ...r, question: cut(r.question, 250), options: [...new Set(r.options.map((o) => cut(o, 95)))] }));
}

export async function roundData(ctx: AppContext, league: LeagueRow, division: string, round?: number) {
  const view = await loadLeagueView(ctx, league);
  const dv = view.divisions.find((d) => d.name === division);
  if (!dv) throw new HttpError(400, 'Divisão não encontrada.');
  const played = dv.matches.filter((m) => m.played && m.homeGoals !== null && m.awayGoals !== null);
  const r = round ?? Math.max(0, ...played.map((m) => m.round));
  const games = played.filter((m) => m.round === r);
  if (!games.length) throw new HttpError(400, 'Essa rodada ainda não tem resultados capturados.');
  const coaches = await coachIndex(ctx, league.id);
  const pos = new Map(dv.standings.map((s) => [s.smClubId, s.position]));
  const { data: reps } = await ctx.db.from('match_reports').select('sm_fix_id,home_club,away_club,match_date,data').eq('league_id', league.id).eq('comp', 'league').order('match_date', { ascending: false }).limit(80);
  const items = games.map((g) => {
    const rep = (reps ?? []).find((x) => String(x.sm_fix_id) === g.smId) ?? (reps ?? []).find((x) => String(x.home_club) === g.homeId && String(x.away_club) === g.awayId);
    const tm: TMatch = { matchId: g.smId, home: g.home, away: g.away, homeId: g.homeId, awayId: g.awayId, hg: g.homeGoals!, ag: g.awayGoals!, homeCoach: coaches.get(g.homeId)?.name ?? null, awayCoach: coaches.get(g.awayId)?.name ?? null, homePos: pos.get(g.homeId) ?? null, awayPos: pos.get(g.awayId) ?? null };
    return { ...tm, trechos: trechos(tm, (rep?.data as TeamData | undefined) ?? null) };
  });
  return { division, round: r, items };
}

type Chosen = Array<{ it: TMatch; tr: Trecho }>;

/** Texto + enquetes do post (um bloco e uma enquete por jogo). */
export function trechosPost(round: number, division: string, chosen: Chosen, audience: 'tecnicos' | 'nenhum') {
  const tag = (n: string | null) => (n && audience === 'tecnicos' ? `@${n}` : null);
  const lines = chosen.map(({ it, tr }) => {
    const vs = [tag(it.homeCoach), tag(it.awayCoach)].filter(Boolean).join(' × ');
    return `⚽ *${it.home} ${it.hg}×${it.ag} ${it.away}*${vs ? `\n${vs}` : ''}\n${tr.context}`;
  });
  const intros = ['a rodada %R deixou umas coisas mal resolvidas aí 👀', 'rodada %R ainda tá dando o que falar…', 'separei os lances da rodada %R que ninguém explicou ainda 👀'];
  const outros = ['vota aí embaixo, é um toque só. técnico que votar contra o próprio time eu vou cobrar 😂', 'um toque em cada enquete. quero ver quem tem coragem de votar contra o próprio time kkkk', 'bora votar. e quem for do jogo e ficar quieto, vou lembrar depois 👀'];
  const seed = chosen.map((c) => c.it.matchId).join('');
  const k = seed.split('').reduce((a, ch) => a + ch.charCodeAt(0), 0);
  const body = [intros[k % intros.length]!.replace('%R', String(round)), lines.join('\n\n'), outros[k % outros.length]!].join('\n\n');
  const polls = chosen.map(({ it, tr }) => ({ question: tr.question, options: tr.options, meta: { kind: 'trecho', trecho: tr.kind, matchId: it.matchId, round, division, home: it.home, away: it.away } }));
  const enquete = { round, division, items: chosen.map(({ it, tr }) => ({ home: it.home, away: it.away, homeId: it.homeId, awayId: it.awayId, score: `${it.hg}×${it.ag}`, context: tr.context, question: tr.question })) };
  return { body, polls, enquete };
}

/** Peso de cada tipo de lance para a escolha automática (o mais "pessoal" primeiro). */
const KIND_W: Record<string, number> = { virada: 10, fim: 9, dominou: 8, goleada: 7, expulsao: 7, zebra: 6, eficiencia: 6, artilheiro: 5, empate: 4, pegado: 3, merito: 0 };

/** Escolha automática: o melhor lance de cada jogo, só jogos com lance de verdade, no máximo `max`. */
export function autoChoose(items: Array<TMatch & { trechos: Trecho[] }>, max = 3): Chosen {
  return items
    .map((it) => {
      const tr = [...it.trechos].sort((a, b) => (KIND_W[b.kind] ?? 0) - (KIND_W[a.kind] ?? 0))[0];
      return tr ? { it, tr, w: KIND_W[tr.kind] ?? 0 } : null;
    })
    .filter((x): x is { it: TMatch & { trechos: Trecho[] }; tr: Trecho; w: number } => !!x && x.w > 0)
    .sort((a, b) => b.w - a.w)
    .slice(0, max)
    .map(({ it, tr }) => ({ it, tr }));
}

export function registerTrechos(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/trechos', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const q = z.object({ division: z.string().max(60), round: z.coerce.number().int().min(1).max(80).optional() }).parse(req.query);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    return roundData(ctx, league, q.division, q.round);
  });

  /** Post com uma enquete por jogo escolhido (o trecho escolhido de cada um). */
  app.post('/leagues/:id/trechos/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ division: z.string().max(60), round: z.number().int().min(1).max(80), picks: z.array(z.object({ matchId: z.string().max(40), idx: z.number().int().min(0).max(12) })).min(1).max(6), audience: z.enum(['tecnicos', 'nenhum']).default('tecnicos') }).parse(req.body);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const d = await roundData(ctx, league, b.division, b.round);
    const chosen = b.picks.map((p) => {
      const it = d.items.find((x) => x.matchId === p.matchId);
      const tr = it?.trechos[p.idx] ?? it?.trechos[0];
      return it && tr ? { it, tr } : null;
    }).filter((x): x is NonNullable<typeof x> => !!x);
    if (!chosen.length) throw new HttpError(400, 'Nenhum jogo escolhido.');
    const { body, polls, enquete } = trechosPost(d.round, b.division, chosen, b.audience);
    const saved = await saveContent(ctx, league, {
      program: 'enquete_trechos', scope: { division: b.division }, tone: 'provocativo', title: `Enquetes da Rodada ${d.round} · ${b.division}`, body,
      data: { plain: true, polls, enquete, topic: { key: `trechos:${b.division}:${d.round}`, title: `Enquetes da Rodada ${d.round}`, kind: 'enquete' } },
      missing: [], actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, polls, art };
  });
}
