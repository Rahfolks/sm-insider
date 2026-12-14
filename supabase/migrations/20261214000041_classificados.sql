insert into programs (key, name, default_tone) values ('classificados_da_bola', 'Classificados da Bola', 'humoristico') on conflict (key) do nothing;
