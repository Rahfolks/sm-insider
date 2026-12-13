-- Mensagens no privado para técnicos (convocação): só registro de envio, sem o texto
create table if not exists public.engagement_dms (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  coach_id uuid not null references public.coaches(id) on delete cascade,
  sent_by uuid,
  chars int not null,
  wa_message_id text,
  sent_at timestamptz not null default now()
);
create index if not exists engagement_dms_coach on public.engagement_dms(league_id, coach_id, sent_at desc);
alter table public.engagement_dms enable row level security;
grant all on public.engagement_dms to service_role;
