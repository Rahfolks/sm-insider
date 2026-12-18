create table if not exists league_history (
  league_id uuid primary key references leagues(id) on delete cascade,
  best jsonb,
  seasons jsonb,
  updated_at timestamptz not null default now()
);
alter table league_history enable row level security;
grant all on league_history to service_role;
insert into programs (key, name, default_tone) values
  ('tecnicos_ranking', 'Ranking dos Técnicos', 'provocativo'),
  ('craque_rodada_card', 'Craque da Rodada (arte)', 'provocativo')
on conflict (key) do nothing;
