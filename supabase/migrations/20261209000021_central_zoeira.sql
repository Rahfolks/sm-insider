-- Central da Zoeira: formatos do mesmo motor (Radar da Rodada).
insert into programs (key, name, default_tone) values
  ('deu_zebra', 'Deu Zebra', 'humoristico'),
  ('virou_passeio', 'Virou Passeio', 'humoristico'),
  ('crise_fc', 'Crise FC', 'provocativo'),
  ('var_da_resenha', 'VAR da Resenha', 'provocativo'),
  ('plantao_da_zoeira', 'Plantão da Zoeira', 'humoristico'),
  ('estacionou_o_onibus', 'Estacionou o Ônibus', 'humoristico'),
  ('desaparecidos_fc', 'Desaparecidos FC', 'humoristico'),
  ('opiniao_impopular', 'Opinião Impopular', 'provocativo'),
  ('professor_pardal', 'Professor Pardal', 'humoristico')
on conflict (key) do nothing;
