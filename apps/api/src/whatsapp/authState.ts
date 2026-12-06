import { BufferJSON, initAuthCreds, proto, type AuthenticationCreds, type AuthenticationState, type SignalDataTypeMap } from 'baileys';
import type { SupabaseClient } from '@supabase/supabase-js';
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
