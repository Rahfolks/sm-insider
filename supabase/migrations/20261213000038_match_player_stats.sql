-- Notas por jogador em cada partida (relatório do SM): base do Time e do Craque da Rodada
create table if not exists public.match_player_stats (
  league_id uuid not null references public.leagues(id) on delete cascade,
  sm_fix_id bigint not null,
  round_number int,
  comp text not null default 'league',
  match_date date,
  sm_player_id bigint not null,
  sm_club_id text not null,
  opp_club_id text not null,
  name text not null,
  pos_code int,
  pos_group text not null,
  rating numeric(4,1),
  minutes int not null default 0,
  goals int not null default 0,
  assists int not null default 0,
  yellow int not null default 0,
  red int not null default 0,
  mom boolean not null default false,
  sub_on boolean not null default false,
  injured boolean not null default false,
  team_goals int,
  opp_goals int,
  updated_at timestamptz not null default now(),
  primary key (league_id, sm_fix_id, sm_player_id)
);
create index if not exists mps_round on public.match_player_stats(league_id, round_number);
alter table public.match_player_stats enable row level security;
grant all on public.match_player_stats to service_role;

insert into programs (key, name, default_tone) values ('time_rodada', 'Time da Rodada', 'provocativo') on conflict (key) do nothing;

-- nome do arquivo da foto no CDN do SM (só para mostrar na tela do app)
alter table public.match_player_stats add column if not exists photo text;
