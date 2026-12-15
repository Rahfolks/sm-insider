-- Notificações push do app (web push) para admins e editores
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  league_id uuid not null references public.leagues(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  topics text[] not null default array['atualizacoes'],
  created_at timestamptz not null default now(),
  last_ok_at timestamptz
);
create index if not exists push_subs_league on public.push_subscriptions(league_id);
-- chaves geradas pelo próprio servidor (VAPID), nunca passam por ninguém
create table if not exists public.app_secrets (
  key text primary key,
  value text not null,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
alter table public.app_secrets enable row level security;
grant all on public.push_subscriptions to service_role;
grant all on public.app_secrets to service_role;
