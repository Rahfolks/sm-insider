import type { LeagueView } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { cupPath, cupStage, type CupMatch } from './cups.js';
import { clicheHits } from './engagement.js';
import { gptJson, gptTextReady, strayMentions, strayNumbers } from './gptText.js';
import { lowerStart } from './gptWriter.js';
import { loadLeagueView } from './leagueView.js';
import { prettyName } from './rodada.js';
import type { LeagueRow } from './sync.js';

type Stat = { sm_club_id: string; name: string; rating: number; minutes: number; goals: number; assists: number; yellow: number; red: number; mom: boolean; sub_on: boolean };
type Coaches = Map<string, { id: string; name: string }>;

/** Placar agregado de um jogo de volta (ida + volta do mesmo par). */
export function aggregate(m: CupMatch, all: CupMatch[]) {
  if (!/jogo 2/i.test(m.round_name ?? '') || !m.played) return null;
  const ida = all.find((x) => x.played && x.sm_fix_id !== m.sm_fix_id && x.home_id === m.away_id && x.away_id === m.home_id && (x.round_name ?? '').replace(/jogo 1/i, '') === (m.round_name ?? '').replace(/jogo 2/i, ''));
  if (!ida) return null;
  return { home: (m.home_score ?? 0) + (ida.away_score ?? 0), away: (m.away_score ?? 0) + (ida.home_score ?? 0) };
}

/** Quem ganhou o jogo (ou o confronto, nos pênaltis). null = empate sem decisão. */
export function winnerOf(m: CupMatch, all: CupMatch[]): 'home' | 'away' | null {
  const agg = aggregate(m, all);
  const h = agg?.home ?? m.home_score ?? 0, a = agg?.away ?? m.away_score ?? 0;
  if (h !== a) return h > a ? 'home' : 'away';
  if (m.home_pen !== null && m.away_pen !== null && m.home_pen !== m.away_pen) return m.home_pen > m.away_pen ? 'home' : 'away';
  return null;
}

export const scoreLine = (m: CupMatch) => `${m.home_name} ${m.home_score}×${m.away_score} ${m.away_name}${m.home_pen !== null && m.away_pen !== null ? ` (${m.home_pen}–${m.away_pen} nos pênaltis)` : ''}`;

/** Pacote de fatos do jogo de copa: só o que está nos dados, para o texto não inventar nada. */
export function cupFacts(m: CupMatch, all: CupMatch[], stats: Stat[], coaches: Coaches, view: LeagueView | null, tag: (cid: string) => string) {
  const L: string[] = [];
  const stage = cupStage(m.round_name);
  L.push(`Jogo: ${m.comp_name}, ${stage}${m.match_date ? `, dia ${m.match_date.slice(8, 10)}/${m.match_date.slice(5, 7)}` : ''}. Placar: ${scoreLine(m)}.`);
  const agg = aggregate(m, all);
  if (agg) L.push(`Placar agregado (ida + volta): ${m.home_name} ${agg.home} × ${agg.away} ${m.away_name}.`);
  if (/jogo 1/i.test(m.round_name ?? '')) L.push('Foi o jogo de ida: ainda tem a volta, nada decidido.');
  const w = winnerOf(m, all);
  const decisive = !/jogo 1/i.test(m.round_name ?? '') && !/group/i.test(m.round_name ?? '');
  if (w && decisive) L.push(`${w === 'home' ? m.home_name : m.away_name} ${/final/i.test(stage) && stage === 'Final' ? 'é CAMPEÃO' : 'passou de fase'}; ${w === 'home' ? m.away_name : m.home_name} ${stage === 'Final' ? 'perdeu a final' : 'está eliminado'}.`);
  for (const [id, name] of [[m.home_id, m.home_name], [m.away_id, m.away_name]] as const) {
    const t = tag(id);
    L.push(`Técnico do ${name}: ${t}.`);
    const path = cupPath(id, all, m);
    if (path.length) L.push(`Caminho do ${name} na ${m.comp_name} antes deste jogo: ${path.map((p) => p.replace(/^[✅❌🟰] /, '')).join('; ')}.`);
    const next = all.filter((x) => !x.played && (x.home_id === id || x.away_id === id) && (!m.match_date || !x.match_date || x.match_date >= m.match_date)).sort((a, b) => (a.match_date ?? '').localeCompare(b.match_date ?? ''))[0];
    if (next) L.push(`Próximo jogo do ${name} nessa copa: ${next.home_id === id ? next.away_name : next.home_name}, ${cupStage(next.round_name)}${next.match_date ? `, dia ${next.match_date.slice(8, 10)}/${next.match_date.slice(5, 7)}` : ''}.`);
    const d = view?.divisions.find((x) => x.standings.some((r) => r.smClubId === id));
    const st = d?.standings.find((r) => r.smClubId === id);
    if (d && st) L.push(`Na liga: ${name} é ${st.position}º da ${d.name} com ${st.points} pts${st.form.length ? `, últimos resultados ${st.form.join(' ')}` : ''}.`);
    const mine = stats.filter((s) => String(s.sm_club_id) === id).map((s) => ({ ...s, name: prettyName(s.name) }));
    if (mine.length) {
      const gols = mine.filter((s) => s.goals > 0).map((s) => `${s.name}${s.goals > 1 ? ` (${s.goals})` : ''}`);
      const ast = mine.filter((s) => s.assists > 0).map((s) => s.name);
      const played = mine.filter((s) => s.rating > 0 && s.rating <= 10 && (s.minutes >= 45 || s.goals || s.assists));
      const best = [...played].sort((a, b) => b.rating - a.rating)[0];
      const worst = [...played].sort((a, b) => a.rating - b.rating)[0];
      if (gols.length) L.push(`Gols do ${name}: ${gols.join(', ')}.`);
      if (ast.length) L.push(`Assistências do ${name}: ${ast.join(', ')}.`);
      if (best) L.push(`Melhor nota do ${name}: ${best.name}, nota ${best.rating}.`);
      if (worst && worst !== best) L.push(`Pior nota do ${name}: ${worst.name}, nota ${worst.rating}.`);
      const cards = mine.filter((s) => s.red).map((s) => `${s.name} (vermelho)`).concat(mine.filter((s) => s.yellow && !s.red).map((s) => `${s.name} (amarelo)`));
      if (cards.length) L.push(`Cartões do ${name}: ${cards.join(', ')}.`);
      const mom = mine.find((s) => s.mom);
      if (mom) L.push(`Craque do jogo: ${mom.name} (${name}).`);
    }
  }
  return L;
}

/** Tira o nome do técnico repetido no começo da pergunta ("@Jeff Emanuel, Jeff, ..."). */
export const stripLead = (t: string, s: string) => {
  const name = t.replace(/^@/, '').trim();
  if (!name) return s;
  const opts = [name, name.split(/\s+/)[0]!].filter((x) => x.length >= 2).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return s.replace(new RegExp(`^(?:${opts.join('|')})\\s*[,:!–-]\\s*`, 'i'), '').trim();
};

const Q_WIN = [
  'ganhar assim conta como mérito ou como sorte com bom marketing?',
  'o grupo já tá dizendo que foi o adversário que perdeu, não você que ganhou. Vai rebater?',
  'quanto tempo dura essa pose até o próximo tropeço?',
];
const Q_LOSE = [
  'qual é a desculpa oficial: escalação, juiz ou o servidor do SM?',
  'dá pra chamar isso de campanha ou foi só uma visita rápida na copa?',
  'o adversário vai ganhar um print desse placar. Vai responder ou vai mudar de assunto?',
];
const Q_DRAW = [
  'esse empate tem cara de alívio ou de oportunidade jogada fora?',
  'quem saiu de campo mais incomodado: você ou o rival?',
];

/** Texto de reserva (sem GPT): manchete, abertura e duas perguntas por técnico. */
export function ruleInterview(m: CupMatch, all: CupMatch[], tag: (cid: string) => string) {
  const w = winnerOf(m, all);
  const pens = m.home_pen !== null && m.away_pen !== null;
  const W = w === 'home' ? m.home_name : m.away_name, P = w === 'home' ? m.away_name : m.home_name;
  const headline = w ? (pens ? `${W} sobrevive nos pênaltis e ${P} fica no quase` : `${W} despacha ${P} na ${cupStage(m.round_name).toLowerCase()}`) : `${m.home_name} e ${m.away_name} empatam e a conta fica aberta`;
  const intro = `${scoreLine(m)} pela ${cupStage(m.round_name).toLowerCase()} da ${m.comp_name}.`;
  const pick = (bank: string[], n: number) => [...bank].sort(() => Math.random() - 0.5).slice(0, n);
  const home = w === 'home' ? pick(Q_WIN, 2) : w === 'away' ? pick(Q_LOSE, 2) : pick(Q_DRAW, 2);
  const away = w === 'away' ? pick(Q_WIN, 2) : w === 'home' ? pick(Q_LOSE, 2) : pick(Q_DRAW, 2);
  const cta = `${tag(m.home_id)} e ${tag(m.away_id)}, quem fugir da pergunta assina o atestado de culpa 🎙️`;
  return { headline, intro, home, away, cta };
}

interface Out { headline: string; intro: string; home: string[]; away: string[]; cta: string }

export function interviewBody(m: CupMatch, all: CupMatch[], o: Out, tag: (cid: string) => string) {
  const stage = cupStage(m.round_name);
  const q = (t: string, s: string) => (t.startsWith('@') ? `❓ ${t}, ${lowerStart(stripLead(t, s))}` : `❓ ${stripLead(t, s)}`);
  const agg = aggregate(m, all);
  const w = winnerOf(m, all);
  const icon = (side: 'home' | 'away') => (w === side ? '🏆' : w ? '💀' : '🎙️');
  return (
    `🎙️ *ENTREVISTA PÓS-JOGO · ${stage.toUpperCase()} · ${m.comp_name.toUpperCase()}*\n` +
    `*${o.headline}*\n` +
    `*${m.home_name} ${m.home_score}×${m.away_score} ${m.away_name}*${m.home_pen !== null && m.away_pen !== null ? ` · pênaltis ${m.home_pen}–${m.away_pen}` : ''}${agg ? ` · agregado ${agg.home}×${agg.away}` : ''}\n\n` +
    `${o.intro}\n\n` +
    `${icon('home')} *${m.home_name}*\n${o.home.map((s) => q(tag(m.home_id), s)).join('\n')}\n\n` +
    `${icon('away')} *${m.away_name}*\n${o.away.map((s) => q(tag(m.away_id), s)).join('\n')}\n\n` +
    o.cta
  );
}

type CupStat = Stat & { sm_fix_id: number };

/** Fatos do PRÉ-JOGO de copa: caminho, artilheiros e notas na copa, tabela e confronto direto na liga. */
export function preFacts(m: CupMatch, all: CupMatch[], cupStats: CupStat[], view: LeagueView | null, tag: (cid: string) => string) {
  const L: string[] = [];
  const stage = cupStage(m.round_name);
  const final = stage === 'Final';
  L.push(`Jogo ainda NÃO disputado: ${m.comp_name}, ${stage}${m.match_date ? `, dia ${m.match_date.slice(8, 10)}/${m.match_date.slice(5, 7)}` : ''}: ${m.home_name} (mandante) × ${m.away_name}.`);
  if (final) L.push(`Quem vencer é CAMPEÃO da ${m.comp_name}; quem perder vira vice.`);
  if (/jogo 2/i.test(m.round_name ?? '')) {
    const ida = all.find((x) => x.played && x.home_id === m.away_id && x.away_id === m.home_id && (x.round_name ?? '').replace(/jogo 1/i, '') === (m.round_name ?? '').replace(/jogo 2/i, ''));
    if (ida) L.push(`Jogo de ida: ${ida.home_name} ${ida.home_score}×${ida.away_score} ${ida.away_name}.`);
  }
  for (const [id, name] of [[m.home_id, m.home_name], [m.away_id, m.away_name]] as const) {
    L.push(`Técnico do ${name}: ${tag(id)}.`);
    const path = cupPath(id, all, m);
    if (path.length) L.push(`Caminho do ${name} na ${m.comp_name} até aqui: ${path.map((p) => p.replace(/^[✅❌🟰] /, '')).join('; ')}.`);
    const mine = cupStats.filter((x) => String(x.sm_club_id) === id).map((x) => ({ ...x, name: prettyName(x.name) }));
    const by = new Map<string, { goals: number; ratings: number[] }>();
    for (const x of mine) {
      const e = by.get(x.name) ?? { goals: 0, ratings: [] };
      e.goals += x.goals;
      if (x.rating > 0 && x.rating <= 10 && x.minutes >= 45) e.ratings.push(Number(x.rating));
      by.set(x.name, e);
    }
    const scorers = [...by].filter(([, e]) => e.goals > 0).sort((a, b) => b[1].goals - a[1].goals).slice(0, 3);
    if (scorers.length) L.push(`Gols do ${name} nessa copa: ${scorers.map(([n, e]) => `${n} (${e.goals})`).join(', ')}.`);
    const avg = [...by].filter(([, e]) => e.ratings.length).map(([n, e]) => [n, Math.round((e.ratings.reduce((a, b) => a + b, 0) / e.ratings.length) * 10) / 10] as const).sort((a, b) => b[1] - a[1]);
    if (avg[0]) L.push(`Melhor média de nota do ${name} na copa: ${avg[0][0]} (${avg[0][1]}).`);
    if (avg.length > 3) L.push(`Pior média de nota do ${name} na copa: ${avg[avg.length - 1]![0]} (${avg[avg.length - 1]![1]}).`);
    const d = view?.divisions.find((x) => x.standings.some((r) => r.smClubId === id));
    const st = d?.standings.find((r) => r.smClubId === id);
    if (d && st) L.push(`Na liga: ${name} é ${st.position}º da ${d.name} com ${st.points} pts${st.form.length ? `, últimos resultados ${st.form.join(' ')}` : ''}.`);
  }
  const d = view?.divisions.find((x) => x.standings.some((r) => r.smClubId === m.home_id) && x.standings.some((r) => r.smClubId === m.away_id));
  const h2h = d?.matches.filter((x) => x.played && ((x.homeId === m.home_id && x.awayId === m.away_id) || (x.homeId === m.away_id && x.awayId === m.home_id))) ?? [];
  for (const x of h2h) L.push(`Na liga nesta temporada (rodada ${x.round}): ${x.home} ${x.homeGoals}×${x.awayGoals} ${x.away}.`);
  if (d && !h2h.length) L.push('Os dois ainda não se enfrentaram na liga nesta temporada.');
  if (!d) L.push('Os dois estão em divisões diferentes da liga.');
  return L;
}

const PRE_Q = [
  'chegar até aqui foi mérito ou o chaveamento te carregou no colo?',
  'se perder, aceita o apelido de vice oficial do grupo até a próxima temporada?',
  'qual jogador seu você tiraria do time se pudesse, antes de ele te custar a taça?',
  'você tá com mais medo do adversário ou do print que o grupo vai guardar?',
];

export function rulePreInterview(m: CupMatch, tag: (cid: string) => string) {
  const final = cupStage(m.round_name) === 'Final';
  const pick = [...PRE_Q].sort(() => Math.random() - 0.5);
  return {
    headline: final ? `${m.home_name} × ${m.away_name}: um levanta a taça, o outro leva o apelido` : `${m.home_name} × ${m.away_name}: quem cair vira piada`,
    intro: `${cupStage(m.round_name)} da ${m.comp_name}${m.match_date ? ` no dia ${m.match_date.slice(8, 10)}/${m.match_date.slice(5, 7)}` : ''}. ${final ? 'Vale taça e vale a zoeira da temporada inteira.' : 'Quem passar segue vivo; quem cair, vira resenha.'}`,
    home: pick.slice(0, 2),
    away: pick.slice(2, 4),
    cta: `${tag(m.home_id)} e ${tag(m.away_id)}, quem não responder antes do jogo já entra em campo perdendo 🎙️`,
  };
}

export function preInterviewBody(m: CupMatch, o: Out, tag: (cid: string) => string) {
  const stage = cupStage(m.round_name);
  const q = (t: string, s: string) => (t.startsWith('@') ? `❓ ${t}, ${lowerStart(stripLead(t, s))}` : `❓ ${stripLead(t, s)}`);
  return (
    `🎙️ *ENTREVISTA PRÉ-JOGO · ${stage.toUpperCase()} · ${m.comp_name.toUpperCase()}*\n` +
    `*${o.headline}*\n` +
    `*${m.home_name} × ${m.away_name}*${m.match_date ? ` · ${m.match_date.slice(8, 10)}/${m.match_date.slice(5, 7)}` : ''}\n\n` +
    `${o.intro}\n\n` +
    `🎙️ *${m.home_name}*\n${o.home.map((s) => q(tag(m.home_id), s)).join('\n')}\n\n` +
    `🎙️ *${m.away_name}*\n${o.away.map((s) => q(tag(m.away_id), s)).join('\n')}\n\n` +
    o.cta
  );
}

const ANGLES = ['ironia fina', 'comparação cruel entre os dois', 'profecia de resenha (o que o grupo vai falar)', 'cobrança da diretoria imaginária', 'número que dói', 'pergunta de sim ou não que encurrala', 'lembrar o caminho na copa', 'tom de narrador de TV exagerado', 'jogar um técnico contra o outro', 'a taça (ou a eliminação) como herança eterna no grupo'];

async function gptInterview(ctx: AppContext, leagueId: string, m: CupMatch, all: CupMatch[], facts: string[], tags: string[], avoid: string[], mode: 'pre' | 'pos' = 'pos'): Promise<{ out?: Out; note?: string }> {
  const ready = gptTextReady();
  if (!ready.ok) return { note: `GPT indisponível (${ready.reason}); usado o texto das regras.` };
  const pack = facts.join('\n');
  const w = mode === 'pos' ? winnerOf(m, all) : null;
  const role = (side: 'home' | 'away') => (w === side ? 'venceu' : w ? 'perdeu' : 'empatou');
  for (let attempt = 0; attempt < 2; attempt++) {
    const picks = [...ANGLES].sort(() => Math.random() - 0.5).slice(0, 2);
    try {
      const r = await gptJson<Out>(ctx, leagueId, {
        purpose: mode === 'pre' ? 'copa_entrevista_pre' : 'copa_entrevista',
        maxTokens: 900,
        instructions:
          (mode === 'pre'
            ? 'Você é o repórter mais venenoso (e engraçado) do Donos da Bola, resenha de uma liga de Soccer Manager entre amigos num grupo de WhatsApp. Faz a ENTREVISTA PRÉ-JOGO de copa (o jogo AINDA NÃO ACONTECEU), em português do Brasil. ' +
              'Objetivo: pôr pressão máxima nos dois técnicos antes do jogo, até eles não aguentarem e responderem no grupo. Use o peso do jogo (taça, vice, eliminação), o caminho de cada um (sufoco, pênaltis, goleada), o jogador que carrega ou que pode afundar o time, a tabela da liga e o confronto direto. Jogue um contra o outro, cobre favoritismo e cobre medo. Nunca fale do jogo como se já tivesse acontecido. '
            : 'Você é o repórter mais venenoso (e engraçado) do Donos da Bola, resenha de uma liga de Soccer Manager entre amigos num grupo de WhatsApp. Faz a ENTREVISTA PÓS-JOGO de copa, em português do Brasil. ' +
              'Objetivo: cutucar o orgulho dos dois técnicos até eles não aguentarem e responderem no grupo. Quem venceu leva ironia (a pose, a sorte, o próximo desafio, o que vai virar se cair na próxima); quem perdeu leva cobrança sem dó (o erro, o jogador que afundou, o caminho que não valeu nada, a zoeira que vai durar). Empate: os dois na berlinda. ') +
          'Use SOMENTE os fatos do pacote: não diga que alguém subiu, caiu, liderou ou perdeu posição se o pacote não disser isso com essas palavras; todo número e todo nome de jogador que você escrever precisa estar no pacote. Cada pergunta usa um fato concreto e diferente (jogador com nota ruim, gol, pênaltis, agregado, caminho, próximo adversário, posição na liga). ' +
          'Perguntas curtas, que encurralam, impossíveis de responder com "vamos ver". Nada de tom de coletiva ("como avalia", "o que precisa melhorar", "priorizar"). Nenhuma pergunta começa com saudação nem com o nome do técnico. Não use @ nas perguntas: o app marca o técnico. ' +
          'Proibido clichê: "hora da verdade", "mostra quem manda", "sentiu falta", "bora", "chegou a hora", "responde no grupo", "conta no grupo". Zoeira só sobre futebol e a liga; sem ofensa pessoal nem palavrão. ' +
          'Formato JSON: {"headline": manchete curta até 70 caracteres, com veneno e deboche (nada de manchete neutra de agência), a partir do fato mais forte, ' + (mode === 'pre' ? '"intro": 2 frases debochadas sobre o que está em jogo e o momento de cada um, ' : '"intro": 2 frases debochadas contando o jogo e o que muda (sem tom de notícia neutra), ') + '"home": [2 perguntas ao técnico do mandante], "away": [2 perguntas ao técnico do visitante], "cta": UMA frase final até 140 caracteres, com 1 emoji, citando exatamente ' + tags.join(' e ') + ', com uma provocação específica deste confronto (aposta, profecia, desafio), nunca um convite genérico}.',
        input: `${mode === 'pre' ? `Pré-jogo: ${m.home_name} (mandante) × ${m.away_name}.` : `Mandante (${m.home_name}) ${role('home')}. Visitante (${m.away_name}) ${role('away')}.`} Ângulos desta vez: ${picks.join(' e ')}.\n\nPACOTE DE FATOS:\n${pack}${avoid.length ? `\n\nJÁ USADO (não repita frases, estruturas nem piadas):\n${avoid.slice(0, 20).map((x) => `- ${x.slice(0, 140)}`).join('\n')}` : ''}`,
      });
      const clean = (s: unknown) => (typeof s === 'string' ? s.replace(/^[\s❓•-]+/, '').replace(/^\*|\*$/g, '').trim() : '');
      const o: Out = {
        headline: clean(r.data.headline),
        intro: clean(r.data.intro),
        home: (Array.isArray(r.data.home) ? r.data.home : [r.data.home]).map(clean).filter(Boolean).slice(0, 2),
        away: (Array.isArray(r.data.away) ? r.data.away : [r.data.away]).map(clean).filter(Boolean).slice(0, 2),
        cta: clean(r.data.cta),
      };
      if (!o.headline || !o.intro || o.home.length < 1 || o.away.length < 1 || !o.cta) continue;
      const text = [o.headline, o.intro, ...o.home, ...o.away, o.cta].join('\n');
      if (strayNumbers(pack, text).length || strayMentions(tags, text).length || clicheHits(text).length) continue;
      if (tags.some((t) => t.startsWith('@') && !o.cta.includes(t))) o.cta = `${o.cta} ${tags.filter((t) => t.startsWith('@')).join(' ')}`;
      return { out: o };
    } catch (e) {
      return { note: `${(e as Error).message} Usado o texto das regras.` };
    }
  }
  return { note: 'O GPT saiu do roteiro (número inventado ou clichê); usado o texto das regras.' };
}

export function registerCupInterview(app: FastifyInstance, ctx: AppContext) {
  /** Entrevista pós-jogo provocativa de um jogo de copa já disputado: perguntas para os dois técnicos, arte e texto editável. */
  app.post('/leagues/:id/cups/:fix/interview', async (req) => {
    const { id, fix } = req.params as { id: string; fix: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ audience: z.enum(['tecnicos', 'nenhum']).default('tecnicos'), art: z.boolean().default(true), avoid: z.array(z.string().max(300)).max(20).default([]) }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const m = must(await ctx.db.from('cup_matches').select('*').eq('league_id', id).eq('sm_fix_id', Number(fix)).single(), 'jogo da copa') as CupMatch;
    const mode: 'pre' | 'pos' = m.played && m.home_score !== null ? 'pos' : 'pre';
    const { data: allRows } = await ctx.db.from('cup_matches').select('*').eq('league_id', id).eq('comp_name', m.comp_name);
    const all = (allRows ?? []) as CupMatch[];
    const cols = 'sm_fix_id,sm_club_id,name,rating,minutes,goals,assists,yellow,red,mom,sub_on';
    const fixIds = mode === 'pos' ? [m.sm_fix_id] : all.filter((x) => x.played).map((x) => x.sm_fix_id);
    const { data: st } = fixIds.length ? await ctx.db.from('match_player_stats').select(cols).eq('league_id', id).in('sm_fix_id', fixIds) : { data: [] };
    const coaches: Coaches = await coachIndex(ctx, id);
    const view = await loadLeagueView(ctx, league).catch(() => null);
    const tag = (cid: string) => {
      const n = coaches.get(cid)?.name;
      return n ? (b.audience === 'nenhum' ? n : `@${n}`) : 'técnico';
    };
    const facts = mode === 'pos' ? cupFacts(m, all, (st ?? []) as Stat[], coaches, view, tag) : preFacts(m, all, (st ?? []) as CupStat[], view, tag);
    const tags = [tag(m.home_id), tag(m.away_id)];
    const g = await gptInterview(ctx, id, m, all, facts, tags, b.avoid, mode);
    const o = g.out ?? (mode === 'pos' ? ruleInterview(m, all, tag) : rulePreInterview(m, tag));
    const body = mode === 'pos' ? interviewBody(m, all, o, tag) : preInterviewBody(m, o, tag);
    const w = mode === 'pos' ? winnerOf(m, all) : null;
    const label = mode === 'pos' ? 'Pós-jogo' : 'Pré-jogo';
    const saved = await saveContent(ctx, league, {
      program: 'copa_entrevista',
      scope: {},
      tone: 'provocativo',
      title: `${label} · ${m.comp_name}: ${o.headline}`.slice(0, 160),
      body,
      data: {
        plain: true,
        headline: o.headline,
        mode,
        ...(mode === 'pre' ? { sub: `Entrevista pré-jogo: ${tags.map((t) => t.replace(/^@/, '')).join(' × ')}` } : {}),
        copa: mode === 'pos'
          ? { comp: m.comp_name, round: m.round_name, date: m.match_date, home: { id: m.home_id, name: m.home_name }, away: { id: m.away_id, name: m.away_name }, played: true, score: `${m.home_score}×${m.away_score}`, pens: m.home_pen !== null ? `${m.home_pen}–${m.away_pen}` : null, winner: w }
          : { comp: m.comp_name, round: m.round_name, date: m.match_date, home: { id: m.home_id, name: m.home_name }, away: { id: m.away_id, name: m.away_name }, played: false, interview: true },
        facts,
        gpt: !!g.out,
        topic: { key: `copa:${m.sm_fix_id}:${mode}`, title: `${label} · ${m.comp_name}`, kind: 'copa', coachIds: [coaches.get(m.home_id)?.id, coaches.get(m.away_id)?.id].filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    let art: string | null = null;
    if (b.art) art = (await createArtwork(ctx, league, saved.id, view ?? (await loadLeagueView(ctx, league))).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, mode, body, art, note: g.note ?? null, questions: [...o.home, ...o.away] };
  });
}
