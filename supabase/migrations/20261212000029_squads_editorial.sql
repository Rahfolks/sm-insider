-- Elencos completos (captura de páginas de clube) e capturas brutas para ajustar o leitor
alter table players add column if not exists sm_rating numeric(6,2);
alter table players add column if not exists squad_synced_at timestamptz;
create table if not exists sm_raw_captures (
  id bigint generated always as identity primary key,
  league_id uuid not null references leagues(id) on delete cascade,
  url text not null default '',
  action text not null default '',
  payload jsonb,
  size int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists sm_raw_captures_league on sm_raw_captures(league_id, created_at desc);
alter table sm_raw_captures enable row level security;
grant all on sm_raw_captures to service_role;
