-- Programa "Resultados da Rodada" (arte no estilo placar ao vivo).
insert into programs (key, name, default_tone) values ('resultados', 'Resultados da Rodada', 'jornalistico')
on conflict (key) do nothing;
