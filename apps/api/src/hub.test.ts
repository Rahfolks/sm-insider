import { describe, expect, it } from 'vitest';
import { ligaIndex } from './hub.js';

const view = { divisions: [{ name: 'Divisão 1', standings: [
  { smClubId: '1', name: 'Manchester City', position: 3 },
  { smClubId: '2', name: 'Chelsea', position: 5 },
  { smClubId: '3', name: 'Paris Saint-Germain', position: 1 },
  { smClubId: '4', name: 'Atlético Madrid', position: 8 },
  { smClubId: '5', name: 'SSC Napoli', position: 9 },
] }] } as never;
const coaches = new Map([['1', { id: 'c1', name: 'Carlos' }], ['3', { id: 'c3', name: 'Rafael' }]]);

describe('ligação clube real × clube da liga', () => {
  const L = ligaIndex(view, coaches);
  it('acha os clubes da liga citados na manchete', () => {
    expect(L.mentioned('Com o VAR como protagonista, Manchester City e Chelsea empatam por 3 a 3').map((x) => x.club)).toEqual(['Manchester City', 'Chelsea']);
    expect(L.mentioned('PSG é bicampeão da Supercopa').map((x) => x.coach)).toEqual(['Rafael']);
    expect(L.mentioned('Real Madrid revela que Atleti recusou 150 milhões').map((x) => x.club)).toEqual(['Atlético Madrid']);
    expect(L.mentioned('Eliminação do Palmeiras rende zoações')).toEqual([]);
  });
  it('liga o nome da API ao clube da liga', () => {
    expect(L.team('Man City')?.coach).toBe('Carlos');
    expect(L.team('Napoli')?.club).toBe('SSC Napoli');
  });
});
