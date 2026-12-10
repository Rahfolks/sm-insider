/*
 * Radar da Rodada: lê cada partida (com o mesmo contexto do Cara a Cara) e dá uma nota de
 * potencial de resenha, explicada ponto a ponto. A nota serve para priorizar conteúdo; não é
 * estatística oficial do jogo. Nada é inventado: cada motivo vem de um dado capturado.
 */
import { matchContext, type DuelQuote, type MatchContext, type SideContext } from './confronto.js';
import { lastPlayedRound, nextRound, roundMatches } from './stats.js';
import type { LeagueView, Match } from './types.js';

export interface RadarReason {
  key: string;
  label: string;
  pts: number;
}

export interface RadarRecommendation {
  program: string;
  mode?: 'pre' | 'pos' | 'resposta';
  label: string;
  why: string;
}

export interface RadarItem {
  matchId: string;
  division: string;
  round: number;
  played: boolean;
  date: string | null;
  home: { id: string; name: string; tag: string; pos: number | null };
  away: { id: string; name: string; tag: string; pos: number | null };
  score: string | null;
  /** Nota de potencial de resenha (0 a 100). */
  potential: number;
  reasons: RadarReason[];
  /** Principal acontecimento, em uma linha. */
  headline: string;
  summary: string;
  facts: string[];
  recommended: RadarRecommendation[];
}

export interface RadarDivision {
  name: string;
  round: number | null;
  items: RadarItem[];
}

const nm = (s: SideContext) => s.name;
const plural = (n: number, a: string, b: string) => `${n} ${n === 1 ? a : b}`;

function scorePlayed(c: MatchContext, size: number): { reasons: RadarReason[]; headline: string; summary: string } {
  const r: RadarReason[] = [];
  const m = c.match;
  const hg = m.homeGoals ?? 0;
  const ag = m.awayGoals ?? 0;
  const w = c.result === 'home' ? c.home : c.result === 'away' ? c.away : null;
  const l = c.result === 'home' ? c.away : c.result === 'away' ? c.home : null;
  const placar = w && l ? `${Math.max(hg, ag)}x${Math.min(hg, ag)}` : `${hg}x${ag}`;
  let headline = '';
  let summary = '';
  if (w && l && c.margin >= 3) {
    r.push({ key: 'goleada', label: `Goleada de ${c.margin} gols de diferença`, pts: 20 + (c.margin - 3) * 5 });
    headline = `Virou passeio: ${nm(w)} ${placar} ${nm(l)}`;
  } else if (w && c.margin === 2) r.push({ key: 'vitoria_clara', label: 'Vitória por 2 gols', pts: 8 });
  if (c.upset && w && l) {
    r.push({ key: 'zebra', label: `Deu zebra: ${nm(l)} era favorito`, pts: 22 + Math.round(Math.min(1.5, c.favoriteGap) * 8) });
    headline ||= `Deu zebra: ${nm(w)} bateu o favorito ${nm(l)}`;
  }
  const lastPlace = (s: SideContext) => s.before?.position === size;
  if (w && l && lastPlace(w)) {
    r.push({ key: 'lanterna', label: `${nm(l)} perdeu para o lanterna`, pts: 20 });
    headline ||= `${nm(l)} perdeu para o lanterna ${nm(w)}`;
  }
  if (c.leaderBefore && c.leaderAfter && c.leaderBefore !== c.leaderAfter && (c.leaderAfter === m.homeId || c.leaderAfter === m.awayId || c.leaderBefore === m.homeId || c.leaderBefore === m.awayId)) {
    r.push({ key: 'lideranca', label: 'Mudou a liderança', pts: 20 });
    headline ||= `Troca na liderança depois de ${m.home} ${hg}x${ag} ${m.away}`;
  } else if (l && l.before?.position === 1) r.push({ key: 'lider_perdeu', label: `O líder ${nm(l)} perdeu`, pts: 12 });
  if (l && l.streak <= -1) r.push({ key: 'crise', label: `${nm(l)} chegou a ${-l.streak + 1} derrotas seguidas`, pts: 6 + (-l.streak) * 3 });
  if (w && w.streak >= 2) r.push({ key: 'embalado', label: `${nm(w)} chegou a ${w.streak + 1} vitórias seguidas`, pts: 6 + w.streak });
  for (const s of [c.home, c.away]) {
    const top = s.scorers[0];
    if (top && top.goals >= 3) r.push({ key: 'hattrick', label: `${top.name} fez ${top.goals} gols`, pts: 12 });
    else if (top && top.goals === 2 && s === w) r.push({ key: 'doblete', label: `${top.name} fez 2 gols`, pts: 4 });
  }
  if (hg + ag >= 5) r.push({ key: 'jogo_aberto', label: `${hg + ag} gols no jogo`, pts: 8 });
  if (hg === 0 && ag === 0) r.push({ key: 'zero', label: '0x0 (jogo pra dormir)', pts: 6 });
  if (l?.quote) {
    r.push({ key: 'fala', label: `O técnico do ${nm(l)} falou no grupo e perdeu (VAR da Resenha)`, pts: 25 });
    headline ||= `Falou e não bancou: ${nm(l)} perdeu de ${placar}`;
  }
  if (l?.signing?.amount) r.push({ key: 'reforco', label: `${nm(l)} perdeu com o reforço ${l.signing.player} recém-chegado`, pts: 6 });
  const lastH2h = c.h2h.at(-1);
  if (lastH2h && w) {
    const prevWinner = (lastH2h.homeGoals ?? 0) > (lastH2h.awayGoals ?? 0) ? lastH2h.homeId : (lastH2h.homeGoals ?? 0) < (lastH2h.awayGoals ?? 0) ? lastH2h.awayId : null;
    if (prevWinner && prevWinner !== w.id) r.push({ key: 'revanche', label: `${nm(w)} deu o troco (${lastH2h.home} ${lastH2h.homeGoals}x${lastH2h.awayGoals} ${lastH2h.away} antes)`, pts: 8 });
  }
  const close = (s: SideContext, o: SideContext) => s.before && o.before && Math.abs(s.before.position - o.before.position) <= 2 && (s.before.position <= 3 || s.before.position > size - 3);
  if (close(c.home, c.away)) r.push({ key: 'direto', label: 'Confronto direto na tabela', pts: 8 });
  if (!headline) headline = w && l ? `${nm(w)} venceu o ${nm(l)} por ${placar}` : `${m.home} e ${m.away} empataram em ${hg}x${ag}`;
  // resumo: resultado + o motivo mais forte + impacto na tabela, só com dados capturados
  const top = [...r].sort((a, b) => b.pts - a.pts)[0];
  const after = (s: SideContext) => (s.after ? `${s.after.position}º` : null);
  summary =
    (w && l ? `${nm(w)} ${placar} ${nm(l)}` : `${m.home} ${hg}x${ag} ${m.away}`) +
    (top && !headline.includes(top.label) ? `. ${top.label}` : '') +
    (w && after(w) ? `. ${nm(w)} agora é ${after(w)}` : '') +
    (l && after(l) ? `, ${nm(l)} ${after(l)}` : '') +
    '.';
  return { reasons: r, headline, summary };
}

function scoreUpcoming(c: MatchContext, size: number): { reasons: RadarReason[]; headline: string; summary: string } {
  const r: RadarReason[] = [];
  const m = c.match;
  const hp = c.home.row?.position ?? 0;
  const ap = c.away.row?.position ?? 0;
  if (hp && ap && Math.abs(hp - ap) <= 2 && (Math.min(hp, ap) <= 3 || Math.max(hp, ap) > size - 3)) r.push({ key: 'direto', label: `Confronto direto: ${hp}º × ${ap}º`, pts: 18 });
  if (hp === 1 || ap === 1) r.push({ key: 'lider', label: 'Jogo do líder', pts: 10 });
  if (c.favorite && c.favoriteGap >= 0.8) r.push({ key: 'favorito', label: `${c.favorite === 'home' ? m.home : m.away} chega como favorito claro (cheiro de zebra)`, pts: 10 });
  for (const s of [c.home, c.away]) {
    if (s.streak <= -2) r.push({ key: 'crise', label: `${s.name} vem de ${plural(-s.streak, 'derrota', 'derrotas')} seguidas`, pts: 6 + -s.streak * 2 });
    if (s.streak >= 3) r.push({ key: 'embalado', label: `${s.name} vem de ${s.streak} vitórias seguidas`, pts: 6 + s.streak });
    if (s.quote) r.push({ key: 'fala', label: `O técnico do ${s.name} falou no grupo (dá pra cobrar no Cara a Cara)`, pts: 15 });
    if (s.signing?.amount) r.push({ key: 'reforco', label: `${s.name} estreia reforço: ${s.signing.player}`, pts: 5 });
  }
  const lastH2h = c.h2h.at(-1);
  if (lastH2h) {
    const draw = lastH2h.homeGoals === lastH2h.awayGoals;
    r.push(draw ? { key: 'reencontro', label: `Reencontro: da última vez, ${lastH2h.home} ${lastH2h.homeGoals}x${lastH2h.awayGoals} ${lastH2h.away}`, pts: 5 } : { key: 'revanche', label: `Revanche de ${lastH2h.home} ${lastH2h.homeGoals}x${lastH2h.awayGoals} ${lastH2h.away}`, pts: 10 });
  }
  const top = [...r].sort((a, b) => b.pts - a.pts)[0];
  const headline = top ? top.label : `${m.home} × ${m.away}`;
  const summary = `${m.home} (${hp || '?'}º) recebe o ${m.away} (${ap || '?'}º)${top ? `. ${top.label}` : ''}.`;
  return { reasons: r, headline, summary };
}

function recommend(c: MatchContext, reasons: RadarReason[]): RadarRecommendation[] {
  const has = (k: string) => reasons.some((x) => x.key === k);
  const out: RadarRecommendation[] = [];
  if (!c.match.played) {
    out.push({ program: 'cara_a_cara', mode: 'pre', label: 'Cara a Cara pré-jogo', why: 'Uma pergunta para cada técnico antes do jogo' });
    if (c.home.quote || c.away.quote) out.push({ program: 'cara_a_cara', mode: 'resposta', label: 'Direito de resposta', why: 'Tem fala registrada de um dos técnicos' });
    if (has('direto') || has('lider')) out.push({ program: 'bolao_insider', label: 'Bolão da Liga', why: 'Jogo que todo mundo quer palpitar' });
    return out;
  }
  out.push({ program: 'cara_a_cara', mode: 'pos', label: 'Cara a Cara pós-jogo', why: 'Vencedor e derrotado respondem no grupo' });
  if (has('fala')) out.push({ program: 'cara_a_cara', mode: 'resposta', label: 'Direito de resposta', why: 'A fala do técnico pode ser cobrada' });
  if (has('goleada') || has('zebra') || has('lanterna') || has('fala') || has('zero')) out.push({ program: 'memes', label: 'Central de Memes', why: has('goleada') ? 'Goleada rende meme de placar' : has('zebra') ? 'Zebra rende "Alô, Professor"' : has('fala') ? 'Print da fala x placar' : 'Resultado que rende meme' });
  if (has('lideranca') || has('lider_perdeu')) out.push({ program: 'manchetes', label: 'Manchetes', why: 'Mudança no topo da tabela' });
  if (has('crise')) out.push({ program: 'cadeira_quente', label: 'Cadeira Quente', why: 'Sequência de derrotas' });
  if (has('hattrick')) out.push({ program: 'craques_bagres', label: 'Craques e Bagres', why: 'Atuação individual de destaque' });
  out.push({ program: 'pos_jogo', label: 'Pós-jogo', why: 'Placar, provocação e pergunta' });
  return out;
}

export function itemFor(league: LeagueView, divName: string, m: Match, quotes: DuelQuote[] = []): RadarItem {
  const div = league.divisions.find((d) => d.name === divName)!;
  const c = matchContext(league, div, m, quotes);
  const size = div.standings.length;
  const s = m.played ? scorePlayed(c, size) : scoreUpcoming(c, size);
  const potential = Math.max(5, Math.min(100, 5 + s.reasons.reduce((a, x) => a + x.pts, 0)));
  return {
    matchId: m.smId,
    division: div.name,
    round: m.round,
    played: m.played,
    date: m.date,
    home: { id: m.homeId, name: m.home, tag: c.home.tag, pos: (m.played ? c.home.before : c.home.row)?.position ?? null },
    away: { id: m.awayId, name: m.away, tag: c.away.tag, pos: (m.played ? c.away.before : c.away.row)?.position ?? null },
    score: m.played ? `${m.homeGoals}x${m.awayGoals}` : null,
    potential,
    reasons: s.reasons.sort((a, b) => b.pts - a.pts),
    headline: s.headline,
    summary: s.summary,
    facts: c.facts,
    recommended: recommend(c, s.reasons),
  };
}

/** Radar da última rodada disputada (ou da próxima) de cada divisão, do maior potencial para o menor. */
export function roundRadar(league: LeagueView, opts: { which?: 'last' | 'next'; quotes?: DuelQuote[] } = {}): RadarDivision[] {
  return league.divisions.map((d) => {
    const round = opts.which === 'next' ? nextRound(d) : lastPlayedRound(d);
    if (round === null) return { name: d.name, round: null, items: [] };
    const games = roundMatches(d, round).filter((m) => (opts.which === 'next' ? !m.played : m.played));
    const items = games.map((m) => itemFor(league, d.name, m, opts.quotes ?? [])).sort((a, b) => b.potential - a.potential);
    return { name: d.name, round, items };
  });
}
