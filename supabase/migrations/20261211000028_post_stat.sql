insert into programs (key, name, default_tone) values ('post_stat', 'Post de estatística', 'provocativo') on conflict (key) do nothing;
