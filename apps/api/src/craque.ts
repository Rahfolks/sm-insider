import { craqueCandidates, pollLabel, who } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { pollResults } from './polls.js';
import { notaDonos, roundAwards } from './rodada.js';
import type { LeagueRow } from './sync.js';

/*
 * Craque da Rodada: 4 candidatos (o app sugere, o editor pode trocar ou indicar um nome),
 * arte + enquete do WhatsApp; depois o app lê os votos, anuncia o vencedor e soma no ranking da temporada.
 */

const Cand = z.object({ player: z.string().trim().min(2).max(60), smClubId: z.string().regex(/^\d+$/), club: z.string().trim().min(2).max(60), reason: z.string().trim().max(80).default('indicação do editor'), goals: z.number().int().min(0).max(20).default(0) });
const NUM = ['1️⃣', '2️⃣', '3️⃣', '4️⃣'];

export function registerCraque(app: FastifyInstance, ctx: AppContext) {
  const leagueOf = async (id: string) => must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { season: number };

  /** Sugestão de candidatos, goleadores da rodada, votações abertas e ranking da temporada. */
  app.get('/leagues/:id/craque', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const league = await leagueOf(id);
    const view = await loadLeagueView(ctx, league);
    const sug = craqueCandidates(view);
    const round = Math.max(0, ...Object.values(sug.rounds));
    // com as notas dos relatórios, os 4 candidatos saem da Nota Donos (nota do SM + gols, assistências, craque da partida)
    const aw = await roundAwards(ctx, id, round || undefined).catch(() => null);
    if (aw && aw.round === round && aw.candidates.length >= 2) {
      const clubOf = (sid: string) => view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === sid)?.name ?? '';
      sug.candidates = aw.candidates.map((p) => {
        const d = view.divisions.find((x) => x.standings.some((r) => r.smClubId === p.sm_club_id));
        return {
          player: p.name, smClubId: p.sm_club_id, club: clubOf(p.sm_club_id), division: d?.name ?? '', round, goals: p.goals,
          matchId: String((p as unknown as { sm_fix_id?: number }).sm_fix_id ?? ''), score: `${p.team_goals}x${p.opp_goals}`,
          coach: view.coaches.find((c) => c.smClubId === p.sm_club_id)?.name ?? '',
          reasons: [`nota ${p.rating}`, p.goals ? `${p.goals} gol${p.goals > 1 ? 's' : ''}` : '', p.assists ? `${p.assists} assist.` : '', p.mom ? 'craque da partida' : ''].filter(Boolean),
          points: notaDonos(p),
        };
      });
    }
    const clubs = view.divisions.flatMap((d) => d.standings.map((r) => ({ smClubId: r.smClubId, club: r.name, division: d.name }))).sort((a, b) => a.club.localeCompare(b.club));
    const votes = must(await ctx.db.from('content_items').select('id,title,status,created_at,data_snapshot,programs!inner(key)').eq('league_id', id).eq('programs.key', 'craque_rodada').order('created_at', { ascending: false }).limit(6), 'votações') as Array<{ id: string; title: string; status: string; created_at: string; data_snapshot: { craque?: { round: number }; resultId?: string } }>;
    const open = await Promise.all(votes.map(async (v) => ({ id: v.id, title: v.title, status: v.status, created_at: v.created_at, round: v.data_snapshot?.craque?.round ?? null, resultId: v.data_snapshot?.resultId ?? null, results: await pollResults(ctx, v.id) })));
    const winners = must(await ctx.db.from('craque_winners').select('round,player,sm_club_id,club,votes,total_votes').eq('league_id', id).eq('season', league.season).order('round', { ascending: false }), 'craques') as Array<{ round: number; player: string; sm_club_id: string; club: string; votes: number; total_votes: number }>;
    const rank = new Map<string, { player: string; club: string; smClubId: string; wins: number; votes: number; rounds: number[] }>();
    for (const w of winners) {
      const k = `${w.sm_club_id}|${w.player}`;
      const e = rank.get(k) ?? { player: w.player, club: w.club, smClubId: w.sm_club_id, wins: 0, votes: 0, rounds: [] };
      e.wins++;
      e.votes += w.votes;
      e.rounds.push(w.round);
      rank.set(k, e);
    }
    return { round, rounds: sug.rounds, candidates: sug.candidates, scorers: sug.scorers, clubs, votes: open, winners, ranking: [...rank.values()].sort((a, b) => b.wins - a.wins || b.votes - a.votes) };
  });

  /** Cria a votação (rascunho com arte e enquete). */
  app.post('/leagues/:id/craque', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ round: z.number().int().min(1).max(99), candidates: z.array(Cand).min(2).max(4) }).parse(req.body);
    const names = new Set(b.candidates.map((c) => c.player.toLowerCase()));
    if (names.size !== b.candidates.length) throw new HttpError(400, 'Tem jogador repetido entre os candidatos.');
    const league = await leagueOf(id);
    const view = await loadLeagueView(ctx, league);
    const items = b.candidates.map((c) => ({ ...c, coach: who(view, c.smClubId, c.club) }));
    const question = `Craque da Rodada ${b.round}: quem foi o melhor?`;
    const body =
      `🏆 *CRAQUE DA RODADA* · rodada ${b.round}\n` +
      `Quem jogou mais nessa rodada? Vota na enquete aqui embaixo 👇\n\n` +
      items.map((c, i) => `${NUM[i]} *${c.player}* (${c.club}) · ${c.reason}${c.coach.startsWith('@') ? ` · ${c.coach}` : ''}`).join('\n') +
      `\n\nO resultado sai quando a votação fechar.`;
    const saved = await saveContent(ctx, league, {
      program: 'craque_rodada',
      scope: {},
      tone: 'provocativo',
      title: `Craque da Rodada · rodada ${b.round}`,
      body,
      data: { plain: true, craque: { round: b.round, items }, poll: { question, options: items.map(pollLabel) } },
      missing: [],
      actorId: u.id,
    });
    const art = await createArtwork(ctx, league, saved.id, view);
    return { id: saved.id, url: art.signedUrl, body };
  });

  /** Encerra a votação, anuncia o vencedor (rascunho com arte) e soma no ranking. */
  app.post('/leagues/:id/craque/:cid/encerrar', async (req) => {
    const { id, cid } = req.params as { id: string; cid: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ winner: z.string().max(120).optional() }).parse(req.body ?? {});
    const league = await leagueOf(id);
    const c = must(await ctx.db.from('content_items').select('id,league_id,data_snapshot').eq('id', cid).single(), 'votação') as { id: string; league_id: string; data_snapshot: { craque: { round: number; items: Array<{ player: string; smClubId: string; club: string; reason: string; goals: number; coach: string }> }; resultId?: string } };
    if (c.league_id !== id) throw new HttpError(404, 'Votação não encontrada.');
    const k = c.data_snapshot.craque;
    const res = await pollResults(ctx, cid);
    const labelOf = (it: { player: string; club: string }) => pollLabel(it);
    let winnerItem = b.winner ? k.items.find((it) => labelOf(it) === b.winner || it.player === b.winner) : undefined;
    const total = res?.voters ?? 0;
    if (!winnerItem) {
      if (!res || !total) throw new HttpError(409, 'Ainda não chegou nenhum voto. Espere a galera votar ou escolha o vencedor manualmente.');
      winnerItem = k.items.find((it) => labelOf(it) === res.options[0]!.option);
    }
    if (!winnerItem) throw new HttpError(422, 'Não achei o vencedor entre os candidatos.');
    const wv = res?.options.find((o) => o.option === labelOf(winnerItem!))?.votes ?? 0;
    const tie = res ? res.options.filter((o) => o.votes === wv && wv > 0).length > 1 : false;
    const view = await loadLeagueView(ctx, league);
    const coach = who(view, winnerItem.smClubId, winnerItem.club);
    const ranking = res?.options.filter((o) => o.option !== labelOf(winnerItem!)).map((o, i) => `${i + 2}º ${o.option} · ${o.votes} ${o.votes === 1 ? 'voto' : 'votos'}`) ?? [];
    const body =
      `🏆 *O CRAQUE DA RODADA ${k.round} É ${winnerItem.player.toLocaleUpperCase('pt-BR')}!*\n` +
      `${winnerItem.club} · ${winnerItem.reason}\n` +
      (total ? `${wv} de ${total} votos${tie ? ' (desempate do editor)' : ''}\n` : '') +
      (coach.startsWith('@') ? `\n${coach}, o grupo falou: teu jogador é o melhor da rodada. Vai renovar ou vender caro? 😏\n` : '\n') +
      (ranking.length ? `\n${ranking.join('\n')}` : '');
    const saved = await saveContent(ctx, league, {
      program: 'craque_resultado',
      scope: {},
      tone: 'provocativo',
      title: `Craque da Rodada ${k.round}: ${winnerItem.player}`,
      body,
      data: { plain: true, craque: { round: k.round, items: k.items, winner: { player: winnerItem.player, votes: wv, total } }, voteId: cid },
      missing: [],
      actorId: u.id,
    });
    const art = await createArtwork(ctx, league, saved.id, view, { ai: true });
    if (res) await ctx.db.from('wa_polls').update({ closed_at: new Date().toISOString() }).eq('id', res.pollId);
    must(await ctx.db.from('craque_winners').upsert({ league_id: id, season: league.season, round: k.round, player: winnerItem.player, sm_club_id: winnerItem.smClubId, club: winnerItem.club, votes: wv, total_votes: total, content_id: saved.id }, { onConflict: 'league_id,season,round' }), 'ranking');
    await ctx.db.from('content_items').update({ data_snapshot: { ...c.data_snapshot, resultId: saved.id } }).eq('id', cid);
    return { id: saved.id, url: art.signedUrl, body, note: art.ai ?? null };
  });
}
