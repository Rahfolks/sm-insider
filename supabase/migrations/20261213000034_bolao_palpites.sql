-- Bolão por divisão com link para os técnicos darem palpite de placar no app
create table if not exists public.bolao_rounds (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  division text not null,
  round int not null,
  title text not null,
  match_ids text[] not null,
  token text not null unique,
  created_at timestamptz not null default now(),
  unique (league_id, division, round)
);
create table if not exists public.bolao_claims (
  league_id uuid not null references public.leagues(id) on delete cascade,
  coach_id uuid not null references public.coaches(id) on delete cascade,
  device_hash text not null,
  created_at timestamptz not null default now(),
  primary key (league_id, coach_id)
);
create table if not exists public.bolao_picks (
  bolao_id uuid not null references public.bolao_rounds(id) on delete cascade,
  match_id text not null,
  coach_id uuid not null references public.coaches(id) on delete cascade,
  home_goals int not null check (home_goals between 0 and 20),
  away_goals int not null check (away_goals between 0 and 20),
  updated_at timestamptz not null default now(),
  primary key (bolao_id, match_id, coach_id)
);
alter table public.bolao_rounds enable row level security;
alter table public.bolao_claims enable row level security;
alter table public.bolao_picks enable row level security;

grant all on public.bolao_rounds to service_role;
grant all on public.bolao_claims to service_role;
grant all on public.bolao_picks to service_role;
