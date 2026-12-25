-- potes exclusivos (técnicos vinculados a um grupo de clubes), hash da configuração e publicação do código
alter table draws add column if not exists exclusive jsonb not null default '[]'::jsonb;
alter table draws add column if not exists config_hash text;
alter table draws add column if not exists published_at timestamptz;
