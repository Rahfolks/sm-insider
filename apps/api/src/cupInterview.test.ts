import { describe, expect, it } from 'vitest';
import { aggregate, cupFacts, interviewBody, ruleInterview, winnerOf } from './cupInterview.js';
import type { CupMatch } from './cups.js';

const base = { comp_type: 'leaguecup', comp_name: 'Os Donos da Bola Cup', note: null, home_pen: null, away_pen: null, played: true } as const;
const semi: CupMatch = { ...base, sm_fix_id: 8, round_name: 'Semi Final', match_date: '2026-12-08', home_id: '1', away_id: '3', home_name: 'Barcelona', away_name: 'Internazionale', home_score: 1, away_score: 1, home_pen: 5, away_pen: 4 };
const ida: CupMatch = { ...base, comp_type: 'smfacup', comp_name: 'SMFA Champions Cup', sm_fix_id: 1, round_name: 'Quartas de Final Jogo 1', match_date: '2026-12-14', home_id: '1', away_id: '2', home_name: 'Barcelona', away_name: 'SL Benfica', home_score: 3, away_score: 0 };
const volta: CupMatch = { ...ida, sm_fix_id: 2, round_name: 'Quartas de Final Jogo 2', match_date: '2026-12-21', home_id: '2', away_id: '1', home_name: 'SL Benfica', away_name: 'Barcelona', home_score: 2, away_score: 0 };
const tag = (id: string) => ({ '1': '@Jeff', '3': '@Gabi', '2': '@Leo' })[id] ?? 'técnico';

describe('entrevista pós-jogo de copa', () => {
  it('decide nos pênaltis e no agregado', () => {
    expect(winnerOf(semi, [semi])).toBe('home');
    expect(aggregate(volta, [ida, volta])).toEqual({ home: 2, away: 3 });
    expect(winnerOf(volta, [ida, volta])).toBe('away');
  });
  it('fatos trazem placar, pênaltis, técnicos e notas', () => {
    const f = cupFacts(semi, [semi], [{ sm_club_id: '3', name: 'Lautaro', rating: 5, minutes: 90, goals: 1, assists: 0, yellow: 0, red: 0, mom: false, sub_on: false }], new Map(), null, tag).join('\n');
    expect(f).toContain('(5–4 nos pênaltis)');
    expect(f).toContain('@Gabi');
    expect(f).toContain('Gols do Internazionale: Lautaro');
    expect(f).toContain('passou de fase');
  });
  it('texto marca os dois técnicos em cada pergunta', () => {
    const body = interviewBody(semi, [semi], ruleInterview(semi, [semi], tag), tag);
    expect(body).toContain('ENTREVISTA PÓS-JOGO · SEMIFINAL');
    expect(body.match(/❓ @Jeff,/g)?.length).toBe(2);
    expect(body.match(/❓ @Gabi,/g)?.length).toBe(2);
    expect(body).toContain('🏆 *Barcelona*');
  });
});

import { preFacts, preInterviewBody, rulePreInterview } from './cupInterview.js';
describe('entrevista pré-jogo da final', () => {
  const final: CupMatch = { ...semi, sm_fix_id: 9, round_name: 'Final', match_date: '2026-12-15', away_id: '2', away_name: 'Newcastle United', home_score: null, away_score: null, home_pen: null, away_pen: null, played: false };
  it('fatos falam do peso da taça, caminho e artilheiros da copa', () => {
    const f = preFacts(final, [final, semi], [{ sm_fix_id: 8, sm_club_id: '1', name: 'LAMINE YAMAL', rating: 9, minutes: 90, goals: 1, assists: 0, yellow: 0, red: 0, mom: true, sub_on: false }], null, tag).join('\n');
    expect(f).toContain('ainda NÃO disputado');
    expect(f).toContain('é CAMPEÃO');
    expect(f).toContain('Gols do Barcelona nessa copa: Lamine Yamal (1)');
    expect(f).toContain('(5–4 pên.)');
  });
  it('texto marca os dois técnicos', () => {
    const b = preInterviewBody(final, rulePreInterview(final, tag), tag);
    expect(b).toContain('ENTREVISTA PRÉ-JOGO · FINAL');
    expect(b.match(/❓ @Jeff,/g)?.length).toBe(2);
    expect(b.match(/❓ @Leo,/g)?.length).toBe(2);
  });
});

import { stripLead } from './cupInterview.js';
it('não repete o nome do técnico depois da marcação', () => {
  expect(stripLead('@Jeff Emanuel', 'Jeff, vai querer outra?')).toBe('vai querer outra?');
  expect(stripLead('@Coach LF', 'Coach LF, Sesko fez 2 gols')).toBe('Sesko fez 2 gols');
  expect(stripLead('@Jeff Emanuel', 'Jeffinho é craque?')).toBe('Jeffinho é craque?');
});
