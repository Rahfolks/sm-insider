-- SM Insider — migração 004: réplicas na Resenha (fala que responde a outra fala)
alter table wa_messages add column if not exists wa_message_id text;
create unique index if not exists idx_wa_messages_waid on wa_messages(group_id, wa_message_id);
