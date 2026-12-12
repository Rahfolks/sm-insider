import { lastPlayedRound, topScorers } from './stats.js';
import type { DivisionView, LeagueView, Match } from './types.js';
import { who } from './zoeira.js';

/*
 * Posts de estatística no estilo das páginas de futebol (card branco, lista com emoji, fechamento
 * provocativo). Tudo vem dos dados capturados; cada ideia diz quais clubes ilustram a imagem.
 */

export interface StatIdea {
  id: string;
  kind: 'ultimos' | 'artilharia' | 'rodada' | 'fim' | 'tabela' | 'mercado' | 'notas' | 'fala';
  label: string;
  /** Texto pronto do card (pode ser editado). */
  text: string;
  /** Última linha: o fechamento provocativo (pode ir para o GPT reescrever). */
  closing: string;
  clubs: string[];
  tags: string[];
  /** Fatos usados (para conferir números de um fechamento reescrito). */
  facts: string;
}

const NUM = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
const pick = <T,>(xs: T[], seed: string) => xs[[...seed].reduce((a, c) => a + c.charCodeAt(0), 0) % xs.length]!;
const pl = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function clubMatches(view: LeagueView, clubId: string): Match[] {
  return view.divisions.flatMap((d) => d.matches.filter((m) => m.played && (m.homeId === clubId || m.awayId === clubId))).sort((a, b) => a.round - b.round);
}

function ultimos(view: LeagueView, d: DivisionView): StatIdea[] {
  const out: StatIdea[] = [];
  for (const r of d.standings) {
    const ms = clubMatches(view, r.smClubId).slice(-5);
    if (ms.length < 5) continue;
    let v = 0, e = 0, l = 0, gf = 0, ga = 0;
    const scorers = new Map<string, number>();
    for (const m of ms) {
      const home = m.homeId === r.smClubId;
      const mine = (home ? m.homeGoals : m.awayGoals) ?? 0;
      const theirs = (home ? m.awayGoals : m.homeGoals) ?? 0;
      gf += mine; ga += theirs;
      if (mine > theirs) v++; else if (mine === theirs) e++; else l++;
      for (const g of m.goals) if (g.smClubId === r.smClubId) scorers.set(g.player, (scorers.get(g.player) ?? 0) + 1);
    }
    const top = [...scorers.entries()].sort((a, b) => b[1] - a[1])[0];
    const tag = who(view, r.smClubId, r.name);
    const good = v >= 4;
    const bad = l >= 3 || (v === 0);
    if (!good && !bad) continue;
    const closing = good
      ? pick([`Tem gente no grupo que já está pedindo música no Fantástico. ${tag}, vai segurar?`, `${tag}, isso é fase ou é o melhor time da liga?`, `Quem pegar o ${r.name} agora vai sofrer. Ou não, ${tag}?`], r.smClubId)
      : pick([`${tag}, a diretoria já marcou reunião?`, `É crise ou é planejamento, ${tag}?`, `Alguém avisa o ${tag} que a temporada já começou?`], r.smClubId);
    const lines = [
      `Últimos 5 jogos do ${r.name}:`,
      '',
      `${pl(v, 'Vitória', 'Vitórias')} ✅`,
      `${pl(e, 'Empate', 'Empates')} 🟰`,
      `${pl(l, 'Derrota', 'Derrotas')} ❌`,
      '',
      `⚽ ${pl(gf, 'gol marcado', 'gols marcados')} e ${pl(ga, 'sofrido', 'sofridos')}.${top ? ` ${top[0]} fez ${pl(top[1], 'gol', 'gols')} nesse período.` : ''}`,
      '',
      closing,
    ];
    out.push({ id: `ultimos:${r.smClubId}`, kind: 'ultimos', label: `Últimos 5 jogos · ${r.name} (${v}V ${e}E ${l}D)`, text: lines.join('\n'), closing, clubs: [r.smClubId], tags: [tag], facts: lines.join('\n') });
  }
  return out;
}

function artilharia(view: LeagueView, d: DivisionView): StatIdea | null {
  const top = topScorers(d.players, 7).filter((p) => p.goals > 0);
  if (top.length < 3) return null;
  const lead = top[0]!;
  const tag = lead.smClubId ? who(view, lead.smClubId, lead.clubName) : lead.clubName;
  const closing = pick([`${lead.name} está sozinho ou alguém ainda alcança? 👀`, `${tag}, esse aí não sai do teu time nem por proposta milionária, né?`, `Quem vai ser o artilheiro da ${d.name} no fim da temporada?`], lead.name);
  const lines = [`Artilheiros da ${d.name} na temporada:`, '', ...top.map((p) => `⚽ ${p.name} (${p.clubName}): ${p.goals}`), '', closing];
  return { id: `artilharia:${d.name}`, kind: 'artilharia', label: `Artilharia da ${d.name}`, text: lines.join('\n'), closing, clubs: [...new Set(top.slice(0, 2).map((p) => p.smClubId).filter((x): x is string => !!x))], tags: [tag].filter((t) => t.startsWith('@')), facts: lines.join('\n') };
}

function notas(view: LeagueView, d: DivisionView): StatIdea | null {
  const top = [...d.players].filter((p) => p.rating !== null && p.games >= 3).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0)).slice(0, 5);
  if (top.length < 3) return null;
  const closing = pick(['Concorda com o ranking ou tem injustiça aí? 🤔', 'Algum técnico aí venderia um desses?', 'Qual desses você colocaria no seu time?'], d.name);
  const lines = [`Melhores médias de nota da ${d.name}:`, '', ...top.map((p, i) => `${NUM[i]} ${p.name} (${p.clubName}): ${(p.rating ?? 0).toFixed(1).replace('.', ',')}`), '', closing];
  return { id: `notas:${d.name}`, kind: 'notas', label: `Melhores notas da ${d.name}`, text: lines.join('\n'), closing, clubs: [...new Set(top.slice(0, 2).map((p) => p.smClubId).filter((x): x is string => !!x))], tags: [], facts: lines.join('\n') };
}

function rodada(view: LeagueView, d: DivisionView): StatIdea | null {
  const r = lastPlayedRound(d);
  if (r === null) return null;
  const ms = d.matches.filter((m) => m.round === r && m.played);
  if (ms.length < 3) return null;
  const big = [...ms].sort((a, b) => Math.abs((b.homeGoals ?? 0) - (b.awayGoals ?? 0)) - Math.abs((a.homeGoals ?? 0) - (a.awayGoals ?? 0)))[0]!;
  const loser = (big.homeGoals ?? 0) >= (big.awayGoals ?? 0) ? { id: big.awayId, n: big.away } : { id: big.homeId, n: big.home };
  const tag = who(view, loser.id, loser.n);
  const closing = (big.homeGoals ?? 0) === (big.awayGoals ?? 0) ? 'Rodada de empates. Ninguém quis ganhar? 😴' : pick([`${tag}, o que aconteceu contra o ${loser.id === big.homeId ? big.away : big.home}?`, `Pior resultado da rodada: ${loser.n}. ${tag}, tem explicação?`], big.smId);
  const lines = [`Resultados da rodada ${r} da ${d.name}:`, '', ...ms.map((m) => `⚽ ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}`), '', closing];
  return { id: `rodada:${d.name}:${r}`, kind: 'rodada', label: `Resultados · ${d.name} rodada ${r}`, text: lines.join('\n'), closing, clubs: ms.slice(0, 5).map((m) => ((m.homeGoals ?? 0) >= (m.awayGoals ?? 0) ? m.homeId : m.awayId)), tags: [tag].filter((t) => t.startsWith('@')), facts: lines.join('\n') };
}

/** Jogos decididos no fim: linha do tempo dos gols a partir dos 70'. */
function fim(view: LeagueView, d: DivisionView): StatIdea[] {
  const out: StatIdea[] = [];
  const r = lastPlayedRound(d);
  if (r === null) return out;
  for (const m of d.matches.filter((x) => x.round <= r && x.round >= r - 1 && x.played)) {
    const goals = [...m.goals].filter((g) => g.minute !== null).sort((a, b) => a.minute! - b.minute!);
    // só conta a história quando todos os gols do placar foram capturados com minuto
    if (goals.length !== (m.homeGoals ?? 0) + (m.awayGoals ?? 0) || goals.length > 7) continue;
    let h = 0, a = 0;
    const events: Array<{ min: number; text: string; late: boolean; key: boolean }> = [];
    for (const g of goals) {
      const home = g.smClubId === m.homeId;
      const before = home ? h - a : a - h;
      if (home) h++; else a++;
      const team = home ? m.home : m.away;
      const verb = before === -1 ? 'empata o jogo' : before === 0 ? (h + a === 1 ? 'abre o placar' : 'desempata') : before < -1 ? 'diminui' : 'amplia';
      const virou = before === 0 && h + a > 1 && events.some((e) => e.text.includes(home ? m.away : m.home));
      events.push({ min: g.minute!, text: `${g.player} ${virou ? 'vira o jogo' : verb} para o ${team}.`, late: g.minute! >= 80, key: before === 0 || before === -1 });
    }
    const decisive = events.filter((e) => e.late && e.key);
    if (!decisive.length) continue;
    const shown = events;
    const loserId = (m.homeGoals ?? 0) > (m.awayGoals ?? 0) ? m.awayId : (m.awayGoals ?? 0) > (m.homeGoals ?? 0) ? m.homeId : null;
    const loserName = loserId === m.homeId ? m.home : m.away;
    const tag = loserId ? who(view, loserId, loserName) : '';
    const closing = loserId ? pick(['SURREAL! 🤯', `${tag}, dá pra dormir depois dessa?`, 'Quem desligou a TV antes perdeu tudo. 📺'], m.smId) : 'Ninguém merecia perder. Ou os dois mereciam? 🤯';
    const lines = [`${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}, rodada ${m.round} da ${d.name}:`, '', ...shown.map((e) => `⏰ ${e.min}': ${e.text}`), '', closing];
    out.push({ id: `fim:${m.smId}`, kind: 'fim', label: `Decidido no fim · ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}`, text: lines.join('\n'), closing, clubs: [m.homeId, m.awayId], tags: [tag].filter((t) => t.startsWith('@')), facts: lines.join('\n') });
  }
  return out;
}

function tabela(view: LeagueView, d: DivisionView): StatIdea | null {
  const rows = d.standings.slice(0, 5);
  if (rows.length < 3) return null;
  const lead = rows[0]!;
  const gap = lead.points - rows[1]!.points;
  const tag = who(view, lead.smClubId, lead.name);
  const closing = gap >= 4 ? `${gap} pontos de vantagem. ${tag} já pode encomendar a faixa? 🏆` : `Briga apertada no topo. Quem termina a temporada na frente? 👀`;
  const lines = [`Top 5 da ${d.name} após ${lead.played} rodadas:`, '', ...rows.map((r, i) => `${NUM[i]} ${r.name}: ${r.points} pts`), '', closing];
  return { id: `tabela:${d.name}`, kind: 'tabela', label: `Top 5 · ${d.name}`, text: lines.join('\n'), closing, clubs: rows.slice(0, 2).map((r) => r.smClubId), tags: [tag].filter((t) => t.startsWith('@')), facts: lines.join('\n') };
}

function mercado(view: LeagueView): StatIdea[] {
  const byClub = new Map<string, Array<{ player: string; from: string; rating: number | null }>>();
  for (const t of view.transfers ?? []) {
    if (!t.toId) continue;
    const xs = byClub.get(t.toId) ?? [];
    xs.push({ player: t.player, from: t.fromName, rating: t.rating });
    byClub.set(t.toId, xs);
  }
  const out: StatIdea[] = [];
  for (const [clubId, xs] of byClub) {
    if (xs.length < 2) continue;
    const club = view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === clubId)?.name ?? '';
    const tag = who(view, clubId, club);
    const closing = pick([`${tag}, montou time pra brigar pelo título ou só gastou?`, `Pacotão fechado. Agora tem que jogar, ${tag}. 👀`, `${tag} abriu o cofre. Vai dar resultado?`], clubId);
    const lines = [`Reforços do ${club} no mercado:`, '', ...xs.slice(0, 7).map((x) => `✍️ ${x.player}${x.rating ? ` (${x.rating})` : ''} · veio do ${x.from}`), '', closing];
    out.push({ id: `mercado:${clubId}`, kind: 'mercado', label: `Reforços · ${club} (${xs.length})`, text: lines.join('\n'), closing, clubs: [clubId], tags: [tag].filter((t) => t.startsWith('@')), facts: lines.join('\n') });
  }
  return out;
}

/** Fala real de um técnico no grupo, no formato citação. */
function falas(view: LeagueView, quotes: Array<{ smClubId: string; text: string }>): StatIdea[] {
  return quotes.slice(0, 4).map((q, i) => {
    const club = view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === q.smClubId)?.name ?? '';
    const tag = who(view, q.smClubId, club);
    const closing = pick(['Falou ou não falou? 👀', 'Print guardado. Vamos ver no fim da temporada. 📸', 'Concorda com ele?'], q.text);
    const lines = [`🎙️ ${tag.startsWith('@') ? tag.slice(1) : tag}, técnico do ${club}, no grupo:`, '', `"${q.text.slice(0, 280)}"`, '', closing];
    return { id: `fala:${q.smClubId}:${i}`, kind: 'fala' as const, label: `Fala · ${club}`, text: lines.join('\n'), closing, clubs: [q.smClubId], tags: [], facts: lines.join('\n') };
  });
}

export function statIdeas(view: LeagueView, quotes: Array<{ smClubId: string; text: string }> = []): StatIdea[] {
  const out: StatIdea[] = [];
  for (const d of view.divisions) {
    const fims = fim(view, d);
    out.push(...fims);
    const r = rodada(view, d);
    if (r) out.push(r);
    out.push(...ultimos(view, d));
    const t = tabela(view, d);
    if (t) out.push(t);
    const a = artilharia(view, d);
    if (a) out.push(a);
    const n = notas(view, d);
    if (n) out.push(n);
  }
  out.push(...mercado(view));
  out.push(...falas(view, quotes));
  return out;
}
