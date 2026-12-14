-- Diário da Bola automático: quando a rodada de uma divisão termina, gera a edição dela.
-- off = desligado · fila = rascunho com arte na Fila · enviar = aprovado e enviado sozinho ao grupo oficial
alter table public.leagues add column if not exists auto_diario text not null default 'off';
do $$ begin
  alter table public.leagues add constraint leagues_auto_diario_chk check (auto_diario in ('off', 'fila', 'enviar'));
exception when duplicate_object then null; end $$;
