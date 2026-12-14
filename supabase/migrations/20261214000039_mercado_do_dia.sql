-- Mercado do Dia: anúncios de negociação feitos no grupo viram um resumo do dia.
-- Só guarda mensagens com cara de mercado (vendo, procuro, troco, proposta…), só com a opção ligada na liga,
-- ignora quem pediu para não participar e apaga tudo com mais de 7 dias.

alter table public.leagues add column if not exists market_talk boolean not null default false;

create table if not exists public.wa_market_talk (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues(id) on delete cascade,
  group_id uuid not null references public.wa_groups(id) on delete cascade,
  coach_id uuid references public.coaches(id) on delete set null,
  sender_hash text not null,
  sender_name text,
  wa_message_id text not null,
  text text not null,
  received_at timestamptz not null default now(),
  unique (group_id, wa_message_id)
);
create index if not exists wa_market_talk_league on public.wa_market_talk(league_id, received_at desc);
alter table public.wa_market_talk enable row level security;
grant all on public.wa_market_talk to service_role;

insert into programs (key, name, default_tone) values ('mercado_do_dia', 'Mercado do Dia', 'provocativo') on conflict (key) do nothing;
