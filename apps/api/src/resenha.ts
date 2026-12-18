import { createHash } from 'node:crypto';
import type { AppContext } from './context.js';
import { decrypt } from './crypto.js';
import { captureMarketTalk } from './mercadoDia.js';
import type { IncomingMessage } from './whatsapp/types.js';

/**
 * Ciclo da Resenha: guarda SOMENTE respostas a mensagens do Insider em grupos com listen=true.
 * Conversas comuns do grupo não são armazenadas: delas só se conta quantas mensagens cada pessoa mandou por hora. Treinadores em opt-out são ignorados.
 * Exceção opcional: com o Mercado do Dia ligado na liga, anúncios de negociação são guardados por 7 dias (mercadoDia.ts).
 */
export function attachResenhaCapture(ctx: AppContext) {
  let contactCache: { at: number; map: Map<string, { coachId: string; optOut: boolean }> } | null = null;

  const contacts = async () => {
    if (contactCache && Date.now() - contactCache.at < 10 * 60_000) return contactCache.map;
    const { data, error } = await ctx.db.from('coach_contacts').select('coach_id,whatsapp_jid,whatsapp_alt,opt_out');
    if (error) throw new Error(error.message);
    const map = new Map<string, { coachId: string; optOut: boolean }>();
    for (const c of data ?? []) {
      if (!c.whatsapp_jid) continue;
      try {
        const v = { coachId: c.coach_id as string, optOut: Boolean(c.opt_out) };
        map.set(decrypt(c.whatsapp_jid as string, ctx.env.APP_ENCRYPTION_KEY), v);
        if (c.whatsapp_alt) map.set(decrypt(c.whatsapp_alt as string, ctx.env.APP_ENCRYPTION_KEY), v);
      } catch {
        /* contato gravado com outra chave: ignora */
      }
    }
    contactCache = { at: Date.now(), map };
    return map;
  };

  // leitura das mensagens do app: guarda só técnico × publicação × hora (para cutucar quem viu e não participou)
  ctx.wa.onReceipt?.(async (r) => {
    const { data: pub } = await ctx.db.from('publications').select('id,league_id').eq('wa_message_id', r.messageId).maybeSingle();
    if (!pub) return;
    const who = (await contacts()).get(r.userJid.replace(/:\d+@/, '@'));
    if (!who || who.optOut) return;
    await ctx.db.from('wa_reads').upsert({ publication_id: pub.id, coach_id: who.coachId, read_at: r.at.toISOString() }, { onConflict: 'publication_id,coach_id', ignoreDuplicates: true });
  });

  ctx.wa.onMessage(async (m: IncomingMessage) => {
    const { data: group } = await ctx.db.from('wa_groups').select('id,league_id,listen').eq('jid', m.groupJid).maybeSingle();
    if (!group?.listen) return;

    // participação: conta 1 mensagem para a pessoa naquela hora (sem guardar texto nem número)
    try {
      const jid = m.senderJid.replace(/:\d+@/, '@');
      const who0 = (await contacts()).get(jid);
      if (!who0?.optOut) {
        const tz = 'America/Sao_Paulo';
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(m.at);
        const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
        await ctx.db.rpc('bump_wa_activity', { p_league: group.league_id, p_group: group.id, p_day: `${g('year')}-${g('month')}-${g('day')}`, p_hour: Number(g('hour')) % 24, p_sender: createHash('sha256').update(jid).digest('hex').slice(0, 24), p_coach: who0?.coachId ?? null });
      }
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message }, 'falha ao contar participação');
    }

    // Mercado do Dia: só anúncios de negociação, só com a opção ligada na liga (ver mercadoDia.ts)
    try {
      await captureMarketTalk(ctx, group as { id: string; league_id: string }, m, (await contacts()).get(m.senderJid.replace(/:\d+@/, '@')));
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message }, 'falha ao guardar anúncio de mercado');
    }

    if (!m.quotedId) return;

    const { data: pub } = await ctx.db.from('publications').select('id').eq('wa_message_id', m.quotedId).maybeSingle();
    let replyTo: number | null = null;
    let pubId = pub?.id as string | undefined;
    if (!pubId) {
      // réplica: resposta a uma fala que já respondia ao Insider
      const { data: parent } = await ctx.db.from('wa_messages').select('id,quoted_publication_id').eq('group_id', group.id).eq('wa_message_id', m.quotedId).maybeSingle();
      if (!parent?.quoted_publication_id) return;
      pubId = parent.quoted_publication_id as string;
      replyTo = parent.id as number;
    }

    const who = (await contacts()).get(m.senderJid.replace(/:\d+@/, '@'));
    if (who?.optOut) return;
    const { error } = await ctx.db.from('wa_messages').insert({
      league_id: group.league_id,
      group_id: group.id,
      sender_jid: m.senderJid,
      coach_id: who?.coachId ?? null,
      quoted_publication_id: pubId,
      reply_to_message_id: replyTo,
      wa_message_id: m.messageId,
      text: m.text.slice(0, 2000),
      received_at: m.at.toISOString(),
    });
    if (error) ctx.log.warn({ err: error.message }, 'falha ao guardar fala da resenha');
  });
}
