-- pote exclusivo removido: todos os técnicos nas mesmas condições
alter table draws drop column if exists exclusive;
update draws set forbid = '{}'::jsonb where forbid <> '{}'::jsonb;
