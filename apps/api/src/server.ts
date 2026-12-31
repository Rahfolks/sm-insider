import { registerArteJogo } from './arteJogo.js';
import { registerClubesEnquete } from './clubesEnquete.js';
import { registerFriendlies } from './friendlies.js';
import { registerReforcos } from './reforcos.js';
import { registerPowerPre } from './powerPre.js';
import { registerGastos } from './gastos.js';
import { registerChaveamento } from './chaveamento.js';
import { registerBrilhar } from './brilhar.js';
import { registerGenio } from './genio.js';
import { registerUefaNews } from './uefaNews.js';
import { registerPosJogo } from './posJogo.js';
import { registerCraque } from './craque.js';
import { registerEnquete } from './enquete.js';
import { registerMercadoDia } from './mercadoDia.js';
import { registerBolao, registerBolaoPublic } from './bolao.js';
import { registerCallouts, registerEngagement } from './engagement.js';
import { registerCentral } from './central.js';
import { registerHub } from './hub.js';
import { registerMemory } from './memory.js';
import { registerOps } from './ops.js';
import { registerCanal, registerInstagram, registerSocialRepost } from './instagram.js';
import { registerStatPosts } from './statPost.js';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import cors from '@fastify/cors';
import pino from 'pino';
import { loadEnv } from './env.js';
import { createDb, type AppContext } from './context.js';
import { HttpError } from './auth.js';
import { registerRoutes } from './routes.js';
import { registerCapture } from './capture.js';
import { registerCups } from './cups.js';
import { registerCupInterview } from './cupInterview.js';
import { registerScout } from './scout.js';
import { registerMercadoBola } from './mercadoBola.js';
import { registerSetorista } from './setorista.js';
import { registerCoachRank } from './coachRank.js';
import { registerSorteio } from './sorteio.js';
import { registerCobranca } from './cobranca.js';
import { registerTrechos } from './trechos.js';
import { registerRodada } from './rodada.js';
import { registerAtualizacoes } from './atualizacoes.js';
import { registerPush } from './push.js';
import { registerMentions } from './mentions.js';
import { registerPapo, runPapo } from './papo.js';
import { registerMemeFactory } from './memefab.js';
import { registerCoaches } from './coaches.js';
import { registerRadar } from './radar.js';
import { collectAllTrends, registerTrends } from './trends.js';
import { SimulatedDriver } from './whatsapp/simulated.js';
import { BaileysDriver } from './whatsapp/baileys.js';
import { attachResenhaCapture } from './resenha.js';
import { registerPollVotes } from './polls.js';
import { syncAll } from './sync.js';
import { runPublisher } from './publisher.js';
import { refreshReal } from './realFootball.js';
import { runAutopilot } from './autopilot.js';

export async function buildApp(ctx: AppContext) {
  const app = Fastify({ loggerInstance: ctx.log as unknown as FastifyBaseLogger, trustProxy: true, bodyLimit: 256 * 1024 });
  const origins = ctx.env.WEB_ORIGIN.split(',').map((s) => s.trim());
  await app.register(cors, { origin: origins, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] });

  app.setErrorHandler((error, req, reply) => {
    const err = error as Error & { statusCode?: number };
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) req.log.error({ err }, 'erro não tratado');
    return reply.status(status).send({ error: status >= 500 ? 'Erro interno. Tente novamente.' : err.message });
  });

  registerRoutes(app, ctx);
  registerCapture(app, ctx);
  registerMentions(app, ctx);
  registerPapo(app, ctx);
  registerMemeFactory(app, ctx);
  registerCoaches(app, ctx);
  registerRadar(app, ctx);
  registerTrends(app, ctx);
  registerArteJogo(app, ctx);
  registerClubesEnquete(app, ctx);
  registerFriendlies(app, ctx);
  registerReforcos(app, ctx);
  registerPowerPre(app, ctx);
  registerGastos(app, ctx);
  registerChaveamento(app, ctx);
  registerBrilhar(app, ctx);
  registerGenio(app, ctx);
  registerUefaNews(app, ctx);
  registerPosJogo(app, ctx);
  registerCraque(app, ctx);
  registerEnquete(app, ctx);
  registerMercadoDia(app, ctx);
  registerStatPosts(app, ctx);
  registerInstagram(app, ctx);
  registerSocialRepost(app, ctx);
  registerCanal(app, ctx);
  registerOps(app, ctx);
  registerCentral(app, ctx);
  registerHub(app, ctx);
  registerBolao(app, ctx);
  registerBolaoPublic(app, ctx);
  registerCups(app, ctx);
  registerCupInterview(app, ctx);
  registerScout(app, ctx);
  registerMercadoBola(app, ctx);
  registerSetorista(app, ctx);
  registerCoachRank(app, ctx);
  registerSorteio(app, ctx);
  registerCobranca(app, ctx);
  registerTrechos(app, ctx);
  registerRodada(app, ctx);
  registerAtualizacoes(app, ctx);
  registerPush(app, ctx);
  registerEngagement(app, ctx);
  registerCallouts(app, ctx);
  registerMemory(app, ctx);
  return app;
}

/** Laço simples de jobs: sem cron pago. Cada job tem trava para não sobrepor execuções. */
export function startJobs(ctx: AppContext) {
  const every = (name: string, ms: number, fn: () => Promise<unknown>) => {
    let running = false;
    const tick = async () => {
      if (running) return;
      running = true;
      try {
        await fn();
      } catch (e) {
        ctx.log.error({ job: name, err: (e as Error).message }, 'job falhou');
      } finally {
        running = false;
      }
    };
    setTimeout(tick, 5_000);
    return setInterval(tick, ms);
  };
  every('sync', ctx.env.SYNC_INTERVAL_SEC * 1000, () => syncAll(ctx));
  every('publisher', 60_000, () => runPublisher(ctx));
  every('autopilot', 5 * 60_000, () => runAutopilot(ctx));
  every('papo', 5 * 60_000, () => runPapo(ctx));
  // respostas automáticas a votos e falas dos técnicos (liga com auto_respostas)
  every('respostas', 2 * 60_000, async () => (await import('./respostasAuto.js')).runRespostas(ctx));
  // manchetes do futebol real: a cada 3 horas (leitura leve, respeitando o robots.txt)
  every('tendencias', 3 * 3600_000, () => collectAllTrends(ctx));
  // campeonatos reais (football-data.org): jogos a cada 30 min, tabelas a cada 6 h
  every('futebol-real', 30 * 60_000, () => refreshReal(ctx));
}

export async function main() {
  const env = loadEnv();
  const log = pino({ level: env.NODE_ENV === 'production' ? 'info' : 'debug' });
  const db = createDb(env);
  const wa = env.WHATSAPP_DRIVER === 'baileys' ? new BaileysDriver(db, env.WHATSAPP_SESSION, env.APP_ENCRYPTION_KEY, log, env.SESSION_ENCRYPTION_KEY) : new SimulatedDriver();
  const ctx: AppContext = { env, db, wa, log };

  attachResenhaCapture(ctx);

  registerPollVotes(ctx);
  const app = await buildApp(ctx);
  await app.listen({ port: env.PORT, host: '0.0.0.0' });

  // Reconecta a sessão salva automaticamente (se já houve QR lido antes)
  if (wa.kind === 'baileys') {
    const keyed = await db.from('wa_auth').select('key', { count: 'exact', head: true }).eq('session', env.WHATSAPP_SESSION);
    const legacy = env.SESSION_ENCRYPTION_KEY ? await db.from('whatsapp_sessions').select('id', { count: 'exact', head: true }).eq('id', env.WHATSAPP_SESSION) : { count: 0 };
    if (keyed.count || legacy.count) wa.start().catch((e: Error) => log.error({ err: e.message }, 'WhatsApp não iniciou'));
  }
  if (env.JOBS_ENABLED) startJobs(ctx);

  const shutdown = async () => {
    await wa.stop().catch(() => undefined);
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
