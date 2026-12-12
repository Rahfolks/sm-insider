-- Memória editorial, Central de Enquetes, Bolão e Tribunal
create table if not exists editorial_topics (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references leagues(id) on delete cascade,
  key text not null,
  title text not null,
  kind text not null default 'assunto',
  coach_ids uuid[] not null default '{}',
  players text[] not null default '{}',
  status text not null default 'aberto',
  uses int not null default 0,
  last_lines text[] not null default '{}',
  opened_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  unique (league_id, key)
);
create index if not exists editorial_topics_recent on editorial_topics(league_id, last_used_at desc);
alter table editorial_topics enable row level security;
grant all on editorial_topics to service_role;

create table if not exists central_dismissed (
  league_id uuid not null references leagues(id) on delete cascade,
  suggestion_key text not null,
  created_at timestamptz not null default now(),
  primary key (league_id, suggestion_key)
);
alter table central_dismissed enable row level security;
grant all on central_dismissed to service_role;

alter table wa_polls add column if not exists meta jsonb;

insert into programs (key, name, default_tone) values
  ('central_enquete', 'Central de Enquetes', 'provocativo'),
  ('bolao_rodada', 'Bolão da Rodada', 'provocativo'),
  ('tribunal', 'Tribunal da Bola', 'provocativo')
on conflict (key) do nothing;
