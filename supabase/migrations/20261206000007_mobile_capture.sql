-- Captura pelo celular (bookmarklet): token por liga (só o hash) e escrita no snapshot da extensão.
alter table public.leagues add column if not exists capture_token_hash text;
grant update on public.sm_snapshots to service_role;
