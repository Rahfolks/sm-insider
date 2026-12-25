insert into programs (key, name, default_tone) values ('enquete_clubes', 'Enquete dos clubes', 'provocativo') on conflict (key) do nothing;
