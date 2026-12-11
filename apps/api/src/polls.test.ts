import { createHash, createCipheriv, createHmac, randomBytes } from 'node:crypto';
import { proto } from '@whiskeysockets/baileys';
import { describe, expect, it } from 'vitest';
import { decodeVote } from './polls.js';

// cifra um voto do mesmo jeito que o WhatsApp (espelho de decryptPollVote)
function encryptVote(selected: string[], secret: Buffer, pollMsgId: string, creator: string, voter: string) {
  const hmac = (data: Buffer, key: Buffer) => createHmac('sha256', key).update(data).digest();
  const sign = Buffer.concat([Buffer.from(pollMsgId), Buffer.from(creator), Buffer.from(voter), Buffer.from('Poll Vote'), Buffer.from([1])]);
  const key0 = hmac(secret, Buffer.alloc(32));
  const decKey = hmac(sign, key0);
  const iv = randomBytes(12);
  const plain = proto.Message.PollVoteMessage.encode({ selectedOptions: selected.map((o) => createHash('sha256').update(o).digest()) }).finish();
  const c = createCipheriv('aes-256-gcm', decKey, iv);
  c.setAAD(Buffer.from(`${pollMsgId}\u0000${voter}`));
  const enc = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
  return { encPayload: enc, encIv: iv };
}

describe('enquetes', () => {
  it('decifra o voto mesmo quando o WhatsApp usa o LID de quem votou', () => {
    const secret = randomBytes(32);
    const options = ['Mbappé (Real Madrid)', 'Osimhen (Juventus)', 'Kane (Bayern)'];
    const e = encryptVote(['Osimhen (Juventus)'], secret, 'MSG1', '5511999990000@s.whatsapp.net', '123456789@lid');
    const out = decodeVote(
      { groupJid: 'g@g.us', pollMsgId: 'MSG1', creatorJids: ['5511999990000@s.whatsapp.net', '999@lid'], voterJids: ['123456789@lid', '5584996787571@s.whatsapp.net'], ...e, at: new Date() },
      secret.toString('base64'),
      options,
    );
    expect(out?.options).toEqual(['Osimhen (Juventus)']);
    expect(out?.voter).toBe('5584996787571@s.whatsapp.net');
  });
  it('não abre com a chave errada', () => {
    const e = encryptVote(['A'], randomBytes(32), 'MSG2', 'a@s.whatsapp.net', 'b@lid');
    expect(decodeVote({ groupJid: 'g', pollMsgId: 'MSG2', creatorJids: ['a@s.whatsapp.net'], voterJids: ['b@lid'], ...e, at: new Date() }, randomBytes(32).toString('base64'), ['A'])).toBe(null);
  });
});
