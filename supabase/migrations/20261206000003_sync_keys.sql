-- SM Insider — migração 003: chaves para a sincronização idempotente
alter table match_events add column if not exists player_name text;
alter table match_events add column if not exists club_id uuid references clubs(id) on delete set null;
do $$ begin
  alter table coaches add constraint coaches_league_name_key unique (league_id, name);
exception when duplicate_table or duplicate_object then null; end $$;
do $$ begin
  alter table club_tenures add constraint club_tenures_coach_season_key unique (coach_id, season);
exception when duplicate_table or duplicate_object then null; end $$;
