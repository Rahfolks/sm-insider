-- Central de Memes: biblioteca de reações (imagens enviadas e autorizadas pelo admin), nível do humor
-- e memes automáticos depois da rodada (sempre como rascunho, nunca enviados sozinhos).
create table if not exists public.meme_library (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  storage_path text not null,
  tag text not null,
  label text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists meme_library_league_tag on public.meme_library (league_id, tag);
alter table public.meme_library enable row level security;
grant select, insert, update, delete on public.meme_library to service_role;
alter table public.leagues add column if not exists auto_memes boolean not null default false;
alter table public.leagues add column if not exists meme_level text not null default 'provocativo' check (meme_level in ('leve', 'provocativo', 'pesada'));
