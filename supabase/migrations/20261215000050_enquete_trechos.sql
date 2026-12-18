insert into programs (key, name, default_tone) values ('enquete_trechos', 'Enquetes da Rodada', 'provocativo') on conflict (key) do nothing;
