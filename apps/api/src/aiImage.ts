import { HttpError } from './auth.js';
import { must, type AppContext } from './context.js';

/*
 * Geração de imagens pela API da OpenAI (opcional e paga). Só liga com OPENAI_API_KEY no servidor.
 * - O modelo é descoberto na própria conta (GET /v1/models): usa OPENAI_IMAGE_MODEL se estiver liberado,
 *   senão o "gpt-image" mais novo, preferindo a linha rápida/barata (flare / mini).
 * - Custo calculado pelos tokens que a OpenAI devolve (usage); sem usage, usa uma estimativa.
 * - Teto mensal do app (OPENAI_MONTHLY_CAP_USD, padrão US$ 5) somado ao limite da própria conta OpenAI.
 * A cena continua sem pessoas reais: o servidor recusa nomes de técnicos, jogadores e famosos antes.
 */

export type Quality = 'low' | 'medium' | 'high';

/** US$ por 1M tokens: texto de entrada e imagem de saída (tabela oficial; famílias novas herdam o padrão). */
const RATES: Array<[RegExp, { inp: number; out: number }]> = [
  [/^gpt-image-1-mini/, { inp: 2, out: 8 }],
  [/^gpt-image-1(\.|-|$)/, { inp: 5, out: 40 }],
  [/^gpt-image/, { inp: 5, out: 30 }],
];
/** Estimativa antes de gerar (para o teto): imagem quadrada típica. */
const EST: Record<Quality, number> = { low: 0.01, medium: 0.05, high: 0.2 };

export const priceOf = (_model: string, quality: Quality) => EST[quality];

export function costFromUsage(model: string, usage?: { input_tokens?: number; output_tokens?: number } | null): number | null {
  if (!usage || typeof usage.output_tokens !== 'number') return null;
  const r = RATES.find(([re]) => re.test(model))?.[1] ?? { inp: 5, out: 30 };
  return Math.round((((usage.input_tokens ?? 0) * r.inp + usage.output_tokens * r.out) / 1e6) * 10000) / 10000;
}

/** Escolhe o modelo entre os liberados: preferido → linha rápida mais nova → qualquer gpt-image mais novo. */
export function pickImageModel(ids: string[], preferred?: string | null): string | null {
  const img = ids.filter((id) => /^gpt-image/.test(id) && !/\d{4}-\d{2}-\d{2}$/.test(id));
  if (preferred && ids.includes(preferred)) return preferred;
  if (!img.length) return null;
  const ver = (id: string) => Number(/^gpt-image-(\d+(?:\.\d+)?)/.exec(id)?.[1] ?? 0);
  const fast = (id: string) => (/flare|mini/.test(id) ? 1 : 0);
  return [...img].sort((a, b) => fast(b) - fast(a) || ver(b) - ver(a))[0]!;
}

export function gptConfig() {
  // OPENAI_API_KEY; ou a mesma chave já usada para os textos (AI_API_KEY), quando ela é da OpenAI
  const textKeyIsOpenAI = /api\.openai\.com/i.test(process.env.AI_BASE_URL ?? '') && !!process.env.AI_API_KEY?.trim();
  const key = process.env.OPENAI_API_KEY?.trim() || (textKeyIsOpenAI ? process.env.AI_API_KEY!.trim() : null);
  const model = process.env.OPENAI_IMAGE_MODEL?.trim() || null;
  const q = (process.env.OPENAI_IMAGE_QUALITY?.trim() || 'medium') as Quality;
  const quality: Quality = ['low', 'medium', 'high'].includes(q) ? q : 'medium';
  const cap = Number(process.env.OPENAI_MONTHLY_CAP_USD ?? '5');
  return { enabled: !!key, key, model, quality, cap: Number.isFinite(cap) && cap > 0 ? cap : 5 };
}

/** Nomes atuais, do mais rápido/barato ao mais caro. Usados quando a chave não pode listar modelos (chave restrita). */
export const FALLBACK_MODELS = ['gpt-image-2.6-flare', 'gpt-image-2.5-flare', 'gpt-image-2.6-sunburst', 'gpt-image-2.5-sunburst', 'gpt-image-2'];
let workingModel: string | null = null;
const missing = new Set<string>();

let cached: { model: string | null; at: number; ids: string[]; restricted?: boolean } | null = null;

/** Lista os modelos de imagem que a chave enxerga (cache de 6h). */
export async function discoverModel(ctx: AppContext, force = false): Promise<{ model: string | null; ids: string[]; restricted?: boolean }> {
  const c = gptConfig();
  if (!c.key) return { model: null, ids: [] };
  if (!force && cached && Date.now() - cached.at < 6 * 3600_000) return cached;
  let r: Response;
  try {
    r = await fetch('https://api.openai.com/v1/models', { headers: { Authorization: `Bearer ${c.key}` }, signal: AbortSignal.timeout(20_000) });
  } catch (e) {
    throw new HttpError(502, `A OpenAI não respondeu (${(e as Error).message}).`);
  }
  if (r.status === 401) throw new HttpError(502, 'A chave da OpenAI foi recusada. Confira OPENAI_API_KEY no Render.');
  const j = (await r.json().catch(() => ({}))) as { data?: Array<{ id: string }>; error?: { message?: string } };
  // chave restrita sem permissão de listar modelos: segue tentando os nomes conhecidos na geração
  if (r.status === 403) {
    cached = { model: workingModel ?? c.model, at: Date.now(), ids: [], restricted: true };
    return cached;
  }
  if (!r.ok) throw new HttpError(502, `A OpenAI respondeu ${r.status} ao listar modelos: ${j.error?.message?.slice(0, 160) ?? 'erro'}`);
  const ids = (j.data ?? []).map((m) => m.id);
  const imgIds = ids.filter((id) => /^(gpt-image|dall-e)/.test(id)).sort();
  cached = { model: pickImageModel(ids, c.model), at: Date.now(), ids: imgIds };
  ctx.log.info({ model: cached.model, available: imgIds }, 'modelos de imagem da OpenAI');
  return cached;
}

/** Gasto do mês corrente (UTC), somando todas as ligas: a chave é uma só. */
export async function monthSpend(ctx: AppContext): Promise<number> {
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const rows = must(await ctx.db.from('ai_image_usage').select('cost_usd').gte('created_at', start.toISOString()).limit(5000), 'gasto de IA') as Array<{ cost_usd: number | string }>;
  return Math.round(rows.reduce((a, r) => a + Number(r.cost_usd), 0) * 10000) / 10000;
}

export async function aiStatus(ctx: AppContext) {
  const c = gptConfig();
  let model: string | null = c.model;
  let available: string[] = [];
  let problem: string | null = null;
  if (c.enabled) {
    try {
      const d = await discoverModel(ctx);
      model = d.model;
      available = d.ids;
      if (!model && !d.restricted) problem = 'A chave não tem nenhum modelo de imagem liberado (veja os limites do projeto na OpenAI).';
    } catch (e) {
      problem = (e as Error).message;
    }
  }
  return { gpt: c.enabled && !problem, model: model ?? (c.enabled ? 'automático' : null), available, problem, quality: c.quality, cap: c.cap, spent: c.enabled ? await monthSpend(ctx) : 0, price: priceOf(model ?? '', c.quality) };
}

/** Gera uma imagem quadrada com a OpenAI. Lança HttpError com motivo claro (chave, limite, recusa). */
export async function gptImage(ctx: AppContext, leagueId: string, prompt: string, purpose: string, quality?: Quality, size = '1024x1024'): Promise<Buffer> {
  const c = gptConfig();
  if (!c.key) throw new HttpError(409, 'Geração com GPT não configurada (falta a chave da OpenAI no servidor).');
  const q = quality ?? c.quality;
  const spent = await monthSpend(ctx);
  if (spent + EST[q] > c.cap) throw new HttpError(429, `Teto mensal de IA atingido (US$ ${spent.toFixed(2)} de US$ ${c.cap.toFixed(2)}). Use o gerador gratuito ou aumente OPENAI_MONTHLY_CAP_USD.`);

  const d = await discoverModel(ctx);
  const candidates = d.restricted
    ? [...new Set([workingModel, c.model, ...FALLBACK_MODELS].filter((m): m is string => !!m && !missing.has(m)))]
    : d.model ? [d.model] : [];
  if (!candidates.length) throw new HttpError(502, 'A chave da OpenAI não tem nenhum modelo de imagem liberado. Na OpenAI, confira os modelos permitidos do projeto.');
  let model = candidates.shift()!;
  const body: Record<string, unknown> = { model, prompt, size, quality: q, n: 1 };
  for (let attempt = 0; attempt < 10; attempt++) {
    let r: Response;
    try {
      r = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(150_000),
      });
    } catch (e) {
      throw new HttpError(502, `A OpenAI não respondeu (${(e as Error).message}).`);
    }
    const j = (await r.json().catch(() => ({}))) as {
      data?: Array<{ b64_json?: string }>;
      usage?: { input_tokens?: number; output_tokens?: number };
      error?: { message?: string; code?: string; type?: string; param?: string };
    };
    if (r.ok) {
      const b64 = j.data?.[0]?.b64_json;
      if (!b64) throw new HttpError(502, 'A OpenAI não devolveu a imagem.');
      const cost = costFromUsage(model, j.usage) ?? EST[q];
      workingModel = model;
      if (cached) cached.model = model;
      must(await ctx.db.from('ai_image_usage').insert({ league_id: leagueId, engine: 'openai', model, quality: q, cost_usd: cost, purpose }), 'registro de gasto');
      return Buffer.from(b64, 'base64');
    }
    const code = `${j.error?.code ?? ''} ${j.error?.type ?? ''}`;
    const msg = j.error?.message ?? '';
    ctx.log.warn({ status: r.status, code, msg, model, param: j.error?.param }, 'OpenAI recusou a imagem');
    // parâmetro que o modelo não aceita: tira e tenta de novo
    const bad = j.error?.param ?? /Unknown parameter: '([^']+)'/.exec(msg)?.[1] ?? /Invalid value .* '([a-z_]+)'/i.exec(msg)?.[1];
    if (r.status === 400 && bad && bad in body && bad !== 'model' && bad !== 'prompt') {
      delete body[bad];
      continue;
    }
    // modelo inexistente para esta chave: passa para o próximo nome conhecido
    if (/does not exist|model_not_found|not have access/i.test(msg + code) && candidates.length) {
      missing.add(model);
      if (workingModel === model) workingModel = null;
      model = candidates.shift()!;
      body.model = model;
      continue;
    }
    if (/does not exist|model_not_found/i.test(msg + code) && !d.restricted && attempt === 0) {
      cached = null;
      const d2 = await discoverModel(ctx, true);
      if (d2.model && d2.model !== model) {
        model = d2.model;
        body.model = model;
        continue;
      }
      throw new HttpError(502, `A OpenAI diz que o modelo ${model} não existe para esta chave. Modelos de imagem visíveis: ${d2.ids.join(', ') || 'nenhum'}.`);
    }
    if (/does not exist|model_not_found/i.test(msg + code)) throw new HttpError(502, `Nenhum dos modelos de imagem conhecidos está liberado nesta chave (${[...missing].join(', ')}). Defina OPENAI_IMAGE_MODEL no Render com o nome certo.`);
    if (r.status === 401) throw new HttpError(502, 'A chave da OpenAI foi recusada. Confira OPENAI_API_KEY no Render.');
    if (/verif/i.test(msg)) throw new HttpError(403, 'A OpenAI exige verificar a organização para gerar imagens (Settings → Organization → General → Verify).');
    if (/insufficient_quota|billing/i.test(code) || /quota|billing/i.test(msg)) throw new HttpError(429, 'A conta da OpenAI está sem saldo ou chegou ao limite de gasto.');
    if (r.status === 429) throw new HttpError(429, 'A OpenAI está limitando pedidos agora. Tente em instantes.');
    if (/safety|moderation|content_policy/i.test(code + msg)) throw new HttpError(400, 'A OpenAI recusou essa cena pelas regras de conteúdo. Descreva de outro jeito.');
    throw new HttpError(502, `A OpenAI respondeu ${r.status}: ${msg.slice(0, 160) || 'erro'}`);
  }
  throw new HttpError(502, 'A OpenAI recusou os parâmetros da imagem.');
}
