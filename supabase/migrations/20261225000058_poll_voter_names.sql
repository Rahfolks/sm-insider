-- nome de quem votou (pushName do WhatsApp) e apelido dado pelo admin para números sem técnico ligado
alter table wa_poll_votes add column if not exists voter_name text;
create table if not exists wa_contact_names (
  league_id uuid not null references leagues(id) on delete cascade,
  jid text not null,
  name text not null,
  updated_at timestamptz not null default now(),
  primary key (league_id, jid)
);
alter table wa_contact_names enable row level security;
grant select, insert, update, delete on wa_contact_names to service_role;
