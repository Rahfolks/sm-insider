-- Publicar com ou sem a arte do conteúdo.
alter table public.publications add column if not exists with_art boolean not null default true;
