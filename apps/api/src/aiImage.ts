import { HttpError } from './auth.js';
import { must, type AppContext } from './context.js';

/*
 * Geração de imagens pela API da OpenAI (opcional e paga). Só liga com OPENAI_API_KEY no servidor.
 * - Modelo e qualidade configuráveis (padrão: gpt-image-1-mini, qualidade média).
 * - Teto mensal do app (OPENAI_MONTHLY_CAP_USD, padrão US$ 5) somado ao limite da própria conta OpenAI.
 * - Cada imagem gerada registra o custo estimado em ai_image_usage.
 * A cena continua sem pessoas reais: o servidor recusa nomes de técnicos, jogadores e famosos antes.
 */

const PRICES: Record<string, Record<Quality, number>> = {
  'gpt-image-1-mini': { low: 0.005, medium: 0.011, high: 0.036 },
  'gpt-image-1.5': { low: 0.009, medium: 0.034, high: 0.133 },
  'gpt-image-1': { low: 0.011, medium: 0.042, high: 0.167 },
  'dall-e-3': { low: 0.04, medium: 0.04, high: 0.08 },
  'dall-e-2': { low: 0.02, medium: 0.02, high: 0.02 },
};
/** Ordem de tentativa: o configurado e, se a conta não tiver acesso, os seguintes (DALL·E não exige verificação). */
const CHAIN = ['gpt-image-1-mini', 'gpt-image-1.5', 'gpt-image-1', 'dall-e-3'];
let workingModel: string | null = null;
const unavailable = new Set<string>();
export type Quality = 'low' | 'medium' | 'high';

export function gptConfig() {
  // OPENAI_API_KEY; ou a mesma chave já usada para os textos (AI_API_KEY), quando ela é da OpenAI
  const textKeyIsOpenAI = /api\.openai\.com/i.test(process.env.AI_BASE_URL ?? '') && !!process.env.AI_API_KEY?.trim();
  const key = process.env.OPENAI_API_KEY?.trim() || (textKeyIsOpenAI ? process.env.AI_API_KEY!.trim() : null);
  const model = process.env.OPENAI_IMAGE_MODEL?.trim() || 'gpt-image-1-mini';
  const q = (process.env.OPENAI_IMAGE_QUALITY?.trim() || 'medium') as Quality;
  const quality: Quality = ['low', 'medium', 'high'].includes(q) ? q : 'medium';
  const cap = Number(process.env.OPENAI_MONTHLY_CAP_USD ?? '5');
  return { enabled: !!key, key, model, quality, cap: Number.isFinite(cap) && cap > 0 ? cap : 5 };
}

export const priceOf = (model: string, quality: Quality) => (PRICES[model] ?? PRICES['gpt-image-1']!)[quality];

/** Gasto estimado do mês corrente (UTC), somando todas as ligas: a chave é uma só. */
export async function monthSpend(ctx: AppContext): Promise<number> {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const rows = must(await ctx.db.from('ai_image_usage').select('cost_usd').gte('created_at', start.toISOString()).limit(5000), 'gasto de IA') as Array<{ cost_usd: number | string }>;
  return Math.round(rows.reduce((a, r) => a + Number(r.cost_usd), 0) * 10000) / 10000;
}

export async function aiStatus(ctx: AppContext) {
  const c = gptConfig();
  const model = workingModel ?? c.model;
  return { gpt: c.enabled, model, quality: c.quality, cap: c.cap, spent: c.enabled ? await monthSpend(ctx) : 0, price: priceOf(model, c.quality) };
}

/** Gera uma imagem quadrada com a OpenAI. Lança HttpError com motivo claro (chave, limite, recusa). */
export async function gptImage(ctx: AppContext, leagueId: string, prompt: string, purpose: string, quality?: Quality): Promise<Buffer> {
  const c = gptConfig();
  if (!c.key) throw new HttpError(409, 'Geração com GPT não configurada (falta a chave da OpenAI no servidor).');
  const q = quality ?? c.quality;
  const spent = await monthSpend(ctx);
  const chain = [...new Set([workingModel ?? c.model, c.model, ...CHAIN])].filter((m) => !unavailable.has(m));
  let lastErr: HttpError | null = null;
  for (const model of chain) {
    const cost = priceOf(model, q);
    if (spent + cost > c.cap) throw new HttpError(429, `Teto mensal de IA atingido (US$ ${spent.toFixed(2)} de US$ ${c.cap.toFixed(2)}). Use o gerador gratuito ou aumente OPENAI_MONTHLY_CAP_USD.`);
    const dalle = model.startsWith('dall-e');
    const body = dalle
      ? { model, prompt: prompt.slice(0, 3900), size: '1024x1024', n: 1, response_format: 'b64_json', ...(model === 'dall-e-3' ? { quality: q === 'high' ? 'hd' : 'standard' } : {}) }
      : { model, prompt, size: '1024x1024', quality: q, n: 1 };
    let r: Response;
    try {
      r = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      throw new HttpError(502, `A OpenAI não respondeu (${(e as Error).message}).`);
    }
    const j = (await r.json().catch(() => ({}))) as { data?: Array<{ b64_json?: string }>; error?: { message?: string; code?: string; type?: string } };
    if (r.ok) {
      const b64 = j.data?.[0]?.b64_json;
      if (!b64) throw new HttpError(502, 'A OpenAI não devolveu a imagem.');
      workingModel = model;
      must(await ctx.db.from('ai_image_usage').insert({ league_id: leagueId, engine: 'openai', model, quality: q, cost_usd: cost, purpose }), 'registro de gasto');
      return Buffer.from(b64, 'base64');
    }
    const code = `${j.error?.code ?? ''} ${j.error?.type ?? ''}`;
    const msg = j.error?.message ?? '';
    ctx.log.warn({ status: r.status, code, msg, model }, 'OpenAI recusou a imagem');
    // modelo sem acesso nesta conta (não existe ou exige verificação): tenta o próximo
    if ((r.status === 400 || r.status === 403 || r.status === 404) && /does not exist|not have access|must be verified|verify|model_not_found/i.test(msg + code)) {
      unavailable.add(model);
      lastErr = new HttpError(502, `Nenhum modelo de imagem liberado nesta conta da OpenAI (${msg.slice(0, 120)}).`);
      continue;
    }
    if (r.status === 401) throw new HttpError(502, 'A chave da OpenAI foi recusada. Confira OPENAI_API_KEY no Render.');
    if (/insufficient_quota|billing/i.test(code) || /quota|billing|limit/i.test(msg)) throw new HttpError(429, 'A conta da OpenAI está sem saldo ou chegou ao limite de gasto.');
    if (r.status === 429) throw new HttpError(429, 'A OpenAI está limitando pedidos agora. Tente em instantes.');
    if (/safety|moderation|content_policy/i.test(code + msg)) throw new HttpError(400, 'A OpenAI recusou essa cena pelas regras de conteúdo. Descreva de outro jeito.');
    throw new HttpError(502, `A OpenAI respondeu ${r.status}: ${msg.slice(0, 160) || 'erro'}`);
  }
  throw lastErr ?? new HttpError(502, 'Nenhum modelo de imagem disponível na conta da OpenAI.');
}
