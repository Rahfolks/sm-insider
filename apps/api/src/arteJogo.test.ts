import { describe, expect, it } from 'vitest';
import { bareQuestion, genericHits, questionsCaption, repeats, ruleQuestions } from './arteJogo.js';

describe('arte do jogo: perguntas separadas por técnico', () => {
  it('pós-jogo: vencedor leva ironia, perdedor leva cobrança, cada um marcado no seu bloco', () => {
    const q = ruleQuestions('pos', 'Porto', 'PSG', 1, 3, '@Bruno', '@Rafa');
    const c = questionsCaption(q, 'Porto', 'PSG', '@Bruno', '@Rafa');
    expect(c).toContain('🎙️ *Porto* · @Bruno');
    expect(c).toContain('🎙️ *PSG* · @Rafa');
    expect(c.match(/❓ @Bruno, /g)?.length).toBe(1);
    expect(c.match(/❓ @Rafa, /g)?.length).toBe(1);
    expect(genericHits(c)).toEqual([]);
  });
  it('não repete pergunta já usada na rodada nem entre os dois técnicos', () => {
    const a = ruleQuestions('pos', 'Napoli', 'PSG', 2, 2, '@A', '@B', '379319193');
    expect(a.home[0]).not.toBe(a.away[0]);
    const b = ruleQuestions('pos', 'Villa', 'Dortmund', 2, 2, '@C', '@D', '379319193', [...a.home, ...a.away]);
    expect([...b.home, ...b.away].some((x) => [...a.home, ...a.away].includes(x))).toBe(false);
  });
  it('detecta ideia repetida e bordão genérico', () => {
    expect(repeats('Thuram fez o que quis na sua zaga, quem marcava ele?', ['Thuram fez o que quis na zaga: tinha alguém marcando?'])).toBe(true);
    expect(repeats('Doku deu trabalho pela esquerda?', ['Três jogos sem vencer e agora pega o líder fora?'])).toBe(false);
    expect(genericHits('já dá para fazer pose de líder?').length).toBeGreaterThan(0);
    expect(bareQuestion('❓ @Rafael (Deschamps), quem decidiu?')).toBe('quem decidiu?');
  });
  it('não repete o nome do técnico depois da marcação', () => {
    const c = questionsCaption({ headline: 'x', intro: 'i', home: ['Bruno, vai encarar?'], away: ['Rafa: medo?'], cta: 'c' }, 'Porto', 'PSG', '@Bruno Lima', '@Rafa');
    expect(c).toContain('❓ @Bruno Lima, vai encarar?');
    expect(c).toContain('❓ @Rafa, medo?');
  });
});
