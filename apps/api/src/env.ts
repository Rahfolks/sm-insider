import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  PORT: z.coerce.number().default(10000),
  NODE_ENV: z.string().default('development'),
  /** Origem do PWA, para CORS. Várias separadas por vírgula. */
  WEB_ORIGIN: z.string().default('http://localhost:5173'),

  SUPABASE_URL: z.string().url(),
  /** Chave service_role: ignora RLS. Só existe no servidor. */
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),

  /** 32 bytes em base64 (openssl rand -base64 32). Criptografa telefones e a sessão do WhatsApp. */
  APP_ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'APP_ENCRYPTION_KEY precisa ter 32 bytes em base64'),

  /** simulated = nada sai do servidor; baileys = conecta um número real. */
  WHATSAPP_DRIVER: z.enum(['simulated', 'baileys']).default('simulated'),
  WHATSAPP_SESSION: z.string().default('sm-insider'),
  /** Chave do serviço anterior. Com ela, a API assume a sessão já conectada (sem novo QR). */
  SESSION_ENCRYPTION_KEY: z.string().optional(),
  /** Trava da homologação. Enquanto false, nenhum envio real vai para grupo oficial. */
  ALLOW_OFFICIAL_SEND: bool,

  /** Jobs em segundo plano (sincronização, fila de envio, Autopilot). */
  JOBS_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== 'false'),
  SYNC_INTERVAL_SEC: z.coerce.number().default(120),

  /** IA opcional, compatível com a API de chat da OpenAI. Sem isso, os textos vêm só das regras. */
  AI_BASE_URL: z.string().url().optional(),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().optional(),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Variáveis de ambiente inválidas:\n${lines}`);
  }
  return parsed.data;
}

export const aiEnabled = (env: Env) => Boolean(env.AI_BASE_URL && env.AI_API_KEY && env.AI_MODEL);
