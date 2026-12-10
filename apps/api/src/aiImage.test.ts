import { describe, expect, it } from 'vitest';
import { gptConfig, priceOf } from './aiImage.js';

describe('GPT para imagens', () => {
  it('fica desligado sem chave e usa padrões baratos', () => {
    const old = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const c = gptConfig();
    expect(c.enabled).toBe(false);
    expect(c.model).toBe('gpt-image-1-mini');
    expect(c.quality).toBe('medium');
    expect(c.cap).toBe(5);
    if (old) process.env.OPENAI_API_KEY = old;
  });
  it('estima o custo por imagem', () => {
    expect(priceOf('gpt-image-1-mini', 'medium')).toBe(0.011);
    expect(priceOf('modelo-desconhecido', 'high')).toBe(0.167);
  });
});
