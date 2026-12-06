-- SM Insider — migração 002: fecha funções SECURITY DEFINER expostas via /rpc
-- handle_new_user é só gatilho: ninguém precisa chamá-la pela API.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
-- is_member / has_role são usadas pelas policies: anon não precisa; authenticated precisa
-- (elas só respondem true/false sobre o próprio usuário logado).
revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.has_role(uuid, public.member_role[]) from public, anon;
grant  execute on function public.is_member(uuid) to authenticated;
grant  execute on function public.has_role(uuid, public.member_role[]) to authenticated;
