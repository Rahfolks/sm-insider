import { describe, expect, it } from 'vitest';
import { bracketBody, buildBracket } from './chaveamento.js';
import type { CupMatch } from './cups.js';

const clubs = new Map(Array.from({ length: 20 }, (_, i) => [String(100 + i), `Clube ${i + 1}`]));
const m = (fix: number, h: number, a: number, round: string, date: string, score?: [number, number]): CupMatch => ({
  sm_fix_id: fix, comp_type: 'leaguecup', comp_name: 'Champions League Cup', round_name: round, match_date: date,
  home_id: String(h), away_id: String(a), home_name: '', away_name: '',
  home_score: score ? score[0] : null, away_score: score ? score[1] : null, home_pen: null, away_pen: null, played: !!score, note: null,
});

describe('chaveamento da copa', () => {
  it('20 clubes: 4 jogos na 1ª rodada = fase preliminar, 12 classificados direto', () => {
    const b = buildBracket('Champions League Cup', [m(1, 100, 101, 'Round 1', '2027-01-12'), m(2, 102, 103, 'Round 1', '2027-01-12'), m(3, 104, 105, 'Round 1', '2027-01-12'), m(4, 106, 107, 'Round 1', '2027-01-12')], clubs, new Map());
    expect(b.phases[0]!.kind).toBe('pre');
    expect(b.byes).toHaveLength(12);
    expect(bracketBody(b, { tags: false, poll: true })).toContain('Já nas oitavas sem jogar (12)');
  });
  it('depois da preliminar, 8 jogos viram oitavas e o vencedor sai do placar', () => {
    const pre = [0, 1, 2, 3].map((i) => m(i + 1, 100 + 2 * i, 101 + 2 * i, 'Round 1', '2027-01-12', [2, 1]));
    const r16 = Array.from({ length: 8 }, (_, i) => m(10 + i, 100 + 2 * i, 101 + 2 * i, 'Round 2', '2027-01-19'));
    const b = buildBracket('Champions League Cup', [...pre, ...r16], clubs, new Map());
    expect(b.phases.map((p) => p.kind)).toEqual(['pre', 'r16']);
    expect(b.phases[0]!.ties[0]!.winner).toBe('home');
  });
});
