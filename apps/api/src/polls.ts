import { createHash } from 'node:crypto';
import { decryptPollVote } from '@whiskeysockets/baileys';
import type { AppContext } from './context.js';
import type { RawPollVote } from './whatsapp/types.js';

/*
 * Votos das enquetes enviadas pelo app. O WhatsApp manda cada voto criptografado com a chave
 * criada no envio (guardada em wa_polls); aqui o voto é decifrado e o último voto de cada pessoa vale.
 */

const sha = (s: string) => createHash('sha256').update(Buffer.from(s)).digest('hex');

/** Decifra um voto (tenta número e LID de quem criou e de quem votou) e traduz para o texto das opções. */
export function decodeVote(v: RawPollVote, secretB64: string, pollOptions: string[]): { voter: string; options: string[] } | null {
  const key = Buffer.from(secretB64, 'base64');
  for (const creator of v.creatorJids) {
    for (const vj of v.voterJids) {
      try {
        const msg = decryptPollVote({ encPayload: v.encPayload, encIv: v.encIv }, { pollCreatorJid: creator, pollMsgId: v.pollMsgId, pollEncKey: key, voterJid: vj });
        const byHash = new Map(pollOptions.map((o) => [sha(o), o]));
        const options = ((msg.selectedOptions ?? []) as Uint8Array[]).map((h) => byHash.get(Buffer.from(h).toString('hex'))).filter((x): x is string => !!x);
        return { voter: v.voterJids[v.voterJids.length - 1] ?? vj, options };
      } catch {
        /* tenta a próxima combinação */
      }
    }
  }
  return null;
}

export function registerPollVotes(ctx: AppContext) {
  ctx.wa.onPollVote?.(async (v: RawPollVote) => {
    const { data: poll } = await ctx.db.from('wa_polls').select('id,secret,options,closed_at').eq('msg_id', v.pollMsgId).maybeSingle();
    if (!poll || poll.closed_at) return;
    const dec = decodeVote(v, poll.secret as string, poll.options as string[]);
    if (!dec) {
      ctx.log.warn({ poll: v.pollMsgId }, 'não consegui decifrar um voto de enquete');
      return;
    }
    const { voter, options } = dec;
    await ctx.db.from('wa_poll_votes').upsert({ poll_id: poll.id, voter, options, voted_at: v.at.toISOString(), ...(v.voterName?.trim() ? { voter_name: v.voterName.trim().slice(0, 60) } : {}) }, { onConflict: 'poll_id,voter' });
  });
}

/** Contagem dos votos de uma enquete (o último voto de cada pessoa). */
export async function pollResults(ctx: AppContext, contentId: string) {
  const { data: polls } = await ctx.db.from('wa_polls').select('id,question,options,closed_at,created_at').eq('content_id', contentId).order('created_at', { ascending: false }).limit(1);
  const poll = polls?.[0];
  if (!poll) return null;
  const { data: votes } = await ctx.db.from('wa_poll_votes').select('options').eq('poll_id', poll.id);
  const counts = new Map<string, number>((poll.options as string[]).map((o) => [o, 0]));
  let voters = 0;
  for (const v of votes ?? []) {
    const opts = v.options as string[];
    if (!opts.length) continue;
    voters++;
    for (const o of opts) counts.set(o, (counts.get(o) ?? 0) + 1);
  }
  return {
    pollId: poll.id as string,
    question: poll.question as string,
    closed: !!poll.closed_at,
    voters,
    options: [...counts.entries()].map(([option, votes]) => ({ option, votes })).sort((a, b) => b.votes - a.votes),
  };
}
