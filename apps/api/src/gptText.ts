import { HttpError } from './auth.js';
import { gptConfig, monthSpend } from './aiImage.js';
import type { AppContext } from './context.js';

/*
 * Texto com o GPT (OpenAI, /v1/responses). Usa a mesma chave e o mesmo teto mensal das imagens.
 * O GPT só redige: os fatos vêm prontos do app, e o resultado é conferido (números e @menções)
 * antes de ser usado. Se algo não bater, o app fica com o texto das regras.
 */

/** Do mais barato e bom para redação ao mais caro. */
export const TEXT_MODELS = ['gpt-6.1-terra', 'gpt-6-luna', 'gpt-6.2-sol', 'gpt-6.1-sol', 'chat-latest'];
const RATES: Record<string, { inp: number; out: number }> = {
  'gpt-6-luna': { inp: 0.05, out: 0.25 },
  'gpt-6.1-terra': { inp: 0.5, out: 2.5 },
  'gpt-6.1-sol': { inp: 2, out: 10 },
  'gpt-6.2-sol': { inp: 2, out: 10 },
  'chat-latest': { inp: 5, out: 30 },
};
let working: string | null = null;
const missing = new Set<string>();
let blockedReason: string | null = null;
let blockedAt = 0;

export function textCost(model: string, usage?: { input_tokens?: number; output_tokens?: number } | null): number {
  const r = RATES[model] ?? { inp: 2, out: 10 };
  return Math.round((((usage?.input_tokens ?? 1500) * r.inp + (usage?.output_tokens ?? 500) * r.out) / 1e6) * 10000) / 10000;
}

/** Texto de saída de uma resposta da API (formato bruto do /v1/responses). */
export function outputText(j: unknown): string {
  const o = j as { output_text?: string; output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }> };
  if (typeof o.output_text === 'string' && o.output_text) return o.output_text;
  return (o.output ?? [])
    .flatMap((it) => it.content ?? [])
    .filter((c) => c.type === 'output_text' && typeof c.text === 'string')
    .map((c) => c.text!)
    .join('');
}

/** Extrai o primeiro objeto JSON do texto (tolera cercas de código). */
export function parseJsonLoose<T>(s: string): T | null {
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    return JSON.parse(s.slice(a, b + 1)) as T;
  } catch {
    return null;
  }
}

/** O GPT de texto está disponível? (chave presente e sem bloqueio recente de permissão) */
export function gptTextReady(): { ok: boolean; reason?: string } {
  if (!gptConfig().key) return { ok: false, reason: 'sem chave da OpenAI' };
  if (blockedReason && Date.now() - blockedAt < 10 * 60_000) return { ok: false, reason: blockedReason };
  return { ok: true };
}

/** Pede um JSON ao GPT. Lança HttpError com motivo claro. */
export async function gptJson<T>(ctx: AppContext, leagueId: string, p: { instructions: string; input: string; purpose: string; maxTokens?: number; images?: string[] }): Promise<{ data: T; model: string; cost: number }> {
  const c = gptConfig();
  if (!c.key) throw new HttpError(409, 'GPT não configurado (falta a chave da OpenAI no servidor).');
  const spent = await monthSpend(ctx);
  if (spent + 0.01 > c.cap) throw new HttpError(429, `Teto mensal de IA atingido (US$ ${spent.toFixed(2)} de US$ ${c.cap.toFixed(2)}).`);
  const pref = process.env.OPENAI_TEXT_MODEL?.trim();
  const chain = [...new Set([working, pref, ...TEXT_MODELS].filter((m): m is string => !!m && !missing.has(m)))];
  const body: Record<string, unknown> = {
    instructions: p.instructions,
    input: p.images?.length
      ? [{ role: 'user', content: [{ type: 'input_text', text: `${p.input}\n\nResponda somente com o objeto JSON pedido.` }, ...p.images.map((u) => ({ type: 'input_image', image_url: u }))] }]
      : `${p.input}\n\nResponda somente com o objeto JSON pedido.`,
    max_output_tokens: p.maxTokens ?? 1400,
    // redação curta: pouco raciocínio deixa a resposta bem mais rápida
    reasoning: { effort: 'low' },
    text: { format: { type: 'json_object' } },
  };
  const t0 = Date.now();
  for (let i = 0; i < 12 && chain.length; i++) {
    const model = chain[0]!;
    body.model = model;
    let r: Response;
    try {
      r = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      throw new HttpError(502, `A OpenAI não respondeu (${(e as Error).message}).`);
    }
    const j = (await r.json().catch(() => ({}))) as { usage?: { input_tokens?: number; output_tokens?: number }; error?: { message?: string; code?: string; type?: string; param?: string } };
    if (r.ok) {
      const txt = outputText(j);
      const data = parseJsonLoose<T>(txt);
      if (!data) throw new HttpError(502, 'O GPT devolveu um texto fora do formato esperado.');
      working = model;
      blockedReason = null;
      const cost = textCost(model, j.usage);
      ctx.log.info({ model, ms: Date.now() - t0, purpose: p.purpose, usage: j.usage }, 'GPT texto');
      await ctx.db.from('ai_image_usage').insert({ league_id: leagueId, engine: 'openai-text', model, quality: 'texto', cost_usd: cost, purpose: p.purpose });
      return { data, model, cost };
    }
    const msg = j.error?.message ?? '';
    const code = `${j.error?.code ?? ''} ${j.error?.type ?? ''}`;
    ctx.log.warn({ status: r.status, code, msg, model }, 'OpenAI recusou o texto');
    const bad = j.error?.param ?? /Unknown parameter: '([^']+)'/.exec(msg)?.[1];
    const root = bad?.split('.')[0];
    if (r.status === 400 && root && root in body && !['model', 'input', 'instructions'].includes(root)) {
      delete body[root];
      continue;
    }
    if (/does not exist|model_not_found|not have access to model/i.test(msg + code)) {
      missing.add(model);
      chain.shift();
      continue;
    }
    if (r.status === 401 || r.status === 403) {
      blockedReason = /permission|scope|insufficient/i.test(msg) ? 'a chave da OpenAI não tem permissão de texto (Model capabilities)' : 'a chave da OpenAI foi recusada';
      blockedAt = Date.now();
      throw new HttpError(502, `GPT indisponível: ${blockedReason}.`);
    }
    if (/insufficient_quota|billing/i.test(code)) throw new HttpError(429, 'A conta da OpenAI está sem saldo ou chegou ao limite de gasto.');
    if (r.status === 429) throw new HttpError(429, 'A OpenAI está limitando pedidos agora. Tente em instantes.');
    throw new HttpError(502, `A OpenAI respondeu ${r.status}: ${msg.slice(0, 160) || 'erro'}`);
  }
  throw new HttpError(502, 'Nenhum modelo de texto da OpenAI disponível para esta chave. Defina OPENAI_TEXT_MODEL no Render.');
}

/* ---------- conferência do que o GPT escreveu ---------- */

const NUM = /\d+(?:[.,]\d+)?/g;
/** Números do texto que não aparecem nos fatos fornecidos (1 e 2 por extenso não contam). */
export function strayNumbers(facts: string, text: string): string[] {
  const allowed = new Set((facts.match(NUM) ?? []).map((n) => n.replace(',', '.')));
  return [...new Set((text.match(NUM) ?? []).map((n) => n.replace(',', '.')).filter((n) => !allowed.has(n)))];
}

/** @menções do texto que não estão na lista permitida. */
export function strayMentions(allowed: string[], text: string): string[] {
  const ok = allowed.filter((a) => a.startsWith('@'));
  const found: string[] = [];
  let i = text.indexOf('@');
  while (i >= 0) {
    const hit = ok.find((a) => text.startsWith(a, i));
    if (!hit) found.push(text.slice(i, i + 18).split(/[\s,.!?]/)[0]!);
    i = text.indexOf('@', i + (hit?.length ?? 1));
  }
  return found;
}
