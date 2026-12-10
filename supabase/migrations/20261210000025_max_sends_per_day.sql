-- Limite de envios reais por dia, por grupo, configurável por liga (antes fixo em 16).
alter table public.leagues add column if not exists max_sends_per_day integer not null default 40 check (max_sends_per_day between 1 and 200);
