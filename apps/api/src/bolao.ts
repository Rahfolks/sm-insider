import { nextRound, roundMatches, type LeagueView, type Match } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { saveContent } from './content.js';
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

const optionFor = (m: { homeGoals: number | null; awayGoals: number | null }) => (m.homeGoals === null || m.awayGoals === null ? null : m.homeGoals > m.awayGoals ? 0 : m.homeGoals === m.awayGoals ? 1 : 2);

export async function bolaoRanking(ctx: AppContext, leagueId: string, view: LeagueView) {
  const polls = must(await ctx.db.from('wa_polls').select('id,question,options,meta,created_at').eq('league_id', leagueId).eq('meta->>kind', 'bolao').order('created_at', { ascending: false }).limit(200), 'bolão') as Array<{ id: string; question: string; options: string[]; meta: PollMeta; created_at: string }>;
  if (!polls.length) return { ranking: [], games: [], unknownVoters: 0 };
  const votes = must(await ctx.db.from('wa_poll_votes').select('poll_id,voter,options').in('poll_id', polls.map((p) => p.id)), 'palpites') as Array<{ poll_id: string; voter: string; options: string[] }>;
  const contacts = await contactIndex(ctx, leagueId);
  const matches = new Map(view.divisions.flatMap((d) => d.matches).map((m) => [m.smId, m]));
  const table = new Map<string, { name: string; points: number; played: number }>();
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
        const row = table.get(who.coachId) ?? { name: who.name, points: 0, played: 0 };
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
    const picks = bolaoPicks(view).map(({ division, round, m }) => ({ division, round, matchId: m.smId, home: m.home, away: m.away, date: m.date }));
    return { picks, ...(await bolaoRanking(ctx, id, view)) };
  });

  /** Monta o Bolão da próxima rodada: mensagem + uma enquete por jogo (máx. 6). */
  app.post('/leagues/:id/bolao', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ matchIds: z.array(z.string().max(40)).min(1).max(6), mentionAll: z.boolean().default(false) }).parse(req.body);
    const league = await leagueOf(id);
    const view = await loadLeagueView(ctx, league);
    const all = view.divisions.flatMap((d) => d.matches.map((m) => ({ d, m })));
    const chosen = b.matchIds.map((mid) => all.find((x) => x.m.smId === mid)).filter((x): x is { d: (typeof view.divisions)[number]; m: Match } => !!x && !x.m.played);
    if (!chosen.length) throw new HttpError(400, 'Nenhum desses jogos está em aberto.');
    const rounds = [...new Set(chosen.map((x) => x.m.round))];
    const polls = chosen.map(({ d, m }) => ({
      question: `⚽ ${m.home} × ${m.away}`,
      options: [`Vitória do ${m.home}`.slice(0, 100), 'Empate', `Vitória do ${m.away}`.slice(0, 100)],
      meta: { kind: 'bolao', matchId: m.smId, round: m.round, division: d.name, home: m.home, away: m.away } satisfies PollMeta,
    }));
    const body = `🎯 *BOLÃO DA RODADA ${rounds.join(' e ')}*\n\n${chosen.length} jogo${chosen.length > 1 ? 's' : ''} valendo ponto: cada palpite certo vale 1. O ranking da temporada sai depois da rodada.\n\nPalpita nas enquetes aqui embaixo 👇`;
    const saved = await saveContent(ctx, league, {
      program: 'bolao_rodada',
      scope: {},
      tone: 'provocativo',
      title: `Bolão da Rodada ${rounds.join(' e ')}`,
      body,
      data: { plain: true, mentionAll: b.mentionAll, polls, topic: { key: `bolao:${rounds.join('-')}`, title: `Bolão da Rodada ${rounds.join(' e ')}`, kind: 'bolao' } },
      missing: [],
      actorId: u.id,
      externalKey: `bolao:${id}:${chosen.map((x) => x.m.smId).sort().join(',')}`,
    });
    return { id: saved.id, created: saved.created };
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
    const lines = r.ranking.slice(0, 10).map((x, i) => `${medal[i] ?? `${i + 1}.`} @${x.name}: ${x.points} ponto${x.points === 1 ? '' : 's'} (${x.played} palpite${x.played === 1 ? '' : 's'})`);
    const last = r.ranking.at(-1)!;
    const body = `🎯 *RANKING DO BOLÃO*\n\n${lines.join('\n')}${r.ranking.length > 3 ? `\n\nNa lanterna do palpite: @${last.name}. Bola de cristal quebrada? 🔮` : ''}`;
    const saved = await saveContent(ctx, league, { program: 'bolao_rodada', scope: {}, tone: 'provocativo', title: 'Ranking do Bolão', body, data: { plain: true }, missing: [], actorId: u.id });
    return { id: saved.id };
  });
}
