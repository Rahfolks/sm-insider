alter table leagues add column if not exists auto_respostas boolean not null default false;
create table if not exists auto_replies (
  id bigint generated always as identity primary key,
  league_id uuid not null references leagues(id) on delete cascade,
  ref text not null,
  content_id uuid references content_items(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (league_id, ref)
);
alter table auto_replies enable row level security;
grant all on auto_replies to service_role;
insert into programs (key, name, default_tone) values ('resposta_auto', 'Resposta automática', 'provocativo') on conflict (key) do nothing;
