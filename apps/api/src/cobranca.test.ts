import { describe, expect, it } from 'vitest';
import { cobrancaBody, cobrancaLines, type CCoach, type CMatch, type CPick } from './cobranca.js';

const coaches: CCoach[] = [
  { id: 'a', name: 'Ana', clubId: '1' }, { id: 'b', name: 'Bia', clubId: '2' }, { id: 'c', name: 'Caio', clubId: '3' }, { id: 'd', name: 'Duda', clubId: '4' }, { id: 'e', name: 'Edu', clubId: '5' },
];
const m: CMatch = { matchId: 'm1', home: 'Porto', away: 'PSG', homeId: '1', awayId: '2', hg: 1, ag: 3 };

describe('cobrança do bolão', () => {
  it('pega quem votou contra o próprio time, o vidente e a zebra', () => {
    const picks: CPick[] = [
      { coachId: 'a', name: 'Ana', matchId: 'm1', pick: 'A' }, // técnico do Porto votou no PSG (acertou)
      { coachId: 'c', name: 'Caio', matchId: 'm1', pick: 'H' },
      { coachId: 'd', name: 'Duda', matchId: 'm1', pick: 'H' },
      { coachId: 'e', name: 'Edu', matchId: 'm1', pick: 'A', score: { h: 1, a: 3 } },
    ];
    const ls = cobrancaLines(m, picks, coaches);
    expect(ls.join('\n')).toContain('@Ana');
    expect(ls.join('\n')).toMatch(/contra o (próprio )?Porto/);
    expect(ls.join('\n')).toContain('@Edu');
    const body = cobrancaBody({ round: 11, division: 'Divisão 2' }, [m], picks, coaches, ['Bia']);
    expect(body).toContain('COBRANÇA DO BOLÃO · RODADA 11');
    expect(body).toContain('Vidente da rodada: @Edu, 3 pontos');
    expect(body).toContain('Não palpitaram: @Bia');
  });
  it('técnico que confiou no próprio time e perdeu', () => {
    const ls = cobrancaLines(m, [{ coachId: 'a', name: 'Ana', matchId: 'm1', pick: 'H' }], coaches);
    expect(ls[0]).toContain('@Ana');
    expect(ls[0]).toContain('1×3');
  });
});
