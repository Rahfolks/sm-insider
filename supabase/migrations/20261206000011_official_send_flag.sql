-- A trava do grupo oficial no banco passa a ler uma coluna da liga (a configuração de sessão
-- app.allow_official_send não chega às conexões da API). Continua valendo junto com ALLOW_OFFICIAL_SEND do servidor.
alter table public.leagues add column if not exists allow_official_send boolean not null default false;

create or replace function guard_publication() returns trigger
language plpgsql set search_path = public as $$
declare g wa_groups; c content_items; l leagues;
begin
  select * into g from wa_groups where id = new.group_id;
  select * into c from content_items where id = new.content_id;
  select * into l from leagues where id = new.league_id;
  if g.league_id <> new.league_id or c.league_id <> new.league_id then
    raise exception 'Grupo e conteúdo precisam ser da mesma liga';
  end if;
  if not g.allowed then
    raise exception 'Grupo % não está liberado para envio', g.name;
  end if;
  if c.status not in ('approved','scheduled','published') then
    raise exception 'Conteúdo precisa estar aprovado antes de publicar';
  end if;
  if g.kind = 'official' and new.mode = 'live' and not coalesce(l.allow_official_send, false) then
    raise exception 'Envio a grupo oficial bloqueado durante a homologação';
  end if;
  return new;
end $$;
revoke execute on function guard_publication() from public, anon, authenticated;

-- Liberado pelo admin da liga Donos da Bola em 06/12/2026
update public.leagues set allow_official_send = true where game_world_id = 468069;
