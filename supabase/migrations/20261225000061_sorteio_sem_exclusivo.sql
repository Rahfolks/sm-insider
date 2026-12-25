-- pote exclusivo removido do sistema: limpa os dados (a coluna fica sem uso)
update draws set exclusive = '[]'::jsonb, forbid = '{}'::jsonb;
