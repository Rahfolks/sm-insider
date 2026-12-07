import type { AppContext } from './context.js';
import { decrypt } from './crypto.js';
import type { IncomingMessage } from './whatsapp/types.js';

/**
 * Ciclo da Resenha: guarda SOMENTE respostas a mensagens do Insider em grupos com listen=true.
 * Conversas comuns do grupo não são armazenadas. Treinadores em opt-out são ignorados.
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

  ctx.wa.onMessage(async (m: IncomingMessage) => {
    if (!m.quotedId) return;
    const { data: group } = await ctx.db.from('wa_groups').select('id,league_id,listen').eq('jid', m.groupJid).maybeSingle();
    if (!group?.listen) return;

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
