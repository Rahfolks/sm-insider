import { describe, expect, it } from 'vitest';
import { costFromUsage, gptConfig, pickImageModel, priceOf } from './aiImage.js';

describe('GPT para imagens', () => {
  it('fica desligado sem chave e usa padrões baratos', () => {
    const old = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    const c = gptConfig();
    expect(c.enabled).toBe(false);
    expect(c.model).toBe(null);
    expect(c.quality).toBe('medium');
    expect(c.cap).toBe(5);
    if (old) process.env.OPENAI_API_KEY = old;
  });
  it('escolhe o modelo de imagem liberado na conta', () => {
    const ids = ['gpt-5', 'gpt-image-2', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2.5-flare-2026-09-08'];
    expect(pickImageModel(ids)).toBe('gpt-image-2.5-flare');
    expect(pickImageModel(ids, 'gpt-image-2.5-sunburst')).toBe('gpt-image-2.5-sunburst');
    expect(pickImageModel(ids, 'gpt-image-1-mini')).toBe('gpt-image-2.5-flare');
    expect(pickImageModel(['gpt-5'])).toBe(null);
  });
  it('calcula o custo pelos tokens', () => {
    expect(costFromUsage('gpt-image-2.5-flare', { input_tokens: 100, output_tokens: 1000 })).toBe(0.0305);
    expect(costFromUsage('gpt-image-2.5-flare', null)).toBe(null);
    expect(priceOf('x', 'medium')).toBe(0.05);
  });
});
