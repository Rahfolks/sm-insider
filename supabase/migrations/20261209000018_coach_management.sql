-- Gerenciamento de técnicos: troca pelo painel, histórico de vínculos e validação do WhatsApp.
alter table public.coaches add column if not exists active boolean not null default true;
alter table public.coaches add column if not exists nickname text;
alter table public.club_tenures add column if not exists source text not null default 'sync' check (source in ('sync', 'manual'));
alter table public.coach_contacts add column if not exists validated_at timestamptz;
alter table public.coach_contacts add column if not exists validation text check (validation in ('ok', 'grupo', 'nao_encontrado', 'pendente'));
-- um único técnico com vínculo aberto por clube e temporada
create unique index if not exists club_tenures_one_open on public.club_tenures (club_id, season) where ended_at is null;
-- número informado aguardando validação pelo WhatsApp (criptografado pelo servidor)
alter table public.coach_contacts add column if not exists pending_phone text;
alter table public.coach_contacts alter column whatsapp_jid drop not null;
