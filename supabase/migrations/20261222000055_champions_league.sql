-- Liga nova "Champions League" no mesmo app, com tema próprio; o Game World do SM entra quando a liga for criada lá
alter table leagues alter column game_world_id drop not null;
insert into leagues (name, slug, season, game_world_id, branding, auto_resenha, auto_respostas, auto_pos_jogo, papo_auto, allow_official_send)
select 'Champions League', 'champions-league', 1, null,
  '{"theme":"ucl","line1":"CHAMPIONS","line2":"LEAGUE","title":"Champions League","handle":"@CHAMPIONSLEAGUESM"}'::jsonb,
  'off', false, false, false, false
where not exists (select 1 from leagues where slug = 'champions-league');
insert into league_members (league_id, profile_id, role)
select l.id, '22162220-f6d4-4c29-a383-e008d46b7a47', 'superadmin' from leagues l where l.slug = 'champions-league'
on conflict do nothing;
