insert into programs (key, name, default_tone) values ('copa_final', 'Final de Copa', 'provocativo')
on conflict (key) do nothing;
