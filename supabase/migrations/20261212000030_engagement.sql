-- Participação no grupo: só contagem por pessoa e hora (nunca o texto)
create table if not exists wa_activity (
  league_id uuid not null references leagues(id) on delete cascade,
  group_id uuid not null references wa_groups(id) on delete cascade,
  day date not null,
  hour smallint not null,
  sender_hash text not null,
  coach_id uuid references coaches(id) on delete set null,
  messages int not null default 0,
  primary key (group_id, day, hour, sender_hash)
);
create index if not exists wa_activity_league_day on wa_activity(league_id, day);
alter table wa_activity enable row level security;
grant all on wa_activity to service_role;

create or replace function bump_wa_activity(p_league uuid, p_group uuid, p_day date, p_hour smallint, p_sender text, p_coach uuid)
returns void language sql security definer set search_path = public as $$
  insert into wa_activity (league_id, group_id, day, hour, sender_hash, coach_id, messages)
  values (p_league, p_group, p_day, p_hour, p_sender, p_coach, 1)
  on conflict (group_id, day, hour, sender_hash) do update set messages = wa_activity.messages + 1, coach_id = coalesce(excluded.coach_id, wa_activity.coach_id);
$$;
revoke all on function bump_wa_activity from public, anon, authenticated;
grant execute on function bump_wa_activity to service_role;
