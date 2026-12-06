import { createClient, type Session } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
export const API_URL = ((import.meta.env.VITE_API_URL as string) || '').replace(/\/$/, '');

export const configured = Boolean(SUPABASE_URL && SUPABASE_KEY && API_URL);
export const supabase = createClient(SUPABASE_URL || 'https://invalid.local', SUPABASE_KEY || 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** Chama a API do SM Insider com o token da sessão. */
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(data.session ? { authorization: `Bearer ${data.session.access_token}` } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'Sem conexão com o servidor. Se o app ficou parado, a API pode levar cerca de 1 minuto para acordar; tente de novo.');
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) throw new ApiError(res.status, json.error ?? `Erro ${res.status}`, json.code);
  return json as T;
}

export function useSession() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}

export type AsyncState<T> = { loading: boolean; error: string | null; data: T | null; reload: () => void };

/** Carrega dados com estados de carregamento e erro. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [st, setSt] = useState<{ loading: boolean; error: string | null; data: T | null }>({ loading: true, error: null, data: null });
  const [n, setN] = useState(0);
  useEffect(() => {
    let alive = true;
    setSt((s) => ({ ...s, loading: true, error: null }));
    fn().then(
      (data) => alive && setSt({ loading: false, error: null, data }),
      (e: Error) => alive && setSt((s) => ({ loading: false, error: e.message, data: s.data })),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  const reload = useCallback(() => setN((x) => x + 1), []);
  return { ...st, reload };
}

/** Rota atual a partir do #hash (ex.: #competicoes, #jogo-123). */
export function useHash(): [string, string | null] {
  const read = () => {
    const h = location.hash.slice(1) || 'dashboard';
    const i = h.indexOf('/');
    return i < 0 ? ([h, null] as [string, null]) : ([h.slice(0, i), decodeURIComponent(h.slice(i + 1))] as [string, string]);
  };
  const [v, setV] = useState(read);
  useEffect(() => {
    const on = () => setV(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return v;
}

export const go = (route: string) => {
  location.hash = route;
};

export const fmtDate = (d: string | null | undefined, withTime = false) => {
  if (!d) return '—';
  const dt = d.length === 10 ? new Date(`${d}T12:00:00`) : new Date(d);
  return dt.toLocaleString('pt-BR', withTime ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' } : { weekday: 'short', day: '2-digit', month: 'short' }).replace('.', '');
};

export const ago = (d: string | null | undefined) => {
  if (!d) return 'nunca';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 90) return 'agora há pouco';
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  if (s < 86400) return `há ${Math.round(s / 3600)} h`;
  return `há ${Math.round(s / 86400)} d`;
};
