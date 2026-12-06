-- =====================================================================
-- SM Insider — migração 001: schema principal
-- Convive com as tabelas do app anterior (sm_snapshots, whatsapp_sessions),
-- que NÃO são alteradas por esta migração.
-- Projeto Supabase: jpggfcwgqsdkyxwplznc
-- Como rodar: Dashboard → SQL Editor → New query → colar tudo → Run.
-- Idempotente onde possível (IF NOT EXISTS). Rodar uma vez em projeto limpo.
-- Escritas de dados do jogo, WhatsApp e Autopilot são feitas pelo backend
-- com a service_role key (que ignora RLS). O front usa só a anon key.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Tipos ----------
do $$ begin
  create type member_role      as enum ('superadmin','league_admin','editor','coach');
  create type competition_type as enum ('league','cup');
  create type match_status     as enum ('scheduled','live','finished','postponed');
  create type event_type       as enum ('goal','assist','yellow','red','own_goal');
  create type data_source      as enum ('extension','manual','demo');
  create type sync_status      as enum ('running','success','partial','error');
  create type content_status   as enum ('draft','in_review','approved','scheduled','published','rejected');
  create type content_tone     as enum ('jornalistico','informal','provocativo','analitico','institucional','humoristico');
  create type group_kind       as enum ('official','test');
  create type pub_mode         as enum ('simulation','live');
  create type pub_status       as enum ('pending','scheduled','sending','sent','failed','blocked','cancelled');
  create type autopilot_mode   as enum ('off','paused','test','awaiting_approval','active');
exception when duplicate_object then null; end $$;

-- ---------- 1. Tenancy e acesso ----------
create table if not exists leagues (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  slug           text not null unique,
  game_world_id  bigint not null unique,
  season         int  not null,
  timezone       text not null default 'America/Sao_Paulo',
  branding       jsonb not null default '{}',
  created_at     timestamptz not null default now()
);

create table if not exists profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  avatar_url   text,
  created_at   timestamptz not null default now()
);

create table if not exists league_members (
  league_id  uuid not null references leagues(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  role       member_role not null default 'coach',
  sm_club_id bigint,                       -- clube do usuário no SMW (ex.: 92072353)
  created_at timestamptz not null default now(),
  primary key (league_id, profile_id)
);

-- Cria o profile automaticamente no cadastro
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, display_name, avatar_url)
  values (new.id, coalesce(new.raw_user_meta_data->>'name', split_part(new.email,'@',1)), new.raw_user_meta_data->>'avatar_url')
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- Helpers de permissão usados pelas policies
create or replace function is_member(l uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from league_members where league_id = l and profile_id = auth.uid());
$$;
create or replace function has_role(l uuid, roles member_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from league_members where league_id = l and profile_id = auth.uid() and role = any(roles))
      or exists (select 1 from league_members where profile_id = auth.uid() and role = 'superadmin');
$$;

-- ---------- 2. Dados do jogo (vindos da extensão Football Intelligence) ----------
create table if not exists competitions (
  id         uuid primary key default gen_random_uuid(),
  league_id  uuid not null references leagues(id) on delete cascade,
  type       competition_type not null,
  name       text not null,
  division   text,
  season     int not null,
  source     data_source not null default 'extension',
  synced_at  timestamptz,
  unique (league_id, name, season)
);

create table if not exists rounds (
  id             uuid primary key default gen_random_uuid(),
  league_id      uuid not null references leagues(id) on delete cascade,
  competition_id uuid not null references competitions(id) on delete cascade,
  number         int not null,
  scheduled_at   timestamptz,
  status         match_status not null default 'scheduled',
  unique (competition_id, number)
);

create table if not exists clubs (
  id               uuid primary key default gen_random_uuid(),
  league_id        uuid not null references leagues(id) on delete cascade,
  sm_club_id       bigint not null,
  name             text not null,
  short_name       text,
  crest_url        text,
  crest_cache_path text,                   -- Supabase Storage
  division         text,
  source           data_source not null default 'extension',
  synced_at        timestamptz,
  unique (league_id, sm_club_id)
);

create table if not exists coaches (
  id         uuid primary key default gen_random_uuid(),
  league_id  uuid not null references leagues(id) on delete cascade,
  profile_id uuid references profiles(id) on delete set null,
  sm_user_id bigint,
  name       text not null,
  avatar_url text,
  unique (league_id, sm_user_id)
);

create table if not exists club_tenures (
  id         uuid primary key default gen_random_uuid(),
  league_id  uuid not null references leagues(id) on delete cascade,
  coach_id   uuid not null references coaches(id) on delete cascade,
  club_id    uuid not null references clubs(id) on delete cascade,
  season     int not null,
  started_at date,
  ended_at   date
);

-- Contato de WhatsApp: acesso restrito a administradores
create table if not exists coach_contacts (
  coach_id     uuid primary key references coaches(id) on delete cascade,
  league_id    uuid not null references leagues(id) on delete cascade,
  whatsapp_jid text,                       -- criptografar na aplicação antes de gravar
  consent_at   timestamptz,
  opt_out      boolean not null default false   -- não ser citado na Resenha
);

create table if not exists players (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references leagues(id) on delete cascade,
  club_id      uuid references clubs(id) on delete set null,
  sm_player_id bigint not null,
  name         text not null,
  position     text,
  age          int,
  rating       numeric(6,3),             -- média de notas nas partidas
  games        int,
  goals        int,
  value        numeric(14,2),
  synced_at    timestamptz,
  unique (league_id, sm_player_id)
);

create table if not exists player_snapshots (
  id          bigint generated always as identity primary key,
  league_id   uuid not null references leagues(id) on delete cascade,
  player_id   uuid not null references players(id) on delete cascade,
  captured_at timestamptz not null default now(),
  rating      numeric(6,3),
  goals       int,
  games       int,
  value       numeric(14,2)
);

create table if not exists matches (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references leagues(id) on delete cascade,
  round_id     uuid not null references rounds(id) on delete cascade,
  sm_match_id  bigint,
  round_number int,
  match_date   date,
  home_club_id uuid not null references clubs(id),
  away_club_id uuid not null references clubs(id),
  home_goals   int,
  away_goals   int,
  status       match_status not null default 'scheduled',
  played_at    timestamptz,
  unique (league_id, sm_match_id)
);

create table if not exists match_events (
  id        bigint generated always as identity primary key,
  league_id uuid not null references leagues(id) on delete cascade,
  match_id  uuid not null references matches(id) on delete cascade,
  player_id uuid references players(id) on delete set null,
  type      event_type not null,
  minute    int
);

create table if not exists standings (
  id             bigint generated always as identity primary key,
  league_id      uuid not null references leagues(id) on delete cascade,
  competition_id uuid not null references competitions(id) on delete cascade,
  round_number   int not null,             -- snapshot após esta rodada
  club_id        uuid not null references clubs(id) on delete cascade,
  position       int not null,
  played int, won int, drawn int, lost int, gf int, ga int, points int,
  form           text,                     -- ex.: 'VVEDV'
  unique (competition_id, round_number, club_id)
);

create table if not exists transfers (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references leagues(id) on delete cascade,
  player_id    uuid references players(id) on delete set null,
  player_name  text not null,
  from_club_id uuid references clubs(id),
  to_club_id   uuid references clubs(id),
  fee          numeric(14,2),
  rating_at    numeric(5,2),
  age_at       int,
  occurred_at  timestamptz,
  sm_ref       text,
  unique (league_id, sm_ref)
);

create table if not exists sync_runs (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references leagues(id) on delete cascade,
  source       data_source not null,
  entity       text not null,              -- standings, fixtures, squad, transfers...
  payload_hash text,
  status       sync_status not null default 'running',
  counts       jsonb not null default '{}',
  error        text,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz
);

-- ---------- 3. Conteúdo ----------
create table if not exists programs (
  id           uuid primary key default gen_random_uuid(),
  key          text not null unique,
  name         text not null,
  default_tone content_tone not null default 'jornalistico'
);

create table if not exists content_items (
  id            uuid primary key default gen_random_uuid(),
  league_id     uuid not null references leagues(id) on delete cascade,
  program_id    uuid not null references programs(id),
  scope         jsonb not null default '{}',   -- {division, round, match_id, transfer_id}
  tone          content_tone not null default 'jornalistico',
  status        content_status not null default 'draft',
  title         text not null,
  body          text not null,
  data_snapshot jsonb not null default '{}',   -- dados usados na geração + campos indisponíveis
  external_key  text unique,                   -- liga|data|programa|escopo (evita duplicar geração automática)
  created_by    uuid references profiles(id),
  approved_by   uuid references profiles(id),
  approved_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists content_versions (
  id         bigint generated always as identity primary key,
  league_id  uuid not null references leagues(id) on delete cascade,
  content_id uuid not null references content_items(id) on delete cascade,
  version    int not null,
  title      text,
  body       text not null,
  edited_by  uuid references profiles(id),
  created_at timestamptz not null default now(),
  unique (content_id, version)
);

create table if not exists interview_questions (
  id         uuid primary key default gen_random_uuid(),
  league_id  uuid not null references leagues(id) on delete cascade,
  content_id uuid not null references content_items(id) on delete cascade,
  coach_id   uuid not null references coaches(id) on delete cascade,
  question   text not null,
  answer     text
);

create table if not exists power_rankings (
  id         uuid primary key default gen_random_uuid(),
  league_id  uuid not null references leagues(id) on delete cascade,
  round_id   uuid references rounds(id),
  division   text,
  entries    jsonb not null,               -- [{club_id, pos, delta, score, note}]
  content_id uuid references content_items(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists predictions (
  id         uuid primary key default gen_random_uuid(),
  league_id  uuid not null references leagues(id) on delete cascade,
  match_id   uuid not null references matches(id) on delete cascade,
  coach_id   uuid not null references coaches(id) on delete cascade,
  home_goals int not null,
  away_goals int not null,
  points     int,
  created_at timestamptz not null default now(),
  unique (match_id, coach_id)
);

create table if not exists art_templates (
  id     uuid primary key default gen_random_uuid(),
  key    text not null unique,
  name   text not null,
  width  int not null default 1080,
  height int not null default 1080,
  schema jsonb not null default '{}'
);

create table if not exists artworks (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references leagues(id) on delete cascade,
  content_id   uuid references content_items(id) on delete cascade,
  template_id  uuid not null references art_templates(id),
  data         jsonb not null default '{}',
  storage_path text,
  status       text not null default 'pending',
  created_at   timestamptz not null default now()
);

-- ---------- 4. Operação, WhatsApp e Resenha ----------
create table if not exists wa_sessions (
  id           uuid primary key default gen_random_uuid(),
  label        text not null,
  status       text not null default 'disconnected',
  last_seen_at timestamptz
);

create table if not exists wa_groups (
  id         uuid primary key default gen_random_uuid(),
  session_id uuid references wa_sessions(id) on delete set null,
  league_id  uuid not null references leagues(id) on delete cascade,
  name       text not null,
  jid        text unique,                  -- preenchido quando o número entrar no grupo
  kind       group_kind not null,
  allowed    boolean not null default false,
  listen     boolean not null default false,  -- capturar respostas ao Insider (Resenha)
  created_at timestamptz not null default now()
);

create table if not exists publications (
  id           uuid primary key default gen_random_uuid(),
  league_id    uuid not null references leagues(id) on delete cascade,
  content_id   uuid not null references content_items(id) on delete cascade,
  group_id     uuid not null references wa_groups(id),
  mode         pub_mode not null default 'simulation',
  status       pub_status not null default 'pending',
  scheduled_at timestamptz,
  sent_at      timestamptz,
  wa_message_id text,                      -- id da mensagem enviada (para casar respostas)
  dedupe_key   text not null unique,       -- hash(content_id, group_id, versão)
  error        text,
  created_by   uuid references profiles(id),
  created_at   timestamptz not null default now()
);

-- Trava de segurança: grupo oficial só com modo live explícito, grupo liberado e conteúdo aprovado
create or replace function guard_publication() returns trigger
language plpgsql set search_path = public as $$
declare g wa_groups; c content_items;
begin
  select * into g from wa_groups where id = new.group_id;
  select * into c from content_items where id = new.content_id;
  if g.league_id <> new.league_id or c.league_id <> new.league_id then
    raise exception 'Grupo e conteúdo precisam ser da mesma liga';
  end if;
  if not g.allowed then
    raise exception 'Grupo % não está liberado para envio', g.name;
  end if;
  if c.status not in ('approved','scheduled','published') then
    raise exception 'Conteúdo precisa estar aprovado antes de publicar';
  end if;
  if g.kind = 'official' and new.mode = 'live' and current_setting('app.allow_official_send', true) is distinct from 'true' then
    raise exception 'Envio a grupo oficial bloqueado durante a homologação';
  end if;
  return new;
end $$;
drop trigger if exists trg_guard_publication on publications;
create trigger trg_guard_publication before insert or update of group_id, mode on publications
  for each row execute function guard_publication();

create table if not exists wa_messages (
  id                    bigint generated always as identity primary key,
  league_id             uuid not null references leagues(id) on delete cascade,
  group_id              uuid not null references wa_groups(id) on delete cascade,
  sender_jid            text not null,
  coach_id              uuid references coaches(id) on delete set null,
  quoted_publication_id uuid references publications(id) on delete set null,
  reply_to_message_id   bigint references wa_messages(id) on delete set null,
  text                  text not null,
  reactions             int not null default 0,
  hidden                boolean not null default false,
  received_at           timestamptz not null default now()
);

create table if not exists quotes (
  id         uuid primary key default gen_random_uuid(),
  league_id  uuid not null references leagues(id) on delete cascade,
  content_id uuid references content_items(id) on delete cascade,
  message_id bigint not null references wa_messages(id) on delete cascade,
  coach_id   uuid references coaches(id) on delete set null,
  approved   boolean not null default false,
  unique (content_id, message_id)
);

create table if not exists autopilot_state (
  league_id      uuid primary key references leagues(id) on delete cascade,
  mode           autopilot_mode not null default 'off',
  kill_switch_at timestamptz,
  updated_by     uuid references profiles(id),
  updated_at     timestamptz not null default now()
);

create table if not exists autopilot_rules (
  id          uuid primary key default gen_random_uuid(),
  league_id   uuid not null references leagues(id) on delete cascade,
  program_id  uuid not null references programs(id),
  weekday     int not null check (weekday between 0 and 6),   -- 0 = domingo
  run_at      time not null,
  group_id    uuid references wa_groups(id),
  max_per_day int not null default 6,
  enabled     boolean not null default false
);

create table if not exists activity_log (
  id         bigint generated always as identity primary key,
  league_id  uuid references leagues(id) on delete cascade,
  actor_id   uuid references profiles(id),
  action     text not null,
  entity     text,
  entity_id  text,
  metadata   jsonb not null default '{}',
  created_at timestamptz not null default now()
);

-- Cursor da sincronização com o snapshot da extensão
create table if not exists sync_cursors (
  league_id        uuid not null references leagues(id) on delete cascade,
  source_user_id   uuid not null references auth.users(id) on delete cascade,
  last_snapshot_at timestamptz,
  primary key (league_id, source_user_id)
);

-- Estado de autenticação do Baileys do novo serviço (separado de whatsapp_sessions do serviço anterior)
create table if not exists wa_auth (
  session    text not null,
  key        text not null,
  value      text not null,                -- criptografado (AES-256-GCM) pela API
  updated_at timestamptz not null default now(),
  primary key (session, key)
);

-- ---------- Índices ----------
create index if not exists idx_matches_round     on matches(round_id);
create index if not exists idx_matches_clubs     on matches(home_club_id, away_club_id);
create index if not exists idx_standings_comp    on standings(competition_id, round_number);
create index if not exists idx_content_status    on content_items(league_id, status);
create index if not exists idx_pub_status        on publications(status, scheduled_at);
create index if not exists idx_wa_msg_pub        on wa_messages(quoted_publication_id);
create index if not exists idx_activity_league   on activity_log(league_id, created_at desc);

-- ---------- RLS ----------
do $$
declare t text;
begin
  foreach t in array array[
    'leagues','profiles','league_members','competitions','rounds','clubs','coaches','club_tenures',
    'coach_contacts','players','player_snapshots','matches','match_events','standings','transfers',
    'sync_runs','programs','content_items','content_versions','interview_questions','power_rankings',
    'predictions','art_templates','artworks','wa_sessions','wa_groups','publications','wa_messages',
    'quotes','autopilot_state','autopilot_rules','activity_log','sync_cursors','wa_auth']
  loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Recria só as policies das tabelas do SM Insider (não toca em sm_snapshots / whatsapp_sessions)
do $$
declare r record;
begin
  for r in select policyname, tablename from pg_policies where schemaname = 'public' and tablename = any(array[
    'leagues','profiles','league_members','competitions','rounds','clubs','coaches','club_tenures',
    'coach_contacts','players','player_snapshots','matches','match_events','standings','transfers',
    'sync_runs','programs','content_items','content_versions','interview_questions','power_rankings',
    'predictions','art_templates','artworks','wa_sessions','wa_groups','publications','wa_messages',
    'quotes','autopilot_state','autopilot_rules','activity_log','sync_cursors','wa_auth']) loop
    execute format('drop policy %I on %I', r.policyname, r.tablename);
  end loop;
end $$;

-- Perfil: cada um vê e edita o seu
create policy "profiles self read"   on profiles for select using (id = auth.uid());
create policy "profiles self update" on profiles for update using (id = auth.uid());

-- Liga e membros: visíveis para membros
create policy "leagues read"  on leagues        for select using (is_member(id));
create policy "members read"  on league_members for select using (is_member(league_id));
create policy "members admin" on league_members for all
  using (has_role(league_id, array['league_admin']::member_role[]))
  with check (has_role(league_id, array['league_admin']::member_role[]));

-- Catálogos globais: leitura para autenticados
create policy "programs read"  on programs      for select using (auth.uid() is not null);
create policy "templates read" on art_templates for select using (auth.uid() is not null);

-- Dados do jogo e conteúdo publicado: leitura para membros (escrita só pelo backend)
do $$
declare t text;
begin
  foreach t in array array['competitions','rounds','clubs','coaches','club_tenures','players','player_snapshots',
    'matches','match_events','standings','transfers','power_rankings','artworks','interview_questions']
  loop
    execute format('create policy "%s member read" on %I for select using (is_member(league_id))', t, t);
  end loop;
end $$;

-- Conteúdo: treinadores veem só o que foi publicado; equipe editorial vê e edita tudo
create policy "content read published" on content_items for select
  using (is_member(league_id) and (status = 'published' or has_role(league_id, array['league_admin','editor']::member_role[])));
create policy "content editorial write" on content_items for insert
  with check (has_role(league_id, array['league_admin','editor']::member_role[]));
create policy "content editorial update" on content_items for update
  using (has_role(league_id, array['league_admin','editor']::member_role[]));
create policy "versions editorial" on content_versions for all
  using (has_role(league_id, array['league_admin','editor']::member_role[]))
  with check (has_role(league_id, array['league_admin','editor']::member_role[]));

-- Bolão: membros leem; cada treinador grava só o próprio palpite
create policy "predictions read"  on predictions for select using (is_member(league_id));
create policy "predictions own"   on predictions for insert
  with check (exists (select 1 from coaches c where c.id = coach_id and c.profile_id = auth.uid()));

-- Resenha: equipe editorial lê e modera falas e citações
create policy "wa_messages editorial" on wa_messages for select
  using (has_role(league_id, array['league_admin','editor']::member_role[]));
create policy "wa_messages moderate"  on wa_messages for update
  using (has_role(league_id, array['league_admin','editor']::member_role[]));
create policy "quotes editorial" on quotes for all
  using (has_role(league_id, array['league_admin','editor']::member_role[]))
  with check (has_role(league_id, array['league_admin','editor']::member_role[]));

-- Restrito a administradores (leitura); escrita só pelo backend
create policy "contacts admin"   on coach_contacts  for select using (has_role(league_id, array['league_admin']::member_role[]));
create policy "groups admin"     on wa_groups       for select using (has_role(league_id, array['league_admin','editor']::member_role[]));
create policy "pubs read"        on publications    for select using (has_role(league_id, array['league_admin','editor']::member_role[]));
create policy "sync admin"       on sync_runs       for select using (has_role(league_id, array['league_admin']::member_role[]));
create policy "autopilot read"   on autopilot_state for select using (has_role(league_id, array['league_admin']::member_role[]));
create policy "autopilot rules"  on autopilot_rules for select using (has_role(league_id, array['league_admin']::member_role[]));
create policy "activity admin"   on activity_log    for select using (has_role(league_id, array['league_admin']::member_role[]));
-- wa_sessions, wa_auth, sync_cursors: sem policy = invisíveis para o front; só o backend acessa

-- ---------- Dados iniciais ----------
insert into leagues (name, slug, game_world_id, season)
values ('Donos da Bola', 'donos-da-bola', 468069, 3)
on conflict (game_world_id) do nothing;

insert into autopilot_state (league_id, mode)
select id, 'off' from leagues where game_world_id = 468069
on conflict (league_id) do nothing;

-- La Liga = grupo de teste. jid fica vazio até o número do Insider entrar pelo convite.
-- O link de convite NÃO é gravado no banco.
insert into wa_groups (league_id, name, kind, allowed, listen)
select id, 'La Liga', 'test', true, true from leagues where game_world_id = 468069
and not exists (select 1 from wa_groups g where g.name = 'La Liga');

insert into programs (key, name, default_tone) values
  ('cara_a_cara','Cara a Cara','jornalistico'),
  ('sem_filtro','Sem Filtro','provocativo'),
  ('microfone_aberto','Microfone Aberto','informal'),
  ('power_ranking','Power Ranking','analitico'),
  ('mercado_da_bola','Mercado da Bola','jornalistico'),
  ('tomou_uma_facada','Tomou uma Facada?','humoristico'),
  ('giro_europeu','Giro Europeu','jornalistico'),
  ('cadeira_quente','Cadeira Quente','provocativo'),
  ('bolao_insider','Bolão Insider','informal'),
  ('selecao_da_rodada','Seleção da Rodada','jornalistico'),
  ('central_das_copas','Central das Copas','jornalistico'),
  ('resenha_da_rodada','A Resenha da Rodada','informal'),
  -- programas que o app anterior já publicava
  ('previa','Prévia da Rodada','jornalistico'),
  ('raio_x','Raio-X','analitico'),
  ('craque','Craque da Rodada','jornalistico'),
  ('debate','Debate','provocativo'),
  ('backstage','Backstage','informal')
on conflict (key) do nothing;

insert into art_templates (key, name) values
  ('pre_jogo','Pré-jogo'),('pos_jogo','Pós-jogo'),('placar_final','Placar final'),
  ('contratacao','Anúncio de contratação'),('classificacao','Classificação'),
  ('power_ranking','Power Ranking'),('cara_a_cara','Cara a Cara'),
  ('selecao_rodada','Seleção da Rodada'),('campeao','Campeão'),
  ('noticia','Notícias'),('mercado','Mercado da Bola'),('resenha','A Resenha da Rodada')
on conflict (key) do nothing;

-- Profiles para usuários que já existiam antes desta migração
insert into profiles (id, display_name)
select id, split_part(email,'@',1) from auth.users
on conflict (id) do nothing;

-- Quem já sincroniza a Donos da Bola pela extensão vira superadmin da liga
insert into league_members (league_id, profile_id, role)
select l.id, s.user_id, 'superadmin'
from sm_snapshots s join leagues l on l.game_world_id = 468069
where s.payload->'db' ? '468069'
on conflict (league_id, profile_id) do nothing;

-- Buckets de imagens
insert into storage.buckets (id, name, public) values
  ('crests','crests', true),
  ('artworks','artworks', false)
on conflict (id) do nothing;
