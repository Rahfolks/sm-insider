import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Env } from './env.js';
import type { WhatsAppDriver } from './whatsapp/types.js';
import type { Logger } from 'pino';

export interface AppContext {
  env: Env;
  db: SupabaseClient;
  wa: WhatsAppDriver;
  log: Logger;
}

export function createDb(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Lança com mensagem legível quando o Supabase devolve erro. */
export function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}

export async function activity(
  ctx: AppContext,
  e: { leagueId: string | null; actorId?: string | null; action: string; entity?: string; entityId?: string; metadata?: Record<string, unknown> },
): Promise<void> {
  const { error } = await ctx.db.from('activity_log').insert({
    league_id: e.leagueId,
    actor_id: e.actorId ?? null,
    action: e.action,
    entity: e.entity ?? null,
    entity_id: e.entityId ?? null,
    metadata: e.metadata ?? {},
  });
  if (error) ctx.log.warn({ err: error.message }, 'falha ao registrar atividade');
}
