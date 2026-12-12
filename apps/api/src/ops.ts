import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from './auth.js';
import { must, type AppContext } from './context.js';
import type { LeagueRow } from './sync.js';
import { zonedParts } from '@sm/core';

/*
 * Mesa de operação: o que precisa de você, o que está pronto para enviar, a agenda e os
 * números de participação da semana. Também é a fonte do alerta de dado velho.
 */

type Attention = { kind: 'stale' | 'squad' | 'blocked' | 'drafts' | 'whatsapp' | 'ai'; level: 'err' | 'warn'; title: string; detail: string; href?: string; action?: string };

export async function dataHealth(ctx: AppContext, league: LeagueRow) {
  const L = league.id;
  const today = zonedParts(new Date(), league.timezone).date;
  const [comps, clubs, players, lastRun] = await Promise.all([
    ctx.db.from('competitions').select('id,name,division').eq('league_id', L).eq('season', league.season).eq('type', 'league'),
    ctx.db.from('clubs').select('id,name').eq('league_id', L),
    ctx.db.from('players').select('club_id,squad_synced_at').eq('league_id', L).limit(5000),
    ctx.db.from('sync_runs').select('finished_at').eq('league_id', L).eq('status', 'success').order('finished_at', { ascending: false }).limit(1),
  ]);
  const C = must(comps, 'competições') as Array<{ id: string; name: string }>;
  const CL = must(clubs, 'clubes') as Array<{ id: string; name: string }>;
  const P = must(players, 'jogadores') as Array<{ club_id: string | null; squad_synced_at: string | null }>;
  const rounds = C.length ? (must(await ctx.db.from('rounds').select('id,number,competition_id').in('competition_id', C.map((c) => c.id)), 'rodadas') as Array<{ id: string; number: number; competition_id: string }>) : [];
  const ms = rounds.length ? (must(await ctx.db.from('matches').select('round_id,match_date,status').in('round_id', rounds.map((r) => r.id)), 'jogos') as Array<{ round_id: string; match_date: string | null; status: string }>) : [];

  const squadByClub = new Map<string, number>();
  for (const p of P) if (p.squad_synced_at && p.club_id) squadByClub.set(p.club_id, (squadByClub.get(p.club_id) ?? 0) + 1);
  const squadClubs = CL.filter((c) => (squadByClub.get(c.id) ?? 0) >= 11).length;
  const missingSquads = CL.filter((c) => (squadByClub.get(c.id) ?? 0) < 11).map((c) => c.name).sort((a, b) => a.localeCompare(b, 'pt-BR'));

  const divisions = C.map((c) => {
    const rs = rounds.filter((r) => r.competition_id === c.id);
    const nums = rs.map((r) => r.number).sort((a, b) => a - b);
    // rodada com data já passada e jogo ainda sem resultado
    const late = rs
      .map((r) => ({ number: r.number, games: ms.filter((m) => m.round_id === r.id) }))
      .filter((r) => r.games.some((m) => m.match_date && m.match_date < today && m.status !== 'finished'))
      .map((r) => ({ round: r.number, date: r.games.find((m) => m.match_date)?.match_date ?? null }));
    return { name: c.name, rounds: nums, firstRound: nums[0] ?? null, lastRound: nums.at(-1) ?? null, late };
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));

  return {
    clubs: CL.length,
    players: P.length,
    squadPlayers: P.filter((p) => p.squad_synced_at).length,
    squadClubs,
    missingSquads,
    divisions,
    lastCapture: (lastRun.data?.[0]?.finished_at as string | undefined) ?? null,
  };
}

export function registerOps(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/ops', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { ai_monthly_cap_usd?: number | null };
    const now = Date.now();
    const d7 = new Date(now - 7 * 864e5).toISOString();
    const d3 = new Date(now - 3 * 864e5).toISOString();
    const d2 = new Date(now - 2 * 864e5).toISOString();
    const health = await dataHealth(ctx, league);
    const [bad, drafts, ready, sched, sent, polls, replies, act, coaches] = await Promise.all([
      ctx.db.from('publications').select('id,status,error,created_at,content_items(title)').eq('league_id', id).in('status', ['blocked', 'failed']).gte('created_at', d7).order('created_at', { ascending: false }).limit(20),
      ctx.db.from('content_items').select('id', { count: 'exact', head: true }).eq('league_id', id).eq('status', 'draft').lt('created_at', d3),
      ctx.db.from('content_items').select('id,title,status,created_at,programs!inner(key,name)').eq('league_id', id).in('status', ['approved', 'draft']).neq('programs.key', 'papo').gte('created_at', d2).order('created_at', { ascending: false }).limit(30),
      ctx.db.from('publications').select('id,scheduled_at,content_items(title),wa_groups(name)').eq('league_id', id).in('status', ['scheduled', 'pending']).order('scheduled_at', { ascending: true }).limit(10),
      ctx.db.from('publications').select('id', { count: 'exact', head: true }).eq('league_id', id).eq('status', 'sent').eq('mode', 'live').gte('sent_at', d7),
      ctx.db.from('wa_polls').select('id,question,created_at').gte('created_at', d7),
      ctx.db.from('wa_messages').select('coach_id,received_at').eq('league_id', id).gte('received_at', d7).limit(2000),
      ctx.db.from('wa_activity').select('sender_hash,coach_id,hour,messages').eq('league_id', id).gte('day', d7.slice(0, 10)).limit(5000),
      ctx.db.from('coaches').select('id,name').eq('league_id', id).eq('active', true),
    ]);
    const pollIds = ((polls.data ?? []) as Array<{ id: string }>).map((p) => p.id);
    const votes = pollIds.length ? ((await ctx.db.from('wa_poll_votes').select('poll_id,voter').in('poll_id', pollIds)).data ?? []) : [];

    const attention: Attention[] = [];
    for (const d of health.divisions)
      for (const l of d.late) attention.push({ kind: 'stale', level: 'err', title: `${d.name}: rodada ${l.round} sem resultado`, detail: `Os jogos de ${l.date ? l.date.split('-').reverse().slice(0, 2).join('/') : 'data passada'} ainda não foram capturados. Abra a tabela da liga no SM e toque no favorito.`, href: '#ajustes/liga', action: 'Como atualizar' });
    if (health.lastCapture && now - Date.parse(health.lastCapture) > 4 * 864e5)
      attention.push({ kind: 'stale', level: 'warn', title: 'Dados da liga desatualizados', detail: `Última captura há ${Math.floor((now - Date.parse(health.lastCapture)) / 864e5)} dias.`, href: '#ajustes/liga', action: 'Atualizar' });
    if (health.squadClubs < health.clubs)
      attention.push({ kind: 'squad', level: 'warn', title: `Elencos: ${health.squadClubs} de ${health.clubs} clubes capturados`, detail: 'Sem o elenco completo, notícias do futebol real não chegam ao técnico dono do jogador. Abra o elenco de cada clube no SM e toque no favorito.', href: '#ajustes/liga', action: 'Ver como' });
    const B = (bad.data ?? []) as unknown as Array<{ id: string; status: string; error: string | null; content_items: { title: string } | null }>;
    if (B.length) attention.push({ kind: 'blocked', level: 'err', title: `${B.length} envio${B.length > 1 ? 's' : ''} sem sair`, detail: B.slice(0, 3).map((b) => b.content_items?.title ?? 'Conteúdo').join(' · '), href: '#fila/envios', action: 'Reenviar' });
    if ((drafts.count ?? 0) > 0) attention.push({ kind: 'drafts', level: 'warn', title: `${drafts.count} rascunho${drafts.count! > 1 ? 's' : ''} parado${drafts.count! > 1 ? 's' : ''} há mais de 3 dias`, detail: 'Saem da lista principal da Fila automaticamente; continuam no histórico.', href: '#fila/aprovar', action: 'Revisar' });
    const wa = ctx.wa.status();
    if (wa.state !== 'connected') attention.push({ kind: 'whatsapp', level: 'err', title: 'WhatsApp desconectado', detail: 'Nada sai para o grupo até reconectar.', href: '#ajustes/whatsapp', action: 'Reconectar' });

    // participação da semana
    const A = (act.data ?? []) as Array<{ sender_hash: string; coach_id: string | null; hour: number; messages: number }>;
    const R = (replies.data ?? []) as Array<{ coach_id: string | null }>;
    const CO = (coaches.data ?? []) as Array<{ id: string; name: string }>;
    const activeCoaches = new Set([...A.filter((a) => a.coach_id).map((a) => a.coach_id!), ...R.filter((r) => r.coach_id).map((r) => r.coach_id!)]);
    const byHour = Array.from({ length: 24 }, (_, h) => A.filter((a) => a.hour === h).reduce((s, a) => s + a.messages, 0));
    // menções nos conteúdos publicados da semana: quem está sendo esquecido
    const pubs = must(await ctx.db.from('content_items').select('body').eq('league_id', id).eq('status', 'published').gte('updated_at', d7).limit(200), 'publicados') as Array<{ body: string }>;
    const mentions = CO.map((c) => ({ id: c.id, name: c.name, n: pubs.filter((p) => p.body.includes(`@${c.name}`)).length })).sort((a, b) => b.n - a.n);

    return {
      health,
      attention,
      ready: ((ready.data ?? []) as unknown as Array<{ id: string; title: string; status: string; created_at: string; programs: { key: string; name: string } }>).slice(0, 6),
      scheduled: sched.data ?? [],
      week: {
        sent: sent.count ?? 0,
        polls: pollIds.length,
        votes: votes.length,
        voters: new Set((votes as Array<{ voter: string }>).map((v) => v.voter)).size,
        replies: R.length,
        messages: A.reduce((s, a) => s + a.messages, 0),
        people: new Set(A.map((a) => a.sender_hash)).size,
        activeCoaches: activeCoaches.size,
        coaches: CO.length,
        bestHour: byHour.some((x) => x > 0) ? byHour.indexOf(Math.max(...byHour)) : null,
        byHour,
        mentions,
        tracking: A.length > 0,
      },
    };
  });
}
