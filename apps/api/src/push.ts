import type { FastifyInstance } from 'fastify';
import webpush from 'web-push';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { must, type AppContext } from './context.js';

/*
 * Notificações push do app (Web Push). As chaves VAPID são geradas pelo próprio servidor na primeira vez e
 * ficam guardadas no banco: ninguém precisa criar ou colar chave nenhuma.
 */
let vapid: { publicKey: string; privateKey: string } | null = null;

async function keys(ctx: AppContext) {
  if (vapid) return vapid;
  const { data } = await ctx.db.from('app_secrets').select('key,value').in('key', ['vapid_public', 'vapid_private']);
  const m = new Map((data ?? []).map((r) => [r.key as string, r.value as string]));
  if (m.get('vapid_public') && m.get('vapid_private')) {
    vapid = { publicKey: m.get('vapid_public')!, privateKey: m.get('vapid_private')! };
  } else {
    const k = webpush.generateVAPIDKeys();
    // insere só se ninguém inseriu antes (duas instâncias subindo juntas)
    await ctx.db.from('app_secrets').upsert([{ key: 'vapid_public', value: k.publicKey }, { key: 'vapid_private', value: k.privateKey }], { onConflict: 'key', ignoreDuplicates: true });
    const again = await ctx.db.from('app_secrets').select('key,value').in('key', ['vapid_public', 'vapid_private']);
    const m2 = new Map((again.data ?? []).map((r) => [r.key as string, r.value as string]));
    vapid = { publicKey: m2.get('vapid_public') ?? k.publicKey, privateKey: m2.get('vapid_private') ?? k.privateKey };
  }
  webpush.setVapidDetails('mailto:avisos@donosdabola.app', vapid.publicKey, vapid.privateKey);
  return vapid;
}

export interface PushMsg { title: string; body: string; url?: string; tag?: string }

/** Manda o push para quem assinou o tema nesta liga. Inscrição que morreu (410/404) é apagada. */
export async function notify(ctx: AppContext, leagueId: string, topic: string, msg: PushMsg) {
  try {
    await keys(ctx);
    const { data } = await ctx.db.from('push_subscriptions').select('id,endpoint,p256dh,auth,topics').eq('league_id', leagueId);
    const subs = (data ?? []).filter((s) => ((s.topics as string[] | null) ?? []).includes(topic));
    let sent = 0;
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint as string, keys: { p256dh: s.p256dh as string, auth: s.auth as string } }, JSON.stringify(msg), { TTL: 60 * 60 * 12 });
        sent++;
        await ctx.db.from('push_subscriptions').update({ last_ok_at: new Date().toISOString() }).eq('id', s.id);
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await ctx.db.from('push_subscriptions').delete().eq('id', s.id);
      }
    }));
    return { sent, total: subs.length };
  } catch {
    return { sent: 0, total: 0 };
  }
}

export function registerPush(app: FastifyInstance, ctx: AppContext) {
  app.get('/push/key', async () => ({ publicKey: (await keys(ctx)).publicKey }));

  app.post('/leagues/:id/push/subscribe', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }), topics: z.array(z.enum(['atualizacoes', 'sync'])).max(5).default(['atualizacoes']) }).parse(req.body);
    must(await ctx.db.from('push_subscriptions').upsert({ user_id: u.id, league_id: id, endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth, topics: b.topics }, { onConflict: 'endpoint' }), 'inscrição');
    return { ok: true };
  });

  app.post('/leagues/:id/push/unsubscribe', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ endpoint: z.string().max(1000) }).parse(req.body);
    await ctx.db.from('push_subscriptions').delete().eq('endpoint', b.endpoint).eq('user_id', u.id);
    return { ok: true };
  });

  app.post('/leagues/:id/push/test', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const { data } = await ctx.db.from('push_subscriptions').select('id').eq('league_id', id).eq('user_id', u.id);
    if (!data?.length) throw new HttpError(400, 'Ative as notificações neste aparelho primeiro.');
    const r = await notify(ctx, id, 'atualizacoes', { title: 'Donos da Bola', body: 'Notificações ligadas. Você vai saber quando os jogadores forem atualizados.', url: '/#criar/atualizacoes', tag: 'teste' });
    return r;
  });
}
