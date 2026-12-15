insert into programs (key, name, default_tone) values ('destaque_partida', 'Destaque da Partida', 'provocativo')
on conflict (key) do nothing;
