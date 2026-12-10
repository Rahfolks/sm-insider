-- Um técnico pode voltar a um clube na mesma temporada: a unicidade passa a valer só para o vínculo aberto.
-- (aplicada depois do deploy do novo writeCoaches, que não usa mais upsert em (coach_id, season))
drop index if exists public.club_tenures_coach_season_key;
alter table public.club_tenures drop constraint if exists club_tenures_coach_season_key;
create unique index if not exists club_tenures_coach_open on public.club_tenures (coach_id, season) where ended_at is null;
