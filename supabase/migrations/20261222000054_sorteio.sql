-- Sorteio estilo Champions: potes, ordem lacrada (hash publicado antes), revelação ao vivo e links por técnico
create table if not exists draws (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references leagues(id) on delete cascade,
  title text not null,
  status text not null default 'draft' check (status in ('draft', 'locked', 'done')),
  pots jsonb not null,
  coaches jsonb not null,
  forbid jsonb not null default '{}'::jsonb,
  result jsonb,
  seed text,
  commit text,
  revealed int not null default 0,
  auto_every int,
  revealed_at timestamptz,
  public_token text unique,
  content_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists draws_league on draws(league_id, created_at desc);
create table if not exists draw_links (
  token text primary key,
  draw_id uuid not null references draws(id) on delete cascade,
  coach_id text not null,
  coach_name text not null,
  opened_at timestamptz
);
create index if not exists draw_links_draw on draw_links(draw_id);
alter table draws enable row level security;
alter table draw_links enable row level security;
insert into programs (key, name, default_tone) values ('sorteio', 'Sorteio da liga', 'provocativo') on conflict (key) do nothing;
grant select, insert, update, delete on draws, draw_links to service_role;
