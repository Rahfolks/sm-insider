import { BufferJSON, initAuthCreds, proto, type AuthenticationCreds, type AuthenticationState, type SignalDataTypeMap } from '@whiskeysockets/baileys';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { decrypt, encrypt } from '../crypto.js';

/**
 * Estado de autenticação do Baileys guardado no Supabase (tabela wa_auth), criptografado.
 * Necessário porque o plano gratuito do Render não tem disco persistente:
 * sem isso, cada reinício pediria um novo QR code.
 */
export async function useSupabaseAuthState(
  db: SupabaseClient,
  session: string,
  keyB64: string,
): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void>; clear: () => Promise<void> }> {
  const read = async (key: string): Promise<unknown> => {
    const { data, error } = await db.from('wa_auth').select('value').eq('session', session).eq('key', key).maybeSingle();
    if (error) throw new Error(`wa_auth read: ${error.message}`);
    if (!data) return null;
    return JSON.parse(decrypt(data.value as string, keyB64), BufferJSON.reviver);
  };
  const write = async (rows: Array<{ key: string; value: unknown }>) => {
    if (!rows.length) return;
    const payload = rows.map((r) => ({
      session,
      key: r.key,
      value: encrypt(JSON.stringify(r.value, BufferJSON.replacer), keyB64),
      updated_at: new Date().toISOString(),
    }));
    const { error } = await db.from('wa_auth').upsert(payload, { onConflict: 'session,key' });
    if (error) throw new Error(`wa_auth write: ${error.message}`);
  };
  const remove = async (keys: string[]) => {
    if (!keys.length) return;
    const { error } = await db.from('wa_auth').delete().eq('session', session).in('key', keys);
    if (error) throw new Error(`wa_auth delete: ${error.message}`);
  };

  const creds = ((await read('creds')) as AuthenticationCreds | null) ?? initAuthCreds();

  const state: AuthenticationState = {
    creds,
    keys: {
      get: async (type, ids) => {
        const out: { [id: string]: SignalDataTypeMap[typeof type] } = {};
        await Promise.all(
          ids.map(async (id) => {
            let value = (await read(`${type}-${id}`)) as SignalDataTypeMap[typeof type] | null;
            if (type === 'app-state-sync-key' && value) {
              value = proto.Message.AppStateSyncKeyData.fromObject(value as object) as unknown as SignalDataTypeMap[typeof type];
            }
            if (value) out[id] = value;
          }),
        );
        return out;
      },
      set: async (data) => {
        const up: Array<{ key: string; value: unknown }> = [];
        const del: string[] = [];
        for (const category of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
          const entries = data[category] ?? {};
          for (const id of Object.keys(entries)) {
            const value = entries[id];
            const key = `${category}-${id}`;
            if (value) up.push({ key, value });
            else del.push(key);
          }
        }
        await write(up);
        await remove(del);
      },
    },
  };

  return {
    state,
    saveCreds: () => write([{ key: 'creds', value: state.creds }]),
    clear: async () => {
      const { error } = await db.from('wa_auth').delete().eq('session', session);
      if (error) throw new Error(`wa_auth clear: ${error.message}`);
    },
  };
}

/**
 * Sessão no formato do serviço anterior (sm-insider-whatsapp): uma linha em public.whatsapp_sessions
 * com { creds, keys } inteiro, AES-256-GCM com chave sha256(SESSION_ENCRYPTION_KEY), "iv.tag.data" em base64.
 * Permite assumir o número já conectado ao grupo sem novo QR code.
 */
export async function useLegacyAuthState(
  db: SupabaseClient,
  sessionId: string,
  secret: string,
): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void>; clear: () => Promise<void> }> {
  const key = createHash('sha256').update(secret).digest();
  const enc = (value: unknown) => {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', key, iv);
    const data = Buffer.concat([c.update(JSON.stringify(value, BufferJSON.replacer)), c.final()]);
    return [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
  };
  const dec = (value: string) => {
    const [iv, tag, data] = value.split('.').map((v) => Buffer.from(v, 'base64'));
    const d = createDecipheriv('aes-256-gcm', key, iv!);
    d.setAuthTag(tag!);
    return JSON.parse(Buffer.concat([d.update(data!), d.final()]).toString(), BufferJSON.reviver);
  };

  const { data, error } = await db.from('whatsapp_sessions').select('encrypted_data').eq('id', sessionId).maybeSingle();
  if (error) throw new Error(`whatsapp_sessions read: ${error.message}`);
  const auth: { creds: AuthenticationCreds; keys: Record<string, Record<string, unknown>> } = data
    ? dec(data.encrypted_data as string)
    : { creds: initAuthCreds(), keys: {} };

  // grava em fila, sempre o estado inteiro (mesmo comportamento do serviço anterior)
  let queue = Promise.resolve();
  const persist = () => {
    const snapshot = enc(auth);
    queue = queue
      .catch(() => undefined)
      .then(async () => {
        const r = await db.from('whatsapp_sessions').upsert({ id: sessionId, encrypted_data: snapshot, updated_at: new Date().toISOString() });
        if (r.error) throw new Error(`whatsapp_sessions write: ${r.error.message}`);
      });
    return queue;
  };

  const state: AuthenticationState = {
    creds: auth.creds,
    keys: {
      get: async (type, ids) => {
        const out: { [id: string]: SignalDataTypeMap[typeof type] } = {};
        for (const id of ids) {
          let value = auth.keys[type]?.[id] as SignalDataTypeMap[typeof type] | undefined;
          if (value && type === 'app-state-sync-key') value = proto.Message.AppStateSyncKeyData.create(value as object) as unknown as SignalDataTypeMap[typeof type];
          if (value) out[id] = value;
        }
        return out;
      },
      set: async (dataIn) => {
        for (const [type, entries] of Object.entries(dataIn)) {
          const bucket = (auth.keys[type] ||= {});
          for (const [id, value] of Object.entries(entries ?? {})) {
            if (value == null) delete bucket[id];
            else bucket[id] = value;
          }
        }
        await persist();
      },
    },
  };

  return {
    state,
    saveCreds: persist,
    clear: async () => {
      await queue.catch(() => undefined);
      const r = await db.from('whatsapp_sessions').delete().eq('id', sessionId);
      if (r.error) throw new Error(`whatsapp_sessions delete: ${r.error.message}`);
    },
  };
}

/**
 * Passa a sessão do formato antigo (um blob único de ~1,5 MB regravado a cada mudança de chave)
 * para o formato por chave (wa_auth), que grava só o que mudou. Roda uma vez: se wa_auth já tem
 * as credenciais desta sessão, não faz nada. A linha antiga fica intocada como cópia de segurança.
 */
export async function migrateLegacyToKeys(db: SupabaseClient, sessionId: string, secret: string, keyB64: string): Promise<'migrated' | 'already' | 'none'> {
  const has = await db.from('wa_auth').select('key', { count: 'exact', head: true }).eq('session', sessionId).eq('key', 'creds');
  if (has.error) throw new Error(`wa_auth read: ${has.error.message}`);
  if (has.count) return 'already';
  const { data, error } = await db.from('whatsapp_sessions').select('encrypted_data').eq('id', sessionId).maybeSingle();
  if (error) throw new Error(`whatsapp_sessions read: ${error.message}`);
  if (!data) return 'none';
  const key = createHash('sha256').update(secret).digest();
  const [iv, tag, enc] = (data.encrypted_data as string).split('.').map((v) => Buffer.from(v, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key, iv!);
  d.setAuthTag(tag!);
  const auth = JSON.parse(Buffer.concat([d.update(enc!), d.final()]).toString(), BufferJSON.reviver) as {
    creds: AuthenticationCreds;
    keys: Record<string, Record<string, unknown>>;
  };
  const now = new Date().toISOString();
  const row = (k: string, v: unknown) => ({ session: sessionId, key: k, value: encrypt(JSON.stringify(v, BufferJSON.replacer), keyB64), updated_at: now });
  const rows: Array<ReturnType<typeof row>> = [];
  for (const [type, entries] of Object.entries(auth.keys ?? {})) {
    for (const [id, v] of Object.entries(entries ?? {})) if (v != null) rows.push(row(`${type}-${id}`, v));
  }
  for (let i = 0; i < rows.length; i += 200) {
    const r = await db.from('wa_auth').upsert(rows.slice(i, i + 200), { onConflict: 'session,key' });
    if (r.error) throw new Error(`wa_auth write: ${r.error.message}`);
  }
  // credenciais por último: só com elas gravadas a migração conta como feita
  const r = await db.from('wa_auth').upsert([row('creds', auth.creds)], { onConflict: 'session,key' });
  if (r.error) throw new Error(`wa_auth write: ${r.error.message}`);
  return 'migrated';
}
