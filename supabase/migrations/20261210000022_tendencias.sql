-- Radar de Tendências e Futebol Real × Liga.
-- Fontes externas (o servidor lê respeitando o robots.txt) e itens: notícias coletadas e referências importadas.
create table if not exists public.trend_sources (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  name text not null,
  url text not null,
  active boolean not null default true,
  last_status text, -- ok | bloqueado | robots | sem_itens | erro
  last_error text,
  last_checked_at timestamptz,
  last_count integer,
  created_at timestamptz not null default now(),
  unique (league_id, url)
);
create table if not exists public.trend_items (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  source_id uuid references public.trend_sources(id) on delete set null,
  kind text not null check (kind in ('noticia', 'referencia')),
  url text,
  title text not null,
  source_name text,
  published_at timestamptz,
  image_path text,
  format text, -- meme | manchete | comparativo | ranking | enquete | mercado | curiosidade | outro
  note text,
  favorite boolean not null default false,
  matches jsonb not null default '[]',
  used_count integer not null default 0,
  created_by uuid,
  created_at timestamptz not null default now()
);
create unique index if not exists trend_items_url on public.trend_items (league_id, url) where url is not null;
create index if not exists trend_items_recent on public.trend_items (league_id, kind, created_at desc);
alter table public.trend_sources enable row level security;
alter table public.trend_items enable row level security;
grant select, insert, update, delete on public.trend_sources, public.trend_items to service_role;
insert into programs (key, name, default_tone) values ('giro_europeu', 'Futebol Real × Liga', 'jornalistico') on conflict (key) do update set name = excluded.name;
-- índice completo (o upsert por league_id,url precisa de um índice sem condição; urls nulas não colidem)
create unique index if not exists trend_items_league_url on public.trend_items (league_id, url);
