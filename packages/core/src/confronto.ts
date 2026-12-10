/*
 * Motor de contexto do confronto: uma leitura estruturada de cada partida (antes ou depois do jogo)
 * que alimenta o Cara a Cara, o Pós-jogo, a Prévia e o Radar da Rodada. Usa só os dados capturados
 * (placar, gols, classificação rodada a rodada, elenco, mercado e falas reais dos técnicos).
 */
import { formPoints, headToHead, lastPlayedRound, topScorers } from './stats.js';
import type { DivisionView, LeagueView, Match, StandingRow } from './types.js';
import { who, type Picker } from './zoeira.js';

export type DuelMode = 'pre' | 'pos' | 'resposta';

/** Fala real de um técnico (resposta ao Donos da Bola no grupo). */
export interface DuelQuote {
  id: string;
  smClubId: string;
  text: string;
  at: string;
}

export interface SideContext {
  id: string;
  name: string;
  /** "@Técnico" ou "técnico do Clube" (respeita o período do técnico atual). */
  tag: string;
  row: StandingRow | null;
  /** Classificação antes da rodada do jogo (para favoritismo e impacto). */
  before: StandingRow | null;
  /** Classificação depois da rodada (só jogos disputados). */
  after: StandingRow | null;
  formPts: number;
  /** Sequência atual: +n vitórias seguidas, -n derrotas seguidas. */
  streak: number;
  topScorer: { name: string; goals: number } | null;
  /** Autores dos gols nesta partida. */
  scorers: Array<{ name: string; goals: number }>;
  signing: { player: string; amount: number | null; value: number | null } | null;
  quote: DuelQuote | null;
  goals: number | null;
}

export interface MatchContext {
  match: Match;
  division: string;
  home: SideContext;
  away: SideContext;
  /** Jogos anteriores entre os dois nesta temporada. */
  h2h: Match[];
  /** Quem era favorito antes do jogo e por quanto. */
  favorite: 'home' | 'away' | null;
  favoriteGap: number;
  result: 'home' | 'away' | 'draw' | null;
  margin: number;
  upset: boolean;
  leaderBefore: string | null;
  leaderAfter: string | null;
  /** Clubes na divisão. */
  size: number;
  /** Fatos em uma linha, para o card e para o Radar (nada inventado). */
  facts: string[];
}

const rowIn = (rows: StandingRow[] | undefined, id: string) => rows?.find((r) => r.smClubId === id) ?? null;
const snapshot = (div: DivisionView, round: number) => div.history.find((h) => h.round === round)?.standings;

function streakOf(form: string[]): number {
  let n = 0;
  const last = form.at(-1);
  if (last !== 'V' && last !== 'D') return 0;
  for (let i = form.length - 1; i >= 0 && form[i] === last; i--) n++;
  return last === 'V' ? n : -n;
}

/** Força para o favoritismo: aproveitamento + forma recente (o rating dos elencos não é capturado). */
const strength = (r: StandingRow | null) => (r && r.played ? r.points / r.played + (formPoints(r.form) / 15) * 1.5 : 0);

export function findMatch(league: LeagueView, smId: string): { div: DivisionView; m: Match } | null {
  for (const d of league.divisions) {
    const m = d.matches.find((x) => x.smId === smId);
    if (m) return { div: d, m };
  }
  return null;
}

export function matchContext(league: LeagueView, div: DivisionView, m: Match, quotes: DuelQuote[] = []): MatchContext {
  const last = lastPlayedRound(div);
  const beforeRows = m.round > 1 ? snapshot(div, m.round - 1) : undefined;
  const afterRows = m.played ? (last === m.round ? div.standings : snapshot(div, m.round)) : undefined;
  const ref = m.played ? m.date : null;
  const side = (id: string, name: string): SideContext => {
    const row = rowIn(div.standings, id);
    const before = rowIn(beforeRows, id) ?? (m.played ? null : row);
    const scorers = new Map<string, number>();
    for (const g of m.goals.filter((g) => g.smClubId === id && g.player)) scorers.set(g.player, (scorers.get(g.player) ?? 0) + 1);
    const top = topScorers(div.players.filter((p) => p.smClubId === id), 1)[0];
    const since = m.date ? new Date(new Date(m.date).getTime() - 30 * 86400_000).toISOString().slice(0, 10) : null;
    const sign = (league.transfers ?? [])
      .filter((t) => t.toId === id && !t.offers.length && t.amount && (!since || !t.date || t.date.slice(0, 10) >= since) && (!m.date || !t.date || t.date.slice(0, 10) <= m.date.slice(0, 10)))
      .sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0];
    const q = quotes
      .filter((x) => x.smClubId === id && (!m.played || !m.date || x.at.slice(0, 10) <= m.date.slice(0, 10)))
      .sort((a, b) => b.at.localeCompare(a.at))[0];
    const formRef = (m.played ? before : row)?.form ?? row?.form ?? [];
    return {
      id,
      name,
      tag: who(league, id, name, ref),
      row,
      before,
      after: rowIn(afterRows, id),
      formPts: formPoints(formRef),
      streak: streakOf(formRef),
      topScorer: top && top.goals > 0 ? { name: top.name, goals: top.goals } : null,
      scorers: [...scorers.entries()].map(([n, g]) => ({ name: n, goals: g })).sort((a, b) => b.goals - a.goals),
      signing: sign ? { player: sign.player, amount: sign.amount, value: sign.value } : null,
      quote: q ?? null,
      goals: m.played ? (id === m.homeId ? m.homeGoals : m.awayGoals) : null,
    };
  };
  const home = side(m.homeId, m.home);
  const away = side(m.awayId, m.away);
  const sh = strength(home.before ?? home.row);
  const sa = strength(away.before ?? away.row);
  const gap = Math.abs(sh - sa);
  const favorite = gap >= 0.35 ? (sh > sa ? 'home' : 'away') : null;
  const hg = m.homeGoals ?? 0;
  const ag = m.awayGoals ?? 0;
  const result = !m.played ? null : hg === ag ? 'draw' : hg > ag ? 'home' : 'away';
  const upset = !!favorite && !!result && result !== 'draw' && result !== favorite;
  const leader = (rows: StandingRow[] | undefined) => rows?.find((r) => r.position === 1)?.smClubId ?? null;
  const h2h = headToHead(div, m.homeId, m.awayId).filter((x) => x.smId !== m.smId && x.played && (!m.date || !x.date || x.date <= m.date));
  const facts: string[] = [];
  const pos = (s: SideContext) => (s.before ?? s.row)?.position;
  if (pos(home) && pos(away)) facts.push(`${home.name} ${pos(home)}º × ${away.name} ${pos(away)}º${m.played ? ' antes do jogo' : ''}`);
  if (favorite) facts.push(`Favorito: ${favorite === 'home' ? home.name : away.name} (${(favorite === 'home' ? home : away).formPts} de 15 pontos nos últimos 5)`);
  if (h2h.length) facts.push(`Nesta temporada: ${h2h.map((x) => `${x.home} ${x.homeGoals}x${x.awayGoals} ${x.away}`).join('; ')}`);
  for (const s of [home, away]) {
    if (s.streak >= 3) facts.push(`${s.name}: ${s.streak} vitórias seguidas`);
    if (s.streak <= -2) facts.push(`${s.name}: ${-s.streak} derrotas seguidas`);
  }
  if (upset) facts.push('Resultado contra o favoritismo');
  if (m.played && leader(beforeRows) && leader(afterRows) && leader(beforeRows) !== leader(afterRows)) facts.push('Mudou a liderança');
  return { match: m, division: div.name, size: div.standings.length, home, away, h2h, favorite, favoriteGap: gap, result, margin: Math.abs(hg - ag), upset, leaderBefore: leader(beforeRows), leaderAfter: leader(afterRows), facts };
}

/* ---------------- perguntas: uma para cada técnico, diferentes e complementares ---------------- */

interface Angle {
  kind: string;
  weight: number;
  lines: string[];
  vars: Record<string, string | number>;
}

const sc = (m: Match, forId: string) => {
  const mine = forId === m.homeId ? m.homeGoals ?? 0 : m.awayGoals ?? 0;
  const theirs = forId === m.homeId ? m.awayGoals ?? 0 : m.homeGoals ?? 0;
  return `${mine}x${theirs}`;
};
const placarDe = (m: Match) => `${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}`;
const short = (t: string, n = 110) => {
  const s = t.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim();
  return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s;
};
const shortName = (n: string) => {
  const parts = n.trim().split(/\s+/);
  const lastWord = parts.at(-1)!;
  return parts.length > 1 && lastWord.length > 2 ? `${lastWord.charAt(0)}${lastWord.slice(1).toLocaleLowerCase('pt-BR')}` : n;
};

function preAngles(c: MatchContext, me: SideContext, them: SideContext): Angle[] {
  const out: Angle[] = [];
  const mine = me.before ?? me.row;
  const theirs = them.before ?? them.row;
  const iAmFav = c.favorite && (c.favorite === 'home' ? c.home : c.away) === me;
  const iAmDog = c.favorite && !iAmFav;
  const base = { t: me.tag, adv: them.name, eu: me.name };
  if (iAmFav)
    out.push({ kind: 'favorito', weight: 6 + c.favoriteGap * 4, vars: { ...base, pos: mine?.position ?? '?', pos2: theirs?.position ?? '?', fp: me.formPts }, lines: ['{t}, o {eu} chega como favorito: {pos}º contra {pos2}º e {fp} de 15 pontos nos últimos 5. Se tropeçar contra o {adv}, qual vai ser a desculpa?', '{t}, todo mundo aposta no {eu} contra o {adv}. Esse favoritismo pesa ou ajuda?'] });
  if (iAmDog)
    out.push({ kind: 'azarao', weight: 6 + c.favoriteGap * 4, vars: { ...base, pos: mine?.position ?? '?' }, lines: ['{t}, ninguém aposta no {eu} contra o {adv}. O que você sabe que a tabela não mostra?', '{t}, o {eu} entra como azarão contra o {adv}. Vai jogar por uma bola ou partir pra cima?'] });
  const lastH2h = c.h2h.at(-1);
  if (lastH2h) {
    const r = sc(lastH2h, me.id);
    const [a, b] = r.split('x').map(Number) as [number, number];
    if (a < b) out.push({ kind: 'revanche', weight: 8, vars: { ...base, placar: placarDe(lastH2h) }, lines: ['{t}, da última vez deu {placar}. Esse jogo é revanche ou você prefere esquecer?', '{t}, o {adv} já te venceu nesta temporada ({placar}). O que muda agora?'] });
    else if (a > b) out.push({ kind: 'dono', weight: 7, vars: { ...base, placar: placarDe(lastH2h) }, lines: ['{t}, você já venceu o {adv} nesta temporada ({placar}). Dá pra repetir ou o {adv} aprendeu a lição?'] });
    else out.push({ kind: 'h2h_empate', weight: 4, vars: { ...base, placar: placarDe(lastH2h) }, lines: ['{t}, o último encontro terminou {placar}. Dessa vez sai vencedor?'] });
  }
  if (me.streak <= -2) out.push({ kind: 'crise', weight: 7 + -me.streak, vars: { ...base, n: -me.streak }, lines: ['{t}, são {n} derrotas seguidas. Contra o {adv} é o jogo pra sair da crise ou pra aprofundar?', '{t}, {n} derrotas seguidas e agora vem o {adv}. A diretoria já ligou?'] });
  if (me.streak >= 3) out.push({ kind: 'embalado', weight: 6 + me.streak, vars: { ...base, n: me.streak }, lines: ['{t}, {n} vitórias seguidas. O {adv} é o próximo da fila ou o jogo que acaba com a festa?'] });
  if (mine && theirs && Math.abs(mine.position - theirs.position) <= 2 && (mine.position <= 4 || mine.position > c.size - 4))
    out.push({ kind: 'direto', weight: 7, vars: { ...base, pos: mine.position, pos2: theirs.position, dif: Math.abs(mine.points - theirs.points) }, lines: ['{t}, {pos}º contra {pos2}º, {dif} pontos de diferença. Quem perder fica pra trás. Vai arriscar ou jogar pelo empate?', '{t}, confronto direto com o {adv}. Esse jogo vale mais que 3 pontos?'] });
  if (mine && theirs && mine.played && theirs.played && mine.ga / mine.played >= 1.6 && theirs.gf / theirs.played >= 1.6)
    out.push({ kind: 'defesa', weight: 6, vars: { ...base, ga: mine.ga, gf2: theirs.gf }, lines: ['{t}, sua defesa já levou {ga} gols e o ataque do {adv} fez {gf2}. Vai estacionar o ônibus?'] });
  if (them.topScorer && them.topScorer.goals >= 3)
    out.push({ kind: 'artilheiro', weight: 5, vars: { ...base, jogador: shortName(them.topScorer.name), g: them.topScorer.goals }, lines: ['{t}, o {jogador} do {adv} tem {g} gols na temporada. Quem vai marcar ele?'] });
  if (me.signing?.amount)
    out.push({ kind: 'reforco', weight: 5, vars: { ...base, jogador: shortName(me.signing.player) }, lines: ['{t}, o {jogador} acabou de chegar. Ele já decide contra o {adv} ou ainda é aposta?'] });
  if (me.quote) out.push({ kind: 'fala', weight: 9, vars: { ...base, fala: short(me.quote.text) }, lines: ["{t}, você escreveu no grupo: '{fala}'. Contra o {adv}, mantém?"] });
  out.push({ kind: 'geral', weight: 1, vars: base, lines: ['{t}, o que o {adv} tem que te preocupa?', '{t}, qual é o plano pra bater o {adv}?'] });
  return out;
}

function posAngles(c: MatchContext, me: SideContext, them: SideContext): Angle[] {
  const out: Angle[] = [];
  const m = c.match;
  const won = (c.result === 'home' && me === c.home) || (c.result === 'away' && me === c.away);
  const lost = c.result !== 'draw' && !won;
  const iAmFav = c.favorite && (c.favorite === 'home' ? c.home : c.away) === me;
  const base = { t: me.tag, adv: them.name, eu: me.name, placar: sc(m, me.id) };
  const posAfter = me.after?.position;
  const posBefore = me.before?.position;
  if (won && c.margin >= 3) out.push({ kind: 'passeio', weight: 8 + c.margin, vars: base, lines: ['{t}, {placar} no {adv}. Foi o seu time que jogou demais ou o {adv} que nem entrou em campo?', '{t}, {placar}. O {adv} ofereceu pouca resistência ou seu time está jogando tudo isso mesmo?'] });
  if (lost && c.margin >= 3) out.push({ kind: 'goleado', weight: 8 + c.margin, vars: base, lines: ['{t}, {placar}. O que você falou no vestiário depois disso?', '{t}, levar {placar} do {adv} tem explicação ou é melhor nem tentar?'] });
  if (won && c.upset) out.push({ kind: 'zebra_v', weight: 9, vars: base, lines: ['{t}, ninguém apostava no {eu} e veio a vitória. Quem duvidou vai pedir desculpa?'] });
  if (lost && c.upset) out.push({ kind: 'favorito_caiu', weight: 9, vars: { ...base, pos2: (them.before ?? them.row)?.position ?? '?' }, lines: ['{t}, o {eu} era favorito e perdeu pro {pos2}º colocado. Faltou estratégia ou futebol?', '{t}, favorito no papel e derrota em campo. O {adv} foi melhor ou o {eu} entregou?'] });
  if (won && c.margin === 1) out.push({ kind: 'sofrido', weight: 4, vars: base, lines: ['{t}, vitória por um gol contra o {adv}. Mérito ou sorte?'] });
  if (lost && c.margin === 1) out.push({ kind: 'por_pouco', weight: 4, vars: base, lines: ['{t}, perdeu por um gol pro {adv}. Foi detalhe ou o {adv} foi melhor mesmo?'] });
  if (c.result === 'draw')
    out.push({ kind: iAmFav ? 'empate_fav' : 'empate', weight: 5, vars: base, lines: iAmFav ? ['{t}, o {eu} era favorito e ficou no {placar} com o {adv}. Ponto ganho ou dois perdidos?'] : ['{t}, {placar} com o {adv}. Dá pra comemorar o ponto?', '{t}, empate com o {adv}. Faltou coragem ou sobrou {adv}?'] });
  if (won && c.leaderAfter === me.id && c.leaderBefore !== me.id) out.push({ kind: 'lider', weight: 10, vars: base, lines: ['{t}, o {eu} assumiu a liderança. Tá pronto pra ser caçado?'] });
  if (lost && c.leaderBefore === me.id && c.leaderAfter !== me.id) out.push({ kind: 'perdeu_lider', weight: 10, vars: base, lines: ['{t}, a derrota pro {adv} custou a liderança. Dá pra recuperar ou o título já escapou?'] });
  const hero = me.scorers[0];
  if (won && hero && hero.goals >= 2) out.push({ kind: 'heroi', weight: 6, vars: { ...base, jogador: shortName(hero.name), n: hero.goals }, lines: ['{t}, {jogador} fez {n} no {adv}. Já pediu aumento?'] });
  const villain = them.scorers[0];
  if (lost && villain && villain.goals >= 2) out.push({ kind: 'carrasco', weight: 6, vars: { ...base, jogador: shortName(villain.name), n: villain.goals }, lines: ['{t}, o {jogador} fez {n} em cima do {eu}. Quem era o responsável por ele?'] });
  if (lost && posAfter && posBefore && posAfter > posBefore) out.push({ kind: 'caiu', weight: 5, vars: { ...base, pos: posAfter }, lines: ['{t}, o {eu} caiu para {pos}º depois do {placar}. Já sente a pressão?'] });
  if (me.quote) {
    const fala = short(me.quote.text);
    if (lost) out.push({ kind: 'fala_perdeu', weight: 11, vars: { ...base, fala }, lines: ["{t}, antes do jogo você escreveu: '{fala}'. E agora, depois do {placar}?"] });
    else if (won) out.push({ kind: 'fala_ganhou', weight: 7, vars: { ...base, fala }, lines: ["{t}, você avisou no grupo: '{fala}'. Cumpriu. Quem é o próximo?"] });
  }
  out.push({ kind: won ? 'geral_v' : lost ? 'geral_d' : 'geral_e', weight: 1, vars: base, lines: won ? ['{t}, {placar} no {adv}. O que fez a diferença?'] : lost ? ['{t}, {placar} pro {adv}. O que deu errado?'] : ['{t}, {placar}. Saiu satisfeito?'] });
  return out;
}

/** Ângulos de direito de resposta: a fala real de um técnico confrontada pelo adversário. */
function respostaAngles(c: MatchContext, me: SideContext, them: SideContext): Angle[] {
  const out: Angle[] = [];
  const base = { t: me.tag, adv: them.name, eu: me.name, tadv: them.tag };
  if (them.quote) out.push({ kind: 'responde', weight: 10, vars: { ...base, fala: short(them.quote.text) }, lines: ["{t}, o {tadv} escreveu no grupo: '{fala}'. O direito de resposta é seu.", "{t}, '{fala}', disse o {tadv}. Vai deixar barato?"] });
  if (me.quote) out.push({ kind: 'sustenta', weight: 9, vars: { ...base, fala: short(me.quote.text) }, lines: ["{t}, você disse: '{fala}'. Mantém, agora que o {adv} vai responder?", "{t}, '{fala}' foi você que escreveu. Assina embaixo?"] });
  return out;
}

const COMPLEMENT: Record<string, string[]> = {
  favorito: ['azarao'],
  azarao: ['favorito'],
  revanche: ['dono'],
  dono: ['revanche'],
  passeio: ['goleado'],
  goleado: ['passeio'],
  zebra_v: ['favorito_caiu'],
  favorito_caiu: ['zebra_v'],
  lider: ['perdeu_lider', 'caiu'],
  responde: ['sustenta'],
  sustenta: ['responde'],
};

/** Escolhe um ângulo para cada lado: os mais fortes, sem repetir o tipo, preferindo pares complementares. */
export function duelQuestions(p: Picker, c: MatchContext, mode: DuelMode): { home: string; away: string; kinds: [string, string] } | null {
  const get = mode === 'pre' ? preAngles : mode === 'pos' ? posAngles : respostaAngles;
  const H = get(c, c.home, c.away).sort((a, b) => b.weight - a.weight);
  const A = get(c, c.away, c.home).sort((a, b) => b.weight - a.weight);
  if (!H.length || !A.length) return null;
  let best: [Angle, Angle] | null = null;
  let score = -Infinity;
  for (const h of H.slice(0, 5))
    for (const a of A.slice(0, 5)) {
      if (h.kind === a.kind && !h.kind.startsWith('empate') && h.kind !== 'geral') continue;
      const s = h.weight + a.weight + (COMPLEMENT[h.kind]?.includes(a.kind) ? 4 : 0) - (h.kind === a.kind ? 3 : 0);
      if (s > score) {
        score = s;
        best = [h, a];
      }
    }
  if (!best) best = [H[0]!, A[0]!];
  const say = (x: Angle, side: string) => p.lineAny(`cara_${mode}_${x.kind}_${side}`, x.lines, x.vars);
  return { home: say(best[0], 'h'), away: say(best[1], 'a'), kinds: [best[0].kind, best[1].kind] };
}
