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

describe('migração para o formato por chave', () => {
  it('copia credenciais e chaves e o leitor por chave devolve os mesmos valores', async () => {
    const { migrateLegacyToKeys, useSupabaseAuthState } = await import('./whatsapp/authState.js');
    const keyB64 = crypto.randomBytes(32).toString('base64');
    const creds = initAuthCreds();
    const legacy = { encrypted_data: oldEncrypt({ creds, keys: { 'pre-key': { '7': { public: Buffer.from([1, 2]), private: Buffer.from([3]) } }, session: { 'a.0': { x: 1 } } } }) };
    const store = new Map<string, string>();
    const q = (table: string) => {
      const f: Record<string, string> = {};
      const api: Record<string, unknown> = {
        select: () => api,
        eq: (k: string, v: string) => { f[k] = v; return api; },
        maybeSingle: async () => table === 'whatsapp_sessions' ? { data: legacy, error: null } : { data: store.has(f.key!) ? { value: store.get(f.key!) } : null, error: null },
        then: (res: (v: unknown) => void) => res({ count: f.key && store.has(f.key) ? 1 : 0, error: null }),
        upsert: async (rows: Array<{ key: string; value: string }>) => { rows.forEach((r) => store.set(r.key, r.value)); return { error: null }; },
      };
      return api;
    };
    const db = { from: q } as never;
    expect(await migrateLegacyToKeys(db, 's', secret, keyB64)).toBe('migrated');
    expect([...store.keys()].sort()).toEqual(['creds', 'pre-key-7', 'session-a.0']);
    expect(await migrateLegacyToKeys(db, 's', secret, keyB64)).toBe('already');
    const { state } = await useSupabaseAuthState(db, 's', keyB64);
    expect(state.creds.registrationId).toBe(creds.registrationId);
    const got = await state.keys.get('pre-key', ['7']);
    expect(Buffer.from(got['7']!.public).equals(Buffer.from([1, 2]))).toBe(true);
  });
});
