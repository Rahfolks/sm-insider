create table if not exists real_football_cache (
  key text primary key,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);
alter table real_football_cache enable row level security;
grant all on real_football_cache to service_role;
