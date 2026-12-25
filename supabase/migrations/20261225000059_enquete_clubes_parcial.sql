insert into programs (key, name, default_tone) values ('enquete_clubes_parcial', 'Parcial da enquete dos clubes', 'provocativo') on conflict (key) do nothing;
