import { programByKey, type Tone } from './programs.js';
import {
  bestRated,
  biggestUpset,
  findDivision,
  formPoints,
  goalDiff,
  headToHead,
  lastPlayedRound,
  nextRound,
  pct,
  positionDelta,
  powerRankingWithDelta,
  roundMatches,
  rowOf,
  topScorers,
} from './stats.js';
import type { DivisionView, LeagueView, Match, MissingField, StandingRow } from './types.js';

export interface QuoteInput {
  coach: string;
  club: string;
  text: string;
}

export interface GenScope {
  division?: string;
  /** smId da partida (Cara a Cara). */
  matchId?: string;
  /** Falas destacadas (Resenha). */
  quotes?: QuoteInput[];
}

export interface Poll {
  question: string;
  options: string[];
}

export type GenResult =
  | {
      ok: true;
      title: string;
      body: string;
      questions?: Record<string, string[]>;
      poll?: Poll;
      /** Dados usados — gravados em content_items.data_snapshot para auditoria. */
      data: Record<string, unknown>;
      /** Campos que existem no programa mas não estavam disponíveis; ficaram fora do texto. */
      missing: MissingField[];
    }
  | { ok: false; reason: string; missing: MissingField[] };

const OPENERS: Record<Tone, string> = {
  jornalistico: '',
  informal: 'Fala, galera! ',
  provocativo: 'Sem rodeios: ',
  analitico: 'Pelos números, ',
  institucional: 'O SM Insider informa: ',
  humoristico: 'Segura o café: ',
};
const CLOSERS: Partial<Record<Tone, string>> = {
  humoristico: ' E que ninguém culpe o gramado.',
  provocativo: ' Quem discorda, responde no grupo.',
};

const fail = (reason: string, missing: MissingField[] = []): GenResult => ({ ok: false, reason, missing });

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const fmtDate = (d: string | null) => {
  if (!d) return null;
  const [y, m, day] = d.split('-').map(Number);
  if (!y || !m || !day) return null;
  const dt = new Date(Date.UTC(y, m - 1, day, 12));
  return dt.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
};

export function coachOf(league: LeagueView, smClubId: string): string | null {
  return league.coaches.find((c) => c.smClubId === smClubId)?.name ?? null;
}

function needDivision(league: LeagueView, scope: GenScope): DivisionView | GenResult {
  if (!scope.division) return fail('Escolha uma divisão.', [{ key: 'division', label: 'Divisão' }]);
  const div = findDivision(league, scope.division);
  if (!div) return fail(`A divisão "${scope.division}" não está nos dados sincronizados.`, [{ key: 'division', label: scope.division }]);
  if (!div.standings.length) return fail('A classificação desta divisão ainda não foi capturada.', [{ key: 'standings', label: 'Classificação' }]);
  return div;
}
const isFail = (x: unknown): x is GenResult => typeof x === 'object' && x !== null && 'ok' in x;

const formLabel = (r: StandingRow) => (r.form.length ? r.form.slice(-5).join('') : 'sem jogos');

/* ------------------------------------------------------------------ */

function previa(league: LeagueView, div: DivisionView, tone: Tone): GenResult {
  const nr = nextRound(div);
  if (nr === null) return fail('Não há jogos futuros capturados para esta divisão.', [{ key: 'fixtures', label: 'Próximos jogos' }]);
  const games = roundMatches(div, nr);
  const lines = games.map((m) => {
    const h = rowOf(div, m.homeId);
    const a = rowOf(div, m.awayId);
    const pos = h && a ? ` (${h.position}º × ${a.position}º)` : '';
    return `• ${m.home} × ${m.away}${pos}`;
  });
  const top = games
    .map((m) => ({ m, h: rowOf(div, m.homeId), a: rowOf(div, m.awayId) }))
    .filter((g) => g.h && g.a)
    .sort((x, y) => x.h!.position + x.a!.position - (y.h!.position + y.a!.position))[0];
  const when = fmtDate(games[0]?.date ?? null);
  return {
    ok: true,
    title: `Prévia da rodada ${nr} · ${div.name}`,
    body:
      `${OPENERS[tone]}A rodada ${nr} da ${div.name}${when ? ` começa ${when}` : ''} com ${plural(games.length, 'jogo', 'jogos')}.\n\n` +
      lines.join('\n') +
      (top ? `\n\nJogo grande: ${top.m.home} (${top.h!.points} pts) recebe o ${top.m.away} (${top.a!.points} pts).` : '') +
      (CLOSERS[tone] ?? ''),
    data: { round: nr, matches: games.map((g) => g.smId) },
    missing: [],
  };
}

function caraACara(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  if (!scope.matchId) return fail('Escolha o confronto.', [{ key: 'match', label: 'Confronto' }]);
  let div: DivisionView | undefined;
  let m: Match | undefined;
  for (const d of league.divisions) {
    const found = d.matches.find((x) => x.smId === scope.matchId);
    if (found) {
      div = d;
      m = found;
      break;
    }
  }
  if (!div || !m) return fail('Confronto não encontrado nos dados sincronizados.', [{ key: 'match', label: 'Confronto' }]);
  const h = rowOf(div, m.homeId);
  const a = rowOf(div, m.awayId);
  if (!h || !a) return fail('Um dos clubes não está na classificação capturada.', [{ key: 'standings', label: 'Classificação' }]);

  const missing: MissingField[] = [];
  const hCoach = coachOf(league, m.homeId);
  const aCoach = coachOf(league, m.awayId);
  if (!hCoach || !aCoach) missing.push({ key: 'coach', label: 'Treinador vinculado ao clube' });
  missing.push({ key: 'rivalry', label: 'Histórico de temporadas anteriores' });

  const h2h = headToHead(div, m.homeId, m.awayId);
  const ask = (me: StandingRow, them: StandingRow, coach: string | null, themName: string): string[] => {
    const who = coach ? `${coach}, ` : '';
    const q: string[] = [];
    q.push(
      me.position < them.position
        ? `${who}o ${me.name} chega ${them.position - me.position} posição(ões) à frente. Jogar como favorito muda a sua estratégia contra o ${themName}?`
        : me.points === them.points
          ? `${who}pontos iguais com o ${themName}. O que decide esse jogo?`
          : `${who}são ${them.points - me.points} pontos de distância para o ${themName}. O que precisa acontecer para virar essa tabela?`,
    );
    const last = me.form.at(-1);
    if (last) q.push(last === 'V' ? 'Vem de vitória. O que não pode se perder dessa sequência?' : last === 'E' ? 'Vem de empate. Faltou o quê para os três pontos?' : 'A última rodada não terminou como você queria. O que já foi corrigido?');
    q.push(
      me.played && me.ga / me.played > 1.4
        ? `A defesa sofreu ${me.ga} gols em ${me.played} jogos. Vai mexer na linha de trás?`
        : `São ${me.gf} gols marcados em ${me.played} jogos. Quem é a peça que o ${themName} precisa parar?`,
    );
    const scorer = topScorers(div!.players.filter((p) => p.smClubId === me.smClubId), 1)[0];
    if (scorer && scorer.goals > 0) q.push(`${scorer.name} tem ${plural(scorer.goals, 'gol', 'gols')}. Ele é intocável no time?`);
    return q;
  };

  const questions: Record<string, string[]> = {
    [hCoach ?? `Treinador do ${m.home}`]: ask(h, a, hCoach, m.away),
    [aCoach ?? `Treinador do ${m.away}`]: ask(a, h, aCoach, m.home),
  };
  const when = fmtDate(m.date);
  return {
    ok: true,
    title: `Cara a Cara: ${m.home} × ${m.away}`,
    body:
      `${OPENERS[tone]}${m.home} (${h.position}º, ${h.points} pts) recebe o ${m.away} (${a.position}º, ${a.points} pts)` +
      `${when ? ` ${when}` : ''}, pela rodada ${m.round} da ${div.name}. ` +
      (h2h.length ? `Já se enfrentaram nesta temporada: ${h2h.map((x) => `${x.home} ${x.homeGoals}–${x.awayGoals} ${x.away}`).join('; ')}.` : 'É o primeiro encontro dos dois nesta temporada.') +
      ' O Insider levou perguntas diferentes para cada treinador.' +
      (CLOSERS[tone] ?? ''),
    questions,
    data: { match: m.smId, home: h, away: a, h2h: h2h.map((x) => x.smId) },
    missing,
  };
}

function powerRankingGen(div: DivisionView, tone: Tone): GenResult {
  const pr = powerRankingWithDelta(div);
  const top = pr[0]!;
  const withDelta = pr.filter((e) => e.delta !== null);
  const up = [...withDelta].sort((a, b) => (b.delta ?? 0) - (a.delta ?? 0))[0];
  const down = [...withDelta].sort((a, b) => (a.delta ?? 0) - (b.delta ?? 0))[0];
  const arrow = (d: number | null) => (d === null ? '' : d > 0 ? ` ▲${d}` : d < 0 ? ` ▼${-d}` : ' =');
  return {
    ok: true,
    title: `Power Ranking · ${div.name}: ${top.row.name} no topo`,
    body:
      `${OPENERS[tone]}${top.row.name} lidera o Power Ranking com ${top.formPts} de 15 pontos nos últimos cinco jogos.` +
      (up && (up.delta ?? 0) > 0 ? ` Quem mais subiu: ${up.row.name} (+${up.delta}).` : '') +
      (down && (down.delta ?? 0) < 0 ? ` Maior queda: ${down.row.name} (${down.delta}).` : '') +
      `\n\n${pr.map((e) => `${e.rank}. ${e.row.name}${arrow(e.delta)}`).join('\n')}` +
      '\n\nCritério: aproveitamento (50%), forma recente (35%) e saldo por jogo (15%).' +
      (CLOSERS[tone] ?? ''),
    data: { entries: pr.map((e) => ({ club: e.row.smClubId, rank: e.rank, delta: e.delta, score: Number(e.score.toFixed(4)) })) },
    missing: withDelta.length ? [] : [{ key: 'history', label: 'Tabela anterior (para calcular subida e queda)' }],
  };
}

function semFiltro(div: DivisionView, tone: Tone): GenResult {
  const lr = lastPlayedRound(div);
  if (lr === null) return fail('Nenhum resultado capturado nesta divisão.', [{ key: 'results', label: 'Resultados' }]);
  const up = biggestUpset(div, lr);
  if (!up) {
    const games = roundMatches(div, lr).filter((m) => m.played);
    const goals = games.reduce((s, m) => s + (m.homeGoals ?? 0) + (m.awayGoals ?? 0), 0);
    return {
      ok: true,
      title: `Sem Filtro: a rodada ${lr} da ${div.name} seguiu o roteiro`,
      body: `${OPENERS[tone]}Nenhum pior colocado venceu um melhor colocado na rodada ${lr}. Foram ${plural(goals, 'gol', 'gols')} em ${plural(games.length, 'jogo', 'jogos')}. Faltou ousadia ou sobrou favoritismo?${CLOSERS[tone] ?? ''}`,
      data: { round: lr },
      missing: [],
    };
  }
  const m = up.match;
  const winnerHome = (m.homeGoals ?? 0) > (m.awayGoals ?? 0);
  const w = winnerHome ? m.home : m.away;
  const l = winnerHome ? m.away : m.home;
  return {
    ok: true,
    title: `Sem Filtro: ninguém apostava no ${w}`,
    body: `${OPENERS[tone]}${m.home} ${m.homeGoals}–${m.awayGoals} ${m.away}, pela rodada ${lr}. O ${w} estava ${up.gap} posição(ões) abaixo do ${l} e levou os três pontos. Mérito de quem venceu ou descuido de quem perdeu?${CLOSERS[tone] ?? ''}`,
    data: { round: lr, match: m.smId, gap: up.gap },
    missing: [],
  };
}

function cadeiraQuente(league: LeagueView, div: DivisionView, tone: Tone): GenResult {
  const deltas = div.standings.map((r) => ({ r, d: positionDelta(div, r.smClubId) })).filter((x) => x.d !== null) as Array<{ r: StandingRow; d: number }>;
  let pick: StandingRow;
  let reason: string;
  if (deltas.length) {
    const worst = deltas.sort((a, b) => a.d - b.d || formPoints(a.r.form) - formPoints(b.r.form))[0]!;
    pick = worst.r;
    reason = worst.d < 0 ? `caiu ${-worst.d} posição(ões) desde a última tabela capturada` : 'não saiu do lugar';
  } else {
    pick = [...div.standings].sort((a, b) => formPoints(a.form) - formPoints(b.form))[0]!;
    reason = 'tem a pior forma recente da divisão';
  }
  const coach = coachOf(league, pick.smClubId);
  return {
    ok: true,
    title: `Cadeira Quente: a pressão está ${coach ? `em ${coach}` : `no ${pick.name}`}`,
    body: `${OPENERS[tone]}O ${pick.name} ${reason}. Está em ${pick.position}º com ${pick.points} pontos e somou ${formPoints(pick.form)} de 15 possíveis nos últimos cinco jogos (${formLabel(pick)}). A cobrança aumenta a cada rodada.${CLOSERS[tone] ?? ''}`,
    data: { club: pick.smClubId },
    missing: coach ? [] : [{ key: 'coach', label: 'Treinador vinculado ao clube' }],
  };
}

function microfone(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  const all = !scope.division || scope.division === '*';
  const divs = all ? league.divisions : league.divisions.filter((d) => d.name === scope.division);
  const top = divs.filter((d) => d.standings.length >= 2);
  if (!top.length) return fail('Classificação ainda não capturada.', [{ key: 'standings', label: 'Classificação' }]);
  const lines = top.map((d) => {
    const [a, b] = d.standings;
    return `${d.name}: ${a!.name} lidera com ${a!.points} pts, ${a!.points - b!.points} à frente do ${b!.name}.`;
  });
  const question = all ? 'Quem cai, quem sobe e quem leva o título? Cravem aqui.' : `O título da ${top[0]!.name} ainda está aberto ou já tem dono?`;
  return {
    ok: true,
    title: all ? 'Microfone Aberto: a liga está decidida?' : `Microfone Aberto · ${top[0]!.name}`,
    body: `${OPENERS[tone]}${lines.join(' ')}\n\n${question} Respondam a esta mensagem no grupo.${CLOSERS[tone] ?? ''}`,
    data: { divisions: top.map((d) => d.name) },
    missing: [],
  };
}

function bolao(div: DivisionView, tone: Tone): GenResult {
  const nr = nextRound(div);
  if (nr === null) return fail('Não há próxima rodada capturada.', [{ key: 'fixtures', label: 'Próximos jogos' }]);
  const games = roundMatches(div, nr);
  return {
    ok: true,
    title: `Bolão Insider: rodada ${nr} · ${div.name}`,
    body: `${OPENERS[tone]}Cravem o placar de cada jogo respondendo a esta mensagem. Placar exato vale 3 pontos; vencedor certo vale 1.\n\n${games.map((m) => `• ${m.home} × ${m.away}`).join('\n')}${CLOSERS[tone] ?? ''}`,
    poll: { question: `Jogo mais difícil de cravar na rodada ${nr}?`, options: games.slice(0, 12).map((m) => `${m.home} × ${m.away}`) },
    data: { round: nr, matches: games.map((m) => m.smId) },
    missing: [],
  };
}

function resultados(div: DivisionView, tone: Tone): GenResult {
  const r = lastPlayedRound(div);
  if (r === null) return fail('Nenhum resultado capturado nesta divisão.', [{ key: 'results', label: 'Resultados' }]);
  const games = roundMatches(div, r).filter((m) => m.played);
  const missing: MissingField[] = [];
  if (games.some((m) => (m.homeGoals ?? 0) + (m.awayGoals ?? 0) > 0 && !m.goals.length)) missing.push({ key: 'scorers', label: 'Autores dos gols' });
  const scorer = (m: Match, id: string) =>
    m.goals
      .filter((g) => g.smClubId === id && g.player)
      .map((g) => `${g.player}${g.minute !== null ? ` ${g.minute}'` : ''}`)
      .join(', ');
  const lines = games.map((m) => {
    const sh = scorer(m, m.homeId);
    const sa = scorer(m, m.awayId);
    const gl = [sh && `${m.home}: ${sh}`, sa && `${m.away}: ${sa}`].filter(Boolean).join(' · ');
    return `• ${m.home} ${m.homeGoals} × ${m.awayGoals} ${m.away}${gl ? `\n  ⚽ ${gl}` : ''}`;
  });
  const goals = games.reduce((t, m) => t + (m.homeGoals ?? 0) + (m.awayGoals ?? 0), 0);
  const big = [...games].sort((a, b) => Math.abs((b.homeGoals ?? 0) - (b.awayGoals ?? 0)) - Math.abs((a.homeGoals ?? 0) - (a.awayGoals ?? 0)))[0];
  const leader = div.standings[0];
  return {
    ok: true,
    title: `Resultados da rodada ${r} · ${div.name}`,
    body:
      `${OPENERS[tone]}Fim da rodada ${r} da ${div.name}: ${plural(goals, 'gol', 'gols')} em ${plural(games.length, 'jogo', 'jogos')}.\n\n` +
      lines.join('\n') +
      (big && big.homeGoals !== big.awayGoals ? `\n\nMaior placar: ${big.home} ${big.homeGoals} × ${big.awayGoals} ${big.away}.` : '') +
      (leader ? `\nLíder: ${leader.name}, ${leader.points} pts.` : '') +
      (CLOSERS[tone] ?? ''),
    data: { round: r, matches: games.map((m) => m.smId) },
    missing,
  };
}

function raioX(div: DivisionView, tone: Tone): GenResult {
  const s = div.standings;
  const att = [...s].sort((a, b) => b.gf - a.gf)[0]!;
  const def = [...s].sort((a, b) => a.ga - b.ga)[0]!;
  const sg = [...s].sort((a, b) => goalDiff(b) - goalDiff(a))[0]!;
  const games = s.reduce((t, r) => t + r.played, 0) / 2;
  const goals = s.reduce((t, r) => t + r.gf, 0);
  return {
    ok: true,
    title: `Raio-X · ${div.name}`,
    body:
      `${OPENERS[tone]}${plural(goals, 'gol', 'gols')} em ${plural(Math.round(games), 'jogo', 'jogos')} (${games ? (goals / games).toFixed(2) : '0'} por jogo).\n\n` +
      `• Melhor ataque: ${att.name}, ${att.gf} gols\n• Melhor defesa: ${def.name}, ${def.ga} sofridos\n• Maior saldo: ${sg.name}, ${goalDiff(sg) > 0 ? '+' : ''}${goalDiff(sg)}\n• Melhor aproveitamento: ${[...s].sort((a, b) => pct(b) - pct(a))[0]!.name} (${Math.round(pct([...s].sort((a, b) => pct(b) - pct(a))[0]!) * 100)}%)` +
      (CLOSERS[tone] ?? ''),
    data: { attack: att.smClubId, defense: def.smClubId },
    missing: [],
  };
}

function craque(div: DivisionView, tone: Tone): GenResult {
  if (!div.players.length) return fail('Estatísticas de jogadores ainda não capturadas.', [{ key: 'players', label: 'Jogadores' }]);
  const top = topScorers(div.players, 3);
  const best = bestRated(div.players);
  return {
    ok: true,
    title: `Craque da ${div.name}: ${top[0]!.name}`,
    body:
      `${OPENERS[tone]}${top[0]!.name} (${top[0]!.clubName}) lidera a artilharia com ${plural(top[0]!.goals, 'gol', 'gols')} em ${plural(top[0]!.games, 'jogo', 'jogos')}.` +
      (top.length > 1 ? ` Na cola: ${top.slice(1).map((p) => `${p.name} (${p.goals})`).join(' e ')}.` : '') +
      (best ? ` A melhor média de nota (mínimo 3 jogos) é de ${best.name}: ${best.rating!.toFixed(2)}.` : '') +
      (CLOSERS[tone] ?? ''),
    data: { scorers: top.map((p) => p.smId), best: best?.smId ?? null },
    missing: best ? [] : [{ key: 'ratings', label: 'Notas com mínimo de 3 jogos' }],
  };
}

function resenha(scope: GenScope, tone: Tone): GenResult {
  const q = scope.quotes ?? [];
  if (q.length < 2) return fail('Destaque ao menos 2 falas do grupo para montar a Resenha.', [{ key: 'quotes', label: 'Falas destacadas' }]);
  return {
    ok: true,
    title: `A Resenha da semana: ${q[0]!.coach.split(' ')[0]} abre a conversa`,
    body: `${OPENERS[tone]}O grupo esquentou e o Insider separou o que rolou.\n\n${q.map((x) => `${x.coach} (${x.club}): “${x.text}”`).join('\n\n')}\n\nQuer entrar na próxima Resenha? Responda às mensagens do Insider no grupo.`,
    data: { quotes: q.length },
    missing: [],
  };
}

const UNAVAILABLE: Record<string, { reason: string; missing: MissingField[] }> = {
  selecao_da_rodada: { reason: 'A extensão captura a média de nota na temporada, não a nota de cada jogo. Sem isso não há seleção da rodada.', missing: [{ key: 'match_ratings', label: 'Nota individual por partida' }] },
  mercado_da_bola: { reason: 'Transferências ainda não são capturadas pela extensão.', missing: [{ key: 'transfers', label: 'Transferências' }] },
  tomou_uma_facada: { reason: 'Sem transferências e valores de mercado capturados.', missing: [{ key: 'transfers', label: 'Transferências' }, { key: 'values', label: 'Valor de mercado' }] },
  giro_europeu: { reason: 'Nenhuma fonte de notícias do futebol real configurada. O Insider não publica projeção sem fonte.', missing: [{ key: 'news_source', label: 'Fonte de notícias' }] },
  central_das_copas: { reason: 'Competições de copa ainda não são capturadas.', missing: [{ key: 'cups', label: 'Copas e chaveamento' }] },
};

/** Gera um conteúdo a partir de dados reais. Nunca inventa estatística: sem dado, retorna ok:false. */
export function generate(league: LeagueView, programKey: string, scope: GenScope, tone?: Tone): GenResult {
  const prog = programByKey(programKey);
  if (!prog) return fail(`Programa desconhecido: ${programKey}`);
  const t: Tone = tone ?? prog.defaultTone;
  const un = UNAVAILABLE[programKey];
  if (un) return fail(un.reason, un.missing);

  switch (programKey) {
    case 'cara_a_cara':
      return caraACara(league, scope, t);
    case 'microfone_aberto':
      return microfone(league, scope, t);
    case 'resenha_da_rodada':
      return resenha(scope, t);
  }
  const div = needDivision(league, scope);
  if (isFail(div)) return div;
  switch (programKey) {
    case 'previa':
      return previa(league, div, t);
    case 'power_ranking':
      return powerRankingGen(div, t);
    case 'sem_filtro':
      return semFiltro(div, t);
    case 'cadeira_quente':
      return cadeiraQuente(league, div, t);
    case 'bolao_insider':
      return bolao(div, t);
    case 'raio_x':
      return raioX(div, t);
    case 'resultados':
      return resultados(div, t);
    case 'craque':
      return craque(div, t);
  }
  return fail(`Programa ${prog.name} sem gerador.`);
}
