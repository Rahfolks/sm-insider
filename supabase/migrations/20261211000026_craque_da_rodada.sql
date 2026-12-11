-- Craque da Rodada: enquetes do WhatsApp com votos lidos pelo app e vencedores da temporada.
insert into programs (key, name, default_tone) values
  ('craque_rodada', 'Craque da Rodada', 'provocativo'),
  ('craque_resultado', 'Craque da Rodada · resultado', 'provocativo')
on conflict (key) do nothing;

create table if not exists public.wa_polls (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  content_id uuid references public.content_items(id) on delete set null,
  publication_id uuid references public.publications(id) on delete set null,
  group_jid text not null,
  msg_id text not null unique,
  secret text not null,
  question text not null,
  options jsonb not null,
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists wa_polls_content on public.wa_polls (content_id);

create table if not exists public.wa_poll_votes (
  poll_id uuid not null references public.wa_polls(id) on delete cascade,
  voter text not null,
  options jsonb not null default '[]',
  voted_at timestamptz not null default now(),
  primary key (poll_id, voter)
);

create table if not exists public.craque_winners (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  season int not null,
  round int not null,
  player text not null,
  sm_club_id text not null,
  club text not null,
  votes int not null default 0,
  total_votes int not null default 0,
  content_id uuid references public.content_items(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (league_id, season, round)
);

alter table public.wa_polls enable row level security;
alter table public.wa_poll_votes enable row level security;
alter table public.craque_winners enable row level security;
grant select, insert, update, delete on public.wa_polls, public.wa_poll_votes, public.craque_winners to service_role;
