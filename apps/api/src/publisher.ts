import { applyMentions, inactiveTags } from './mentions.js';
import { canPublish, zonedParts } from '@sm/core';
import { activity, must, type AppContext } from './context.js';
import { fetchRemoteImage } from './remoteImage.js';

/** Limite de envios reais por grupo por dia (comporta o pós-jogo de uma rodada inteira + extras). */
const DEFAULT_MAX_PER_DAY = 40;

type PubRow = {
  id: string;
  league_id: string;
  content_id: string;
  with_art?: boolean;
  group_id: string;
  mode: 'simulation' | 'live';
  status: string;
  created_by: string | null;
  content_items: { id: string; title: string; body: string; status: 'draft' | 'approved' | 'scheduled' | 'published' | 'in_review' | 'rejected'; data_snapshot: Record<string, unknown> };
  wa_groups: { id: string; name: string; kind: 'official' | 'test'; allowed: boolean; jid: string | null; league_id: string };
  leagues: { timezone: string; max_sends_per_day?: number | null };
};

async function sentTodayCount(ctx: AppContext, groupId: string, tz: string): Promise<number> {
  const today = zonedParts(new Date(), tz).date;
  const since = new Date(Date.now() - 36 * 3600_000).toISOString();
  const rows = must(await ctx.db.from('publications').select('sent_at').eq('group_id', groupId).eq('status', 'sent').eq('mode', 'live').gte('sent_at', since), 'envios do dia') as Array<{ sent_at: string }>;
  return rows.filter((r) => zonedParts(new Date(r.sent_at), tz).date === today).length;
}

async function killSwitch(ctx: AppContext, leagueId: string): Promise<boolean> {
  const { data } = await ctx.db.from('autopilot_state').select('kill_switch_at').eq('league_id', leagueId).maybeSingle();
  return Boolean(data?.kill_switch_at);
}

async function artworkBuffer(ctx: AppContext, contentId: string): Promise<Buffer | null> {
  const { data } = await ctx.db.from('artworks').select('storage_path').eq('content_id', contentId).eq('status', 'ready').order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!data?.storage_path) return null;
  const file = await ctx.db.storage.from('artworks').download(data.storage_path as string);
  if (file.error || !file.data) return null;
  return Buffer.from(await file.data.arrayBuffer());
}

/** Processa uma publicação. "Reserva" a linha antes (status sending) para nunca enviar duas vezes. */
export async function processPublication(ctx: AppContext, pubId: string): Promise<{ ok: boolean; status: string; reason?: string }> {
  const claim = await ctx.db.from('publications').update({ status: 'sending' }).eq('id', pubId).in('status', ['pending', 'scheduled']).select('id');
  if (claim.error) throw new Error(claim.error.message);
  if (!claim.data?.length) return { ok: false, status: 'skipped', reason: 'Já processada por outro ciclo.' };

  const pub = must(
    await ctx.db.from('publications').select('*, content_items(id,title,body,status,data_snapshot), wa_groups(id,name,kind,allowed,jid,league_id), leagues(timezone,max_sends_per_day)').eq('id', pubId).single(),
    'publicação',
  ) as unknown as PubRow;

  const fail = async (status: 'blocked' | 'failed', reason: string) => {
    await ctx.db.from('publications').update({ status, error: reason }).eq('id', pubId);
    // conteúdo não fica preso em "agendado": sem outro envio pendente, volta a "aprovado" para reenviar
    const left = await ctx.db.from('publications').select('id').eq('content_id', pub.content_id).in('status', ['pending', 'scheduled', 'sending']);
    if (!left.data?.length) await ctx.db.from('content_items').update({ status: 'approved' }).eq('id', pub.content_id).eq('status', 'scheduled');
    await activity(ctx, { leagueId: pub.league_id, action: `publication.${status}`, entity: 'publications', entityId: pubId, metadata: { reason } });
    return { ok: false, status, reason };
  };

  const guard = canPublish({
    group: { leagueId: pub.wa_groups.league_id, kind: pub.wa_groups.kind, allowed: pub.wa_groups.allowed, jid: pub.wa_groups.jid, name: pub.wa_groups.name },
    content: { leagueId: pub.league_id, status: pub.content_items.status },
    mode: pub.mode,
    allowOfficialSend: ctx.env.ALLOW_OFFICIAL_SEND,
    sentToday: pub.mode === 'live' ? await sentTodayCount(ctx, pub.group_id, pub.leagues.timezone) : 0,
    maxPerDay: pub.leagues.max_sends_per_day ?? DEFAULT_MAX_PER_DAY,
    killSwitch: await killSwitch(ctx, pub.league_id),
  });
  if (!guard.ok) return fail('blocked', guard.reason);

  // mensagens de conversa (Resenha do dia) vão sem título, como um papo normal
  const plain = Boolean(pub.content_items.data_snapshot?.plain);
  const raw = plain ? pub.content_items.body : `*${pub.content_items.title}*\n\n${pub.content_items.body}`;
  // técnico desligado marcado no texto: bloqueia e pede correção (nunca marca quem saiu do clube)
  const gone = (must(await ctx.db.from('coaches').select('name').eq('league_id', pub.league_id).eq('active', false), 'técnicos inativos') as Array<{ name: string }>).map((c) => c.name);
  const stale = inactiveTags(raw, gone);
  if (stale.length) return fail('blocked', `O texto marca ${stale.map((n) => `@${n}`).join(', ')}, que não é mais técnico da liga. Edite o conteúdo (ou gere de novo) e envie outra vez.`);
  const tagged = await applyMentions(ctx, pub.league_id, raw);
  let text = tagged.text;
  // "marcar o grupo todo": menciona todos os participantes (notifica geral) com um @todos no topo
  if ((pub.content_items.data_snapshot as Record<string, unknown> | null)?.mentionAll && pub.mode === 'live' && ctx.wa.status().state === 'connected') {
    try {
      const people = await ctx.wa.groupParticipants(pub.wa_groups.jid!);
      tagged.mentions = [...new Set([...(tagged.mentions ?? []), ...people.map((p) => p.jid)])];
      text = `📣 @todos\n\n${text}`;
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message }, 'não consegui listar o grupo para marcar todos');
    }
  }
  try {
    let messageId: string;
    if (pub.mode === 'simulation') {
      messageId = `sim-${pubId}`;
    } else {
      if (ctx.wa.status().state !== 'connected') return fail('failed', 'WhatsApp desconectado no momento do envio.');
      // arte gerada pelo app tem prioridade; sem ela, usa a imagem da notícia escolhida na Central (se houver)
      const photoUrl = ((pub.content_items.data_snapshot as Record<string, unknown> | null)?.image as { url?: string } | undefined)?.url;
      let img = pub.with_art === false ? null : await artworkBuffer(ctx, pub.content_id);
      if (!img && pub.with_art !== false && photoUrl) {
        img = await fetchRemoteImage(photoUrl);
        if (!img) ctx.log.warn({ url: photoUrl }, 'não consegui baixar a imagem da notícia; enviando só o texto');
      }
      messageId = img ? (await ctx.wa.sendImage(pub.wa_groups.jid!, img, text, tagged.mentions)).messageId : (await ctx.wa.sendText(pub.wa_groups.jid!, text, tagged.mentions)).messageId;
      // uma ou várias enquetes (o Bolão manda uma por jogo); a chave de cada uma fica guardada para ler os votos
      const snap = pub.content_items.data_snapshot ?? {};
      const polls = ((snap.polls as unknown[] | undefined) ?? (snap.poll ? [snap.poll] : [])) as Array<{ question?: string; options?: string[]; selectable?: number; meta?: Record<string, unknown> }>;
      for (const poll of polls.slice(0, 6)) {
        if (!poll?.question || !poll.options || poll.options.length < 2) continue;
        const sent = await ctx.wa.sendPoll(pub.wa_groups.jid!, poll.question, poll.options, poll.selectable ?? 1);
        if (sent.secret && sent.messageId) {
          await ctx.db.from('wa_polls').insert({ league_id: pub.league_id, content_id: pub.content_id, publication_id: pubId, group_jid: pub.wa_groups.jid!, msg_id: sent.messageId, secret: sent.secret, question: poll.question, options: poll.options.slice(0, 12), meta: poll.meta ?? null });
        }
      }
    }
    await ctx.db.from('publications').update({ status: 'sent', sent_at: new Date().toISOString(), wa_message_id: messageId, error: null }).eq('id', pubId);
    await ctx.db.from('content_items').update({ status: 'published', updated_at: new Date().toISOString() }).eq('id', pub.content_id);
    await activity(ctx, { leagueId: pub.league_id, actorId: pub.created_by, action: pub.mode === 'live' ? 'publication.sent' : 'publication.simulated', entity: 'publications', entityId: pubId, metadata: { group: pub.wa_groups.name } });
    return { ok: true, status: 'sent' };
  } catch (e) {
    return fail('failed', (e as Error).message);
  }
}

/** Ciclo da fila: publica o que venceu. */
export async function runPublisher(ctx: AppContext): Promise<number> {
  const now = new Date().toISOString();
  const due = must(
    await ctx.db.from('publications').select('id').in('status', ['pending', 'scheduled']).or(`scheduled_at.is.null,scheduled_at.lte.${now}`).order('created_at').limit(20),
    'fila',
  ) as Array<{ id: string }>;
  for (const p of due) await processPublication(ctx, p.id);
  return due.length;
}
