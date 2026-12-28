-- Quando cada transferência apareceu pela primeira vez na sincronização (o SM só informa o dia).
-- Linhas anteriores ficam sem horário (null); as três vistas depois das 16h25 de 28/12 recebem o horário da sincronização.
alter table public.transfers add column if not exists first_seen_at timestamptz;
alter table public.transfers alter column first_seen_at set default now();
update public.transfers set first_seen_at = '2026-12-28T22:16:00Z' where league_id='0f685f93-695b-4d2c-98b6-e06dde64f598' and sm_ref in ('at:311311037','at:311292887');
update public.transfers set first_seen_at = '2026-12-28T23:32:00Z' where league_id='0f685f93-695b-4d2c-98b6-e06dde64f598' and player_name='T.NYONI' and sm_ref like 'at:%';
