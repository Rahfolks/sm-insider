import { describe, expect, it } from 'vitest';
import { maskPhone, phoneCandidates } from './coaches.js';
import { inactiveTags, tagMentions } from './mentions.js';

describe('troca de técnico', () => {
  it('monta as duas grafias de um número brasileiro sem escolher nenhuma (quem decide é o WhatsApp)', () => {
    expect(phoneCandidates('55-9678-7571')).toEqual(['555596787571', '5555996787571']);
    expect(phoneCandidates('84-9680-8636')).toEqual(['558496808636', '5584996808636']);
    expect(phoneCandidates('+55 (55) 99678-7571')).toEqual(['5555996787571', '555596787571']);
    expect(phoneCandidates('123')).toEqual([]);
  });

  it('mascara o número na tela', () => {
    expect(maskPhone('555596787571')).toBe('+55 55 •••• 7571');
  });

  it('acha técnico desligado marcado no texto (bloqueia a publicação)', () => {
    expect(inactiveTags('Pós-jogo: @JEAN CARLOS, e aí?', ['JEAN CARLOS'])).toEqual(['JEAN CARLOS']);
    expect(inactiveTags('técnico do AC Milan, e aí?', ['JEAN CARLOS'])).toEqual([]);
  });

  it('marca só quem está ligado; o técnico novo recebe a menção real', () => {
    const r = tagMentions('@João Marcelo, o Milan é seu agora', [{ name: 'João Marcelo', jid: '123456@lid' }]);
    expect(r.text).toBe('@123456, o Milan é seu agora');
    expect(r.mentions).toEqual(['123456@lid']);
  });
});
