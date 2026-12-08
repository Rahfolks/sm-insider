-- Fábrica de Memes (imagem por IA ou enviada + texto de meme).
insert into programs (key, name, default_tone) values ('fabrica_memes', 'Fábrica de Memes', 'humoristico') on conflict (key) do nothing;
insert into art_templates (key, name, width, height) values ('meme', 'Meme', 1080, 1350) on conflict (key) do nothing;
