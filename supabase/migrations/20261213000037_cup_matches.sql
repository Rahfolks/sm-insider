-- Copas (copa da liga e copas SMFA): jogos que envolvem clubes da liga
create table if not exists public.cup_matches (
  league_id uuid not null references public.leagues(id) on delete cascade,
  sm_fix_id bigint not null,
  comp_type text not null,
  comp_name text not null,
  round_name text,
  match_date date,
  home_id text not null,
  away_id text not null,
  home_name text not null,
  away_name text not null,
  home_score int,
  away_score int,
  home_pen int,
  away_pen int,
  played boolean not null default false,
  note text,
  updated_at timestamptz not null default now(),
  primary key (league_id, sm_fix_id)
);
alter table public.cup_matches enable row level security;
grant all on public.cup_matches to service_role;
