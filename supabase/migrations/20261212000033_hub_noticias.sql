-- Central (Campeonatos): miniatura das manchetes e campeonato de cada fonte
alter table trend_items add column if not exists image_url text;
alter table trend_items add column if not exists comp text;
alter table trend_sources add column if not exists comp text;
