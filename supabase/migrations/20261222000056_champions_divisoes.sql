-- Identidade por divisão: Divisão 1 = Champions League, Divisão 2 = Europa League
update leagues set branding = branding || '{"divisions":{"1":{"theme":"ucl","line1":"CHAMPIONS","line2":"LEAGUE","title":"Champions League","handle":"@CHAMPIONSLEAGUESM"},"2":{"theme":"uel","line1":"EUROPA","line2":"LEAGUE","title":"Europa League","handle":"@CHAMPIONSLEAGUESM"}}}'::jsonb
where slug = 'champions-league';
