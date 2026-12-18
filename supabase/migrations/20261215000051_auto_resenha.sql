alter table leagues add column if not exists auto_resenha text not null default 'off' check (auto_resenha in ('off','fila','enviar'));
