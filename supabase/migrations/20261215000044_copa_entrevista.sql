insert into programs (key, name, default_tone) values ('copa_entrevista', 'Entrevista Pós-jogo de Copa', 'provocativo')
on conflict (key) do nothing;
