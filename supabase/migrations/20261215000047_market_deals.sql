-- Mercado da Bola: vai e vem do futebol mundial (fonte pública, só fatos: jogador, clubes e situação)
create table if not exists market_deals (
  league_id uuid not null references leagues(id) on delete cascade,
  key text not null,
  player text not null,
  from_club text,
  to_club text,
  status text not null,
  status_raw text,
  prev_status text,
  source text not null,
  source_url text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  status_changed_at timestamptz,
  posted_at timestamptz,
  primary key (league_id, key)
);
alter table market_deals enable row level security;
grant all on market_deals to service_role;
insert into programs (key, name, default_tone) values ('mercado_bola', 'Mercado da Bola', 'provocativo') on conflict (key) do nothing;
