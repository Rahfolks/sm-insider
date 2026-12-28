-- Reforços: lista de transferências do mundo no SM (Todas as transferências), por clube
alter table public.transfers add column if not exists position text;
alter table public.transfers add column if not exists player_sm_id text;
insert into programs (key, name, default_tone) values ('reforcos', 'Reforços', 'jornalistico') on conflict (key) do nothing;
