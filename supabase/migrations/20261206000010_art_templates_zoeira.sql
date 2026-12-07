-- Templates de arte dos programas novos (a arte referencia o template).
insert into art_templates (key, name, width, height) values
  ('resultados', 'Resultados (placar)', 1080, 1350),
  ('jornal', 'Jornal da Rodada', 1080, 1350),
  ('manchetes', 'Manchetes', 1080, 1350),
  ('meme', 'Meme', 1080, 1350)
on conflict (key) do nothing;
