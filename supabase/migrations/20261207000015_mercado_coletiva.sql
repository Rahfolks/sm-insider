-- Mercado (transferências capturadas pela extensão) e Coletiva de imprensa.
alter table public.transfers add column if not exists status text, add column if not exists market_value numeric(14,2), add column if not exists offers jsonb not null default '[]'::jsonb, add column if not exists from_name text, add column if not exists to_name text, add column if not exists deal_date text;
insert into programs (key, name, default_tone) values ('coletiva', 'Coletiva de Imprensa', 'provocativo') on conflict (key) do nothing;
insert into art_templates (key, name, width, height) values ('facada', 'Tomou uma Facada?', 1080, 1350), ('coletiva', 'Coletiva de Imprensa', 1080, 1350), ('mercado', 'Mercado da Bola', 1080, 1350) on conflict (key) do nothing;
grant select, insert, update, delete on public.transfers to service_role;
