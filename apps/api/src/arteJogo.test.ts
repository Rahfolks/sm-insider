import { describe, expect, it } from 'vitest';
import { questionsCaption, ruleQuestions } from './arteJogo.js';

describe('arte do jogo: perguntas separadas por técnico', () => {
  it('pós-jogo: vencedor leva ironia, perdedor leva cobrança, cada um marcado no seu bloco', () => {
    const q = ruleQuestions('pos', 'Porto', 'PSG', 1, 3, '@Bruno', '@Rafa');
    const c = questionsCaption(q, 'Porto', 'PSG', '@Bruno', '@Rafa');
    expect(c).toContain('🎙️ *Porto* · @Bruno');
    expect(c).toContain('🎙️ *PSG* · @Rafa');
    expect(c.match(/❓ @Bruno, /g)?.length).toBe(2);
    expect(c.match(/❓ @Rafa, /g)?.length).toBe(2);
    expect(c).toContain('desculpa oficial');
  });
  it('não repete o nome do técnico depois da marcação', () => {
    const c = questionsCaption({ headline: 'x', intro: 'i', home: ['Bruno, vai encarar?'], away: ['Rafa: medo?'], cta: 'c' }, 'Porto', 'PSG', '@Bruno Lima', '@Rafa');
    expect(c).toContain('❓ @Bruno Lima, vai encarar?');
    expect(c).toContain('❓ @Rafa, medo?');
  });
});
