-- Captura sem token: o SM manda para a caixa de entrada e um admin aplica no app
create table if not exists public.sm_capture_inbox (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  payload jsonb not null,
  summary jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  applied_at timestamptz
);
create index if not exists sm_capture_inbox_league on public.sm_capture_inbox(league_id, created_at desc);
alter table public.sm_capture_inbox enable row level security;
grant all on public.sm_capture_inbox to service_role;
