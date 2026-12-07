import { buildPapo, dedupeKey, PAPO_LABEL, zonedParts, zonedToUtc, type PapoItem } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { recentPhrases, saveContent } from './content.js';
import { activity, must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { processPublication } from './publisher.js';
import type { LeagueRow } from './sync.js';

/*
 * Resenha do dia: às 8h (fuso da liga) o app monta a pauta com 3 mensagens curtas de conversa.
 * Nada sai sem aprovação: o admin aprova a pauta inteira com um toque e cada mensagem é
 * agendada no seu horário. Nunca entre 23h e 8h.
 */

const PAUTA_HOUR = 8 * 60;
const QUIET_FROM = 23 * 60;
const prefix = (leagueId: string, date: string) => `papo:${leagueId}:${date}`;

type Row = { id: string; status: string; title: string; body: string; data_snapshot: Record<string, unknown>; external_key: string; created_at: string; publications?: Array<{ id: string; status: string; scheduled_at: string | null; sent_at: string | null; mode: string; wa_groups: { name: string } | null }> };

async function pauta(ctx: AppContext, leagueId: string, date: string): Promise<Row[]> {
  const rows = must(
    await ctx.db
      .from('content_items')
      .select('id,status,title,body,data_snapshot,external_key,created_at,publications(id,status,scheduled_at,sent_at,mode,wa_groups(name))')
      .eq('league_id', leagueId)
      .like('external_key', `${prefix(leagueId, date)}:%`)
      .neq('status', 'rejected')
      .order('created_at'),
    'pauta',
  ) as unknown as Row[];
  return rows.sort((a, b) => String(a.data_snapshot.slot).localeCompare(String(b.data_snapshot.slot)));
}

async function saveItem(ctx: AppContext, league: LeagueRow, date: string, it: PapoItem, phrases: string[], suffix: string) {
  return saveContent(ctx, league, {
    program: 'papo',
    scope: {},
    tone: 'informal',
    title: `Resenha do dia · ${it.slot} · ${PAPO_LABEL[it.kind]}`,
    body: it.text,
    data: { papo: true, plain: true, kind: it.kind, slot: it.slot, date, poll: it.poll, phrases },
    missing: [],
    externalKey: `${prefix(league.id, date)}:${it.slot}${suffix}`,
  });
}

/** Cria a pauta do dia se ainda não existir (ou refaz, com force). */
export async function createPauta(ctx: AppContext, league: LeagueRow, date: string, force = false): Promise<number> {
  const existing = await pauta(ctx, league.id, date);
  if (existing.length && !force) return 0;
  if (force) {
    const drafts = existing.filter((r) => r.status === 'draft').map((r) => r.id);
    if (drafts.length) must(await ctx.db.from('content_items').update({ status: 'rejected' }).in('id', drafts), 'descartar pauta');
  }
  const keep = force ? existing.filter((r) => r.status !== 'draft').map((r) => String(r.data_snapshot.slot)) : [];
  const view = await loadLeagueView(ctx, league);
  const r = buildPapo(view, { seed: Date.now() ^ Math.floor(Math.random() * 1e9), avoid: await recentPhrases(ctx, league.id), today: date });
  let n = 0;
  for (const it of r.items) {
    if (keep.includes(it.slot)) continue;
    const s = await saveItem(ctx, league, date, it, r.phrases, force ? `:v${Date.now().toString(36)}` : '');
    if (s.created) n++;
  }
  if (n) await activity(ctx, { leagueId: league.id, action: 'papo.pauta', entity: 'content_items', metadata: { date, items: n, force } });
  return n;
}

/** Job: às 8h monta a pauta das ligas com a Resenha do dia ligada. */
export async function runPapo(ctx: AppContext): Promise<void> {
  const leagues = must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone,papo_auto').eq('papo_auto', true), 'ligas') as Array<LeagueRow & { papo_auto: boolean }>;
  for (const l of leagues) {
    const z = zonedParts(new Date(), l.timezone || 'America/Sao_Paulo');
    if (z.minutes < PAUTA_HOUR || z.minutes >= QUIET_FROM) continue;
    try {
      await createPauta(ctx, l, z.date);
    } catch (e) {
      ctx.log.error({ err: (e as Error).message, league: l.id }, 'pauta da resenha falhou');
    }
  }
}

export function registerPapo(app: FastifyInstance, ctx: AppContext) {
  const league = async (id: string) => must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone,papo_auto').eq('id', id).single(), 'liga') as LeagueRow & { papo_auto: boolean };
  const today = (l: LeagueRow) => zonedParts(new Date(), l.timezone || 'America/Sao_Paulo').date;

  app.get('/leagues/:id/papo', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const l = await league(id);
    const date = today(l);
    return { date, auto: l.papo_auto, items: await pauta(ctx, id, date) };
  });

  app.post('/leagues/:id/papo/generate', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const l = await league(id);
    const n = await createPauta(ctx, l, today(l), true);
    if (!n) throw new HttpError(409, 'Não há dados suficientes para montar a pauta agora.');
    return { created: n };
  });

  /** Troca uma mensagem da pauta por outra (mesmo horário). */
  app.post('/content/:cid/papo-swap', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await authenticate(ctx, req);
    const c = must(await ctx.db.from('content_items').select('id,league_id,status,data_snapshot').eq('id', cid).single(), 'conteúdo') as { id: string; league_id: string; status: string; data_snapshot: Record<string, unknown> };
    requireRole(u, c.league_id, 'editor');
    if (!c.data_snapshot.papo) throw new HttpError(400, 'Não é uma mensagem da Resenha do dia.');
    if (c.status !== 'draft') throw new HttpError(409, 'Só dá para trocar mensagens ainda não aprovadas.');
    const l = await league(c.league_id);
    const date = String(c.data_snapshot.date);
    const others = (await pauta(ctx, l.id, date)).filter((r) => r.id !== cid).map((r) => String(r.data_snapshot.kind));
    const view = await loadLeagueView(ctx, l);
    const avoid = [...(await recentPhrases(ctx, l.id)), ...((c.data_snapshot.phrases as string[]) ?? [])];
    for (let tries = 0; tries < 6; tries++) {
      const r = buildPapo(view, { seed: Date.now() + tries * 7919, avoid, today: date, count: 3 });
      const pick = r.items.find((x) => x.kind === c.data_snapshot.kind && tries < 3) ?? r.items.find((x) => !others.includes(x.kind));
      if (!pick) continue;
      const slot = String(c.data_snapshot.slot);
      must(
        await ctx.db
          .from('content_items')
          .update({ title: `Resenha do dia · ${slot} · ${PAPO_LABEL[pick.kind]}`, body: pick.text, data_snapshot: { ...c.data_snapshot, kind: pick.kind, poll: pick.poll ?? null, phrases: r.phrases }, updated_at: new Date().toISOString() })
          .eq('id', cid),
        'trocar',
      );
      return { ok: true };
    }
    throw new HttpError(409, 'Não achei outra mensagem com os dados de agora.');
  });

  /** Aprova a pauta inteira e agenda cada mensagem no seu horário. */
  app.post('/leagues/:id/papo/approve', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ groupId: z.string().uuid(), when: z.enum(['slots', 'now']).default('slots') }).parse(req.body);
    const l = await league(id);
    const g = must(await ctx.db.from('wa_groups').select('id,name,league_id,allowed,kind').eq('id', b.groupId).single(), 'grupo') as { id: string; name: string; league_id: string; allowed: boolean; kind: string };
    if (g.league_id !== id) throw new HttpError(400, 'Grupo de outra liga.');
    if (!g.allowed) throw new HttpError(409, `O grupo ${g.name} não está liberado para envio.`);
    const date = today(l);
    const tz = l.timezone || 'America/Sao_Paulo';
    const items = (await pauta(ctx, id, date)).filter((r) => ['draft', 'approved'].includes(r.status));
    if (!items.length) throw new HttpError(409, 'Nada para aprovar na pauta de hoje.');
    const out: Array<{ slot: string; at: string | null; status: string; error?: string }> = [];
    let late = 0;
    for (const r of items) {
      const slot = String(r.data_snapshot.slot);
      // "agora": sem horário, uma a cada 3 minutos; "slots": no horário de cada uma
      const now = b.when === 'now' || !/^\d\d:\d\d$/.test(slot);
      let at = now ? new Date(Date.now() + 15_000 + late++ * 3 * 60_000) : zonedToUtc(date, slot, tz);
      if (!now && at.getTime() < Date.now()) at = new Date(Date.now() + 60_000 + late++ * 3 * 60_000);
      if (!now && zonedParts(at, tz).minutes >= QUIET_FROM) {
        out.push({ slot, at: null, status: 'skipped', error: 'Passou das 23h; fica para amanhã.' });
        continue;
      }
      try {
        must(await ctx.db.from('content_items').update({ status: 'approved', approved_by: u.id, approved_at: new Date().toISOString() }).eq('id', r.id), 'aprovação');
        const ins = await ctx.db.from('publications').insert({
          league_id: id,
          content_id: r.id,
          group_id: g.id,
          mode: 'live',
          status: 'scheduled',
          scheduled_at: at.toISOString(),
          dedupe_key: dedupeKey(r.id, g.id, 1),
          created_by: u.id,
        });
        if (ins.error) throw new Error(ins.error.code === '23505' ? 'já agendada para esse grupo' : ins.error.message);
        must(await ctx.db.from('content_items').update({ status: 'scheduled' }).eq('id', r.id), 'agendamento');
        out.push({ slot, at: at.toISOString(), status: 'scheduled' });
      } catch (e) {
        out.push({ slot, at: null, status: 'error', error: (e as Error).message });
      }
    }
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'papo.approved', entity: 'publications', metadata: { group: g.name, date, scheduled: out.filter((x) => x.status === 'scheduled').length } });
    return { items: out };
  });

  /** Envia uma mensagem da pauta agora, sem esperar o horário. */
  app.post('/content/:cid/papo-send-now', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await authenticate(ctx, req);
    const b = z.object({ groupId: z.string().uuid() }).parse(req.body);
    const c = must(await ctx.db.from('content_items').select('id,league_id,status,data_snapshot').eq('id', cid).single(), 'conteúdo') as { id: string; league_id: string; status: string; data_snapshot: Record<string, unknown> };
    requireRole(u, c.league_id, 'league_admin');
    if (!c.data_snapshot.papo) throw new HttpError(400, 'Não é uma mensagem da Resenha do dia.');
    if (c.status === 'published') throw new HttpError(409, 'Esta mensagem já foi enviada.');
    const g = must(await ctx.db.from('wa_groups').select('id,name,league_id,allowed').eq('id', b.groupId).single(), 'grupo') as { id: string; name: string; league_id: string; allowed: boolean };
    if (g.league_id !== c.league_id || !g.allowed) throw new HttpError(409, `O grupo ${g.name} não está liberado para envio.`);
    if (['draft', 'in_review'].includes(c.status)) must(await ctx.db.from('content_items').update({ status: 'approved', approved_by: u.id, approved_at: new Date().toISOString() }).eq('id', cid), 'aprovação');
    // já agendada para este grupo: antecipa; senão cria o envio
    const ex = must(await ctx.db.from('publications').select('id,status').eq('content_id', cid).eq('group_id', g.id).in('status', ['scheduled', 'pending', 'failed']).limit(1), 'envio') as Array<{ id: string }>;
    let pubId: string;
    if (ex[0]) {
      pubId = ex[0].id;
      must(await ctx.db.from('publications').update({ status: 'pending', scheduled_at: null, error: null }).eq('id', pubId), 'antecipar');
    } else {
      const ins = await ctx.db.from('publications').insert({ league_id: c.league_id, content_id: cid, group_id: g.id, mode: 'live', status: 'pending', dedupe_key: dedupeKey(cid, g.id, 1), created_by: u.id }).select('id').single();
      if (ins.error) throw new HttpError(409, ins.error.code === '23505' ? 'Esta mensagem já foi enviada para esse grupo.' : ins.error.message);
      pubId = (ins.data as { id: string }).id;
    }
    return processPublication(ctx, pubId);
  });

  /** Gera uma mensagem avulsa (fora da pauta), de um tipo que ainda não saiu hoje. */
  app.post('/leagues/:id/papo/extra', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ kind: z.enum(['provocacao', 'enquete', 'voce_sabia', 'rivalidade', 'aquecimento']).optional() }).parse(req.body ?? {});
    const l = await league(id);
    const date = today(l);
    const view = await loadLeagueView(ctx, l);
    const r = buildPapo(view, { seed: Date.now() ^ Math.floor(Math.random() * 1e9), avoid: await recentPhrases(ctx, id), today: date, count: 5 });
    const pick = b.kind ? r.items.find((x) => x.kind === b.kind) : r.items[Math.floor(Math.random() * r.items.length)];
    if (!pick) throw new HttpError(409, 'Sem dados para esse tipo de mensagem agora.');
    const s = await saveItem(ctx, l, date, { ...pick, slot: 'Avulsa' }, r.phrases, `:${Date.now().toString(36)}`);
    return { id: s.id };
  });

  app.patch('/leagues/:id/papo/settings', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ auto: z.boolean() }).parse(req.body);
    must(await ctx.db.from('leagues').update({ papo_auto: b.auto }).eq('id', id), 'configuração');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'papo.settings', entity: 'leagues', entityId: id, metadata: b });
    return { ok: true };
  });
}
