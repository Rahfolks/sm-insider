-- Pós-jogo por confronto (gerado automaticamente ao fim de cada rodada, enviado só após aprovação).
insert into programs (key, name, default_tone) values ('pos_jogo', 'Pós-jogo', 'provocativo') on conflict (key) do nothing;
insert into art_templates (key, name, width, height) values ('pos_jogo', 'Pós-jogo', 1080, 1350) on conflict (key) do nothing;
alter table public.leagues add column if not exists auto_pos_jogo boolean not null default true;
