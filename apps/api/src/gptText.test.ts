import { describe, expect, it } from 'vitest';
import { outputText, parseJsonLoose, strayMentions, strayNumbers } from './gptText.js';
import { cleanHeadline } from './gptWriter.js';

describe('GPT para textos', () => {
  it('lê o texto da resposta bruta do /v1/responses', () => {
    const j = { output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: '{"a":1}' }] }] };
    expect(outputText(j)).toBe('{"a":1}');
    expect(parseJsonLoose<{ a: number }>('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonLoose('nada')).toBe(null);
  });
  it('barra números e marcações que não estão nos fatos', () => {
    expect(strayNumbers('posição 9 com 12 pontos', 'Nono lugar, 12 pontos e 3 derrotas')).toEqual(['3']);
    expect(strayMentions(['@Carlo Ancelotti', 'técnico do Chelsea'], 'E aí @Carlo Ancelotti?')).toEqual([]);
    expect(strayMentions(['@Carlo Ancelotti'], 'E aí @Juliano?')).toEqual(['@Juliano']);
  });
  it('limpa o lixo do fim das manchetes de feed', () => {
    expect(cleanHeadline("Real Madrid se rende a golaço de Mbappé: 'Lembrou Ronaldo' 3h ESPN.com.br")).toBe("Real Madrid se rende a golaço de Mbappé: 'Lembrou Ronaldo'");
    expect(cleanHeadline('Flamengo anuncia reforço há 2 horas')).toBe('Flamengo anuncia reforço');
    expect(cleanHeadline('Arsenal vence e segue líder')).toBe('Arsenal vence e segue líder');
  });
});
