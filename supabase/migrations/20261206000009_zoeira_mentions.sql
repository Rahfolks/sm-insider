-- Programas de entretenimento e JID alternativo (telefone) para marcações.
insert into programs (key, name, default_tone) values
  ('jornal_da_rodada', 'Jornal da Rodada', 'humoristico'),
  ('manchetes', 'Manchetes', 'provocativo'),
  ('memes', 'Memes da Rodada', 'humoristico')
on conflict (key) do nothing;
alter table public.coach_contacts add column if not exists whatsapp_alt text;
