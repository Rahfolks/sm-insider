-- Mudanças nos jogadores detectadas entre uma captura de elenco e outra (nota, valor, clube)
create table if not exists public.player_updates (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  sm_player_id bigint not null,
  name text not null,
  club_id uuid references public.clubs(id) on delete set null,
  kind text not null check (kind in ('rating','value','club')),
  old_value numeric,
  new_value numeric,
  old_club_id uuid,
  detected_at timestamptz not null default now(),
  posted_at timestamptz
);
create index if not exists player_updates_league on public.player_updates(league_id, detected_at desc);
alter table public.player_updates enable row level security;
grant all on public.player_updates to service_role;
insert into programs (key, name, default_tone) values ('atualizacoes', 'Atualização dos jogadores', 'provocativo') on conflict (key) do nothing;
