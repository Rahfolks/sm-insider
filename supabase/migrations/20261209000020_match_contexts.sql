-- Radar da Rodada: contexto estruturado e potencial de resenha de cada partida (recalculado a cada sincronização).
create table if not exists public.match_contexts (
  league_id uuid not null references public.leagues(id) on delete cascade,
  sm_match_id text not null,
  division text not null,
  round integer not null,
  played boolean not null,
  potential integer not null,
  headline text not null,
  summary text not null,
  reasons jsonb not null default '[]',
  facts jsonb not null default '[]',
  recommended jsonb not null default '[]',
  updated_at timestamptz not null default now(),
  primary key (league_id, sm_match_id, played)
);
create index if not exists match_contexts_round on public.match_contexts (league_id, division, round);
alter table public.match_contexts enable row level security;
grant select, insert, update, delete on public.match_contexts to service_role;
