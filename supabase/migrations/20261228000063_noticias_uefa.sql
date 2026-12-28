-- Notícias da UEFA (Champions/Europa League) ligadas aos clubes da liga e aos técnicos
alter table public.trend_items add column if not exists clubs jsonb not null default '[]';
alter table public.trend_items add column if not exists keywords text;
create index if not exists trend_items_comp on public.trend_items (league_id, comp, published_at desc);
