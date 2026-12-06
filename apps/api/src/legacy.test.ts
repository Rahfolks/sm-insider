import { describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import { BufferJSON, initAuthCreds } from '@whiskeysockets/baileys';
import { useLegacyAuthState } from './whatsapp/authState.js';

// Cópia fiel do formato do sm-insider-whatsapp (server.js)
const secret = 'segredo-do-servico-anterior';
const encryptionKey = crypto.createHash('sha256').update(secret).digest();
function oldEncrypt(value: unknown) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(value, BufferJSON.replacer)), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}
function oldDecrypt(value: string) {
  const [iv, tag, data] = value.split('.').map((v) => Buffer.from(v, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv!);
  d.setAuthTag(tag!);
  return JSON.parse(Buffer.concat([d.update(data!), d.final()]).toString(), BufferJSON.reviver);
}

function fakeDb(row: { encrypted_data: string } | null) {
  const writes: Array<{ id: string; encrypted_data: string }> = [];
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
      upsert: async (v: { id: string; encrypted_data: string }) => {
        writes.push(v);
        return { error: null };
      },
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
  };
  return { db: db as never, writes };
}

describe('sessão do serviço anterior', () => {
  it('lê a sessão gravada pelo sm-insider-whatsapp e grava de volta no mesmo formato', async () => {
    const creds = initAuthCreds();
    const original = { creds, keys: { 'pre-key': { '1': { public: Buffer.from([1, 2, 3]), private: Buffer.from([4, 5]) } } } };
    const { db, writes } = fakeDb({ encrypted_data: oldEncrypt(original) });

    const { state } = await useLegacyAuthState(db, 'sm-insider', secret);
    expect(state.creds.registrationId).toBe(creds.registrationId);
    const got = await state.keys.get('pre-key', ['1']);
    expect(Buffer.from(got['1']!.public).equals(Buffer.from([1, 2, 3]))).toBe(true);

    await state.keys.set({ 'pre-key': { '2': { public: Buffer.from([9]), private: Buffer.from([8]) } } });
    expect(writes).toHaveLength(1);
    const back = oldDecrypt(writes[0]!.encrypted_data);
    expect(back.creds.registrationId).toBe(creds.registrationId);
    expect(Object.keys(back.keys['pre-key'])).toEqual(['1', '2']);
  });

  it('falha com a chave errada (não sobrescreve nada)', async () => {
    const { db, writes } = fakeDb({ encrypted_data: oldEncrypt({ creds: initAuthCreds(), keys: {} }) });
    await expect(useLegacyAuthState(db, 'sm-insider', 'outra-chave')).rejects.toThrow();
    expect(writes).toHaveLength(0);
  });
});
