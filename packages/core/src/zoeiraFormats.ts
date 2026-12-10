/*
 * Central da Zoeira: formatos de um motor só. Todos leem o mesmo contexto das partidas (Radar da
 * Rodada / motor do confronto), então a zebra do "Deu Zebra" é a mesma do Radar e do Cara a Cara.
 * Só dados capturados; o Plantão da Zoeira é ficção declarada (humor), inspirada em fatos reais.
 */
import type { DuelQuote } from './confronto.js';
import { itemFor, type RadarItem } from './radar.js';
import { formPoints, lastPlayedRound, nextRound, roundMatches } from './stats.js';
import type { DivisionView, LeagueView, Match, StandingRow } from './types.js';
import { losingStreak, who, type Picker } from './zoeira.js';

export interface ZoeiraOut {
  ok: true;
  title: string;
  body: string;
  data: Record<string, unknown>;
  missing: Array<{ key: string; label: string }>;
  poll?: { question: string; options: string[] };
}
export type ZoeiraFail = { ok: false; reason: string; missing: Array<{ key: string; label: string }> };
type Out = ZoeiraOut | ZoeiraFail;

const fail = (reason: string, key = 'results', label = 'Resultados da rodada'): ZoeiraFail => ({ ok: false, reason, missing: [{ key, label }] });

/** Divisões do escopo com a última rodada disputada, já lidas pelo motor do Radar. */
function radarOf(league: LeagueView, division: string | undefined, quotes: DuelQuote[]) {
  const all = !division || division === '*';
  return (all ? league.divisions : league.divisions.filter((d) => d.name === division))
    .map((d) => {
      const r = lastPlayedRound(d);
      const games = r === null ? [] : roundMatches(d, r).filter((m) => m.played);
      return { d, round: r, items: games.map((m) => ({ m, it: itemFor(league, d.name, m, quotes) })) };
    })
    .filter((x) => x.items.length);
}
const has = (it: RadarItem, k: string) => it.reasons.some((r) => r.key === k);
const winnerLoser = (m: Match) => {
  const hg = m.homeGoals ?? 0;
  const ag = m.awayGoals ?? 0;
  if (hg === ag) return null;
  return hg > ag ? { w: { id: m.homeId, name: m.home }, l: { id: m.awayId, name: m.away }, p: `${hg}x${ag}` } : { w: { id: m.awayId, name: m.away }, l: { id: m.homeId, name: m.home }, p: `${ag}x${hg}` };
};
const rodada = (xs: Array<{ d: DivisionView; round: number | null }>) => (xs.length === 1 ? `rodada ${xs[0]!.round} da ${xs[0]!.d.name}` : `rodada ${Math.max(...xs.map((x) => x.round ?? 0))}`);

/** 🦓 Deu Zebra: todos os resultados contra o favoritismo (ou derrota para o lanterna). */
export function deuZebra(Z: Picker, league: LeagueView, division: string | undefined, quotes: DuelQuote[]): Out {
  const ds = radarOf(league, division, quotes);
  if (!ds.length) return fail('Nenhum resultado capturado para a rodada.');
  const z = ds.flatMap((x) => x.items.filter(({ it }) => has(it, 'zebra') || has(it, 'lanterna')).map((y) => ({ ...y, d: x.d })));
  if (!z.length) return fail('Nenhuma zebra na rodada: todos os favoritos venceram ou empataram.', 'upsets', 'Resultado contra o favoritismo');
  const lines = z
    .sort((a, b) => b.it.potential - a.it.potential)
    .map(({ m, it }) => {
      const r = winnerLoser(m)!;
      const lTag = who(league, r.l.id, r.l.name, m.date);
      const zebra = has(it, 'lanterna') ? 'lanterna' : 'azarão';
      return `🦓 *${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}*\n${Z.lineAny('zz_linha', [
        '{l} era favorito e saiu de campo sem os 3 pontos. {lt}, o que houve?',
        'O {w} ({zebra}) aprontou contra o {l}. {lt}, alguém avisou o seu time que era pra ganhar?',
        'Ninguém apostava no {w}. O {l} apostou menos ainda. {lt}, explica pro grupo.',
      ], { l: r.l.name, w: r.w.name, lt: lTag, zebra })}`;
    });
  return {
    ok: true,
    title: `Deu Zebra na ${rodada(ds)}`,
    body: `🦓 *DEU ZEBRA*\n${Z.lineAny('zz_abre', ['A rodada teve favorito tropeçando:', 'Quem apostou no óbvio perdeu:', 'Favoritismo não entra em campo:'], {})}\n\n${lines.join('\n\n')}\n\nQuem é a próxima zebra? Palpites aqui 👇`,
    data: { round: ds[0]!.round, matches: z.map((x) => x.m.smId), engine: 'radar' },
    missing: [],
  };
}

/** 🚌 Virou Passeio: as goleadas da rodada (3+ gols de diferença). */
export function virouPasseio(Z: Picker, league: LeagueView, division: string | undefined): Out {
  const ds = radarOf(league, division, []);
  if (!ds.length) return fail('Nenhum resultado capturado para a rodada.');
  const g = ds.flatMap((x) => x.items.filter(({ it }) => has(it, 'goleada')));
  if (!g.length) return fail('Nenhuma goleada na rodada (3 ou mais gols de diferença).', 'goleadas', 'Goleada na rodada');
  const lines = g.map(({ m }) => {
    const r = winnerLoser(m)!;
    const scorers = new Map<string, number>();
    for (const x of m.goals.filter((x) => x.smClubId === r.w.id && x.player)) scorers.set(x.player, (scorers.get(x.player) ?? 0) + 1);
    const top = [...scorers.entries()].sort((a, b) => b[1] - a[1])[0];
    return `🚌 *${r.w.name} ${r.p} ${r.l.name}*\n${Z.lineAny('vp_linha', [
      'O {w} passeou. {lt}, o ônibus do {l} já voltou pra casa?',
      '{p} sem dó. {wt}, foi treino aberto? {lt}, qual vai ser a desculpa?',
      'O {l} entrou em campo só pra cumprir tabela. {lt}, a torcida quer explicação.',
    ], { w: r.w.name, l: r.l.name, p: r.p, lt: who(league, r.l.id, r.l.name, m.date), wt: who(league, r.w.id, r.w.name, m.date) })}${top && top[1] >= 2 ? `\n⚽ ${top[0]} fez ${top[1]}` : ''}`;
  });
  return { ok: true, title: `Virou Passeio na ${rodada(ds)}`, body: `🚌 *VIROU PASSEIO*\n\n${lines.join('\n\n')}`, data: { round: ds[0]!.round, matches: g.map((x) => x.m.smId), engine: 'radar' }, missing: [] };
}

/** 🚨 Crise FC: quem acumula derrotas seguidas e o próximo jogo de cada um. */
export function criseFC(Z: Picker, league: LeagueView, division: string | undefined): Out {
  const all = !division || division === '*';
  const divs = all ? league.divisions : league.divisions.filter((d) => d.name === division);
  const rows = divs.flatMap((d) => d.standings.filter((r) => losingStreak(r) >= 2).map((r) => ({ d, r })));
  if (!rows.length) return fail('Nenhum clube com duas ou mais derrotas seguidas.', 'streaks', 'Sequência de derrotas');
  const nextOf = (d: DivisionView, id: string) => {
    const nr = nextRound(d);
    return nr === null ? null : roundMatches(d, nr).find((m) => m.homeId === id || m.awayId === id) ?? null;
  };
  const lines = rows
    .sort((a, b) => losingStreak(b.r) - losingStreak(a.r))
    .slice(0, 5)
    .map(({ d, r }) => {
      const n = losingStreak(r);
      const nx = nextOf(d, r.smClubId);
      const opp = nx ? (nx.homeId === r.smClubId ? nx.away : nx.home) : null;
      return `🚨 *${r.name}* · ${n} derrotas seguidas · ${r.position}º\n${Z.lineAny('cfc_linha', [
        '{t}, a diretoria já marcou reunião?',
        '{t}, o CT tá em silêncio ou já tem gente arrumando as malas?',
        '{t}, é fase ou é o trabalho?',
      ], { t: who(league, r.smClubId, r.name) })}${opp ? ` Próximo jogo: ${opp}. Decisão.` : ''}`;
    });
  return { ok: true, title: 'Crise FC: quem não para de perder', body: `🚨 *CRISE FC*\n${Z.lineAny('cfc_abre', ['Os clubes em crise na liga:', 'Boletim do CT: quem precisa reagir', 'Alerta de crise na liga:'], {})}\n\n${lines.join('\n\n')}`, data: { clubs: rows.map((x) => x.r.smClubId), engine: 'radar' }, missing: [] };
}

/** 📺 VAR da Resenha: falas reais dos técnicos confrontadas com o que aconteceu depois. */
export function varDaResenha(Z: Picker, league: LeagueView, quotes: DuelQuote[]): Out {
  if (!quotes.length) return fail('Nenhuma fala de técnico registrada no grupo. O VAR só usa falas reais (respostas às mensagens do Donos da Bola).', 'quotes', 'Falas registradas dos técnicos');
  const cases: Array<{ q: DuelQuote; m: Match; club: string; placar: string }> = [];
  for (const q of [...quotes].sort((a, b) => b.at.localeCompare(a.at))) {
    if (cases.some((c) => c.q.smClubId === q.smClubId)) continue;
    const d = league.divisions.find((x) => x.standings.some((r) => r.smClubId === q.smClubId));
    if (!d) continue;
    const m = d.matches.filter((x) => x.played && x.date && x.date.slice(0, 10) >= q.at.slice(0, 10) && (x.homeId === q.smClubId || x.awayId === q.smClubId)).sort((a, b) => a.date!.localeCompare(b.date!))[0];
    if (!m) continue;
    const mine = m.homeId === q.smClubId ? m.homeGoals ?? 0 : m.awayGoals ?? 0;
    const theirs = m.homeId === q.smClubId ? m.awayGoals ?? 0 : m.homeGoals ?? 0;
    if (mine >= theirs) continue;
    cases.push({ q, m, club: m.homeId === q.smClubId ? m.home : m.away, placar: `${theirs}x${mine}` });
  }
  if (!cases.length) return fail('Nenhuma fala registrada envelheceu mal: quem falou não perdeu o jogo seguinte.', 'quotes', 'Fala seguida de derrota');
  const short = (t: string) => {
    const s = t.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim();
    return s.length > 120 ? `${s.slice(0, 119)}…` : s;
  };
  const lines = cases.slice(0, 3).map((c) => `📺 *Revisão do VAR:* ${who(league, c.q.smClubId, c.club)} escreveu no grupo:\n_'${short(c.q.text)}'_\nResultado depois: ${c.m.home} ${c.m.homeGoals}x${c.m.awayGoals} ${c.m.away}.\n${Z.lineAny('var_decisao', ['Decisão do VAR: falou e não bancou.', 'Decisão do VAR: a fala foi anulada pelo placar.', 'Decisão do VAR: print mantido, moral revisada.'], {})}`);
  return { ok: true, title: 'VAR da Resenha: falas que envelheceram mal', body: `📺 *VAR DA RESENHA*\nO Insider revisou o lance. Só falas reais do grupo.\n\n${lines.join('\n\n')}\n\nDireito de resposta liberado 👇`, data: { quotes: cases.map((c) => c.q.id), matches: cases.map((c) => c.m.smId), engine: 'radar' }, missing: [] };
}

/** 🚌 Estacionou o Ônibus: o ataque que menos produz e os jogos sem gol. */
export function estacionouOnibus(Z: Picker, league: LeagueView, division: string | undefined): Out {
  const all = !division || division === '*';
  const divs = (all ? league.divisions : league.divisions.filter((d) => d.name === division)).filter((d) => d.standings.some((r) => r.played));
  if (!divs.length) return fail('Classificação ainda não capturada.', 'standings', 'Classificação');
  const parts = divs.map((d) => {
    const rows = d.standings.filter((r) => r.played);
    const worst = [...rows].sort((a, b) => a.gf / a.played - b.gf / b.played)[0]!;
    const r = lastPlayedRound(d);
    const blanks = r === null ? [] : roundMatches(d, r).filter((m) => m.played && (m.homeGoals === 0 || m.awayGoals === 0));
    const zero = blanks.filter((m) => m.homeGoals === 0 && m.awayGoals === 0);
    const avg = (worst.gf / worst.played).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
    return `🚌 *${d.name}*\nO *${worst.name}* tem o ataque mais tímido: ${worst.gf} gols em ${worst.played} jogos (${avg} por jogo). ${Z.lineAny('eo_linha', ['{t}, o centroavante foi contratado ou está de enfeite?', '{t}, o ônibus já tem vaga cativa na frente do gol?', '{t}, a ordem é não perder ou não chutar?'], { t: who(league, worst.smClubId, worst.name) })}` + (zero.length ? `\n😴 0x0 na rodada ${r}: ${zero.map((m) => `${m.home} × ${m.away}`).join('; ')}.` : '');
  });
  return { ok: true, title: 'Estacionou o Ônibus', body: `🚌 *ESTACIONOU O ÔNIBUS*\n\n${parts.join('\n\n')}`, data: { engine: 'tabela' }, missing: [] };
}

/** 👻 Desaparecidos FC: artilheiros que pararam de marcar (pelos gols registrados jogo a jogo). */
export function desaparecidos(Z: Picker, league: LeagueView, division: string | undefined): Out {
  const all = !division || division === '*';
  const divs = all ? league.divisions : league.divisions.filter((d) => d.name === division);
  const out: string[] = [];
  const ids: string[] = [];
  for (const d of divs) {
    const r = lastPlayedRound(d);
    if (r === null || r < 4) continue;
    const played = d.matches.filter((m) => m.played);
    const tally = new Map<string, { player: string; club: string; clubId: string; total: number; recent: number }>();
    for (const m of played)
      for (const g of m.goals.filter((g) => g.player)) {
        const k = `${g.smClubId}:${g.player}`;
        const t = tally.get(k) ?? { player: g.player, clubId: g.smClubId, club: g.smClubId === m.homeId ? m.home : m.away, total: 0, recent: 0 };
        t.total++;
        if (m.round > r - 3) t.recent++;
        tally.set(k, t);
      }
    const sumidos = [...tally.values()].filter((t) => t.total >= 3 && t.recent === 0).sort((a, b) => b.total - a.total).slice(0, 3);
    for (const s of sumidos) {
      ids.push(s.player);
      out.push(`👻 *${s.player}* (${s.club}) · ${s.total} gols na temporada, nenhum nas últimas 3 rodadas.\n${Z.lineAny('dfc_linha', ['{t}, alguém viu o {j} por aí?', '{t}, o {j} está lesionado, vendido ou só de férias?', '{t}, cartaz de procura-se já foi impresso: {j}.'], { t: who(league, s.clubId, s.club), j: s.player.split(/\s+/).at(-1)! })}`);
    }
  }
  if (!out.length) return fail('Nenhum artilheiro sumido: quem tem 3+ gols marcou nas últimas 3 rodadas (ou faltam autores dos gols).', 'scorers', 'Autores dos gols por jogo');
  return { ok: true, title: 'Desaparecidos FC', body: `👻 *DESAPARECIDOS FC*\nProcura-se quem fazia gol e sumiu:\n\n${out.join('\n\n')}`, data: { players: ids, engine: 'gols' }, missing: [] };
}

/** 📢 Plantão da Zoeira: notícias FICTÍCIAS, declaradas como humor, inspiradas no maior acontecimento real. */
export function plantao(Z: Picker, league: LeagueView, division: string | undefined, quotes: DuelQuote[]): Out {
  const ds = radarOf(league, division, quotes);
  if (!ds.length) return fail('Nenhum resultado capturado para inspirar o plantão.');
  const top = ds.flatMap((x) => x.items).filter(({ m }) => winnerLoser(m)).sort((a, b) => b.it.potential - a.it.potential).slice(0, 3);
  if (!top.length) return fail('A rodada só teve empates: sem plantão hoje.', 'results', 'Jogo com vencedor');
  const news = top.map(({ m }) => {
    const r = winnerLoser(m)!;
    return `🔴 ${Z.lineAny('plantao_noticia', [
      'URGENTE: diretoria do {l} pede auditoria no gramado depois do {p} para o {w}.',
      'URGENTE: torcedores do {l} organizam vaquinha para comprar um zagueiro depois do {p}.',
      'URGENTE: técnico do {w} é visto saindo do estádio com um troféu imaginário depois do {p}.',
      'URGENTE: ônibus do {l} pega o caminho errado de propósito para fugir da torcida após o {p}.',
      'URGENTE: {w} estuda cobrar ingresso dos adversários depois do {p}.',
    ], { l: r.l.name, w: r.w.name, p: r.p })}\n_(baseado em fatos: ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away})_`;
  });
  return {
    ok: true,
    title: 'Plantão da Zoeira (humor)',
    body: `📢 *PLANTÃO DA ZOEIRA*\n⚠️ _Notícias fictícias. É humor. Só os placares são reais._\n\n${news.join('\n\n')}\n\nO Insider não se responsabiliza pelos nervos de ninguém 😂`,
    data: { fiction: true, matches: top.map((x) => x.m.smId), engine: 'radar' },
    missing: [],
  };
}

/** 🔥 Opinião Impopular: uma afirmação provocativa sustentada por números reais, com enquete. */
export function opiniaoImpopular(Z: Picker, league: LeagueView, division: string | undefined): Out {
  const all = !division || division === '*';
  const divs = (all ? league.divisions : league.divisions.filter((d) => d.name === division)).filter((d) => d.standings.length >= 4 && d.standings[0]!.played >= 3);
  type Take = { text: string; why: string; weight: number; club: string };
  const takes: Take[] = [];
  for (const d of divs) {
    const s = d.standings;
    const [l1, l2] = s as [StandingRow, StandingRow];
    const hot = [...s].sort((a, b) => formPoints(b.form) - formPoints(a.form))[0]!;
    if (hot.smClubId !== l1.smClubId && formPoints(hot.form) > formPoints(l1.form))
      takes.push({ club: hot.smClubId, weight: 8, text: `O ${hot.name} (${hot.position}º) joga mais que o líder ${l1.name}.`, why: `Nos últimos 5 jogos: ${hot.name} ${formPoints(hot.form)} de 15, ${l1.name} ${formPoints(l1.form)} de 15.` });
    if (l1.points - l2.points >= 5) takes.push({ club: l1.smClubId, weight: 6, text: `A ${d.name} acabou. O ${l1.name} já é campeão.`, why: `${l1.points - l2.points} pontos de vantagem sobre o ${l2.name}.` });
    else takes.push({ club: l2.smClubId, weight: 5, text: `O líder ${l1.name} não aguenta até o fim.`, why: `Só ${l1.points - l2.points} ${l1.points - l2.points === 1 ? 'ponto' : 'pontos'} de vantagem sobre o ${l2.name}.` });
    const bestDef = [...s].sort((a, b) => a.ga / a.played - b.ga / b.played)[0]!;
    if (bestDef.position > 3) takes.push({ club: bestDef.smClubId, weight: 7, text: `Defesa não ganha campeonato: a melhor defesa da ${d.name} é o ${bestDef.name}, só ${bestDef.position}º.`, why: `${bestDef.ga} gols sofridos em ${bestDef.played} jogos.` });
    const bestAtk = [...s].sort((a, b) => b.gf / b.played - a.gf / a.played)[0]!;
    if (bestAtk.position > 4) takes.push({ club: bestAtk.smClubId, weight: 7, text: `Ataque bonito não serve pra nada: o melhor ataque da ${d.name} é o ${bestAtk.name}, ${bestAtk.position}º.`, why: `${bestAtk.gf} gols em ${bestAtk.played} jogos.` });
  }
  if (!takes.length) return fail('Poucos jogos para sustentar uma opinião com números.', 'standings', 'Classificação com 3+ rodadas');
  const pick = [...takes].sort((a, b) => b.weight - a.weight + (Z.rand() - 0.5) * 4)[0]!;
  return {
    ok: true,
    title: `Opinião Impopular: ${pick.text}`,
    body: `🔥 *OPINIÃO IMPOPULAR*\n"${pick.text}"\n\n📊 ${pick.why}\n\n${Z.lineAny('oi_fecha', ['Concorda ou vai defender? Vota e argumenta 👇', 'Quem discorda, que se manifeste. Enquete abaixo 👇', 'Polêmica lançada. Vota e justifica 👇'], {})}`,
    poll: { question: pick.text.slice(0, 250), options: ['Concordo', 'Discordo', 'Depende'] },
    data: { club: pick.club, engine: 'tabela' },
    missing: [],
  };
}
