-- Resenha do dia: pauta diária de mensagens de conversa (só sai após aprovação).
insert into programs (key, name, default_tone) values ('papo', 'Resenha do dia', 'informal') on conflict (key) do nothing;
alter table public.leagues add column if not exists papo_auto boolean not null default true;
