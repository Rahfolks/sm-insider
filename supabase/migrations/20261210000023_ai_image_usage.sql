-- Gasto estimado com geração de imagens por IA paga (OpenAI), para o teto mensal do app.
create table if not exists public.ai_image_usage (
  id bigint generated always as identity primary key,
  league_id uuid not null references public.leagues(id) on delete cascade,
  engine text not null,
  model text not null,
  quality text not null,
  cost_usd numeric(8, 4) not null,
  purpose text,
  created_at timestamptz not null default now()
);
create index if not exists ai_image_usage_month on public.ai_image_usage (created_at);
alter table public.ai_image_usage enable row level security;
grant select, insert on public.ai_image_usage to service_role;
grant usage, select on all sequences in schema public to service_role;
