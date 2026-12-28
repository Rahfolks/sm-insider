-- Amistosos: gols de cada jogo (nas copas e amistosos vindos do SM) e o programa do post
alter table public.cup_matches add column if not exists goals jsonb;
insert into programs (key, name, default_tone) values ('amistosos', 'Amistosos', 'provocativo') on conflict (key) do nothing;
