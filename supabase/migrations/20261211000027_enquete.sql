insert into programs (key, name, default_tone) values ('enquete', 'Enquete', 'provocativo') on conflict (key) do nothing;
