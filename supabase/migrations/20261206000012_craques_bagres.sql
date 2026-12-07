-- Programa Craques e Bagres e seu template de arte.
insert into programs (key, name, default_tone) values ('craques_bagres', 'Craques e Bagres', 'humoristico') on conflict (key) do nothing;
insert into art_templates (key, name, width, height) values ('craques_bagres', 'Craques e Bagres', 1080, 1350) on conflict (key) do nothing;
