import { createHash, randomBytes } from 'node:crypto';
import { nextRound, roundMatches, type DivisionView, type LeagueView, type Match } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { gptJson, gptTextReady } from './gptText.js';
import { must, type AppContext } from './context.js';
import { decrypt } from './crypto.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Bolão da Rodada: uma enquete do WhatsApp por jogo escolhido (vitória, empate, vitória).
 * Quando o resultado é capturado, cada voto certo vale 1 ponto. Ranking da temporada por técnico.
 * Sem dinheiro, só resenha.
 */

type PollMeta = { kind: 'bolao'; matchId: string; round: number; division: string; home: string; away: string };

/** jid do WhatsApp (número ou LID) → técnico. */
export async function contactIndex(ctx: AppContext, leagueId: string): Promise<Map<string, { coachId: string; name: string }>> {
  const { data } = await ctx.db.from('coach_contacts').select('coach_id,whatsapp_jid,whatsapp_alt,coaches!inner(name,league_id)').eq('coaches.league_id', leagueId);
  const map = new Map<string, { coachId: string; name: string }>();
  for (const c of (data ?? []) as unknown as Array<{ coach_id: string; whatsapp_jid: string | null; whatsapp_alt: string | null; coaches: { name: string } }>) {
    for (const enc of [c.whatsapp_jid, c.whatsapp_alt]) {
      if (!enc) continue;
      try {
        map.set(decrypt(enc, ctx.env.APP_ENCRYPTION_KEY).replace(/:\d+@/, '@'), { coachId: c.coach_id, name: c.coaches.name });
      } catch {
        /* chave antiga */
      }
    }
  }
  return map;
}

/** Jogos mais interessantes da próxima rodada: confronto direto, topo, fundo. */
export function bolaoPicks(view: LeagueView, perDivision = 3): Array<{ division: string; round: number; m: Match }> {
  const out: Array<{ division: string; round: number; m: Match }> = [];
  for (const d of view.divisions) {
    const r = nextRound(d);
    if (r === null) continue;
    const pos = (id: string) => d.standings.find((x) => x.smClubId === id)?.position ?? 99;
    const games = roundMatches(d, r).filter((m) => !m.played).sort((a, b) => Math.abs(pos(a.homeId) - pos(a.awayId)) + Math.min(pos(a.homeId), pos(a.awayId)) - (Math.abs(pos(b.homeId) - pos(b.awayId)) + Math.min(pos(b.homeId), pos(b.awayId))));
    for (const m of games.slice(0, perDivision)) out.push({ division: d.name, round: r, m });
  }
  return out;
}

/** Rodada em aberto de cada divisão, com todos os jogos ainda não jogados. */
export function bolaoDivisions(view: LeagueView): Array<{ d: DivisionView; round: number; games: Match[] }> {
  const out: Array<{ d: DivisionView; round: number; games: Match[] }> = [];
  for (const d of view.divisions) {
    const r = nextRound(d);
    if (r === null) continue;
    const games = roundMatches(d, r).filter((m) => !m.played);
    if (games.length) out.push({ d, round: r, games });
  }
  return out;
}

const TITLES = [
  'Quem errar vira figurinha de zoeira até a próxima rodada',
  'Bola de cristal ou bola murcha? Hora de provar',
  'Palpite é de graça. A vergonha de errar, não',
  'Técnico que não palpita tá com medo do próprio time',
  'Vale moral: quem cravar o placar manda no grupo a semana toda',
  'Quem conhece a liga crava. Quem não conhece, chuta',
  'Último do ranking paga o mico no grupo',
  'Aqui se palpita, aqui se paga (de zoeira)',
];
export async function bolaoTitle(ctx: AppContext, leagueId: string, dv: { d: DivisionView; round: number; games: Match[] }, avoid: string[] = []): Promise<string> {
  const fallback = () => {
    const pool = TITLES.filter((t) => !avoid.includes(t));
    return (pool.length ? pool : TITLES)[Math.floor(Math.random() * (pool.length || TITLES.length))]!;
  };
  if (!gptTextReady().ok) return fallback();
  const pos = (cid: string) => dv.d.standings.find((r) => r.smClubId === cid)?.position ?? '?';
  const jogos = dv.games.map((m) => `${m.home} (${pos(m.homeId)}º) × ${m.away} (${pos(m.awayId)}º)`).join('\n');
  try {
    const r = await gptJson<{ title: string }>(ctx, leagueId, {
      purpose: 'bolao-titulo',
      maxTokens: 200,
      instructions: 'Você cria o título do Bolão da Rodada de uma liga de Soccer Manager num grupo de WhatsApp. Uma frase curta (até 70 caracteres), português do Brasil, muito provocativa e engraçada, desafiando os técnicos a palpitar. Pode citar um jogo ou clube da lista. Sem emoji, sem aspas, sem inventar números. Responda {"title": "..."}.',
      input: `Rodada ${dv.round} da ${dv.d.name}. Jogos:\n${jogos}${avoid.length ? `\n\nNão repita:\n${avoid.map((x) => `- ${x}`).join('\n')}` : ''}`,
    });
    const t = r.data.title?.trim().replace(/^["“]|["”]$/g, '');
    return t && t.length <= 90 ? t : fallback();
  } catch {
    return fallback();
  }
}

const palpiteLink = (token: string) => `${(process.env.WEB_ORIGIN ?? '').split(',')[0]!.trim().replace(/\/$/, '')}/#palpite/${token}`;

const optionFor = (m: { homeGoals: number | null; awayGoals: number | null }) => (m.homeGoals === null || m.awayGoals === null ? null : m.homeGoals > m.awayGoals ? 0 : m.homeGoals === m.awayGoals ? 1 : 2);

/** Palpites de placar dados no link do Bolão: coachId → matchId → placar. */
export async function appPicks(ctx: AppContext, leagueId: string) {
  const { data: rounds } = await ctx.db.from('bolao_rounds').select('id').eq('league_id', leagueId);
  const ids = (rounds ?? []).map((r) => r.id as string);
  if (!ids.length) return new Map<string, Map<string, { h: number; a: number }>>();
  const { data } = await ctx.db.from('bolao_picks').select('coach_id,match_id,home_goals,away_goals').in('bolao_id', ids);
  const out = new Map<string, Map<string, { h: number; a: number }>>();
  for (const p of data ?? []) {
    const m = out.get(p.coach_id as string) ?? new Map();
    m.set(p.match_id as string, { h: p.home_goals as number, a: p.away_goals as number });
    out.set(p.coach_id as string, m);
  }
  return out;
}

export async function bolaoRanking(ctx: AppContext, leagueId: string, view: LeagueView) {
  const app = await appPicks(ctx, leagueId);
  const coachNames = new Map(((await ctx.db.from('coaches').select('id,name').eq('league_id', leagueId)).data ?? []).map((c) => [c.id as string, c.name as string]));
  const matchesAll = new Map(view.divisions.flatMap((d) => d.matches).map((m) => [m.smId, m]));
  const polls = must(await ctx.db.from('wa_polls').select('id,question,options,meta,created_at').eq('league_id', leagueId).eq('meta->>kind', 'bolao').order('created_at', { ascending: false }).limit(200), 'bolão') as Array<{ id: string; question: string; options: string[]; meta: PollMeta; created_at: string }>;
  if (!polls.length && !app.size) return { ranking: [], games: [], unknownVoters: 0 };
  const votes = polls.length ? (must(await ctx.db.from('wa_poll_votes').select('poll_id,voter,options').in('poll_id', polls.map((p) => p.id)), 'palpites') as Array<{ poll_id: string; voter: string; options: string[] }>) : [];
  const contacts = await contactIndex(ctx, leagueId);
  const matches = new Map(view.divisions.flatMap((d) => d.matches).map((m) => [m.smId, m]));
  const table = new Map<string, { name: string; points: number; played: number; exact: number }>();
  const counted = new Set<string>(); // coach|match já pontuado pelo palpite do link
  // 1) palpites de placar no link: exato 3, resultado 1
  for (const [coachId, picks] of app) {
    for (const [mid, p] of picks) {
      const m = matchesAll.get(mid);
      if (!m?.played || m.homeGoals === null || m.awayGoals === null) continue;
      const row = table.get(coachId) ?? { name: coachNames.get(coachId) ?? 'Técnico', points: 0, played: 0, exact: 0 };
      row.played++;
      if (p.h === m.homeGoals && p.a === m.awayGoals) {
        row.points += 3;
        row.exact++;
      } else if (Math.sign(p.h - p.a) === Math.sign(m.homeGoals - m.awayGoals)) row.points += 1;
      table.set(coachId, row);
      counted.add(`${coachId}|${mid}`);
    }
  }
  let unknown = 0;
  const games = polls.map((p) => {
    const m = matches.get(p.meta.matchId);
    const right = m?.played ? optionFor(m) : null;
    const vs = votes.filter((v) => v.poll_id === p.id && v.options.length);
    if (right !== null) {
      for (const v of vs) {
        const who = contacts.get(v.voter.replace(/:\d+@/, '@'));
        if (!who) {
          unknown++;
          continue;
        }
        if (counted.has(`${who.coachId}|${p.meta.matchId}`)) continue; // vale o placar do link
        const row = table.get(who.coachId) ?? { name: who.name, points: 0, played: 0, exact: 0 };
        row.played++;
        if (v.options[0] === p.options[right]) row.points++;
        table.set(who.coachId, row);
      }
    }
    return { pollId: p.id, question: p.question, round: p.meta.round, division: p.meta.division, result: m?.played ? `${m.homeGoals}x${m.awayGoals}` : null, votes: vs.length, right: right !== null ? p.options[right] : null };
  });
  const ranking = [...table.values()].sort((a, b) => b.points - a.points || a.played - b.played || a.name.localeCompare(b.name, 'pt-BR'));
  return { ranking, games, unknownVoters: unknown };
}

export function registerBolao(app: FastifyInstance, ctx: AppContext) {
  const leagueOf = async (id: string) => must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;

  app.get('/leagues/:id/bolao', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const view = await loadLeagueView(ctx, await leagueOf(id));
    const coaches = await coachIndex(ctx, id);
    const { data: rounds } = await ctx.db.from('bolao_rounds').select('id,division,round,title,token,match_ids').eq('league_id', id);
    const { data: claims } = await ctx.db.from('bolao_claims').select('coach_id').eq('league_id', id);
    const divisions = await Promise.all(bolaoDivisions(view).map(async ({ d, round, games }) => {
      const pos = (cid: string) => d.standings.find((r) => r.smClubId === cid)?.position ?? null;
      const br = (rounds ?? []).find((r) => r.division === d.name && r.round === round);
      let picked: string[] = [];
      if (br) {
        const { data: pk } = await ctx.db.from('bolao_picks').select('coach_id').eq('bolao_id', br.id);
        picked = [...new Set((pk ?? []).map((x) => x.coach_id as string))];
      }
      const divCoaches = d.standings.map((r) => coaches.get(r.smClubId)).filter((c): c is { id: string; name: string } => !!c);
      return {
        division: d.name,
        round,
        games: games.map((m) => ({ matchId: m.smId, home: m.home, away: m.away, homeId: m.homeId, awayId: m.awayId, date: m.date, homePos: pos(m.homeId), awayPos: pos(m.awayId), homeCoach: coaches.get(m.homeId)?.name ?? null, awayCoach: coaches.get(m.awayId)?.name ?? null })),
        bolao: br ? { id: br.id, title: br.title, link: palpiteLink(br.token as string), matchIds: br.match_ids, picked: divCoaches.filter((c) => picked.includes(c.id)).map((c) => c.name), missing: divCoaches.filter((c) => !picked.includes(c.id)).map((c) => c.name) } : null,
      };
    }));
    const claimed = new Set((claims ?? []).map((c) => c.coach_id as string));
    const allCoaches = [...coaches.values()].map((c) => ({ id: c.id, name: c.name, claimed: claimed.has(c.id) }));
    return { divisions, coaches: allCoaches, ...(await bolaoRanking(ctx, id, view)) };
  });

  /** Título provocativo para o Bolão de uma divisão (IA ligada aos jogos, com banco de frases de reserva). */
  app.post('/leagues/:id/bolao/title', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ division: z.string().max(60), avoid: z.array(z.string().max(200)).max(10).default([]) }).parse(req.body);
    const view = await loadLeagueView(ctx, await leagueOf(id));
    const dv = bolaoDivisions(view).find((x) => x.d.name === b.division);
    if (!dv) throw new HttpError(404, 'Divisão sem rodada em aberto.');
    return { title: await bolaoTitle(ctx, id, dv, b.avoid) };
  });

  /** Monta o Bolão de UMA divisão: título, link de palpite (placar), enquete por jogo, marcação e arte. */
  app.post('/leagues/:id/bolao', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({ division: z.string().max(60), title: z.string().trim().min(3).max(140), matchIds: z.array(z.string().max(40)).max(10).default([]), audience: z.enum(['tecnicos', 'todos', 'nenhum']).default('tecnicos'), art: z.boolean().default(true) })
      .parse(req.body);
    const league = await leagueOf(id);
    const view = await loadLeagueView(ctx, league);
    const dv = bolaoDivisions(view).find((x) => x.d.name === b.division);
    if (!dv) throw new HttpError(400, 'Essa divisão não tem rodada em aberto.');
    const chosen = (b.matchIds.length ? dv.games.filter((m) => b.matchIds.includes(m.smId)) : dv.games).slice(0, 6);
    if (!chosen.length) throw new HttpError(400, 'Nenhum desses jogos está em aberto.');
    // rodada do bolão (um por divisão e rodada): o link continua o mesmo se refizer
    const { data: existing } = await ctx.db.from('bolao_rounds').select('id,token').eq('league_id', id).eq('division', dv.d.name).eq('round', dv.round).maybeSingle();
    const token = (existing?.token as string | undefined) ?? randomBytes(9).toString('base64url');
    const row = { league_id: id, division: dv.d.name, round: dv.round, title: b.title, match_ids: chosen.map((m) => m.smId), token };
    must(existing ? await ctx.db.from('bolao_rounds').update(row).eq('id', existing.id) : await ctx.db.from('bolao_rounds').insert(row), 'bolão');
    const coaches = await coachIndex(ctx, id);
    const tags = [...new Set(chosen.flatMap((m) => [coaches.get(m.homeId)?.name, coaches.get(m.awayId)?.name]).filter((x): x is string => !!x))];
    const polls = chosen.map((m) => ({
      question: `⚽ ${m.home} × ${m.away}`,
      options: [`Vitória do ${m.home}`.slice(0, 100), 'Empate', `Vitória do ${m.away}`.slice(0, 100)],
      meta: { kind: 'bolao', matchId: m.smId, round: m.round, division: dv.d.name, home: m.home, away: m.away } satisfies PollMeta,
    }));
    const body =
      `🎯 *BOLÃO DA RODADA ${dv.round} · ${dv.d.name.toUpperCase()}*\n*${b.title}*\n\n` +
      (b.audience === 'tecnicos' && tags.length ? `Convocados: ${tags.map((t) => `@${t}`).join(' ')}\n\n` : '') +
      `🔮 Crave o placar no link (placar exato vale 3, resultado vale 1):\n${palpiteLink(token)}\n\n` +
      `Sem tempo? Vota nas enquetes aqui embaixo (resultado vale 1) 👇`;
    const saved = await saveContent(ctx, league, {
      program: 'bolao_rodada',
      scope: { division: dv.d.name },
      tone: 'provocativo',
      title: `Bolão R${dv.round} · ${dv.d.name}: ${b.title}`.slice(0, 160),
      body,
      data: { plain: true, mentionAll: b.audience === 'todos', polls, bolao: { division: dv.d.name, round: dv.round, title: b.title, matchIds: chosen.map((m) => m.smId), token }, topic: { key: `bolao:${dv.d.name}:${dv.round}`, title: `Bolão da Rodada ${dv.round} · ${dv.d.name}`, kind: 'bolao' } },
      missing: [],
      actorId: u.id,
      externalKey: `bolao:${id}:${dv.d.name}:${dv.round}:${chosen.map((m) => m.smId).sort().join(',')}:${createHash('sha1').update(b.title).digest('hex').slice(0, 8)}`,
    });
    let art: string | null = null;
    if (b.art) art = (await createArtwork(ctx, league, saved.id, view).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, created: saved.created, link: palpiteLink(token), art, body };
  });

  /** Libera um técnico para entrar no link de palpite por outro aparelho. */
  app.post('/leagues/:id/bolao/claims/:coachId/reset', async (req) => {
    const { id, coachId } = req.params as { id: string; coachId: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    must(await ctx.db.from('bolao_claims').delete().eq('league_id', id).eq('coach_id', coachId), 'liberar');
    return { ok: true };
  });

  /** Rascunho com o ranking do Bolão para o grupo. */
  app.post('/leagues/:id/bolao/ranking', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const league = await leagueOf(id);
    const view = await loadLeagueView(ctx, league);
    const r = await bolaoRanking(ctx, id, view);
    if (!r.ranking.length) throw new HttpError(409, 'Ainda não há palpite em jogo encerrado para pontuar.');
    const medal = ['🥇', '🥈', '🥉'];
    const lines = r.ranking.slice(0, 10).map((x, i) => `${medal[i] ?? `${i + 1}.`} @${x.name}: ${x.points} ponto${x.points === 1 ? '' : 's'} (${x.played} palpite${x.played === 1 ? "" : "s"}${x.exact ? `, ${x.exact} na mosca 🎯` : ""})`);
    const last = r.ranking.at(-1)!;
    const body = `🎯 *RANKING DO BOLÃO*\n\n${lines.join('\n')}${r.ranking.length > 3 ? `\n\nNa lanterna do palpite: @${last.name}. Bola de cristal quebrada? 🔮` : ''}`;
    const saved = await saveContent(ctx, league, { program: 'bolao_rodada', scope: {}, tone: 'provocativo', title: 'Ranking do Bolão', body, data: { plain: true }, missing: [], actorId: u.id });
    return { id: saved.id };
  });
}

/*
 * Link público do Bolão (sem login): o técnico escolhe o próprio nome uma vez (fica preso àquele aparelho)
 * e crava o placar de cada jogo até o dia do jogo. Depois que o jogo fecha, os palpites de todos aparecem.
 */
const deviceHash = (d: string) => createHash('sha256').update(`bolao:${d}`).digest('hex');
/** Fecha quando o resultado é capturado (ou, sem captura, no fim do dia do jogo, horário de Brasília). */
const isLocked = (m: Match) => m.played || (!!m.date && Date.now() >= new Date(`${m.date.slice(0, 10)}T23:59:59-03:00`).getTime());

export function registerBolaoPublic(app: FastifyInstance, ctx: AppContext) {
  const load = async (token: string) => {
    if (!/^[A-Za-z0-9_-]{8,32}$/.test(token)) throw new HttpError(404, 'Link de Bolão inválido.');
    const br = (await ctx.db.from('bolao_rounds').select('id,league_id,division,round,title,match_ids').eq('token', token).maybeSingle()).data as { id: string; league_id: string; division: string; round: number; title: string; match_ids: string[] } | null;
    if (!br) throw new HttpError(404, 'Esse Bolão não existe mais.');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', br.league_id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const d = view.divisions.find((x) => x.name === br.division);
    const matches = br.match_ids.map((mid) => d?.matches.find((m) => m.smId === mid)).filter((m): m is Match => !!m);
    const coaches = await coachIndex(ctx, br.league_id);
    return { br, league, d, matches, coaches };
  };
  const whoAmI = async (leagueId: string, device: string | undefined) => {
    if (!device || device.length < 16 || device.length > 80) return null;
    const { data } = await ctx.db.from('bolao_claims').select('coach_id').eq('league_id', leagueId).eq('device_hash', deviceHash(device)).maybeSingle();
    return (data?.coach_id as string | undefined) ?? null;
  };

  app.get('/public/bolao/:token', async (req) => {
    const { token } = req.params as { token: string };
    const device = (req.headers['x-device'] as string | undefined) ?? undefined;
    const { br, d, matches, coaches } = await load(token);
    const me = await whoAmI(br.league_id, device);
    const { data: picks } = await ctx.db.from('bolao_picks').select('coach_id,match_id,home_goals,away_goals').eq('bolao_id', br.id);
    const { data: claims } = await ctx.db.from('bolao_claims').select('coach_id').eq('league_id', br.league_id);
    const claimed = new Set((claims ?? []).map((c) => c.coach_id as string));
    const pos = (cid: string) => d?.standings.find((r) => r.smClubId === cid)?.position ?? null;
    const names = new Map([...coaches.values()].map((c) => [c.id, c.name]));
    const divCoaches = (d?.standings ?? []).map((r) => ({ ...coaches.get(r.smClubId), club: r.name, smClubId: r.smClubId })).filter((c): c is { id: string; name: string; club: string; smClubId: string } => !!c.id);
    return {
      division: br.division,
      round: br.round,
      title: br.title,
      me: me ? { id: me, name: names.get(me) ?? '' } : null,
      coaches: divCoaches.map((c) => ({ id: c.id, name: c.name, club: c.club, smClubId: c.smClubId, claimed: claimed.has(c.id), picked: (picks ?? []).some((p) => p.coach_id === c.id) })),
      matches: matches.map((m) => {
        const locked = isLocked(m);
        const mine = me ? (picks ?? []).find((p) => p.coach_id === me && p.match_id === m.smId) : null;
        return {
          matchId: m.smId, home: m.home, away: m.away, homeId: m.homeId, awayId: m.awayId, date: m.date, homePos: pos(m.homeId), awayPos: pos(m.awayId),
          homeCoach: coaches.get(m.homeId)?.name ?? null, awayCoach: coaches.get(m.awayId)?.name ?? null,
          locked, result: m.played ? { h: m.homeGoals, a: m.awayGoals } : null,
          mine: mine ? { h: mine.home_goals, a: mine.away_goals } : null,
          // palpites dos outros só aparecem depois que o jogo fecha
          all: locked ? (picks ?? []).filter((p) => p.match_id === m.smId).map((p) => ({ name: names.get(p.coach_id as string) ?? 'Técnico', h: p.home_goals, a: p.away_goals })) : [],
          count: (picks ?? []).filter((p) => p.match_id === m.smId).length,
        };
      }),
    };
  });

  app.post('/public/bolao/:token/claim', async (req) => {
    const { token } = req.params as { token: string };
    const b = z.object({ coachId: z.string().uuid(), device: z.string().min(16).max(80) }).parse(req.body);
    const { br, coaches } = await load(token);
    if (![...coaches.values()].some((c) => c.id === b.coachId)) throw new HttpError(400, 'Técnico não encontrado nesta liga.');
    const h = deviceHash(b.device);
    const mine = await whoAmI(br.league_id, b.device);
    if (mine && mine !== b.coachId) throw new HttpError(409, 'Este aparelho já está ligado a outro técnico.');
    const { data: cur } = await ctx.db.from('bolao_claims').select('device_hash').eq('league_id', br.league_id).eq('coach_id', b.coachId).maybeSingle();
    if (cur && cur.device_hash !== h) throw new HttpError(409, 'Esse técnico já entrou por outro aparelho. Peça ao admin da liga para liberar.');
    if (!cur) must(await ctx.db.from('bolao_claims').insert({ league_id: br.league_id, coach_id: b.coachId, device_hash: h }), 'entrar');
    return { ok: true };
  });

  app.post('/public/bolao/:token/picks', async (req) => {
    const { token } = req.params as { token: string };
    const b = z.object({ device: z.string().min(16).max(80), picks: z.array(z.object({ matchId: z.string().max(40), h: z.number().int().min(0).max(20), a: z.number().int().min(0).max(20) })).min(1).max(10) }).parse(req.body);
    const { br, matches } = await load(token);
    const me = await whoAmI(br.league_id, b.device);
    if (!me) throw new HttpError(401, 'Escolha quem é você antes de palpitar.');
    const open = new Map(matches.filter((m) => !isLocked(m)).map((m) => [m.smId, m]));
    const rows = b.picks.filter((p) => open.has(p.matchId)).map((p) => ({ bolao_id: br.id, match_id: p.matchId, coach_id: me, home_goals: p.h, away_goals: p.a, updated_at: new Date().toISOString() }));
    if (!rows.length) throw new HttpError(409, 'Esses jogos já fecharam para palpite.');
    must(await ctx.db.from('bolao_picks').upsert(rows, { onConflict: 'bolao_id,match_id,coach_id' }), 'palpites');
    return { saved: rows.length, closed: b.picks.length - rows.length };
  });
}
