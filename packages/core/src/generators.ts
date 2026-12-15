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
import { clubRow, money, premium, type Transfer } from './mercado.js';
import { criseFC, desaparecidos, deuZebra, estacionouOnibus, opiniaoImpopular, plantao, varDaResenha, virouPasseio } from './zoeiraFormats.js';
import { duelQuestions, findMatch, matchContext, type DuelMode, type DuelQuote } from './confronto.js';
import { capitalize, fixtureJab, headline, losingStreak, makePicker, resultJab, who, type Picker } from './zoeira.js';

/** Sorteador de provocações do conteúdo em geração (definido em generate()). */
let Z: Picker = makePicker(1);

export interface QuoteInput {
  coach: string;
  club: string;
  text: string;
}

export interface GenScope {
  division?: string;
  /** Cara a Cara: pré-jogo, pós-jogo ou direito de resposta. */
  mode?: DuelMode;
  /** Notícias do futebol real já cruzadas com os elencos (Futebol Real × Liga). */
  news?: Array<{ title: string; url: string; source: string; published: string | null; matches: Array<{ player: string; smClubId: string; club: string }> }>;
  /** Futebol Real: resumo da semana por clube em vez de uma notícia. */
  digest?: boolean;
  /** Falas reais dos técnicos (para o Cara a Cara e o Pós-jogo). */
  duelQuotes?: DuelQuote[];
  /** smId da partida (Cara a Cara). */
  matchId?: string;
  /** smClubId (Mercado, Coletiva). '*' ou vazio = todos. */
  club?: string;
  /** Falas destacadas (Resenha). */
  quotes?: QuoteInput[];
  /** Ids de frases usadas em conteúdos recentes (não repetir). */
  avoid?: string[];
  /** Semente do sorteio (testes). */
  seed?: number;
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
  institucional: 'O Donos da Bola informa: ',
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

/** Fecho provocativo do confronto, chamando os dois técnicos para responder; sorteado a cada geração. */
const CTA_PRE = [
  'Microfone aberto: quem amarela primeiro, {h} ou {a}? 🎤',
  '{h} e {a}, o grupo quer palavra, não figurinha. Quem responde primeiro? 👀',
  'Quem não responder até o apito tá admitindo medo, hein {h} e {a} 🫣',
  '{a}, vai deixar {h} falar sozinho? O grupo tá esperando 🍿',
  'Quem fugir da resposta já perdeu antes de começar. {h}, {a}, a palavra é de vocês 🔥',
  'Silêncio também é resposta, {h} e {a}. E o grupo sabe ler 😏',
  '{h}, {a}: promessa feita aqui vira print depois do jogo. Capricha 📸',
  'Valendo a moral da rodada: {h} e {a}, cadê a resposta? ⏳',
];
const CTA_POS = [
  '{h} e {a}: quem ganhou fala grosso, quem perdeu explica. Microfone liberado 🎤',
  'Vale desculpa, vale provocação, só não vale sumir. {h}, {a}? 👇',
  'O placar já falou. Agora é a vez de {h} e {a} 🍿',
  'Quem perdeu tem direito de resposta, quem ganhou tem dever de zoar. {h}, {a}, bora 😏',
  'Sumir do grupo depois desse jogo conta como W.O., {h} e {a} 👀',
  '{h} e {a}, o print da resenha tá pronto. Só falta a defesa de vocês 📸',
  'Quem responder primeiro ganha a narrativa. {h}, {a}, valendo ⏳',
];
export function duelCta(homeTag: string, awayTag: string, mode: 'pre' | 'pos' | string, avoid: string[] = []): string {
  const list = mode === 'pre' ? CTA_PRE : CTA_POS;
  const fill = (t: string) => t.replace('{h}', homeTag).replace('{a}', awayTag);
  const fresh = list.filter((t) => !avoid.some((x) => x.includes(fill(t).slice(0, 30))));
  const pool = fresh.length ? fresh : list;
  return fill(pool[Math.floor(Math.random() * pool.length)]!);
}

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
    return `• ${m.home} × ${m.away}${pos}\n  💬 ${fixtureJab(Z, league, div, m)}\n  ${duelLines(league, div, m).replace(/\n/g, '\n  ')}`;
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

/** Futebol Real × Liga: notícia externa (com fonte, data e link) sobre jogador de um elenco da liga. */
/** Resumo semanal: o que o noticiário real falou dos jogadores de cada elenco da liga. */
function futebolRealSemana(league: LeagueView, scope: GenScope): GenResult {
  const week = Date.now() - 7 * 86400_000;
  const items = (scope.news ?? []).filter((n) => n.matches.length && (!n.published || new Date(n.published).getTime() >= week));
  const byClub = new Map<string, { club: string; lines: Map<string, string> }>();
  for (const n of items) {
    for (const m of n.matches) {
      const e = byClub.get(m.smClubId) ?? { club: m.club, lines: new Map<string, string>() };
      if (!e.lines.has(m.player) && e.lines.size < 3) e.lines.set(m.player, `${m.player}: "${n.title}" (${n.source})`);
      byClub.set(m.smClubId, e);
    }
  }
  if (!byClub.size) return fail('Nenhuma notícia dos últimos 7 dias cita jogador dos elencos da liga. Veja as fontes em Tendências.', [{ key: 'news', label: 'Notícias da semana com jogadores da liga' }]);
  const clubs = [...byClub.entries()].sort((a, b) => b[1].lines.size - a[1].lines.size).slice(0, 8);
  const top = clubs[0]!;
  return {
    ok: true,
    title: `Futebol real da semana: ${clubs.length} ${clubs.length === 1 ? 'elenco' : 'elencos'} no noticiário`,
    body:
      `🌍 *O QUE O MUNDO REAL DISSE DO SEU ELENCO*\nResumo da semana: jogadores dos times da liga que estiveram no noticiário de verdade.\n` +
      clubs.map(([id, e]) => `\n⚽ *${e.club}* · ${who(league, id, e.club)}\n${[...e.lines.values()].map((l) => `• ${l}`).join('\n')}`).join('\n') +
      `\n\n❓ ${who(league, top[0], top[1].club)}, seu elenco foi o mais citado da semana. No Soccer Manager eles rendem o mesmo?` +
      `\n\n_Notícias do futebol real, com a fonte de cada uma. Não mudam rating no jogo; o Donos da Bola só cruza com os elencos da liga._`,
    data: { digest: true, clubs: clubs.map(([id]) => id), news: null },
    missing: [],
  };
}

function futebolReal(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  if (scope.digest) return futebolRealSemana(league, scope);
  const n = (scope.news ?? []).find((x) => x.matches.length);
  if (!n) return fail('Nenhuma notícia do futebol real cita jogador dos elencos da liga. Veja as fontes em Tendências.', [{ key: 'news', label: 'Notícia com jogador da liga' }]);
  const m = n.matches[0]!;
  const t = who(league, m.smClubId, m.club);
  const when = n.published ? new Date(n.published).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : null;
  const q = Z.lineAny('fr_pergunta', [
    '{t}, essa notícia do {j} muda alguma coisa nos seus planos no Soccer Manager?',
    '{t}, o {j} é titular no seu time ou está só enfeitando o elenco?',
    '{t}, vende ou segura o {j}? O grupo quer saber.',
    '{t}, o {j} do mundo real está dando o que falar. E no seu time, rende?',
  ], { t, j: m.player.split(/\s+/).at(-1)! });
  const outros = n.matches.slice(1, 3).map((x) => `${x.player} (${x.club})`);
  return {
    ok: true,
    title: `Futebol real: ${n.title}`.slice(0, 190),
    body:
      `🌍 *FUTEBOL REAL × SOCCER MANAGER*\n${OPENERS[tone]}📰 ${n.source}${when ? ` · ${when}` : ''}: "${n.title}"\n🔗 ${n.url}` +
      `\n\n⚽ *No Soccer Manager:* ${m.player} está no elenco do ${m.club}.${outros.length ? ` Também citados: ${outros.join(', ')}.` : ''}\n${q}` +
      `\n\n_Notícia do futebol real, da fonte acima. Não muda rating no jogo; o Donos da Bola só cruza com os elencos da liga._`,
    data: { news: n.url, source: n.source, players: n.matches.map((x) => x.player), club: m.smClubId },
    missing: [],
  };
}

const MODE_LABEL: Record<DuelMode, string> = { pre: 'PRÉ-JOGO', pos: 'PÓS-JOGO', resposta: 'DIREITO DE RESPOSTA' };

/** Cara a Cara: uma pergunta diferente para cada técnico do confronto, a partir do contexto da partida. */
function caraACara(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  if (!scope.matchId) return fail('Escolha o confronto.', [{ key: 'match', label: 'Confronto' }]);
  const found = findMatch(league, scope.matchId);
  if (!found) return fail('Confronto não encontrado nos dados sincronizados.', [{ key: 'match', label: 'Confronto' }]);
  const { div, m } = found;
  const mode: DuelMode = scope.mode ?? (m.played ? 'pos' : 'pre');
  if (mode === 'pre' && m.played) return fail('Este jogo já terminou. Use o Cara a Cara pós-jogo.', [{ key: 'match', label: 'Jogo ainda não disputado' }]);
  if (mode === 'pos' && !m.played) return fail('Este jogo ainda não terminou. Use o Cara a Cara pré-jogo.', [{ key: 'results', label: 'Resultado' }]);
  const c = matchContext(league, div, m, scope.duelQuotes ?? []);
  if (!c.home.row || !c.away.row) return fail('Um dos clubes não está na classificação capturada.', [{ key: 'standings', label: 'Classificação' }]);
  if (mode === 'resposta' && !c.home.quote && !c.away.quote)
    return fail('Nenhum dos dois técnicos tem fala registrada no grupo. O Direito de Resposta só usa falas reais (respostas às mensagens do Donos da Bola).', [{ key: 'quotes', label: 'Fala registrada de um dos técnicos' }]);
  const q = duelQuestions(Z, c, mode);
  if (!q) return fail('Sem contexto suficiente para as perguntas deste confronto.', [{ key: 'context', label: 'Contexto do confronto' }]);
  const missing: MissingField[] = [];
  if (!coachOf(league, m.homeId) || !coachOf(league, m.awayId)) missing.push({ key: 'coach', label: 'Técnico vinculado aos dois clubes' });
  const when = fmtDate(m.date);
  const header =
    mode === 'pos'
      ? `*${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}* · rodada ${m.round} da ${div.name}`
      : `*${m.home}* (${c.home.row.position}º) × *${m.away}* (${c.away.row.position}º) · rodada ${m.round} da ${div.name}${when ? ` · ${when}` : ''}`;
  const facts = c.facts.filter((f) => !f.startsWith(`${m.home} `)).slice(0, 3);
  return {
    ok: true,
    title: `Cara a Cara ${mode === 'pre' ? 'pré-jogo' : mode === 'pos' ? 'pós-jogo' : '· direito de resposta'}: ${m.home} × ${m.away}`,
    body:
      `⚔️ *CARA A CARA · ${MODE_LABEL[mode]}*\n${OPENERS[tone]}${header}` +
      (facts.length ? `\n${facts.map((f) => `📊 ${f}`).join('\n')}` : '') +
      `\n\n❓ ${q.home}\n\n❓ ${q.away}` +
      `\n\n${duelCta(c.home.tag, c.away.tag, mode === 'pre' ? 'pre' : 'pos')}`,
    questions: { [c.home.tag]: [q.home], [c.away.tag]: [q.away] },
    data: { match: m.smId, mode, kinds: q.kinds, home: c.home.row, away: c.away.row, h2h: c.h2h.map((x) => x.smId), facts: c.facts, quotes: [c.home.quote?.id, c.away.quote?.id].filter(Boolean) },
    missing,
  };
}

/** Perguntas do confronto para outros quadros (Prévia, Resultados, Pós-jogo), com o mesmo motor. */
function duelLines(league: LeagueView, div: DivisionView, m: Match, quotes: DuelQuote[] = []): string {
  const q = duelQuestions(Z, matchContext(league, div, m, quotes), m.played ? 'pos' : 'pre');
  return q ? `❓ ${q.home}\n❓ ${q.away}` : '';
}

function powerRankingGen(league: LeagueView, div: DivisionView, tone: Tone): GenResult {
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
      (() => {
        const last = pr.at(-1)!.row;
        return `\n\n💬 ${Z.line('lanterna', { clube: last.name, tecnico: who(league, last.smClubId, last.name), pts: last.points })}`;
      })() +
      '\n\nCritério: aproveitamento (50%), forma recente (35%) e saldo por jogo (15%).' +
      (CLOSERS[tone] ?? ''),
    data: { entries: pr.map((e) => ({ club: e.row.smClubId, rank: e.rank, delta: e.delta, score: Number(e.score.toFixed(4)) })) },
    missing: withDelta.length ? [] : [{ key: 'history', label: 'Tabela anterior (para calcular subida e queda)' }],
  };
}

function semFiltro(league: LeagueView, div: DivisionView, tone: Tone): GenResult {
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
    body: `${OPENERS[tone]}${m.home} ${m.homeGoals}–${m.awayGoals} ${m.away}, pela rodada ${lr}. O ${w} estava ${up.gap} posição(ões) abaixo do ${l} e levou os três pontos. Mérito de quem venceu ou descuido de quem perdeu?\n\n💬 ${resultJab(Z, league, div, m)}${CLOSERS[tone] ?? ''}`,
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
    body: `${OPENERS[tone]}O ${pick.name} ${reason}. Está em ${pick.position}º com ${pick.points} pontos e somou ${formPoints(pick.form)} de 15 possíveis nos últimos cinco jogos (${formLabel(pick)}). A cobrança aumenta a cada rodada.${
      losingStreak(pick) >= 2
        ? `\n\n💬 ${Z.line('sequencia', { perdedor: who(league, pick.smClubId, pick.name), clube_p: pick.name, n: losingStreak(pick) })}`
        : pick.position === div.standings.length
          ? `\n\n💬 ${Z.line('lanterna', { clube: pick.name, tecnico: who(league, pick.smClubId, pick.name), pts: pick.points })}`
          : `\n\n💬 ${who(league, pick.smClubId, pick.name)}, a palavra é sua: o que muda na próxima rodada?`
    }${CLOSERS[tone] ?? ''}`,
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

function bolao(league: LeagueView, div: DivisionView, tone: Tone): GenResult {
  const nr = nextRound(div);
  if (nr === null) return fail('Não há próxima rodada capturada.', [{ key: 'fixtures', label: 'Próximos jogos' }]);
  const games = roundMatches(div, nr);
  return {
    ok: true,
    title: `Bolão da Liga: rodada ${nr} · ${div.name}`,
    body: `${OPENERS[tone]}Cravem o placar de cada jogo respondendo a esta mensagem. Placar exato vale 3 pontos; vencedor certo vale 1.\n\n${games.map((m) => `• ${m.home} × ${m.away}`).join('\n')}${games[0] ? `\n\n💬 ${fixtureJab(Z, league, div, [...games].sort((x, y) => (rowOf(div, x.homeId)?.position ?? 99) + (rowOf(div, x.awayId)?.position ?? 99) - ((rowOf(div, y.homeId)?.position ?? 99) + (rowOf(div, y.awayId)?.position ?? 99)))[0]!)}` : ''}${CLOSERS[tone] ?? ''}`,
    poll: { question: `Jogo mais difícil de cravar na rodada ${nr}?`, options: games.slice(0, 12).map((m) => `${m.home} × ${m.away}`) },
    data: { round: nr, matches: games.map((m) => m.smId) },
    missing: [],
  };
}

function resultados(league: LeagueView, div: DivisionView, tone: Tone): GenResult {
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
    return `• ${m.home} ${m.homeGoals} × ${m.awayGoals} ${m.away}${gl ? `\n  ⚽ ${gl}` : ''}\n  💬 ${resultJab(Z, league, div, m)}\n  ${duelLines(league, div, m).replace(/\n/g, '\n  ')}`;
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
    body: `${OPENERS[tone]}O grupo esquentou e o Donos da Bola separou o que rolou.\n\n${q.map((x) => `${x.coach} (${x.club}): “${x.text}”`).join('\n\n')}\n\nQuer entrar na próxima Resenha? Responda às mensagens do Donos da Bola no grupo.`,
    data: { quotes: q.length },
    missing: [],
  };
}

/* ------------------------- Zoeira ------------------------- */

/** Divisões do escopo (uma ou todas) com rodada jogada. */
function playedDivs(league: LeagueView, scope: GenScope): Array<{ div: DivisionView; round: number; games: Match[] }> {
  const all = !scope.division || scope.division === '*';
  return (all ? league.divisions : league.divisions.filter((d) => d.name === scope.division))
    .map((div) => {
      const round = lastPlayedRound(div);
      return { div, round: round ?? -1, games: round === null ? [] : roundMatches(div, round).filter((m) => m.played) };
    })
    .filter((x) => x.games.length);
}
const margin = (m: Match) => Math.abs((m.homeGoals ?? 0) - (m.awayGoals ?? 0));
const loserOf = (m: Match) => ((m.homeGoals ?? 0) > (m.awayGoals ?? 0) ? { id: m.awayId, name: m.away } : (m.awayGoals ?? 0) > (m.homeGoals ?? 0) ? { id: m.homeId, name: m.home } : null);
const scoreW = (m: Match) => `${Math.max(m.homeGoals ?? 0, m.awayGoals ?? 0)}×${Math.min(m.homeGoals ?? 0, m.awayGoals ?? 0)}`;

/**
 * Jornal da Rodada (Diário da Bola): o tabloide provocativo da rodada.
 * Diferente da entrevista (uma pergunta por técnico), aqui é o giro de TODOS os confrontos:
 * placar e autores dos gols, quem subiu ou caiu, sequências e uma provocação por jogo,
 * marcando os técnicos, e fecha chamando o grupo inteiro para a resenha.
 */
const pickOne = <T,>(xs: T[]): T => xs[Math.floor(Z.rand() * xs.length) % xs.length]!;

/** "Palmer 2, Jackson" — autores dos gols de um clube no jogo. */
const scorersOf = (m: Match, clubId: string) => {
  const c = new Map<string, number>();
  for (const g of m.goals) if (g.smClubId === clubId && g.player) c.set(g.player, (c.get(g.player) ?? 0) + 1);
  return [...c.entries()].map(([p, n]) => (n > 1 ? `${p} ${n}` : p)).join(', ');
};
/** Sequência atual (vitórias ou derrotas) a partir da forma. */
const streakOf = (r: StandingRow | undefined): { kind: 'V' | 'D'; n: number } | null => {
  if (!r?.form?.length) return null;
  const last = r.form[r.form.length - 1];
  if (last !== 'V' && last !== 'D') return null;
  let n = 0;
  for (let i = r.form.length - 1; i >= 0 && r.form[i] === last; i--) n++;
  return { kind: last, n };
};

function jornal(league: LeagueView, scope: GenScope, _tone: Tone): GenResult {
  // uma edição por divisão, para não ficar extenso
  if ((!scope.division || scope.division === '*') && league.divisions.length > 1) return fail('Escolha a divisão: o Diário da Bola sai uma edição para cada divisão.');
  const ds = playedDivs(league, scope);
  if (!ds.length) return fail('Nenhum resultado capturado para fazer o jornal.', [{ key: 'results', label: 'Resultados' }]);
  const all = ds.flatMap((x) => x.games.map((m) => ({ ...x, m })));
  const main = [...all].sort((a, b) => margin(b.m) - margin(a.m) || (b.m.homeGoals ?? 0) + (b.m.awayGoals ?? 0) - ((a.m.homeGoals ?? 0) + (a.m.awayGoals ?? 0)))[0]!;
  const round = Math.max(...ds.map((x) => x.round));
  const multi = ds.length > 1;
  const tagged = new Set<string>();
  const t = (id: string, name: string, date?: string | null) => {
    const w = who(league, id, name, date);
    if (w.startsWith('@')) tagged.add(w);
    return w;
  };
  const parts: string[] = [];
  const divName = ds.length === 1 ? ds[0]!.div.name : '';
  parts.push(`🗞️ *DIÁRIO DA BOLA* · ${divName ? `${divName} · ` : ''}Edição da rodada ${round}\n_O jornal que ninguém quer estampar_`);

  // manchete com a provocação do jogo mais largo
  parts.push(`*${headline(Z, main.div, main.m)}*\n${resultJab(Z, league, main.div, main.m)}`);

  // confronto a confronto: placar, gols, tabela e provocação, marcando os dois técnicos
  for (const { div, games } of ds) {
    const lines = games.map((m) => {
      const sh = scorersOf(m, m.homeId);
      const sa = scorersOf(m, m.awayId);
      const gols = [sh && `${m.home}: ${sh}`, sa && `${m.away}: ${sa}`].filter(Boolean).join(' · ');
      const pos = (id: string, name: string) => {
        const r = rowOf(div, id);
        const d = positionDelta(div, id);
        return `${t(id, name, m.date)} ${r ? `${r.position}º` : ''}${d ? (d > 0 ? ` ⬆️${d}` : ` ⬇️${-d}`) : ''}`.trim();
      };
      const jab = m === main.m ? null : resultJab(Z, league, div, m);
      return [`⚔️ *${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}*`, gols ? `⚽ ${gols}` : null, `📍 ${pos(m.homeId, m.home)} | ${pos(m.awayId, m.away)}`, jab ? `💬 ${jab}` : null].filter(Boolean).join('\n');
    });
    parts.push(`🔥 *CONFRONTO A CONFRONTO${multi ? ` · ${div.name.toLocaleUpperCase('pt-BR')}` : ''}*\n\n${lines.join('\n\n')}`);
  }

  // sequências: quem embalou e quem não para de perder
  const seq: string[] = [];
  for (const { div } of ds) {
    for (const r of div.standings) {
      const s = streakOf(r);
      if (!s || s.n < 3) continue;
      // a forma do SM pode não ter a rodada de hoje: só vale se bater com o resultado desta rodada
      const g = all.find((x) => x.div === div && (x.m.homeId === r.smClubId || x.m.awayId === r.smClubId))?.m;
      if (g) {
        const mine = g.homeId === r.smClubId ? (g.homeGoals ?? 0) - (g.awayGoals ?? 0) : (g.awayGoals ?? 0) - (g.homeGoals ?? 0);
        if ((mine > 0 ? 'V' : mine < 0 ? 'D' : 'E') !== s.kind) continue;
      }
      const w = t(r.smClubId, r.name);
      seq.push(s.kind === 'V'
        ? pickOne([`• ${w} emendou ${s.n} vitórias seguidas com o ${r.name}. Alguém segura?`, `• ${s.n} vitórias seguidas do ${r.name}. ${w} já fala em título?`])
        : pickOne([`• ${w} perdeu ${s.n} seguidas com o ${r.name}. A diretoria já ligou?`, `• ${s.n} derrotas seguidas do ${r.name}. ${w}, o grupo está preocupado (mentira, está rindo).`]));
    }
  }
  if (seq.length) parts.push(`📉📈 *SEQUÊNCIAS*\n${seq.slice(0, 6).join('\n')}`);

  // classificados, agora marcando o responsável
  const ads: string[] = [];
  for (const { div } of ds) {
    const st = div.standings;
    if (!st.length) continue;
    const worstDef = [...st].sort((a, b) => b.ga - a.ga)[0]!;
    const worstAtt = [...st].sort((a, b) => a.gf - b.gf)[0]!;
    const last = st[st.length - 1]!;
    ads.push(Z.line('classificado_defesa', { clube: worstDef.name, ga: worstDef.ga, tecnico: t(worstDef.smClubId, worstDef.name) }));
    if (worstAtt.smClubId !== worstDef.smClubId) ads.push(Z.line('classificado_ataque', { clube: worstAtt.name, gf: worstAtt.gf, j: worstAtt.played, tecnico: t(worstAtt.smClubId, worstAtt.name) }));
    if (last.smClubId !== worstDef.smClubId && last.smClubId !== worstAtt.smClubId) ads.push(Z.line('classificado_lanterna', { tecnico: t(last.smClubId, last.name) }));
  }
  if (ads.length) parts.push(`🏷️ *CLASSIFICADOS*\n${ads.slice(0, 4).map((a) => `• ${a}`).join('\n')}`);

  // próxima rodada: o jogo mais quente com provocação + a lista
  const agenda: string[] = [];
  let hot: string | null = null;
  for (const { div } of ds) {
    const nr = nextRound(div);
    if (nr === null) continue;
    const games = roundMatches(div, nr).filter((m) => !m.played);
    if (!hot && games.length) {
      const g = [...games].sort((x, y) => (rowOf(div, x.homeId)?.position ?? 99) + (rowOf(div, x.awayId)?.position ?? 99) - ((rowOf(div, y.homeId)?.position ?? 99) + (rowOf(div, y.awayId)?.position ?? 99)))[0]!;
      hot = fixtureJab(Z, league, div, g);
    }
    agenda.push(...games.slice(0, 10).map((m) => `• ${multi ? `${div.name}: ` : ''}${m.home} × ${m.away}`));
  }
  if (agenda.length) parts.push(`🗓️ *PRÓXIMA RODADA*\n${agenda.slice(0, 12).join('\n')}${hot ? `\n\n👀 ${hot}` : ''}`);

  // resenha aberta: chama todo mundo, inclusive quem ficou fora das manchetes
  const inDivs = new Set(ds.flatMap((x) => x.div.standings.map((r) => r.smClubId)));
  const rest = league.coaches.filter((c) => c.smClubId && inDivs.has(c.smClubId)).map((c) => who(league, c.smClubId!, c.club)).filter((w) => w.startsWith('@') && !tagged.has(w));
  parts.push(
    `🎙️ *RESENHA ABERTA*\n${pickOne([
      'Quem levou chocolate vai se esconder ou vai aparecer pra explicar? Quem ganhou vai tirar onda ou fingir humildade?',
      'Rodada encerrada, desculpas liberadas. Quem venceu tira onda, quem perdeu culpa o juiz. Bora!',
      'O placar já falou. Agora é a vez de vocês: quem tá blefando e quem realmente brigou por algo nessa rodada?',
    ])}${rest.length ? `\n\nE não pensem que esqueci de vocês: ${rest.join(', ')}. Respondam aqui 👇` : ' Respondam aqui 👇'}`,
  );

  return {
    ok: true,
    title: `Diário da Bola · ${divName ? `${divName} · ` : ''}Rodada ${round}`,
    body: parts.join('\n\n').trim(),
    data: { round, main: main.m.smId, divisions: ds.map((x) => x.div.name), style: 'tabloide' },
    missing: league.coaches.length ? [] : [{ key: 'coach', label: 'Treinadores vinculados (para marcar no grupo)' }],
  };
}

/**
 * Classificados da Bola: uma página de anúncios zoando os números reais de cada clube da divisão,
 * marcando o técnico responsável. Cada anúncio sai de um dado (gols sofridos, ataque, lanterna,
 * jejum de vitórias, queda na tabela, goleada sofrida, empates, liderança).
 */
function classificados(league: LeagueView, scope: GenScope, _tone: Tone): GenResult {
  if ((!scope.division || scope.division === '*') && league.divisions.length > 1) return fail('Escolha a divisão: os Classificados saem um por divisão.');
  const ds = playedDivs(league, scope);
  if (!ds.length) return fail('Nenhum resultado capturado para os Classificados.', [{ key: 'results', label: 'Resultados' }]);
  const { div, round, games } = ds[0]!;
  const st = div.standings;
  if (st.length < 4) return fail('Tabela incompleta para os Classificados.', [{ key: 'standings', label: 'Classificação' }]);
  const fill = (tpl: string, v: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
  type Meta = { produto: string; detalhe: string; preco: string; aviso: string };
  const ads: Array<{ tipo: string; text: string; club: string; coach: string | null; rating: number } & Meta> = [];
  const used = new Set<string>();
  // nota do "vendedor" (meme de marketplace): 5,0 para o líder, 1,0 para o lanterna
  const rating = (r: StandingRow) => Math.round((5 - ((r.position - 1) / Math.max(1, st.length - 1)) * 4) * 10) / 10;
  const add = (tipo: string, r: StandingRow, tpls: string[], v: Record<string, string | number>, meta: Meta) => {
    if (used.has(r.smClubId) || ads.length >= 6) return;
    used.add(r.smClubId);
    const vars = { clube: r.name, tecnico: who(league, r.smClubId, r.name), pos: r.position, pts: r.points, div: div.name, ...v };
    const coach = league.coaches.find((c) => c.smClubId === r.smClubId)?.name ?? null;
    ads.push({ tipo, club: r.smClubId, coach, rating: rating(r), text: fill(pickOne(tpls), vars), produto: fill(meta.produto, vars), detalhe: fill(meta.detalhe, vars), preco: fill(meta.preco, vars), aviso: fill(meta.aviso, vars) });
  };
  // resultado do clube nesta rodada (a forma do SM pode estar atrasada; só usa a forma se bater)
  const thisRound = (id: string): 'V' | 'E' | 'D' | null => {
    const m = games.find((x) => x.homeId === id || x.awayId === id);
    if (!m) return null;
    const d = m.homeId === id ? (m.homeGoals ?? 0) - (m.awayGoals ?? 0) : (m.awayGoals ?? 0) - (m.homeGoals ?? 0);
    return d > 0 ? 'V' : d < 0 ? 'D' : 'E';
  };
  const formOk = (r: StandingRow) => !r.form?.length || thisRound(r.smClubId) === null || r.form[r.form.length - 1] === thisRound(r.smClubId);
  const winless = (r: StandingRow) => {
    if (!formOk(r)) return 0;
    let n = 0;
    for (let i = (r.form?.length ?? 0) - 1; i >= 0 && r.form[i] !== 'V'; i--) n++;
    return n;
  };

  // 1) lanterna
  const last = st[st.length - 1]!;
  add('ALUGA-SE', last, [
    'ALUGA-SE: lanterna da tabela, mobiliada, {pts} pontos de condomínio, vista para todos os outros clubes. Tratar com {tecnico}.',
    'TROCA-SE: último lugar ({pts} pts) por qualquer posição acima. Aceito até a penúltima. Falar com {tecnico}.',
  ], {}, { produto: 'Lanterna da {div}', detalhe: '{pts} pontos · {pos}º lugar', preco: pickOne(['Troco por 1 ponto', 'Aceito até a penúltima', 'Dou de graça']), aviso: 'Vista para a tabela inteira' });
  // 2) pior defesa
  const def = [...st].sort((a, b) => b.ga - a.ga).find((r) => !used.has(r.smClubId));
  if (def) add('VENDE-SE', def, [
    'VENDE-SE: zaga do {clube}, {ga} gols sofridos em {j} jogos. Pouco usada, muito furada. Tratar com {tecnico}.',
    'DOA-SE: defesa do {clube} com {ga} gols na conta. Retirar no local com {tecnico}. Não precisa marcar horário, ela nunca marca ninguém.',
  ], { ga: def.ga, j: def.played }, { produto: 'Zaga do {clube}', detalhe: '{ga} gols sofridos em {j} jogos', preco: pickOne(['R$ 0,99', 'R$ 1,99', 'Aceito figurinha']), aviso: 'Pouco usada, muito furada' });
  // 3) pior ataque
  const att = [...st].sort((a, b) => a.gf / Math.max(1, a.played) - b.gf / Math.max(1, b.played)).find((r) => !used.has(r.smClubId));
  if (att) add('PROCURA-SE', att, [
    'PROCURA-SE: atacante que saiba onde fica o gol. O {clube} fez só {gf} em {j} jogos. Currículo com {tecnico}.',
    'RECOMPENSA para quem achar o ataque do {clube}: {gf} gols em {j} jogos. Pistas com {tecnico}.',
  ], { gf: att.gf, j: att.played }, { produto: 'Atacante para o {clube}', detalhe: 'Só {gf} gols em {j} jogos', preco: 'Pago bem (em promessas)', aviso: 'Urgente: o gol fica daquele lado' });
  // 4) jejum de vitórias
  const fasting = st.map((r) => ({ r, n: winless(r) })).filter((x) => x.n >= 3 && !used.has(x.r.smClubId)).sort((a, b) => b.n - a.n)[0];
  if (fasting) add('DESAPARECIDO', fasting.r, [
    'DESAPARECIDA: a vitória do {clube}. Vista pela última vez há {n} jogos. Qualquer informação, falar com {tecnico}.',
    'PROCURA-SE VIVA OU MORTA: a última vitória do {clube}, sumida há {n} rodadas. {tecnico} oferece recompensa.',
  ], { n: fasting.n }, { produto: 'A vitória do {clube}', detalhe: 'Sumida há {n} jogos', preco: 'Recompensa: 3 pontos', aviso: 'Vista pela última vez em campo' });
  // 5) maior queda na tabela
  const drop = st.map((r) => ({ r, d: positionDelta(div, r.smClubId) ?? 0 })).filter((x) => x.d <= -2 && !used.has(x.r.smClubId)).sort((a, b) => a.d - b.d)[0];
  if (drop) add('PERDEU-SE', drop.r, [
    'PERDEU-SE: {n} posições na tabela, caíram da mão do {clube} nesta rodada. Quem achar, devolver para {tecnico}. Agora em {pos}º.',
    'ACHADOS E PERDIDOS: {n} posições do {clube} foram encontradas lá embaixo, em {pos}º. Dono: {tecnico}.',
  ], { n: -drop.d }, { produto: '{n} posições na tabela', detalhe: 'O {clube} caiu para {pos}º', preco: 'Recompensa a combinar', aviso: 'Caíram nesta rodada' });
  // 6) goleada sofrida na rodada
  const beat = games
    .map((m) => ({ m, lid: (m.homeGoals ?? 0) < (m.awayGoals ?? 0) ? m.homeId : (m.awayGoals ?? 0) < (m.homeGoals ?? 0) ? m.awayId : null }))
    .filter((x) => x.lid && margin(x.m) >= 3)
    .sort((a, b) => margin(b.m) - margin(a.m))[0];
  const beatRow = beat?.lid ? rowOf(div, beat.lid) : undefined;
  if (beat && beatRow && !used.has(beatRow.smClubId)) {
    const adv = beat.lid === beat.m.homeId ? beat.m.away : beat.m.home;
    add('PRECISA-SE', beatRow, [
      'PRECISA-SE de goleiro com urgência no {clube}: tomou {placar} do {adv} nesta rodada. Entrevista com {tecnico}, levar luvas.',
      'CONTRATA-SE psicólogo esportivo para o {clube} depois do {placar} para o {adv}. Paciente: {tecnico}.',
    ], { placar: scoreW(beat.m), adv }, { produto: 'Goleiro para o {clube}', detalhe: 'Levou {placar} do {adv}', preco: 'Paga-se em lágrimas', aviso: 'Trazer luvas e autoestima' });
  }
  // 7) rei do empate
  const draws = st.map((r) => ({ r, d: r.drawn ?? 0 })).filter((x) => x.d >= 3 && !used.has(x.r.smClubId)).sort((a, b) => b.d - a.d)[0];
  if (draws) add('VENDE-SE', draws.r, [
    'VENDE-SE: ônibus seminovo, estacionado {d} vezes na frente da área do {clube}. Aceito empate como parte do pagamento. Tratar com {tecnico}.',
    'OFERECE-SE: curso de "como empatar com qualquer um". {d} empates no currículo. Professor: {tecnico}.',
  ], { d: draws.d }, { produto: 'Ônibus seminovo', detalhe: '{d} empates no currículo', preco: 'Aceito empate', aviso: 'Estacionado na frente da área' });
  // 8) o líder (provocação de cima)
  const lead = st[0]!;
  add('OFERECE-SE', lead, [
    'OFERECE-SE: aulas particulares de como liderar a liga. Professor: {tecnico} ({clube}, {pts} pts). Vagas para todos os outros.',
    'ALUGA-SE: camarote no topo da tabela, {pts} pontos, vista para a liga inteira. Proprietário: {tecnico}. Inveja não é aceita como pagamento.',
  ], {}, { produto: 'Aulas de como liderar a liga', detalhe: '{pts} pontos no topo', preco: 'Só para quem está abaixo', aviso: 'Vagas para todos os outros' });

  const body =
    `🏷️ *CLASSIFICADOS DA BOLA* · ${div.name} · Rodada ${round}\n_Anúncios pagos com pontos perdidos_\n\n` +
    ads.map((a) => `📌 ${a.text.replace(/^([A-ZÁÉÍÓÚÂÊÔÃÕÇ]+(?:-[A-ZÁÉÍÓÚÂÊÔÃÕÇ]+)?(?: [A-ZÁÉÍÓÚÂÊÔÃÕÇ]+)*)/, '*$1*')}`).join('\n\n') +
    `\n\n📞 *Anunciantes*: respondam aqui para negociar, desmentir ou chorar 👇`;
  return {
    ok: true,
    title: `Classificados da Bola · ${div.name} · Rodada ${round}`,
    body,
    data: { round, division: div.name, ads, main: Math.max(0, ['Zaga', 'Goleiro', 'A vitória', 'Lanterna'].map((k) => ads.findIndex((a) => a.produto.startsWith(k))).find((i) => i >= 0) ?? 0) },
    missing: league.coaches.length ? [] : [{ key: 'coach', label: 'Treinadores vinculados (para marcar no grupo)' }],
  };
}

/**
 * Plantão do Setorista: boatos 100% inventados (e avisados como tal) para cutucar os técnicos.
 * Cada boato parte de um fato real (próximo jogo, jejum, lanterna, goleada, liderança, defesa)
 * e inventa só a reação absurda. Nada de vida pessoal: é sempre sobre futebol e a liga.
 * Técnicos que pediram para não ser citados ficam de fora.
 */
function setorista(league: LeagueView, scope: GenScope, _tone: Tone): GenResult {
  if ((!scope.division || scope.division === '*') && league.divisions.length > 1) return fail('Escolha a divisão: o Plantão do Setorista sai um por divisão.');
  const ds = playedDivs(league, scope);
  if (!ds.length) return fail('Nenhum resultado capturado para o Plantão.', [{ key: 'results', label: 'Resultados' }]);
  const { div, round, games } = ds[0]!;
  const st = div.standings;
  if (st.length < 4) return fail('Tabela incompleta para o Plantão.', [{ key: 'standings', label: 'Classificação' }]);
  const out = new Set(league.optOutClubs ?? []);
  const used = new Set<string>();
  const fill = (tpl: string, v: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''));
  const items: Array<{ club: string; tag: string; text: string; manchete: string; cred: number }> = [];
  const add = (r: StandingRow | undefined, tag: string, tpls: Array<[string, string]>, v: Record<string, string | number> = {}) => {
    if (!r || used.has(r.smClubId) || out.has(r.smClubId) || items.length >= 4) return;
    used.add(r.smClubId);
    const [text, manchete] = pickOne(tpls);
    const vars = { clube: r.name, tecnico: who(league, r.smClubId, r.name), pos: r.position, pts: r.points, ...v };
    items.push({ club: r.smClubId, tag, text: fill(text, vars), manchete: fill(manchete, vars), cred: Math.floor(Z.rand() * 4) });
  };
  const PROMESSAS = ['treinar o elenco na Sibéria', 'raspar a cabeça ao vivo no grupo', 'vender o goleiro por um pacote de figurinhas', 'pedir demissão num áudio de 4 minutos', 'escalar o roupeiro de centroavante', 'jogar a próxima com 3 zagueiros e nenhum atacante'];

  // 1) o jogo mais quente da próxima rodada: promessa absurda de quem está pior
  const nr = nextRound(div);
  const next = nr === null ? [] : roundMatches(div, nr).filter((m) => !m.played);
  const hot = [...next].sort((x, y) => (rowOf(div, x.homeId)?.position ?? 99) + (rowOf(div, x.awayId)?.position ?? 99) - ((rowOf(div, y.homeId)?.position ?? 99) + (rowOf(div, y.awayId)?.position ?? 99)))[0];
  if (hot) {
    const h = rowOf(div, hot.homeId), a = rowOf(div, hot.awayId);
    const worse = h && a ? (h.position > a.position ? h : a) : h ?? a;
    const adv = worse?.smClubId === hot.homeId ? hot.away : hot.home;
    add(worse, 'PROMESSA', [
      ['Fontes do vestiário garantem: {tecnico} prometeu {promessa} se perder para o {adv} na próxima rodada.', '{CLUBE}: TÉCNICO PROMETE {PROMESSA} SE PERDER'],
      ['Exclusivo: {tecnico} teria dito a pessoas próximas que, se perder para o {adv}, vai {promessa}.', 'BASTIDORES: {CLUBE} PODE {PROMESSA}'],
    ], (() => { const pr = pickOne(PROMESSAS); return { adv, promessa: pr, PROMESSA: pr.toLocaleUpperCase('pt-BR'), CLUBE: worse?.name.toLocaleUpperCase('pt-BR') ?? '' }; })());
  }
  // 2) jejum ou lanterna: diretoria em pânico
  const last = st[st.length - 1]!;
  add(last, 'CRISE', [
    ['Urgente: a diretoria do {clube} ({pos}º, {pts} pts) teria marcado reunião de emergência com {tecnico}. Pauta: "por que a tabela tem tanta gente acima de nós?".', 'REUNIÃO DE EMERGÊNCIA NO {CLUBE}'],
    ['Vazou: {tecnico} estaria estudando trocar o esquema do {clube} por "rezar e torcer". Lanterna com {pts} pontos.', 'LANTERNA {CLUBE} MUDA ESQUEMA PARA "REZAR"'],
  ], { CLUBE: last.name.toLocaleUpperCase('pt-BR') });
  // 3) goleada sofrida na rodada: desculpa inventada
  const beat = games.filter((m) => margin(m) >= 3).sort((a, b) => margin(b) - margin(a))[0];
  if (beat) {
    const lid = (beat.homeGoals ?? 0) < (beat.awayGoals ?? 0) ? beat.homeId : beat.awayId;
    const r = rowOf(div, lid);
    const adv = lid === beat.homeId ? beat.away : beat.home;
    add(r, 'ÁUDIO VAZADO', [
      ['Vazou áudio: {tecnico} teria dito no vestiário que o {placar} para o {adv} foi "estratégia para confundir o adversário".', '{CLUBE} DIZ QUE {PLACAR} FOI ESTRATÉGIA'],
      ['Segundo o setorista, {tecnico} pediu à liga para anular o {placar} do {adv} alegando "gramado muito verde".', '{CLUBE} QUER ANULAR GOLEADA: "GRAMADO MUITO VERDE"'],
    ], { placar: scoreW(beat), adv, PLACAR: scoreW(beat), CLUBE: r?.name.toLocaleUpperCase('pt-BR') ?? '' });
  }
  // 4) líder: soberba inventada
  const lead = st[0]!;
  add(lead, 'SOBERBA', [
    ['Fontes afirmam que {tecnico} já mandou fazer a faixa de campeão do {clube}… e escreveram o nome errado.', '{CLUBE} JÁ ENCOMENDOU A FAIXA (COM ERRO)'],
    ['Exclusivo: {tecnico} teria pedido à liga um troféu maior "porque o atual não combina com o {clube}". Líder com {pts} pontos.', 'LÍDER {CLUBE} PEDE TROFÉU MAIOR'],
  ], { CLUBE: lead.name.toLocaleUpperCase('pt-BR') });
  // 5) pior defesa
  const def = [...st].sort((a, b) => b.ga - a.ga).find((r) => !used.has(r.smClubId));
  add(def, 'TESTE SECRETO', [
    ['Bastidores: {tecnico} estaria testando um goleiro de pebolim no {clube}. Motivo: {ga} gols sofridos em {j} jogos.', '{CLUBE} TESTA GOLEIRO DE PEBOLIM'],
  ], { ga: def?.ga ?? 0, j: def?.played ?? 0, CLUBE: def?.name.toLocaleUpperCase('pt-BR') ?? '' });

  if (!items.length) return fail('Nenhum técnico disponível para o Plantão (todos pediram para não ser citados?).');
  const credLabel = (c: number) => `${'🟥'.repeat(c + 1)}${'⬜'.repeat(9 - c)} ${c + 1}/10`;
  const body =
    `🚨 *PLANTÃO DO SETORISTA* · ${div.name}\n_Boatos 100% inventados, baseados em fatos reais da rodada ${round}. Qualquer semelhança com a realidade é zoeira._\n\n` +
    items.map((i) => `📢 *${i.tag}*\n${i.text}\n🧪 Credibilidade: ${credLabel(i.cred)}`).join('\n\n') +
    `\n\n🎙️ *Direito de resposta*: desmente, confirma ou piora? Responde aqui 👇`;
  return {
    ok: true,
    title: `Plantão do Setorista · ${div.name} · Rodada ${round}`,
    body,
    data: { round, division: div.name, items, fake: true },
    missing: league.coaches.length ? [] : [{ key: 'coach', label: 'Treinadores vinculados (para marcar no grupo)' }],
  };
}

function manchetes(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  const ds = playedDivs(league, scope);
  if (!ds.length) return fail('Nenhum resultado capturado para as manchetes.', [{ key: 'results', label: 'Resultados' }]);
  const all = ds.flatMap((x) => x.games.map((m) => ({ ...x, m }))).sort((a, b) => margin(b.m) - margin(a.m));
  const round = Math.max(...ds.map((x) => x.round));
  const lines = all.slice(0, 6).map((x) => {
    const l = loserOf(x.m);
    const w = l && (l.id === x.m.homeId ? { id: x.m.awayId, name: x.m.away } : { id: x.m.homeId, name: x.m.home });
    const sub = l && w
      ? Z.line('manchete_sub', { perdedor: who(league, l.id, l.name, x.m.date), vencedor: who(league, w.id, w.name, x.m.date), clube_p: l.name })
      : Z.line('manchete_empate', { a: who(league, x.m.homeId, x.m.home, x.m.date), b: who(league, x.m.awayId, x.m.away, x.m.date) });
    return `🔴 *${headline(Z, x.div, x.m)}*\n${sub}`;
  });
  return {
    ok: true,
    title: `Manchetes da rodada ${round}`,
    body: `As manchetes da rodada ${round}:\n\n${lines.join('\n\n')}${CLOSERS[tone] ?? ''}`,
    data: { round, headlines: all.slice(0, 6).map((x) => x.m.smId) },
    missing: [],
  };
}

function memes(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  const ds = playedDivs(league, scope);
  if (!ds.length) return fail('Nenhum resultado capturado para os memes.', [{ key: 'results', label: 'Resultados' }]);
  const losers = ds.flatMap((x) => x.games.filter((m) => loserOf(m)).map((m) => ({ ...x, m }))).sort((a, b) => margin(b.m) - margin(a.m));
  const out: Array<{ format: string; text: string; club: string }> = [];
  for (const x of losers.slice(0, 3)) {
    const l = loserOf(x.m)!;
    const vars = { perdedor: who(league, l.id, l.name, x.m.date), placar: scoreW(x.m), clube_p: l.name };
    const fmt = (['meme_ninguem', 'meme_plantao', 'meme_regra'] as const)[Math.floor(Z.rand() * 3)]!;
    out.push({ format: fmt, text: Z.line(fmt, vars), club: l.id });
  }
  for (const { div } of ds) {
    const s = div.standings;
    const bottom = s.slice(Math.ceil(s.length / 2));
    const b = bottom[Math.floor(Z.rand() * bottom.length)];
    if (b) out.push({ format: 'meme_expectativa', text: Z.line('meme_expectativa', { clube: b.name, pos: b.position, pts: b.points, tecnico: who(league, b.smClubId, b.name) }), club: b.smClubId });
    const leaky = [...s].sort((a, c) => c.ga - a.ga)[0];
    if (leaky && out.length < 5) out.push({ format: 'meme_sobre', text: Z.line('meme_sobre', { ga: leaky.ga, j: leaky.played, tecnico: who(league, leaky.smClubId, leaky.name) }), club: leaky.smClubId });
  }
  const list = out.slice(0, 5);
  return {
    ok: true,
    title: `Memes da rodada ${Math.max(...ds.map((x) => x.round))}`,
    body: `${list.map((m) => m.text).join('\n\n— — —\n\n')}${CLOSERS[tone] ?? ''}`,
    data: { memes: list },
    missing: [],
  };
}

/** Nome do jogador como no jogo ("Harry KANE") → "Harry Kane". */
const prettyName = (n: string) =>
  n
    .trim()
    .split(/\s+/)
    .map((w) => (w === w.toUpperCase() && w.length > 1 ? w.charAt(0) + w.slice(1).toLocaleLowerCase('pt-BR') : w))
    .join(' ');

interface PlayerPick {
  name: string;
  clubId: string;
  club: string;
  badge: string;
  line: string;
}

function craquesBagres(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  const ds = playedDivs(league, scope);
  if (!ds.length) return fail('Nenhum resultado capturado nesta rodada.', [{ key: 'results', label: 'Resultados' }]);
  const craques: PlayerPick[] = [];
  const bagres: PlayerPick[] = [];
  const missing: MissingField[] = [];
  for (const { div, games } of ds) {
    // ---- craques: quem marcou na rodada (dados reais dos gols)
    const tally = new Map<string, { player: string; clubId: string; goals: number; m: Match }>();
    for (const m of games)
      for (const g of m.goals) {
        if (!g.player) continue;
        const k = `${g.player}|${g.smClubId}`;
        const t = tally.get(k) ?? { player: g.player, clubId: g.smClubId, goals: 0, m };
        t.goals++;
        tally.set(k, t);
      }
    const noScorers = games.some((m) => (m.homeGoals ?? 0) + (m.awayGoals ?? 0) > 0) && !tally.size;
    if (noScorers) missing.push({ key: 'scorers', label: `Autores dos gols (${div.name})` });
    const scorers = [...tally.values()].sort((a, b) => b.goals - a.goals);
    for (const s of scorers.slice(0, 3)) {
      const m = s.m;
      const home = m.homeId === s.clubId;
      const club = home ? m.home : m.away;
      const opp = home ? m.away : m.home;
      const oppId = home ? m.awayId : m.homeId;
      const my = home ? m.homeGoals ?? 0 : m.awayGoals ?? 0;
      const their = home ? m.awayGoals ?? 0 : m.homeGoals ?? 0;
      const vars = { jogador: prettyName(s.player), n: s.goals, tecnico: who(league, s.clubId, club, m.date), adversario: opp, perdedor: who(league, oppId, opp, m.date), clube: club, pts: my > their ? 'os 3 pontos' : 'o empate' };
      const decisivo = s.goals >= 1 && ((my - their === 1 && my > their) || (my === their && my > 0)) && s.goals >= my - their;
      const line = s.goals >= 3 ? Z.line('craque_hat', vars) : s.goals === 2 ? Z.line('craque_doblete', vars) : decisivo ? Z.line('craque_decisivo', vars) : Z.line('craque_gol', vars);
      craques.push({ name: prettyName(s.player), clubId: s.clubId, club, badge: s.goals >= 3 ? `${s.goals} GOLS · HAT-TRICK` : s.goals === 2 ? '2 GOLS' : decisivo ? '1 GOL · DECISIVO' : '1 GOL', line });
    }
    // ---- bagres: artilheiro da temporada que passou em branco
    const scoredNow = new Set(scorers.map((s) => s.player));
    const playedIds = new Set(games.flatMap((m) => [m.homeId, m.awayId]));
    // sem os autores dos gols não dá pra afirmar que alguém passou em branco
    const sumidos = noScorers ? [] : topScorers(div.players, 30).filter((p) => p.smClubId && playedIds.has(p.smClubId) && p.goals >= 2 && !scoredNow.has(p.name));
    for (const p of sumidos.slice(0, 2)) bagres.push({ name: prettyName(p.name), clubId: p.smClubId!, club: p.clubName, badge: `${p.goals} GOLS NO ANO · 0 NA RODADA`, line: Z.line('bagre_sumido', { jogador: prettyName(p.name), g: p.goals, tecnico: who(league, p.smClubId!, p.clubName), clube: p.clubName }) });
    // ---- bagres: a zaga mais vazada e o ataque que não marcou
    const conceded = games.flatMap((m) => [
      { id: m.homeId, club: m.home, ga: m.awayGoals ?? 0, gf: m.homeGoals ?? 0 },
      { id: m.awayId, club: m.away, ga: m.homeGoals ?? 0, gf: m.awayGoals ?? 0 },
    ]);
    const zaga = [...conceded].sort((a, b) => b.ga - a.ga)[0];
    if (zaga && zaga.ga >= 3) bagres.push({ name: `Zaga do ${zaga.club}`, clubId: zaga.id, club: zaga.club, badge: `${zaga.ga} GOLS SOFRIDOS`, line: Z.line('bagre_zaga', { clube: zaga.club, n: zaga.ga, tecnico: who(league, zaga.id, zaga.club) }) });
    const branco = conceded.filter((x) => x.gf === 0 && x.id !== zaga?.id);
    const b = branco[Math.floor(Z.rand() * branco.length)];
    if (b) bagres.push({ name: `Ataque do ${b.club}`, clubId: b.id, club: b.club, badge: '0 GOLS NA RODADA', line: Z.line('bagre_branco', { clube: b.club, tecnico: who(league, b.id, b.club) }) });
  }
  if (!craques.length && !bagres.length) return fail('Faltam os autores dos gols da rodada para montar os destaques.', missing.length ? missing : [{ key: 'scorers', label: 'Autores dos gols' }]);
  const round = Math.max(...ds.map((x) => x.round));
  const C = craques.slice(0, 4);
  const B = bagres.slice(0, 4);
  return {
    ok: true,
    title: `Craques e Bagres da rodada ${round}`,
    body: (
      (C.length ? `⭐ *CRAQUES DA RODADA*\n${C.map((c) => `• *${c.name}* (${c.club}) · ${c.badge.toLocaleLowerCase('pt-BR')}\n  ${c.line}`).join('\n')}` : '') +
      (B.length ? `\n\n🐟 *BAGRES DA RODADA*\n${B.map((c) => `• *${c.name}* (${c.club}) · ${c.badge.toLocaleLowerCase('pt-BR')}\n  ${c.line}`).join('\n')}` : '') +
      (CLOSERS[tone] ?? '')
    ).trim(),
    data: { round, craques: C, bagres: B },
    missing,
  };
}

/** Pós-jogo de um confronto: placar, autores dos gols, provocação e uma pergunta para cada técnico. */
function posJogo(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  if (!scope.matchId) return fail('Escolha o confronto.', [{ key: 'match', label: 'Confronto' }]);
  const div = league.divisions.find((d) => d.matches.some((x) => x.smId === scope.matchId));
  const m = div?.matches.find((x) => x.smId === scope.matchId);
  if (!div || !m) return fail('Confronto não encontrado nos dados sincronizados.', [{ key: 'match', label: 'Confronto' }]);
  if (!m.played) return fail('Este jogo ainda não terminou.', [{ key: 'results', label: 'Resultado' }]);
  const g = (id: string) =>
    m.goals
      .filter((x) => x.smClubId === id && x.player)
      .map((x) => `${x.player.split(/\s+/).at(-1)!.charAt(0)}${x.player.split(/\s+/).at(-1)!.slice(1).toLocaleLowerCase('pt-BR')}${x.minute !== null ? ` ${x.minute}'` : ''}`)
      .join(', ');
  const gh = g(m.homeId);
  const ga = g(m.awayId);
  return {
    ok: true,
    title: `Pós-jogo: ${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}`,
    body:
      `${OPENERS[tone]}Fim de jogo pela rodada ${m.round} da ${div.name}: *${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}*.` +
      (gh || ga ? `\n⚽ ${[gh && `${m.home}: ${gh}`, ga && `${m.away}: ${ga}`].filter(Boolean).join(' · ')}` : '') +
      `\n\n💬 ${resultJab(Z, league, div, m)}` +
      `\n\n${duelLines(league, div, m, scope.duelQuotes)}` +
      `\n\n${(() => { const c = matchContext(league, div, m, scope.duelQuotes ?? []); return duelCta(c.home.tag, c.away.tag, 'pos'); })()}`,
    data: { match: m.smId, round: m.round, division: div.name },
    missing: league.coaches.some((c) => c.smClubId === m.homeId) && league.coaches.some((c) => c.smClubId === m.awayId) ? [] : [{ key: 'coach', label: 'Técnico vinculado aos dois clubes' }],
  };
}

/* ------------------------- Mercado ------------------------- */

const tName = (league: LeagueView, id: string | null, name: string) => (id ? who(league, id, name) : name);

function mercado(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  const all = (league.transfers ?? []).filter((t) => t.toId);
  if (!all.length) return fail('Nenhuma transferência de clube da liga capturada. Abra o mercado no jogo com a extensão.', [{ key: 'transfers', label: 'Transferências' }]);
  const club = scope.club && scope.club !== '*' ? scope.club : null;
  if (club) {
    const row = clubRow(league, club);
    const name = row?.name ?? all.find((t) => t.toId === club)?.toName ?? '';
    const ins = all.filter((t) => t.toId === club);
    const outs = (league.transfers ?? []).filter((t) => t.fromId === club);
    if (!ins.length && !outs.length) return fail(`O ${name} não tem transferências capturadas.`, [{ key: 'transfers', label: 'Transferências do clube' }]);
    const line = (t: Transfer) => `• *${t.player}*${t.age ? `, ${t.age} anos` : ''}${t.rating ? `, rating ${t.rating}` : ''} · ${t.status === 'aceita' ? 'acerto' : 'chega'} ${t.fromId ? 'do' : 'de'} ${t.fromName}${t.offers.length ? ` em troca de ${t.offers.join(' + ')}` : t.amount ? ` por ${money(t.amount)}` : ''}`;
    const sline = (t: Transfer) => `• ${t.player} vai para o ${t.toName}${t.amount ? ` por ${money(t.amount)}` : ''}`;
    const tec = who(league, club, name);
    return {
      ok: true,
      title: ins.length ? `Novos reforços do ${name}` : `Mercado do ${name}`,
      body:
        `${ins.length ? `📥 *CHEGAM AO ${name.toLocaleUpperCase('pt-BR')}*\n${ins.slice(0, 8).map(line).join('\n')}` : ''}` +
        (outs.length ? `\n\n📤 *SAEM*\n${outs.slice(0, 6).map(sline).join('\n')}` : '') +
        `\n\n💬 ${Z.line('mercado_reforco', { t: tec, clube: name })}` +
        (CLOSERS[tone] ?? ''),
      data: { club, transfers: ins.slice(0, 9).map((t) => t.id), outs: outs.slice(0, 6).map((t) => t.id) },
      missing: ins.some((t) => !t.amount && !t.offers.length) ? [{ key: 'fee', label: 'Valor de alguns negócios' }] : [],
    };
  }
  const top = [...all].sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)).slice(0, 6);
  const big = top[0]!;
  return {
    ok: true,
    title: 'Mercado da Bola: os maiores negócios',
    body:
      `💰 *MERCADO DA BOLA*\n` +
      top.map((t) => `• *${t.toName}* ${t.status === 'aceita' ? 'acerta com' : 'contrata'} ${t.player}${t.rating ? ` (${t.rating})` : ''}, ${t.fromId ? 'do' : 'de'} ${t.fromName}${t.amount ? ` · ${money(t.amount)}` : ''}${t.offers.length ? ` ${t.amount ? '+' : '· troca por'} ${t.offers.join(' + ')}` : ''}`).join('\n') +
      `\n\n💬 ${Z.line('mercado_geral', { t: tName(league, big.toId, big.toName), valor: money(big.amount), jogador: big.player })}` +
      (CLOSERS[tone] ?? ''),
    data: { transfers: top.map((t) => t.id) },
    missing: [],
  };
}

function facada(league: LeagueView, _scope: GenScope, tone: Tone): GenResult {
  const deals = (league.transfers ?? []).filter((t) => t.toId && premium(t) !== null);
  if (!deals.length) return fail('Sem negócios com valor pago e valor de mercado para comparar.', [{ key: 'values', label: 'Valor pago e valor de mercado' }]);
  const ranked = [...deals].sort((a, b) => premium(b)! - premium(a)!);
  const worst = ranked[0]!;
  const best = ranked[ranked.length - 1]!;
  const parts: string[] = [];
  if (premium(worst)! > 15)
    parts.push(`🔪 *FACADA DA SEMANA*\n${Z.line('facada', { t: who(league, worst.toId!, worst.toName, worst.date), valor: money(worst.amount), mercado: money(worst.value), jogador: worst.player, pct: premium(worst)!.toLocaleString('pt-BR'), origem: worst.fromName })}`);
  if (best !== worst && premium(best)! < -15)
    parts.push(`🧧 *NEGÓCIO DA CHINA*\n${Z.line('pechincha', { t: who(league, best.toId!, best.toName, best.date), jogador: best.player, pct: Math.abs(premium(best)!), origem: best.fromName })}`);
  parts.push(
    `📊 *O RANKING*\n` +
      ranked
        .slice(0, 6)
        .map((t) => `• ${t.player} → ${t.toName}: pagou ${money(t.amount)}, vale ${money(t.value)} (${premium(t)! > 0 ? '+' : ''}${premium(t)!.toLocaleString('pt-BR')}%)`)
        .join('\n'),
  );
  return {
    ok: true,
    title: premium(worst)! > 15 ? `Tomou uma facada? ${worst.toName} pagou ${premium(worst)!.toLocaleString('pt-BR')}% acima por ${worst.player}` : 'Tomou uma facada? O mercado saiu no preço',
    body: `${parts.join('\n\n')}\n\nFacada, jogada de mestre ou preço justo? Responde no grupo.`,
    data: { ranked: ranked.slice(0, 6).map((t) => t.id) },
    missing: [{ key: 'contract', label: 'Salário e contrato (o valor de mercado é o do jogo)' }],
  };
}

function coletiva(league: LeagueView, scope: GenScope, tone: Tone): GenResult {
  const club = scope.club && scope.club !== '*' ? scope.club : null;
  if (!club) return fail('Escolha o clube do técnico.', [{ key: 'club', label: 'Clube' }]);
  const div = league.divisions.find((d) => d.standings.some((r) => r.smClubId === club));
  const r = div?.standings.find((x) => x.smClubId === club);
  if (!div || !r) return fail('Clube não encontrado na tabela sincronizada.', [{ key: 'club', label: 'Clube' }]);
  const n = div.standings.length;
  const vars: Record<string, string | number> = { clube: r.name, pos: r.position, pts: r.points, gap: (div.standings[0]?.points ?? r.points) - r.points, fp: formPoints(r.form), ga: r.ga, gf: r.gf, j: r.played };
  const qs: string[] = [];
  // 1) tabela
  qs.push(Z.line(r.position === 1 ? 'coletiva_lider' : r.position <= 3 ? 'coletiva_topo' : r.position > n - 3 ? 'coletiva_baixo' : 'coletiva_meio', vars));
  // 2) forma ou números
  const fp = formPoints(r.form);
  const avgGa = div.standings.reduce((t, x) => t + x.ga, 0) / n;
  const avgGf = div.standings.reduce((t, x) => t + x.gf, 0) / n;
  if (fp <= 4) qs.push(Z.line('coletiva_forma_ruim', vars));
  else if (fp >= 10) qs.push(Z.line('coletiva_forma_boa', vars));
  else if (r.ga > avgGa * 1.2) qs.push(Z.line('coletiva_defesa', vars));
  else if (r.gf < avgGf * 0.8) qs.push(Z.line('coletiva_ataque', vars));
  else qs.push(Z.line(r.ga >= r.gf ? 'coletiva_defesa' : 'coletiva_ataque', vars));
  // 3) mercado ou último jogo
  const ins = (league.transfers ?? []).filter((t) => t.toId === club);
  const last = [...div.matches].filter((m) => m.played && (m.homeId === club || m.awayId === club)).sort((a, b) => b.round - a.round)[0];
  if (ins.length) qs.push(Z.line('coletiva_reforco', { ...vars, jogador: ins[0]!.player, n: ins.length }));
  else if (last) {
    const home = last.homeId === club;
    qs.push(Z.line('coletiva_ultimo', { ...vars, placar: `${home ? last.homeGoals : last.awayGoals}×${home ? last.awayGoals : last.homeGoals}`, adversario: home ? last.away : last.home }));
  }
  const tec = who(league, club, r.name);
  return {
    ok: true,
    title: `Coletiva de imprensa: ${r.name}`,
    body: `🎙️ *COLETIVA DE IMPRENSA* · ${r.name} (${r.position}º, ${r.points} pts)\n${capitalize(`${tec}, a sala de imprensa é sua. Responda aqui no grupo:`)}\n\n${qs.map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
    data: { club, questions: qs },
    missing: league.coaches.some((c) => c.smClubId === club) ? [] : [{ key: 'coach', label: 'Técnico vinculado ao clube' }],
  };
}

const UNAVAILABLE: Record<string, { reason: string; missing: MissingField[] }> = {
  selecao_da_rodada: { reason: 'A extensão captura a média de nota na temporada, não a nota de cada jogo. Sem isso não há seleção da rodada.', missing: [{ key: 'match_ratings', label: 'Nota individual por partida' }] },
  central_das_copas: { reason: 'Competições de copa ainda não são capturadas.', missing: [{ key: 'cups', label: 'Copas e chaveamento' }] },
  professor_pardal: { reason: 'O jogo não entrega formações, escalações nem substituições. Sem isso, zoar decisão tática seria inventar.', missing: [{ key: 'tactics', label: 'Formações e escalações por partida' }] },
};

/** Gera um conteúdo a partir de dados reais. Nunca inventa estatística: sem dado, retorna ok:false. */
export function generate(league: LeagueView, programKey: string, scope: GenScope, tone?: Tone): GenResult {
  Z = makePicker(scope.seed ?? (Date.now() ^ Math.floor(Math.random() * 1e9)), scope.avoid ?? []);
  const r = generateInner(league, programKey, scope, tone);
  return r.ok ? { ...r, data: { ...r.data, phrases: [...Z.used] } } : r;
}

function generateInner(league: LeagueView, programKey: string, scope: GenScope, tone?: Tone): GenResult {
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
    case 'jornal_da_rodada':
      return jornal(league, scope, t);
    case 'classificados_da_bola':
      return classificados(league, scope, t);
    case 'setorista_fake':
      return setorista(league, scope, t);
    case 'manchetes':
      return manchetes(league, scope, t);
    case 'memes':
      return memes(league, scope, t);
    case 'craques_bagres':
      return craquesBagres(league, scope, t);
    case 'pos_jogo':
      return posJogo(league, scope, t);
    case 'mercado_da_bola':
      return mercado(league, scope, t);
    case 'tomou_uma_facada':
      return facada(league, scope, t);
    case 'coletiva':
      return coletiva(league, scope, t);
    case 'giro_europeu':
      return futebolReal(league, scope, t);
    case 'deu_zebra':
      return deuZebra(Z, league, scope.division, scope.duelQuotes ?? []);
    case 'virou_passeio':
      return virouPasseio(Z, league, scope.division);
    case 'crise_fc':
      return criseFC(Z, league, scope.division);
    case 'var_da_resenha':
      return varDaResenha(Z, league, scope.duelQuotes ?? []);
    case 'plantao_da_zoeira':
      return plantao(Z, league, scope.division, scope.duelQuotes ?? []);
    case 'estacionou_o_onibus':
      return estacionouOnibus(Z, league, scope.division);
    case 'desaparecidos_fc':
      return desaparecidos(Z, league, scope.division);
    case 'opiniao_impopular':
      return opiniaoImpopular(Z, league, scope.division);
  }
  const div = needDivision(league, scope);
  if (isFail(div)) return div;
  switch (programKey) {
    case 'previa':
      return previa(league, div, t);
    case 'power_ranking':
      return powerRankingGen(league, div, t);
    case 'sem_filtro':
      return semFiltro(league, div, t);
    case 'cadeira_quente':
      return cadeiraQuente(league, div, t);
    case 'bolao_insider':
      return bolao(league, div, t);
    case 'raio_x':
      return raioX(div, t);
    case 'resultados':
      return resultados(league, div, t);
    case 'craque':
      return craque(div, t);
  }
  return fail(`Programa ${prog.name} sem gerador.`);
}
