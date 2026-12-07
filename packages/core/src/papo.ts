/*
 * Resenha do dia: mensagens curtas de conversa para manter o grupo ativo entre as rodadas.
 * Tudo sai de dados reais da liga, marca os técnicos e segue o tom "resenha de amigos".
 * O app monta a pauta de manhã; o admin aprova com um toque e cada mensagem sai no horário.
 */
import { formPoints, nextRound, roundMatches, topScorers } from './stats.js';
import type { DivisionView, LeagueView, StandingRow } from './types.js';
import { makePicker, who, type Picker } from './zoeira.js';

export type PapoKind = 'provocacao' | 'enquete' | 'voce_sabia' | 'rivalidade' | 'aquecimento';

export interface PapoItem {
  kind: PapoKind;
  /** Horário local "HH:MM" em que a mensagem sai. */
  slot: string;
  text: string;
  poll?: { question: string; options: string[] };
}

export const PAPO_LABEL: Record<PapoKind, string> = {
  provocacao: 'Provocação',
  enquete: 'Enquete',
  voce_sabia: 'Você sabia?',
  rivalidade: 'Rivalidade',
  aquecimento: 'Aquecimento',
};

/** Horários padrão da pauta (fuso da liga). Nada sai entre 23h e 8h. */
export const PAPO_SLOTS = ['10:30', '15:00', '20:00'];

export const PAPO_BANK = {
  papo_queda: [
    '{t}, {n} jogos sem vencer. Fase ruim ou é o novo normal do {clube}?',
    '{t}, o {clube} caiu pra {pos}º. Já tem plano B ou vai no improviso mesmo?',
    'Pergunta séria pro {t}: o {clube} volta a ganhar ainda nesta temporada?',
  ],
  papo_alta: [
    '{t}, {fp} de 15 pontos nos últimos 5. Qual é o segredo? O grupo quer saber.',
    '{t}, o {clube} está voando. Alguém aqui tem coragem de dizer que é sorte?',
    'O {clube} do {t} não para de ganhar. Quem vai ser o primeiro a parar esse time?',
  ],
  papo_lider: [
    '{t}, a liderança da {div} pesa ou dá pra dormir tranquilo?',
    'Líder da {div}: {clube}. {t}, quem você acha que ainda te alcança?',
    '{t}, {gap} pontos de vantagem. Já dá pra encomendar a faixa?',
  ],
  papo_lanterna: [
    '{t}, último lugar com {pts} pontos. Quem é o culpado: o elenco ou o técnico?',
    '{t}, o {clube} sai da lanterna antes do fim do turno? Aposto que o grupo duvida.',
  ],
  papo_rival: [
    '{a} e {b} separados por {dif} na {div}. Quem termina a temporada na frente? Valendo resenha.',
    'Duelo particular da {div}: {a} ({pa} pts) × {b} ({pb} pts). Um de vocês vai ter que engolir o outro.',
    '{a}, o {b} está no seu cangote. Vai deixar passar?',
  ],
  papo_sabia_ataque: [
    'Você sabia? O {clube} tem o melhor ataque da {div}: {gf} gols em {j} jogos. {t}, aceita elogio?',
    'Dado do dia: {gf} gols em {j} jogos. É o {clube} do {t}, o ataque mais forte da {div}.',
  ],
  papo_sabia_defesa: [
    'Você sabia? A defesa do {clube} já sofreu {ga} gols, a pior da {div}. {t}, contrata um zagueiro.',
    'Dado do dia: {ga} gols sofridos. A defesa do {clube} é a mais vazada da {div}. Força, {t}.',
  ],
  papo_sabia_artilheiro: [
    'Você sabia? {jogador} tem {g} gols e é o artilheiro da {div}. {t}, quanto quer por ele?',
    'Artilheiro da {div}: {jogador}, com {g} gols. Alguém aqui consegue marcar esse cara, ou nem tenta?',
  ],
  papo_aquecimento: [
    'Rodada {r} {quando}. O jogo que eu não perco: {a} × {b}. Palpites?',
    '{quando} tem rodada {r}. {a} e {b}, já escalaram? O prazo do jogo não perdoa.',
    'Contagem regressiva: rodada {r} {quando}. Quem chega mais confiante, {a} ou {b}?',
  ],
  enquete_queda: ['Quem cai primeiro na {div}?', 'Quem termina na lanterna da {div}?'],
  enquete_titulo: ['Quem leva a {div}?', 'Quem termina a {div} em primeiro?'],
  enquete_jogo: ['Quem ganha {a} × {b} na rodada {r}?', 'Palpite rápido: {a} × {b}?'],
} as const;

type Bank = keyof typeof PAPO_BANK;

function lineFrom(p: Picker, key: Bank, vars: Record<string, string | number>): string {
  // reaproveita o sorteio sem repetição do motor de zoeira
  return p.lineAny(key, PAPO_BANK[key], vars);
}

function streak(r: StandingRow): number {
  let n = 0;
  for (let i = r.form.length - 1; i >= 0 && r.form[i] !== 'V'; i--) n++;
  return n;
}

/** Monta a pauta do dia (3 mensagens, uma por horário). Retorna menos se faltarem dados. */
export function buildPapo(league: LeagueView, opts: { seed: number; avoid?: string[]; today?: string; count?: number } ): { items: PapoItem[]; phrases: string[] } {
  const p = makePicker(opts.seed, opts.avoid ?? []);
  const divs = league.divisions.filter((d) => d.standings.length >= 4);
  if (!divs.length) return { items: [], phrases: [] };
  const pickDiv = () => divs[Math.floor(p.rand() * divs.length)]!;
  const W = (d: DivisionView, r: StandingRow) => who(league, r.smClubId, r.name);
  const candidates: Array<() => Omit<PapoItem, 'slot'> | null> = [
    // provocação para quem está em queda, em alta, líder ou lanterna
    () => {
      const d = pickDiv();
      const s = d.standings;
      const opts2 = [
        () => {
          const r = [...s].sort((a, b) => streak(b) - streak(a))[0]!;
          return streak(r) >= 3 ? lineFrom(p, 'papo_queda', { t: W(d, r), n: streak(r), clube: r.name, pos: r.position }) : null;
        },
        () => {
          const r = [...s].sort((a, b) => formPoints(b.form) - formPoints(a.form))[0]!;
          return formPoints(r.form) >= 10 ? lineFrom(p, 'papo_alta', { t: W(d, r), fp: formPoints(r.form), clube: r.name }) : null;
        },
        () => {
          const [a, b] = s;
          return a && b ? lineFrom(p, 'papo_lider', { t: W(d, a), div: d.name, clube: a.name, gap: a.points - b.points }) : null;
        },
        () => {
          const r = s[s.length - 1]!;
          return lineFrom(p, 'papo_lanterna', { t: W(d, r), pts: r.points, clube: r.name });
        },
      ].sort(() => p.rand() - 0.5);
      for (const f of opts2) {
        const t = f();
        if (t) return { kind: 'provocacao' as const, text: t };
      }
      return null;
    },
    // rivalidade: dois vizinhos de tabela
    () => {
      const d = pickDiv();
      const s = d.standings;
      const pairs = s.slice(0, -1).map((r, i) => [r, s[i + 1]!] as const).filter(([a, b]) => a.points - b.points <= 3);
      const pair = pairs[Math.floor(p.rand() * pairs.length)];
      if (!pair) return null;
      const [a, b] = pair;
      return { kind: 'rivalidade', text: lineFrom(p, 'papo_rival', { a: W(d, a), b: W(d, b), dif: a.points - b.points === 1 ? '1 ponto' : a.points === b.points ? '0 ponto (empatados!)' : `${a.points - b.points} pontos`, div: d.name, pa: a.points, pb: b.points }) };
    },
    // você sabia?
    () => {
      const d = pickDiv();
      const s = d.standings;
      const opts2 = [
        () => {
          const r = [...s].sort((a, b) => b.gf - a.gf)[0]!;
          return lineFrom(p, 'papo_sabia_ataque', { clube: r.name, div: d.name, gf: r.gf, j: r.played, t: W(d, r) });
        },
        () => {
          const r = [...s].sort((a, b) => b.ga - a.ga)[0]!;
          return lineFrom(p, 'papo_sabia_defesa', { clube: r.name, div: d.name, ga: r.ga, t: W(d, r) });
        },
        () => {
          const top = topScorers(d.players, 1)[0];
          if (!top?.smClubId) return null;
          const nm = top.name.split(/\s+/).map((w) => (w === w.toUpperCase() && w.length > 1 ? w[0] + w.slice(1).toLocaleLowerCase('pt-BR') : w)).join(' ');
          return lineFrom(p, 'papo_sabia_artilheiro', { jogador: nm, g: top.goals, div: d.name, t: who(league, top.smClubId, top.clubName) });
        },
      ].sort(() => p.rand() - 0.5);
      for (const f of opts2) {
        const t = f();
        if (t) return { kind: 'voce_sabia' as const, text: t };
      }
      return null;
    },
    // enquete nativa do WhatsApp
    () => {
      const d = pickDiv();
      const s = d.standings;
      const nr = nextRound(d);
      const choice = p.rand();
      if (choice < 0.4 && nr !== null) {
        const games = roundMatches(d, nr).filter((m) => !m.played);
        const m = games[Math.floor(p.rand() * games.length)];
        if (m) {
          const q = lineFrom(p, 'enquete_jogo', { a: m.home, b: m.away, r: nr });
          return { kind: 'enquete', text: `Enquete rápida 👇 ${who(league, m.homeId, m.home)} e ${who(league, m.awayId, m.away)}, votem também.`, poll: { question: q, options: [m.home, 'Empate', m.away] } };
        }
      }
      if (choice < 0.7) {
        const top = s.slice(0, 3);
        return { kind: 'enquete', text: `Enquete rápida 👇 ${top.map((r) => W(d, r)).join(', ')}: o grupo decide.`, poll: { question: lineFrom(p, 'enquete_titulo', { div: d.name }), options: top.map((r) => r.name) } };
      }
      const bottom = s.slice(-3);
      return { kind: 'enquete', text: `Enquete rápida 👇 ${bottom.map((r) => W(d, r)).join(', ')}: sem ressentimento.`, poll: { question: lineFrom(p, 'enquete_queda', { div: d.name }), options: bottom.map((r) => r.name) } };
    },
    // aquecimento: rodada hoje ou amanhã
    () => {
      if (!opts.today) return null;
      const tomorrow = new Date(`${opts.today}T12:00:00Z`);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
      const tmr = tomorrow.toISOString().slice(0, 10);
      for (const d of divs) {
        const nr = nextRound(d);
        if (nr === null) continue;
        const games = roundMatches(d, nr).filter((m) => !m.played);
        const date = games[0]?.date;
        if (date !== opts.today && date !== tmr) continue;
        const best = [...games].sort((x, y) => {
          const sx = (d.standings.find((r) => r.smClubId === x.homeId)?.points ?? 0) + (d.standings.find((r) => r.smClubId === x.awayId)?.points ?? 0);
          const sy = (d.standings.find((r) => r.smClubId === y.homeId)?.points ?? 0) + (d.standings.find((r) => r.smClubId === y.awayId)?.points ?? 0);
          return sy - sx;
        })[0];
        if (!best) continue;
        return { kind: 'aquecimento', text: lineFrom(p, 'papo_aquecimento', { r: nr, quando: date === opts.today ? 'hoje' : 'amanhã', a: who(league, best.homeId, best.home), b: who(league, best.awayId, best.away) }) };
      }
      return null;
    },
  ];
  const count = Math.min(opts.count ?? PAPO_SLOTS.length, PAPO_SLOTS.length);
  // aquecimento tem prioridade quando há rodada; enquete fica no meio da tarde
  const order = [4, 0, 3, 1, 2].map((i) => candidates[i]!);
  const out: Array<Omit<PapoItem, 'slot'>> = [];
  for (const f of order) {
    if (out.length >= count) break;
    const it = f();
    if (it && !out.some((x) => x.kind === it.kind)) out.push(it);
  }
  // ordem do dia: provocação/aquecimento de manhã, enquete à tarde, o resto à noite
  const rank: Record<PapoKind, number> = { aquecimento: 0, provocacao: 1, enquete: 2, voce_sabia: 3, rivalidade: 4 };
  out.sort((a, b) => rank[a.kind] - rank[b.kind]);
  return { items: out.map((x, i) => ({ ...x, slot: PAPO_SLOTS[i]! })), phrases: [...p.used] };
}

/** "2026-12-07" + "10:30" no fuso da liga → instante UTC. */
export function zonedToUtc(date: string, hhmm: string, timeZone: string): Date {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y!, mo! - 1, d!, h!, mi!);
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const parts = Object.fromEntries(f.formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const asLocal = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return new Date(guess - (asLocal - guess));
}
