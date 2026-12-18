import { describe, expect, it } from 'vitest';
import { excerpt, lurkBody, parcialBody, stanceOf, tooHeavy } from './respostasAuto.js';

describe('respostas automáticas', () => {
  it('lê o voto do técnico', () => {
    expect(stanceOf('Mérito do Daniel Souza', 'Daniel Souza', 'Leandro Souza')).toBe('selfPraise');
    expect(stanceOf('Pontaria do time do Leandro Souza', 'Leandro Souza', 'Daniel Souza')).toBe('selfBlame');
    expect(stanceOf('Mérito do Daniel Souza', 'Leandro Souza', 'Daniel Souza')).toBe('praiseRival');
    expect(stanceOf('Posse que não serve pra nada', 'Leandro Souza', 'Daniel Souza')).toBe('neutral');
  });
  it('monta a parcial cobrando quem não votou', () => {
    const b = parcialBody('Parcial · Arsenal 1×1 Chelsea', [{ coach: 'Daniel Souza', option: 'Mérito do Daniel Souza', rival: 'Leandro Souza' }], ['Leandro Souza'], [{ option: 'Mérito do Daniel Souza', votes: 2 }, { option: 'Posse', votes: 1 }], 'x');
    expect(b).toContain('@Daniel Souza');
    expect(b).toContain('@Leandro Souza');
    expect(b).toContain('2 de 3 votos');
    expect(b).not.toMatch(/Parcial ·|\*/);
  });
  it('cutuca quem viu e não votou', () => {
    expect(lurkBody(['Alex Flu', 'Yan'], 'p1')).toMatch(/@Alex Flu.*@Yan|@Alex Flu e @Yan/);
  });
  it('corta a fala e barra fala pesada', () => {
    expect(excerpt('nessa partida, o Chelsea mostrou que teria time para brigar pelas cabeças. Mas futebol são detalhes.')).toBe('nessa partida, o Chelsea mostrou que teria time para brigar pelas cabeças.');
    expect(tooHeavy('vai tomar no c, seu arrombado')).toBe(true);
    expect(tooHeavy('futebol são detalhes')).toBe(false);
  });
});
