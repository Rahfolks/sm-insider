-- Gênio Tático: selos por pontos somados (pré-temporada = amistosos). Guarda quando cada nível foi desbloqueado e se já foi anunciado.
create table if not exists public.genio_badges (
  league_id uuid not null references public.leagues(id) on delete cascade,
  season_key text not null default 'pre',
  club_sm_id text not null,
  tier int not null,
  points int not null,
  unlocked_at timestamptz not null default now(),
  announced_content_id uuid,
  primary key (league_id, season_key, club_sm_id, tier)
);
alter table public.genio_badges enable row level security;
insert into programs (key, name, default_tone) values ('genio_tatico', 'Gênio Tático', 'provocativo') on conflict (key) do nothing;
