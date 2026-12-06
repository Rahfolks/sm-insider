import { TONE_LABEL, type Tone } from '@sm/core';
import { aiEnabled, type Env } from './env.js';

/** Números presentes num texto (inteiros e decimais, com vírgula ou ponto). */
export const numbersIn = (s: string): string[] => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(',', '.'));

/**
 * A IA só reescreve o tom. Se aparecer qualquer número que não estava no texto original,
 * a reescrita é descartada: o texto das regras (baseado em dados reais) prevalece.
 */
export function introducesNewNumbers(original: string, rewritten: string): string[] {
  const allowed = new Set(numbersIn(original));
  return [...new Set(numbersIn(rewritten).filter((n) => !allowed.has(n)))];
}

export async function rewriteWithAI(env: Env, text: string, tone: Tone): Promise<{ text: string; used: boolean; note?: string }> {
  if (!aiEnabled(env)) return { text, used: false };
  try {
    const res = await fetch(`${env.AI_BASE_URL!.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.AI_API_KEY}` },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        model: env.AI_MODEL,
        temperature: 0.7,
        messages: [
          {
            role: 'system',
            content:
              'Você é redator de um portal esportivo de uma liga virtual de futebol. Reescreva o texto em português do Brasil no tom pedido. ' +
              'Regras: não acrescente nenhum fato, número, placar, nome ou estatística que não esteja no texto original; mantenha todos os números exatamente como estão; ' +
              'mantenha a mesma estrutura de linhas e listas; não use hashtags nem emojis; responda só com o texto reescrito.',
          },
          { role: 'user', content: `Tom: ${TONE_LABEL[tone]}\n\nTexto:\n${text}` },
        ],
      }),
    });
    if (!res.ok) return { text, used: false, note: `IA indisponível (${res.status}); mantido o texto das regras.` };
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const out = json.choices?.[0]?.message?.content?.trim();
    if (!out) return { text, used: false, note: 'IA devolveu resposta vazia; mantido o texto das regras.' };
    const extra = introducesNewNumbers(text, out);
    if (extra.length) return { text, used: false, note: `IA tentou incluir números que não estão nos dados (${extra.join(', ')}); reescrita descartada.` };
    return { text: out, used: true };
  } catch (e) {
    return { text, used: false, note: `IA falhou (${(e as Error).message}); mantido o texto das regras.` };
  }
}
