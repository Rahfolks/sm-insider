create table if not exists wa_reads (
  publication_id uuid not null references publications(id) on delete cascade,
  coach_id uuid not null references coaches(id) on delete cascade,
  read_at timestamptz not null,
  primary key (publication_id, coach_id)
);
alter table wa_reads enable row level security;
grant all on wa_reads to service_role;
