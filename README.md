# SM Insider — Football Intelligence

Web App (PWA instalável) de cobertura esportiva, estatísticas e resenha para ligas do Soccer Manager Worlds.
Liga piloto: **Donos da Bola** (Game World 468069, temporada 3).

> O jogo acontece no Soccer Manager. A experiência acontece no SM Insider.

## Arquitetura

```
Soccer Manager Worlds
  → extensão Football Intelligence (Chrome/Brave) ── grava ──► Supabase: sm_snapshots
                                                                   │
API Node (Render) ── a cada 2 min normaliza ──────────────────────┘
  ├─ tabelas da liga (clubes, jogos, gols, tabela por rodada, jogadores, treinadores)
  ├─ Central Editorial: gera texto a partir dos dados (IA opcional só reescreve o tom)
  ├─ Estúdio de Artes: PNG 1080×1080 com Sharp → Supabase Storage
  ├─ Fila de publicação com travas → WhatsApp (Baileys ou simulação)
  ├─ Resenha: guarda só respostas às mensagens do Insider
  └─ Autopilot: regras por dia/horário, estados e interrupção emergencial
PWA (Render Static Site) ── login Supabase Auth ──► API
```

| Pasta | O que é |
|---|---|
| `packages/core` | Lógica pura e testada: leitura do snapshot da extensão, estatísticas, Power Ranking, geradores de conteúdo, travas de envio, Autopilot |
| `apps/api` | Fastify + TypeScript. Auth via JWT do Supabase, rotas, jobs, WhatsApp, artes |
| `apps/web` | Vite + React + PWA (service worker, manifest, ícones, modo offline para dados já vistos) |
| `supabase/migrations` | Schema, RLS e chaves. **Já aplicado** no projeto `jpggfcwgqsdkyxwplznc` |
| `render.yaml` | Blueprint do Render com os dois serviços gratuitos |

### Princípios
- **Dado real ou nada.** Programa sem dado (Mercado, Giro Europeu, Seleção da Rodada, Copas) recusa a geração e diz o que falta. A IA, se ligada, tem a reescrita descartada quando inclui número que não estava no texto original.
- **Humano no circuito.** Rascunho → aprovação (admin da liga) → publicação.
- **Envio real é exceção.** Padrão: `WHATSAPP_DRIVER=simulated`. Grupo oficial bloqueado por `ALLOW_OFFICIAL_SEND=false` na API **e** por trigger no banco. Dedupe por conteúdo+grupo+versão, limite de 6 envios/dia por grupo, kill switch.
- **Convive com o app anterior.** `sm_snapshots` e `whatsapp_sessions` não são alteradas; a nova sessão do Baileys usa a tabela `wa_auth`.

## Rodar localmente

```bash
npm install
npm test                       # 34 testes (core + api)
cp apps/web/.env.example apps/web/.env.local
# API: crie apps/api/.env com SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e APP_ENCRYPTION_KEY (openssl rand -base64 32)
npm run build -w @sm/core
npm run dev:api                # http://localhost:10000/health
npm run dev:web                # http://localhost:5173
```

## Deploy gratuito (Render + Supabase)

1. Suba esta pasta para um repositório no GitHub.
2. Render → **New → Blueprint** → escolha o repositório. Ele cria `sm-insider-api` e `sm-insider-web`.
3. No serviço `sm-insider-api`, preencha `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API Keys → service_role). Essa chave fica **só** no Render.
4. Se os nomes/URLs dos serviços mudarem, ajuste `WEB_ORIGIN` (API) e `VITE_API_URL` (web).
5. Supabase → Authentication → URL Configuration: adicione a URL do PWA em *Site URL* e *Redirect URLs* (para o login por link).
6. **Manter a API acordada:** o plano gratuito do Render desliga o serviço após 15 min sem requisições, o que derruba o WhatsApp e os jobs. Crie um monitor gratuito (UptimeRobot ou cron-job.org) chamando `https://sm-insider-api.onrender.com/health` a cada 10 min. Um único serviço ligado o mês inteiro cabe nas ~750 h gratuitas; não deixe outro serviço gratuito sempre ligado no mesmo workspace.
7. O Supabase gratuito pausa projetos após 7 dias sem atividade; a API consulta o banco a cada minuto, o que já evita a pausa enquanto ela estiver no ar.

Custo mensal: R$ 0. Limites a acompanhar: horas de instância do Render, 500 MB de banco e 1 GB de storage do Supabase gratuito.

## Conectar o WhatsApp (homologação no grupo La Liga)

1. Use um **número dedicado** ao Insider e não deixe essa conta conectada no `sm-insider-whatsapp` ao mesmo tempo (as sessões se derrubam).
2. Coloque esse número no grupo **La Liga** pelo link de convite (o link não é guardado no sistema).
3. No Render, mude `WHATSAPP_DRIVER` para `baileys` e faça redeploy.
4. No app: **WhatsApp Connect → Conectar** → leia o QR code no celular do número.
5. **Listar grupos do número conectado** → vincule o La Liga. Ele já vem liberado como teste e com captura da Resenha ligada.
6. Publique em **Simulação** primeiro; depois **Envio real** no La Liga.

Grupo oficial: cadastre via API (`POST /leagues/:id/groups`, nasce bloqueado), libere em WhatsApp Connect e só então, ao fim da homologação, mude `ALLOW_OFFICIAL_SEND=true`.

## Perfis
`superadmin` (você, criado a partir de quem já sincroniza a liga) · `league_admin` (aprova e publica no oficial) · `editor` (gera, edita, publica em teste) · `coach` (lê matérias publicadas).
Para vincular alguém: o usuário cria conta, e você insere em `league_members` (tela de gestão de membros entra na Fase 7).

## O que depende de material que ainda não está aqui
- **Extensão Football Intelligence:** este pacote lê o que ela já grava em `sm_snapshots`. Transferências, elencos completos, copas e nota por partida entram quando a extensão capturar essas páginas.
- **`sm-insider-whatsapp`:** o contrato `WhatsAppDriver` (`apps/api/src/whatsapp/types.ts`) permite trocar o driver Baileys embutido pelo serviço existente via HTTP, se preferir mantê-lo.
- **Escudos:** monograma por enquanto; `clubs.crest_url` recebe imagens de fonte autorizada.
