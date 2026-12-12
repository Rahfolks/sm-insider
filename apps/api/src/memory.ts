import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from './auth.js';
import { must, type AppContext } from './context.js';

/*
 * Memória editorial: cada conteúdo salvo alimenta um "assunto" (confronto, clube, jogador, enquete).
 * Os geradores consultam a memória antes de escrever para dar continuidade e não repetir.
 */

export interface TopicInput {
  key: string;
  title: string;
  kind: string;
  coachIds?: string[];
  players?: string[];
  line?: string;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 220);

export async function recordTopic(ctx: AppContext, leagueId: string, t: TopicInput) {
  try {
    const { data: ex } = await ctx.db.from('editorial_topics').select('id,uses,last_lines,coach_ids,players').eq('league_id', leagueId).eq('key', t.key).maybeSingle();
    const line = t.line ? clean(t.line) : null;
    if (ex) {
      const lines = [...(line ? [line] : []), ...((ex.last_lines as string[]) ?? [])].slice(0, 8);
      await ctx.db
        .from('editorial_topics')
        .update({
          uses: (ex.uses as number) + 1,
          last_lines: lines,
          coach_ids: [...new Set([...((ex.coach_ids as string[]) ?? []), ...(t.coachIds ?? [])])],
          players: [...new Set([...((ex.players as string[]) ?? []), ...(t.players ?? [])])].slice(0, 20),
          last_used_at: new Date().toISOString(),
          status: 'aberto',
        })
        .eq('id', ex.id);
    } else {
      await ctx.db.from('editorial_topics').insert({ league_id: leagueId, key: t.key, title: t.title.slice(0, 120), kind: t.kind, coach_ids: t.coachIds ?? [], players: (t.players ?? []).slice(0, 20), uses: 1, last_lines: line ? [line] : [] });
    }
  } catch (e) {
    ctx.log.warn({ err: (e as Error).message }, 'memória editorial: falha ao gravar');
  }
}

/** Assuntos ligados a estes técnicos ou jogadores, do mais recente para o mais antigo. */
export async function topicsFor(ctx: AppContext, leagueId: string, f: { coachIds?: string[]; players?: string[]; keys?: string[]; days?: number; limit?: number }) {
  const since = new Date(Date.now() - (f.days ?? 45) * 864e5).toISOString();
  let q = ctx.db.from('editorial_topics').select('key,title,kind,coach_ids,players,uses,last_lines,last_used_at').eq('league_id', leagueId).gte('last_used_at', since).order('last_used_at', { ascending: false }).limit(f.limit ?? 8);
  const ors: string[] = [];
  if (f.coachIds?.length) ors.push(`coach_ids.ov.{${f.coachIds.join(',')}}`);
  if (f.players?.length) ors.push(`players.ov.{${f.players.map((p) => `"${p.replace(/"/g, '')}"`).join(',')}}`);
  if (f.keys?.length) ors.push(`key.in.(${f.keys.map((k) => `"${k}"`).join(',')})`);
  if (ors.length) q = q.or(ors.join(','));
  const { data } = await q;
  return (data ?? []) as Array<{ key: string; title: string; kind: string; coach_ids: string[]; players: string[]; uses: number; last_lines: string[]; last_used_at: string }>;
}

/** Linhas de memória para pôr no pacote de fatos do GPT. */
export async function memoryLines(ctx: AppContext, leagueId: string, f: { coachIds?: string[]; keys?: string[] }, max = 6): Promise<string[]> {
  const ts = await topicsFor(ctx, leagueId, { ...f, limit: 6 }).catch(() => []);
  const out: string[] = [];
  for (const t of ts) for (const l of t.last_lines.slice(0, 2)) if (out.length < max) out.push(`[${t.title}, ${t.last_used_at.slice(0, 10)}] ${l}`);
  return out;
}

/** Deriva o assunto de um conteúdo salvo (confronto, clube, enquete) e grava na memória. */
export async function rememberContent(ctx: AppContext, leagueId: string, c: { program: string; title: string; body: string; scope: Record<string, unknown>; data: Record<string, unknown> }) {
  const topic = c.data.topic as TopicInput | undefined;
  const firstLine = c.body.split('\n').map((l) => l.replace(/[*_]/g, '').trim()).find((l) => l.length > 20) ?? c.title;
  if (topic?.key) return recordTopic(ctx, leagueId, { ...topic, line: topic.line ?? firstLine });
  const matchId = typeof c.scope.matchId === 'string' ? c.scope.matchId : null;
  if (matchId) {
    const { data: m } = await ctx.db.from('matches').select('home_club_id,away_club_id,home:clubs!matches_home_club_id_fkey(name,sm_club_id),away:clubs!matches_away_club_id_fkey(name,sm_club_id)').eq('league_id', leagueId).eq('sm_match_id', Number(matchId)).maybeSingle();
    if (m) {
      const ids = [m.home_club_id as string, m.away_club_id as string].sort();
      const { data: ten } = await ctx.db.from('club_tenures').select('coach_id,club_id').in('club_id', ids).is('ended_at', null);
      const home = (m as unknown as { home: { name: string } }).home?.name ?? '';
      const away = (m as unknown as { away: { name: string } }).away?.name ?? '';
      return recordTopic(ctx, leagueId, { key: `confronto:${ids.join('-')}`, title: `${home} × ${away}`, kind: 'confronto', coachIds: (ten ?? []).map((t) => t.coach_id as string), line: `${c.title}: ${firstLine}` });
    }
  }
  const club = typeof c.scope.club === 'string' && c.scope.club && c.scope.club !== '*' ? c.scope.club : null;
  if (club) {
    const { data: cl } = await ctx.db.from('clubs').select('id,name').eq('league_id', leagueId).eq('sm_club_id', Number(club)).maybeSingle();
    if (cl) {
      const { data: ten } = await ctx.db.from('club_tenures').select('coach_id').eq('club_id', cl.id).is('ended_at', null);
      return recordTopic(ctx, leagueId, { key: `clube:${cl.id}`, title: cl.name as string, kind: 'clube', coachIds: (ten ?? []).map((t) => t.coach_id as string), line: `${c.title}: ${firstLine}` });
    }
  }
  const poll = c.data.poll as { question?: string } | undefined;
  if (poll?.question) return recordTopic(ctx, leagueId, { key: `enquete:${poll.question.toLowerCase().replace(/[^a-z0-9à-ú]+/g, '-').slice(0, 60)}`, title: poll.question, kind: 'enquete', line: poll.question });
}

export function registerMemory(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/memory', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const { data } = await ctx.db.from('editorial_topics').select('id,key,title,kind,status,uses,last_lines,last_used_at,coach_ids').eq('league_id', id).order('last_used_at', { ascending: false }).limit(60);
    return { items: data ?? [] };
  });
  app.patch('/leagues/:id/memory/:tid', async (req) => {
    const { id, tid } = req.params as { id: string; tid: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ status: z.enum(['aberto', 'esfriou', 'encerrado']) }).parse(req.body);
    must(await ctx.db.from('editorial_topics').update({ status: b.status }).eq('id', tid).eq('league_id', id), 'assunto');
    return { ok: true };
  });
}
