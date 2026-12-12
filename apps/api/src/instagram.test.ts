import { describe, expect, it } from 'vitest';
import { igUsername } from './instagram.js';

describe('igUsername', () => {
  it('lê link, @ e nome', () => {
    expect(igUsername('https://www.instagram.com/aupseven?igsh=MXRubDJ3OWtmcDlhMA==')).toBe('aupseven');
    expect(igUsername('instagram.com/fut_sevenn/')).toBe('fut_sevenn');
    expect(igUsername('@Fut_Sevenn')).toBe('fut_sevenn');
    expect(igUsername('https://www.instagram.com/p/ABC123/')).toBeNull();
    expect(igUsername('nome com espaço')).toBeNull();
  });
});

import { fixFlags } from './statPost.js';
describe('fixFlags', () => {
  it('converte letras pequenas em bandeira', () => {
    expect(fixFlags('⚽ ᴀʀDybala: 32')).toBe('⚽ 🇦🇷Dybala: 32');
    expect(fixFlags('⚽ ᴘᴛRonaldo')).toBe('⚽ 🇵🇹Ronaldo');
  });
});
