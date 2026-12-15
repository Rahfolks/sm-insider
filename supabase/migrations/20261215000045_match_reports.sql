-- Estatísticas de time do relatório do SM (posse, finalizações, escanteios, cartões, tática, estádio) para o Scout da partida
create table if not exists match_reports (
  league_id uuid not null references leagues(id) on delete cascade,
  sm_fix_id bigint not null,
  comp text,
  match_date date,
  home_club text not null,
  away_club text not null,
  home_score int,
  away_score int,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (league_id, sm_fix_id)
);
alter table match_reports enable row level security;
grant all on match_reports to service_role;

insert into programs (key, name, default_tone) values ('scout_partida', 'Scout da Partida', 'provocativo')
on conflict (key) do nothing;
