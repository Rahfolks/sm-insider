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

import { dealDate } from './sync.js';
describe('dealDate', () => {
  it('põe o ano', () => {
    const now = new Date('2026-12-12T12:00:00Z');
    expect(dealDate('Nov 30', now)).toBe('2026-11-30');
    expect(dealDate('Dec 30', now)).toBe('2025-12-30');
    expect(dealDate('2026-11-02', now)).toBe('2026-11-02');
    expect(dealDate('30/11', now)).toBe('2026-11-30');
  });
});
