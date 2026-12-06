-- SM Insider — migração 005: permissões do backend
-- Este projeto não concede privilégios automáticos em tabelas novas.
-- Só a API (service_role) acessa os dados; o PWA passa sempre pela API.
-- As policies de RLS continuam valendo como segunda camada.
do $$
declare t text;
begin
  foreach t in array array[
    'leagues','profiles','league_members','competitions','rounds','clubs','coaches','club_tenures',
    'coach_contacts','players','player_snapshots','matches','match_events','standings','transfers',
    'sync_runs','programs','content_items','content_versions','interview_questions','power_rankings',
    'predictions','art_templates','artworks','wa_sessions','wa_groups','publications','wa_messages',
    'quotes','autopilot_state','autopilot_rules','activity_log','sync_cursors','wa_auth']
  loop
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
grant usage, select on all sequences in schema public to service_role;
-- leitura (somente) das capturas da extensão para a sincronização
grant select on public.sm_snapshots to service_role;
