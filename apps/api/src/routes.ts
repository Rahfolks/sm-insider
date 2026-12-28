import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { dedupeKey, PROGRAMS, TONES, type GenScope, type Tone } from '@sm/core';
import { authenticate, HttpError, requireRole, requireSuperadmin, type AuthedUser } from './auth.js';
import { activity, must, type AppContext } from './context.js';
import { createArtwork, draftContent, recentPhrases, saveContent } from './content.js';
import { loadLeagueView } from './leagueView.js';
import { coachQuotes } from './quotes.js';
import { newsForContent } from './trends.js';
import { processPublication } from './publisher.js';
import { syncLeague, type LeagueRow } from './sync.js';
import { aiEnabled } from './env.js';

const parse = <T,>(schema: z.ZodType<T>, v: unknown): T => {
  const r = schema.safeParse(v);
  if (!r.success) throw new HttpError(400, r.error.issues.map((i) => `${i.path.join('.') || 'corpo'}: ${i.message}`).join('; '), 'invalid');
  return r.data;
};

const Scope = z.object({ division: z.string().optional(), matchId: z.string().optional(), quoteIds: z.array(z.number()).optional(), club: z.string().max(20).optional(), mode: z.enum(['pre', 'pos', 'resposta']).optional(), newsId: z.string().uuid().optional(), digest: z.boolean().optional() });
const Tone = z.enum(TONES);

export function registerRoutes(app: FastifyInstance, ctx: AppContext) {
  const user = (req: FastifyRequest) => authenticate(ctx, req);

  const getLeague = async (id: string): Promise<LeagueRow> => {
    const { data, error } = await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone').eq('id', id).maybeSingle();
    if (error) throw new HttpError(500, error.message);
    if (!data) throw new HttpError(404, 'Liga não encontrada.');
    return data as LeagueRow;
  };

  const contentLeague = async (contentId: string) => {
    const { data } = await ctx.db.from('content_items').select('id,league_id,status,title,body,scope,data_snapshot').eq('id', contentId).maybeSingle();
    if (!data) throw new HttpError(404, 'Conteúdo não encontrado.');
    return data as { id: string; league_id: string; status: string; title: string; body: string; scope: GenScope; data_snapshot: Record<string, unknown> };
  };

  /** Converte ids de falas destacadas em citações para o gerador da Resenha. */
  const quotesFor = async (leagueId: string, ids: number[] = []) => {
    if (!ids.length) return [];
    const rows = must(
      await ctx.db.from('wa_messages').select('id,text,hidden,coaches(name,club_tenures(ended_at,clubs(name)))').eq('league_id', leagueId).in('id', ids),
      'falas',
    ) as unknown as Array<{ id: number; text: string; hidden: boolean; coaches: { name: string; club_tenures: Array<{ ended_at: string | null; clubs: { name: string } }> } | null }>;
    return rows
      .filter((r) => !r.hidden)
      .map((r) => ({ coach: r.coaches?.name ?? 'Treinador', club: (r.coaches?.club_tenures?.find((t) => !t.ended_at) ?? r.coaches?.club_tenures?.[0])?.clubs?.name ?? '', text: r.text }));
  };

  /* ---------------- público ---------------- */
  app.get('/health', async () => ({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    whatsapp: { driver: ctx.wa.kind, state: ctx.wa.status().state },
    ai: aiEnabled(ctx.env),
    officialSend: ctx.env.ALLOW_OFFICIAL_SEND,
  }));

  /* ---------------- sessão ---------------- */
  app.get('/me', async (req) => {
    const u = await user(req);
    const leagues = u.memberships.length
      ? must(await ctx.db.from('leagues').select('id,name,slug,game_world_id,season,timezone,branding').in('id', u.memberships.map((m) => m.league_id)), 'ligas')
      : [];
    return { id: u.id, email: u.email, isSuperadmin: u.isSuperadmin, memberships: u.memberships, leagues };
  });

  app.get('/programs', async () => ({ programs: PROGRAMS, tones: TONES, ai: aiEnabled(ctx.env) }));

  /* ---------------- dados da liga ---------------- */
  app.get('/leagues/:id/view', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'coach');
    return loadLeagueView(ctx, await getLeague(id));
  });

  app.post('/leagues/:id/sync', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    requireRole(u, id, 'league_admin');
    const force = (req.query as { force?: string }).force === 'true';
    const runs = await syncLeague(ctx, await getLeague(id), { force, actorId: u.id });
    return { runs, message: runs.length ? undefined : 'Nenhum snapshot novo da extensão desde a última sincronização.' };
  });

  app.get('/leagues/:id/sync', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'league_admin');
    return { runs: must(await ctx.db.from('sync_runs').select('*').eq('league_id', id).order('started_at', { ascending: false }).limit(20), 'sync') };
  });

  /* ---------------- conteúdo ---------------- */
  app.post('/leagues/:id/content/preview', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'editor');
    const b = parse(z.object({ program: z.string(), scope: Scope, tone: Tone, ai: z.boolean().default(false) }), req.body);
    const view = await loadLeagueView(ctx, await getLeague(id));
    const avoid = await recentPhrases(ctx, id);
    const scope: GenScope = { ...b.scope, quotes: await quotesFor(id, b.scope.quoteIds), avoid };
    // Cara a Cara e Pós-jogo usam as falas reais dos técnicos do confronto
    if (b.program === 'giro_europeu') scope.news = await newsForContent(ctx, id, b.scope.newsId);
    if ((b.scope.matchId && (b.program === 'cara_a_cara' || b.program === 'pos_jogo')) || ['deu_zebra', 'var_da_resenha', 'plantao_da_zoeira'].includes(b.program)) scope.duelQuotes = await coachQuotes(ctx, id, view);
    return draftContent(ctx, view, b.program, scope, b.tone as Tone, b.ai ?? false, id);
  });

  app.post('/leagues/:id/content', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    requireRole(u, id, 'editor');
    const b = parse(
      z.object({ program: z.string(), scope: Scope, tone: Tone, title: z.string().min(3).max(200), body: z.string().min(10).max(4000), data: z.record(z.unknown()).default({}), missing: z.array(z.unknown()).default([]) }),
      req.body,
    );
    const saved = await saveContent(ctx, await getLeague(id), { ...b, data: b.data ?? {}, missing: b.missing ?? [], tone: b.tone as Tone, actorId: u.id });
    return { id: saved.id };
  });

  app.get('/leagues/:id/content', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    const role = requireRole(u, id, 'coach');
    const status = (req.query as { status?: string }).status;
    let q = ctx.db.from('content_items').select('id,status,title,body,tone,scope,created_at,approved_at,programs(key,name),publications(id,status,mode,sent_at,scheduled_at,wa_groups(name)),artworks(storage_path,status,created_at)').eq('league_id', id).order('created_at', { ascending: false }).limit(60);
    if (role === 'coach') q = q.eq('status', 'published');
    else if (status) q = q.eq('status', status);
    const items = must(await q, 'conteúdos') as Array<Record<string, unknown> & { artworks?: Array<{ storage_path: string | null; status: string; created_at: string }> }>;
    // última arte pronta de cada conteúdo, com URL assinada (uma chamada para todas)
    const latest = items.map((it) => (it.artworks ?? []).filter((a) => a.status === 'ready' && a.storage_path).sort((x, y) => y.created_at.localeCompare(x.created_at))[0]?.storage_path ?? null);
    const paths = latest.filter((x): x is string => !!x);
    const signed = paths.length ? ((await ctx.db.storage.from('artworks').createSignedUrls(paths, 3600)).data ?? []) : [];
    const urlOf = new Map(signed.map((x) => [x.path, x.signedUrl]));
    return { items: items.map(({ artworks: _a, ...it }, i) => ({ ...it, art_url: latest[i] ? (urlOf.get(latest[i]!) ?? null) : null })) };
  });

  app.patch('/content/:cid', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await user(req);
    const c = await contentLeague(cid);
    requireRole(u, c.league_id, 'editor');
    if (c.status === 'published') throw new HttpError(409, 'Conteúdo já publicado não pode ser editado. Gere uma nova versão.');
    const b = parse(z.object({ title: z.string().min(3).max(200), body: z.string().min(10).max(12000) }), req.body);
    const last = must(await ctx.db.from('content_versions').select('version').eq('content_id', cid).order('version', { ascending: false }).limit(1), 'versões') as Array<{ version: number }>;
    const version = (last[0]?.version ?? 0) + 1;
    must(await ctx.db.from('content_versions').insert({ league_id: c.league_id, content_id: cid, version, title: b.title, body: b.body, edited_by: u.id }), 'versão');
    // editar um aprovado volta para rascunho: precisa de nova aprovação
    must(await ctx.db.from('content_items').update({ title: b.title, body: b.body, status: 'draft', approved_by: null, approved_at: null, updated_at: new Date().toISOString() }).eq('id', cid), 'edição');
    await activity(ctx, { leagueId: c.league_id, actorId: u.id, action: 'content.edited', entity: 'content_items', entityId: cid, metadata: { version } });
    return { id: cid, version, status: 'draft' };
  });

  /** Atualiza o texto de um conteúdo com os dados de agora (mesmo quadro, mesmo jogo). A arte fica; refaça se quiser. */
  app.post('/content/:cid/refresh', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await user(req);
    const c = await contentLeague(cid);
    requireRole(u, c.league_id, 'editor');
    if (c.status === 'published') throw new HttpError(409, 'Conteúdo já publicado. Gere um novo para atualizar.');
    const row = must(await ctx.db.from('content_items').select('scope,tone,data_snapshot,programs(key)').eq('id', cid).single(), 'conteúdo') as unknown as { scope: Record<string, unknown> | null; tone: string; data_snapshot: Record<string, unknown> | null; programs: { key: string } };
    const league = must(await ctx.db.from('leagues').select('*').eq('id', c.league_id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const sc = (row.scope ?? {}) as GenScope;
    const scope: GenScope = { ...sc, matchId: sc.matchId ?? (typeof row.data_snapshot?.match === 'string' ? row.data_snapshot.match : undefined), mode: sc.mode ?? (row.data_snapshot?.mode as GenScope['mode']) };
    const d = await draftContent(ctx, view, row.programs.key, scope, row.tone as Tone, false, c.league_id);
    if (!d.result.ok) throw new HttpError(422, d.result.reason ?? 'Não foi possível atualizar com os dados atuais.');
    const last = must(await ctx.db.from('content_versions').select('version').eq('content_id', cid).order('version', { ascending: false }).limit(1), 'versões') as Array<{ version: number }>;
    const version = (last[0]?.version ?? 0) + 1;
    must(await ctx.db.from('content_versions').insert({ league_id: c.league_id, content_id: cid, version, title: d.result.title, body: d.result.body, edited_by: u.id }), 'versão');
    must(await ctx.db.from('content_items').update({ title: d.result.title, body: d.result.body, data_snapshot: { ...(row.data_snapshot ?? {}), ...d.result.data }, status: 'draft', approved_by: null, approved_at: null, updated_at: new Date().toISOString() }).eq('id', cid), 'atualização');
    await activity(ctx, { leagueId: c.league_id, actorId: u.id, action: 'content.refreshed', entity: 'content_items', entityId: cid, metadata: { version } });
    return { id: cid, version, title: d.result.title, body: d.result.body, note: d.ai?.note ?? null };
  });

  app.post('/content/:cid/approve', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await user(req);
    const c = await contentLeague(cid);
    requireRole(u, c.league_id, 'league_admin');
    if (!['draft', 'in_review'].includes(c.status)) throw new HttpError(409, `Conteúdo está como "${c.status}".`);
    must(await ctx.db.from('content_items').update({ status: 'approved', approved_by: u.id, approved_at: new Date().toISOString() }).eq('id', cid), 'aprovação');
    await activity(ctx, { leagueId: c.league_id, actorId: u.id, action: 'content.approved', entity: 'content_items', entityId: cid });
    return { id: cid, status: 'approved' };
  });

  app.post('/content/:cid/reject', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await user(req);
    const c = await contentLeague(cid);
    requireRole(u, c.league_id, 'league_admin');
    must(await ctx.db.from('content_items').update({ status: 'rejected' }).eq('id', cid), 'rejeição');
    await activity(ctx, { leagueId: c.league_id, actorId: u.id, action: 'content.rejected', entity: 'content_items', entityId: cid });
    return { id: cid, status: 'rejected' };
  });

  app.post('/content/:cid/art', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await user(req);
    const c = await contentLeague(cid);
    requireRole(u, c.league_id, 'editor');
    const league = await getLeague(c.league_id);
    const ai = (req.body as { ai?: boolean } | null)?.ai ?? false; // padrão: pôster gráfico, sem foto de IA
    return createArtwork(ctx, league, cid, await loadLeagueView(ctx, league), { ai });
  });

  app.get('/content/:cid/art', async (req) => {
    const { cid } = req.params as { cid: string };
    const c = await contentLeague(cid);
    requireRole(await user(req), c.league_id, 'coach');
    const { data } = await ctx.db.from('artworks').select('storage_path').eq('content_id', cid).eq('status', 'ready').order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (!data?.storage_path) return { signedUrl: null };
    const s = await ctx.db.storage.from('artworks').createSignedUrl(data.storage_path as string, 3600);
    return { signedUrl: s.data?.signedUrl ?? null };
  });

  /* ---------------- publicação ---------------- */
  app.post('/content/:cid/publish', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await user(req);
    const c = await contentLeague(cid);
    const b = parse(z.object({ groupId: z.string().uuid(), mode: z.enum(['simulation', 'live']).default('simulation'), scheduledAt: z.string().datetime().optional(), withArt: z.boolean().default(true) }), req.body);
    const g = must(await ctx.db.from('wa_groups').select('id,kind,name,league_id').eq('id', b.groupId).single(), 'grupo') as { id: string; kind: string; name: string; league_id: string };
    // grupo oficial em modo real exige administrador da liga; teste/simulação, editor
    requireRole(u, c.league_id, g.kind === 'official' && b.mode === 'live' ? 'league_admin' : 'editor');
    if (b.scheduledAt && new Date(b.scheduledAt) < new Date(Date.now() - 60_000)) throw new HttpError(400, 'O horário de agendamento precisa estar no futuro.');
    const last = must(await ctx.db.from('content_versions').select('version').eq('content_id', cid).order('version', { ascending: false }).limit(1), 'versões') as Array<{ version: number }>;
    // um envio que foi bloqueado ou falhou (ex.: limite do dia) não impede tentar de novo
    await ctx.db.from('publications').delete().eq('dedupe_key', dedupeKey(cid, b.groupId, last[0]?.version ?? 1) + (b.mode === 'simulation' ? ':sim' : '')).in('status', ['blocked', 'failed']);
    const ins = await ctx.db
      .from('publications')
      .insert({
        league_id: c.league_id,
        content_id: cid,
        group_id: b.groupId,
        mode: b.mode,
        status: b.scheduledAt ? 'scheduled' : 'pending',
        scheduled_at: b.scheduledAt ?? null,
        with_art: b.withArt,
        dedupe_key: dedupeKey(cid, b.groupId, last[0]?.version ?? 1) + (b.mode === 'simulation' ? ':sim' : ''),
        created_by: u.id,
      })
      .select('id')
      .single();
    if (ins.error) {
      if (ins.error.code === '23505') throw new HttpError(409, 'Este conteúdo já foi enviado (ou está na fila) para esse grupo.', 'duplicate');
      throw new HttpError(422, ins.error.message, 'blocked');
    }
    const pubId = (ins.data as { id: string }).id;
    if (b.scheduledAt) {
      must(await ctx.db.from('content_items').update({ status: 'scheduled' }).eq('id', cid), 'agendamento');
      await activity(ctx, { leagueId: c.league_id, actorId: u.id, action: 'publication.scheduled', entity: 'publications', entityId: pubId, metadata: { group: g.name, at: b.scheduledAt, mode: b.mode } });
      return { id: pubId, status: 'scheduled' };
    }
    return { id: pubId, ...(await processPublication(ctx, pubId)) };
  });

  /** Aprova e agenda vários conteúdos para o mesmo grupo, espaçados (ex.: pós-jogo da rodada). */
  app.post('/leagues/:id/content/publish-batch', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    requireRole(u, id, 'league_admin');
    const b = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(20), groupId: z.string().uuid(), mode: z.enum(['simulation', 'live']).default('live'), spacingMin: z.number().int().min(1).max(30).default(3) }), req.body);
    const g = must(await ctx.db.from('wa_groups').select('id,name,league_id,allowed').eq('id', b.groupId).single(), 'grupo') as { id: string; name: string; league_id: string; allowed: boolean };
    if (g.league_id !== id) throw new HttpError(400, 'Grupo de outra liga.');
    if (!g.allowed) throw new HttpError(409, `O grupo ${g.name} não está liberado para envio.`);
    const out: Array<{ id: string; status: string; error?: string }> = [];
    let i = 0;
    for (const cid of b.ids) {
      try {
        const c = await contentLeague(cid);
        if (c.league_id !== id) throw new HttpError(400, 'Conteúdo de outra liga.');
        if (['draft', 'in_review'].includes(c.status)) {
          must(await ctx.db.from('content_items').update({ status: 'approved', approved_by: u.id, approved_at: new Date().toISOString() }).eq('id', cid), 'aprovação');
        }
        const at = new Date(Date.now() + 15_000 + i * (b.spacingMin ?? 3) * 60_000).toISOString();
        const last = must(await ctx.db.from('content_versions').select('version').eq('content_id', cid).order('version', { ascending: false }).limit(1), 'versões') as Array<{ version: number }>;
        await ctx.db.from('publications').delete().eq('dedupe_key', dedupeKey(cid, g.id, last[0]?.version ?? 1) + (b.mode === 'simulation' ? ':sim' : '')).in('status', ['blocked', 'failed']);
        const ins = await ctx.db.from('publications').insert({
          league_id: id,
          content_id: cid,
          group_id: g.id,
          mode: b.mode,
          status: 'scheduled',
          scheduled_at: at,
          dedupe_key: dedupeKey(cid, g.id, last[0]?.version ?? 1) + (b.mode === 'simulation' ? ':sim' : ''),
          created_by: u.id,
        });
        if (ins.error) throw new Error(ins.error.code === '23505' ? 'já enviado para esse grupo' : ins.error.message);
        must(await ctx.db.from('content_items').update({ status: 'scheduled' }).eq('id', cid), 'agendamento');
        out.push({ id: cid, status: 'scheduled' });
        i++;
      } catch (e) {
        out.push({ id: cid, status: 'error', error: (e as Error).message });
      }
    }
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'publication.batch', entity: 'publications', metadata: { group: g.name, scheduled: i, mode: b.mode } });
    return { items: out, scheduled: i };
  });

  /** Liga/desliga o pós-jogo automático da liga. */
  app.patch('/leagues/:id/settings', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    requireRole(u, id, 'league_admin');
    const b = parse(z.object({ auto_pos_jogo: z.boolean().optional(), max_sends_per_day: z.number().int().min(1).max(200).optional(), auto_diario: z.enum(['off', 'fila', 'enviar']).optional(), auto_resenha: z.enum(['off', 'fila', 'enviar']).optional(), auto_respostas: z.boolean().optional() }), req.body);
    must(await ctx.db.from('leagues').update(b).eq('id', id), 'configuração');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'league.settings', entity: 'leagues', entityId: id, metadata: b });
    return { ok: true };
  });

  /** Roda a resenha automática agora (mesma regra do pós-sincronização). */
  app.post('/leagues/:id/resenha/run', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'league_admin');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga');
    const { autoResenha } = await import('./resenhaAuto.js');
    return { created: await autoResenha(ctx, league as never) };
  });

  app.get('/leagues/:id/settings', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'editor');
    return must(await ctx.db.from('leagues').select('auto_pos_jogo,allow_official_send,max_sends_per_day,auto_diario,auto_resenha,auto_respostas').eq('id', id).single(), 'configuração');
  });

  app.get('/leagues/:id/publications', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'editor');
    return { items: must(await ctx.db.from('publications').select('id,status,mode,scheduled_at,sent_at,error,created_at,wa_groups(name,kind),content_items(title,programs(name))').eq('league_id', id).order('created_at', { ascending: false }).limit(100), 'publicações') };
  });

  app.post('/publications/:pid/cancel', async (req) => {
    const { pid } = req.params as { pid: string };
    const u = await user(req);
    const p = must(await ctx.db.from('publications').select('id,league_id,status').eq('id', pid).single(), 'publicação') as { id: string; league_id: string; status: string };
    requireRole(u, p.league_id, 'editor');
    if (!['pending', 'scheduled'].includes(p.status)) throw new HttpError(409, 'Só é possível cancelar envios que ainda não saíram.');
    must(await ctx.db.from('publications').update({ status: 'cancelled' }).eq('id', pid).in('status', ['pending', 'scheduled']), 'cancelamento');
    await activity(ctx, { leagueId: p.league_id, actorId: u.id, action: 'publication.cancelled', entity: 'publications', entityId: pid });
    return { id: pid, status: 'cancelled' };
  });

  /** Reenviar um envio bloqueado ou que falhou: volta para a fila e passa de novo por todas as travas. */
  app.post('/publications/:pid/retry', async (req) => {
    const { pid } = req.params as { pid: string };
    const u = await user(req);
    const p = must(await ctx.db.from('publications').select('id,league_id,status,content_id').eq('id', pid).single(), 'publicação') as { id: string; league_id: string; status: string; content_id: string };
    requireRole(u, p.league_id, 'editor');
    if (!['blocked', 'failed'].includes(p.status)) throw new HttpError(409, 'Só dá para reenviar um envio bloqueado ou que falhou.');
    must(await ctx.db.from('publications').update({ status: 'pending', error: null, scheduled_at: null }).eq('id', pid).in('status', ['blocked', 'failed']), 'reenvio');
    await ctx.db.from('content_items').update({ status: 'scheduled' }).eq('id', p.content_id).in('status', ['approved', 'scheduled']);
    await activity(ctx, { leagueId: p.league_id, actorId: u.id, action: 'publication.retry', entity: 'publications', entityId: pid });
    return { id: pid, status: 'pending' };
  });

  /* ---------------- grupos e WhatsApp ---------------- */
  app.get('/leagues/:id/groups', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'editor');
    return { items: must(await ctx.db.from('wa_groups').select('id,name,kind,allowed,listen,jid,created_at').eq('league_id', id).order('kind', { ascending: false }), 'grupos') };
  });

  app.patch('/groups/:gid', async (req) => {
    const { gid } = req.params as { gid: string };
    const u = await user(req);
    requireSuperadmin(u);
    const b = parse(z.object({ jid: z.string().regex(/@g\.us$/).nullable().optional(), allowed: z.boolean().optional(), listen: z.boolean().optional(), kind: z.enum(['official', 'test']).optional(), name: z.string().min(2).optional() }), req.body);
    const cur = must(await ctx.db.from('wa_groups').select('id,league_id,jid').eq('id', gid).single(), 'grupo') as { league_id: string; jid: string | null };
    const patch: Record<string, unknown> = { ...b };
    if (b.jid !== undefined && b.jid !== cur.jid) {
      if (b.jid) {
        const dup = must(await ctx.db.from('wa_groups').select('name').eq('league_id', cur.league_id).eq('jid', b.jid).neq('id', gid), 'duplicado') as Array<{ name: string }>;
        if (dup.length) throw new HttpError(409, `Este grupo do WhatsApp já está cadastrado como "${dup[0]!.name}".`);
        // o cadastro passa a ter o nome real do grupo, para nunca aparecer um nome trocado
        const real = ctx.wa.status().state === 'connected' ? (await ctx.wa.listGroups()).find((x) => x.jid === b.jid) : undefined;
        if (real?.name) patch.name = real.name;
      }
      // trocou o grupo: envio e captura voltam a ficar bloqueados até nova liberação
      patch.allowed = false;
      patch.listen = false;
    }
    const g = must(await ctx.db.from('wa_groups').update(patch).eq('id', gid).select('id,league_id,name,kind,allowed,listen,jid').single(), 'grupo') as { league_id: string };
    await activity(ctx, { leagueId: g.league_id, actorId: u.id, action: 'group.updated', entity: 'wa_groups', entityId: gid, metadata: b });
    return g;
  });

  app.post('/leagues/:id/groups', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    requireSuperadmin(u);
    const b = parse(z.object({ name: z.string().min(2), kind: z.enum(['official', 'test']), jid: z.string().regex(/@g\.us$/).nullable().optional() }), req.body);
    if (b.jid) {
      const dup = must(await ctx.db.from('wa_groups').select('name').eq('league_id', id).eq('jid', b.jid), 'duplicado') as Array<{ name: string }>;
      if (dup.length) throw new HttpError(409, `Este grupo do WhatsApp já está cadastrado como "${dup[0]!.name}".`);
    }
    // grupo novo nasce bloqueado; liberar é um passo explícito
    const g = must(await ctx.db.from('wa_groups').insert({ league_id: id, name: b.name, kind: b.kind, jid: b.jid ?? null, allowed: false, listen: false }).select('*').single(), 'grupo');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'group.created', entity: 'wa_groups', metadata: b });
    return g;
  });

  app.get('/whatsapp/status', async (req) => {
    requireSuperadmin(await user(req));
    return ctx.wa.status();
  });
  app.post('/whatsapp/start', async (req) => {
    const u = await user(req);
    requireSuperadmin(u);
    if (ctx.wa.kind === 'simulated') throw new HttpError(409, 'O servidor está em modo simulado (WHATSAPP_DRIVER=simulated). Configure baileys para conectar um número.');
    await ctx.wa.start();
    await activity(ctx, { leagueId: null, actorId: u.id, action: 'whatsapp.start' });
    return ctx.wa.status();
  });
  app.post('/whatsapp/stop', async (req) => {
    const u = await user(req);
    requireSuperadmin(u);
    await ctx.wa.stop();
    await activity(ctx, { leagueId: null, actorId: u.id, action: 'whatsapp.stop' });
    return ctx.wa.status();
  });
  app.get('/whatsapp/groups', async (req) => {
    requireSuperadmin(await user(req));
    return { items: await ctx.wa.listGroups() };
  });

  /* ---------------- resenha ---------------- */
  app.get('/leagues/:id/resenha', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'editor');
    const items = must(
      await ctx.db
        .from('wa_messages')
        .select('id,text,hidden,received_at,reply_to_message_id,quoted_publication_id,coaches(name,club_tenures(clubs(name))),publications(content_items(title,programs(name)))')
        .eq('league_id', id)
        .order('received_at', { ascending: false })
        .limit(200),
      'resenha',
    );
    return { items };
  });
  app.patch('/resenha/:mid', async (req) => {
    const { mid } = req.params as { mid: string };
    const u = await user(req);
    const m = must(await ctx.db.from('wa_messages').select('id,league_id').eq('id', Number(mid)).single(), 'fala') as { league_id: string };
    requireRole(u, m.league_id, 'editor');
    const b = parse(z.object({ hidden: z.boolean() }), req.body);
    must(await ctx.db.from('wa_messages').update({ hidden: b.hidden }).eq('id', Number(mid)), 'moderação');
    await activity(ctx, { leagueId: m.league_id, actorId: u.id, action: b.hidden ? 'resenha.hidden' : 'resenha.restored', entity: 'wa_messages', entityId: mid });
    return { id: Number(mid), hidden: b.hidden };
  });

  /* ---------------- autopilot ---------------- */
  app.get('/leagues/:id/autopilot', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'league_admin');
    const [state, rules] = await Promise.all([
      ctx.db.from('autopilot_state').select('*').eq('league_id', id).maybeSingle(),
      ctx.db.from('autopilot_rules').select('id,weekday,run_at,enabled,max_per_day,group_id,programs(key,name)').eq('league_id', id).order('weekday'),
    ]);
    return { state: state.data, rules: must(rules, 'regras') };
  });
  app.put('/leagues/:id/autopilot', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    requireRole(u, id, 'league_admin');
    const b = parse(z.object({ mode: z.enum(['off', 'paused', 'test', 'awaiting_approval', 'active']) }), req.body);
    // Mesmo em "active", grupos oficiais seguem travados enquanto ALLOW_OFFICIAL_SEND=false (guard + trigger no banco).
    must(await ctx.db.from('autopilot_state').upsert({ league_id: id, mode: b.mode, kill_switch_at: null, updated_by: u.id, updated_at: new Date().toISOString() }), 'autopilot');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'autopilot.mode', entity: 'autopilot_state', metadata: b });
    return { mode: b.mode };
  });
  app.post('/leagues/:id/autopilot/kill', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    requireRole(u, id, 'editor');
    must(await ctx.db.from('autopilot_state').upsert({ league_id: id, mode: 'paused', kill_switch_at: new Date().toISOString(), updated_by: u.id }), 'kill switch');
    const cancelled = must(await ctx.db.from('publications').update({ status: 'cancelled', error: 'Interrupção emergencial' }).eq('league_id', id).in('status', ['pending', 'scheduled']).select('id'), 'cancelar fila') as unknown[];
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'autopilot.kill_switch', metadata: { cancelled: cancelled.length } });
    return { mode: 'paused', cancelled: cancelled.length };
  });
  app.put('/leagues/:id/autopilot/rules', async (req) => {
    const { id } = req.params as { id: string };
    const u = await user(req);
    requireRole(u, id, 'league_admin');
    const b = parse(
      z.object({ rules: z.array(z.object({ program: z.string(), weekday: z.number().int().min(0).max(6), runAt: z.string().regex(/^\d{2}:\d{2}$/), groupId: z.string().uuid().nullable(), enabled: z.boolean() })).max(30) }),
      req.body,
    );
    const progs = must(await ctx.db.from('programs').select('id,key'), 'programas') as Array<{ id: string; key: string }>;
    const pid = new Map(progs.map((p) => [p.key, p.id]));
    must(await ctx.db.from('autopilot_rules').delete().eq('league_id', id), 'limpar regras');
    const rows = b.rules.filter((r) => pid.has(r.program)).map((r) => ({ league_id: id, program_id: pid.get(r.program)!, weekday: r.weekday, run_at: r.runAt, group_id: r.groupId, enabled: r.enabled }));
    if (rows.length) must(await ctx.db.from('autopilot_rules').insert(rows), 'regras');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'autopilot.rules', metadata: { count: rows.length } });
    return { count: rows.length };
  });

  /* ---------------- atividades ---------------- */
  app.get('/leagues/:id/activity', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await user(req), id, 'league_admin');
    return { items: must(await ctx.db.from('activity_log').select('id,action,entity,entity_id,metadata,created_at,profiles(display_name)').eq('league_id', id).order('created_at', { ascending: false }).limit(150), 'atividades') };
  });
}

export type { AuthedUser };
