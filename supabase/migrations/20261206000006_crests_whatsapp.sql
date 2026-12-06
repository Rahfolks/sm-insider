-- SM Insider — migração 006: escudos e sessão do WhatsApp
-- Escudos servidos pelo PWA em /crests/<sm_club_id>.png (fonte: luukhopman/football-logos, já usada pelo app anterior)
update clubs set crest_url = '/crests/' || sm_club_id || '.png'
where crest_url is null and sm_club_id in (
  92072016,92072154,92072155,92072406,92072036,92072124,92072125,92072062,92072064,92072178,
  92072130,92072138,92072017,92072407,92072239,92072059,92072067,92072353,92072749,92072095);
-- A API passa a usar a mesma sessão do sm-insider-whatsapp (linha 'sm-insider')
grant select, insert, update, delete on public.whatsapp_sessions to service_role;
