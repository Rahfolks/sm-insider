import { cleanHeadline, duelCta, findMatch, matchContext, who, type DuelMode, type DuelQuote, type GenResult, type LeagueView, type MatchContext, type SideContext } from '@sm/core';
import type { AppContext } from './context.js';
import { gptJson, gptTextReady, strayMentions, strayNumbers } from './gptText.js';

/*
 * Entrevistas pré e pós-jogo escritas pelo GPT a partir de um pacote de fatos montado pelo app
 * (tabela, forma, sequência, artilheiros, gols do jogo, reforço, fala real no grupo, notícia real
 * de jogador do elenco). O texto só é usado se não trouxer número nem @menção fora do pacote.
 */

export interface RealNews {
  title: string;
  source: string;
  matches: Array<{ player: string; smClubId: string; club: string }>;
}

const WEEKDAY = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const fmtDate = (d: string | null) => {
  if (!d) return '';
  const [y, m, dd] = d.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, dd!));
  return `${WEEKDAY[dt.getUTCDay()]}, ${String(dd).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
};

/** Minúscula no início só quando a frase começa com palavra comum (não com nome próprio). */
const STARTERS = new Set(['o', 'a', 'os', 'as', 'e', 'é', 'qual', 'quais', 'como', 'por', 'porque', 'quem', 'que', 'quando', 'onde', 'depois', 'se', 'você', 'vai', 'dá', 'tem', 'já', 'foi', 'era', 'seu', 'sua', 'teu', 'tua', 'no', 'na', 'com', 'sem', 'contra', 'pra', 'para', 'quanto', 'quantos', 'ainda', 'agora', 'então', 'sério', 'cadê', 'bora', 'fala', 'diz', 'explica', 'confessa', 'responde', 'de', 'do', 'da', 'em', 'um', 'uma', 'três', 'dois', 'duas', 'quatro', 'cinco']);
export const lowerStart = (s: string) => {
  const w = s.split(/[\s,?!.]/)[0] ?? '';
  return STARTERS.has(w.toLowerCase()) ? s.charAt(0).toLowerCase() + s.slice(1) : s;
};

const formStr = (r: { form: string[] } | null) => (r?.form?.length ? r.form.slice(-5).join('') : 'sem jogos');

function sideFacts(label: string, s: SideContext, played: boolean): string[] {
  const r = s.before ?? s.row;
  const out = [
    `${label}: ${s.name} · técnico ${s.tag.startsWith('@') ? s.tag : '(sem técnico marcado)'}`,
    r ? `  posição ${r.position}º com ${r.points} pontos em ${r.played} jogos (${r.won}V ${r.drawn}E ${r.lost}D, gols ${r.gf} a ${r.ga})` : '',
    `  últimos 5: ${formStr(r)} (V vitória, E empate, D derrota)`,
    s.streak > 1 ? `  sequência de ${s.streak} vitórias seguidas` : s.streak < -1 ? `  sequência de ${-s.streak} derrotas seguidas` : '',
    s.topScorer ? `  artilheiro do time na temporada: ${s.topScorer.name} com ${s.topScorer.goals} gols` : '',
    s.signing ? `  reforço recente: ${s.signing.player}` : '',
    s.quote ? `  fala real do técnico no grupo: "${s.quote.text.slice(0, 220)}"` : '',
    played && s.scorers.length ? `  gols neste jogo: ${s.scorers.map((g) => `${g.name}${g.goals > 1 ? ` (${g.goals})` : ''}`).join(', ')}` : '',
    played && s.after && s.before ? `  posição depois do jogo: ${s.after.position}º (antes ${s.before.position}º)` : '',
  ];
  return out.filter(Boolean);
}

export function duelFactPack(c: MatchContext, news: RealNews[]): string {
  const m = c.match;
  const played = m.played && m.homeGoals !== null;
  const lines = [
    `Competição: ${c.division}, rodada ${m.round}${m.date ? `, ${fmtDate(m.date)}` : ''} (liga virtual do Soccer Manager, ${c.size} clubes na divisão)`,
    played ? `Resultado final: ${m.home} ${m.homeGoals} x ${m.awayGoals} ${m.away}` : `Jogo ainda não disputado: ${m.home} (mandante) x ${m.away}`,
    ...sideFacts('Mandante', c.home, played),
    ...sideFacts('Visitante', c.away, played),
    c.h2h.length ? `Confrontos anteriores nesta temporada: ${c.h2h.map((x) => `${x.home} ${x.homeGoals}x${x.awayGoals} ${x.away}`).join('; ')}` : 'Primeiro confronto entre eles nesta temporada',
    c.favorite ? `Favorito pela campanha: ${c.favorite === 'home' ? m.home : m.away}` : 'Sem favorito claro pela campanha',
    played && c.upset ? 'O resultado foi zebra (o favorito não venceu)' : '',
    c.leaderBefore ? `Líder da divisão antes da rodada: ${c.leaderBefore}` : '',
    ...c.facts.map((f) => `Fato: ${f}`),
  ];
  const real = news
    .flatMap((n) => n.matches.filter((x) => x.smClubId === m.homeId || x.smClubId === m.awayId).map((x) => `Notícia real (${n.source}): "${cleanHeadline(n.title)}" — ${x.player} está no elenco do ${x.club} na liga`))
    .slice(0, 4);
  if (real.length) lines.push('Futebol real (jogadores destes elencos no noticiário de verdade):', ...real);
  return lines.filter(Boolean).join('\n');
}

const STYLE =
  'Você é o repórter do Donos da Bola, página de resenha de uma liga virtual do Soccer Manager entre amigos, publicada num grupo de WhatsApp. ' +
  'Escreva em português do Brasil, com o tom de páginas como Que Jogada e Tudo é Futebol: direto, provocativo, engraçado, sem ofender ninguém e sem palavrão. ' +
  'Use SOMENTE os fatos do pacote. Não invente números, placares, jogadores, lesões, declarações ou notícias. Todo número que você escrever precisa estar no pacote. ' +
  'Cada pergunta precisa citar um fato concreto do pacote (posição, sequência, artilheiro, gol do jogo, reforço, fala real, notícia real) e ser difícil de responder com "vamos ver". ' +
  'Frases curtas, linguagem de torcedor e de resenha de boteco. Proibido tom de entrevista coletiva ou de consultoria: nada de "priorizar", "ajuste", "criar oportunidades", "manter a consistência", "o que precisa mudar". Prefira cutucadas diretas, ironia e comparação. ' +
  'A pergunta vem logo depois da marcação do técnico: comece direto, sem saudação nem interjeição ("Alô", "E aí", "Fala"). ' +
  'Nunca repita a mesma ideia nas perguntas. Não use @ nem nomes de técnicos: o app coloca a marcação. Não use hashtags. Pode usar *negrito* do WhatsApp com moderação. ' +
  'Responda só com JSON.';

interface DuelOut {
  headline: string;
  intro: string;
  cta?: string;
  home: string[] | string;
  away: string[] | string;
}

export async function gptDuel(
  ctx: AppContext,
  leagueId: string,
  view: LeagueView,
  matchId: string,
  mode: DuelMode,
  quotes: DuelQuote[],
  news: RealNews[],
  avoid: string[] = [],
  memory: string[] = [],
): Promise<{ result?: GenResult; note?: string }> {
  const ready = gptTextReady();
  if (!ready.ok) return { note: `GPT indisponível (${ready.reason}); usado o texto das regras.` };
  const found = findMatch(view, matchId);
  if (!found) return {};
  const c = matchContext(view, found.div, found.m, quotes);
  const m = c.match;
  if (mode === 'pos' && !m.played) return {};
  if (mode === 'pre' && m.played) return {};
  const memTxt = memory.length ? `\n\nMEMÓRIA DA LIGA (já publicado sobre estes clubes/técnicos; pode retomar com "semana passada..." quando fizer sentido, sem inventar nada além disto):\n${memory.map((x) => `- ${x}`).join('\n')}` : '';
  const pack = duelFactPack(c, news) + memTxt;
  const task =
    mode === 'pos'
      ? 'Entrevista PÓS-JOGO. headline: manchete curta (até 70 caracteres) com o fato mais forte do resultado. intro: 2 frases contando o que aconteceu e o que muda na tabela ou na sequência. ' +
        'home: UMA pergunta para o técnico do mandante; away: UMA pergunta para o técnico do visitante. Quem venceu recebe ironia sobre o próximo passo; quem perdeu recebe cobrança sobre o erro.'
      : 'Entrevista PRÉ-JOGO. headline: manchete curta (até 70 caracteres) com o que está em jogo. intro: 2 frases sobre o momento dos dois times e o que vale o jogo. ' +
        'home: UMA pergunta para o técnico do mandante; away: UMA pergunta para o técnico do visitante. Provoque com a campanha, a sequência, o artilheiro, o reforço ou a notícia real do elenco.';
  // ângulos sorteados a cada geração, para o tom não ficar sempre igual
  const ANGLES = ['ironia fina', 'comparação cruel entre os dois', 'profecia de resenha (o que o grupo vai falar se perder)', 'cobrança da diretoria imaginária', 'número que dói', 'zoeira com a torcida', 'pergunta de sim ou não que encurrala', 'desafio direto ao rival', 'lembrar o último vexame ou a última glória', 'tom de narrador de TV exagerado'];
  const picks = [...ANGLES].sort(() => Math.random() - 0.5).slice(0, 2);
  const avoidTxt = avoid.length ? `\n\nJÁ USADO RECENTEMENTE (não repita essas frases, estruturas nem piadas; escreva diferente):\n${avoid.slice(0, 25).map((x) => `- ${x.slice(0, 140)}`).join('\n')}` : '';
  let out: DuelOut;
  try {
    const r = await gptJson<DuelOut>(ctx, leagueId, {
      instructions: `${STYLE}\nFormato: {"headline": string, "intro": string, "home": [string], "away": [string], "cta": string}`,
      input: `${task} cta: UMA frase final curta (até 130 caracteres) e provocativa chamando os DOIS técnicos para responder no grupo, citando ${c.home.tag} e ${c.away.tag} exatamente assim, com 1 emoji; ligada a este confronto (posição, sequência, rivalidade ou resultado), nunca genérica como "responde aqui". Ângulos desta vez: ${picks.join(' e ')}.\n\nPACOTE DE FATOS:\n${pack}${avoidTxt}`,
      purpose: mode === 'pos' ? 'entrevista_pos' : 'entrevista_pre',
    });
    out = r.data;
  } catch (e) {
    return { note: `${(e as Error).message} Usado o texto das regras.` };
  }
  const clean = (s: unknown) => (typeof s === 'string' ? s.replace(/^[\s❓•-]+/, '').trim() : '');
  const hq = (Array.isArray(out.home) ? out.home : [out.home]).map(clean).filter(Boolean).slice(0, 1);
  const aq = (Array.isArray(out.away) ? out.away : [out.away]).map(clean).filter(Boolean).slice(0, 1);
  const headline = clean(out.headline).replace(/^\*|\*$/g, '');
  const intro = clean(out.intro);
  if (!headline || !intro || !hq.length || !aq.length) return { note: 'O GPT devolveu a entrevista incompleta; usado o texto das regras.' };
  const tagsOk = (t: string) => [c.home.tag, c.away.tag].every((g) => !g.startsWith('@') || t.includes(g));
  const ctaRaw = clean(out.cta);
  const cta = ctaRaw && ctaRaw.length <= 180 && tagsOk(ctaRaw) ? ctaRaw : duelCta(c.home.tag, c.away.tag, mode, avoid);
  const all = [headline, intro, ...hq, ...aq, cta].join('\n');
  const nums = strayNumbers(pack, all);
  if (nums.length) return { note: `O GPT citou números que não estão nos dados (${nums.join(', ')}); usado o texto das regras.` };
  const tags = [c.home.tag, c.away.tag];
  if (strayMentions(tags, all).length) return { note: 'O GPT marcou alguém fora do confronto; usado o texto das regras.' };

  const q = (tag: string, s: string) => (tag.startsWith('@') ? `❓ ${tag}, ${lowerStart(s)}` : `❓ ${s}`);
  const header =
    mode === 'pos'
      ? `*${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}* · rodada ${m.round} da ${c.division}`
      : `*${m.home}* (${c.home.row?.position ?? '?'}º) × *${m.away}* (${c.away.row?.position ?? '?'}º) · rodada ${m.round} da ${c.division}${m.date ? ` · ${fmtDate(m.date)}` : ''}`;
  const body =
    `⚔️ *CARA A CARA · ${mode === 'pos' ? 'PÓS-JOGO' : 'PRÉ-JOGO'}*\n` +
    `*${headline}*\n${header}\n\n${intro}\n\n` +
    `🎙️ *${m.home}*\n${hq.map((s) => q(c.home.tag, s)).join('\n')}\n\n` +
    `🎙️ *${m.away}*\n${aq.map((s) => q(c.away.tag, s)).join('\n')}\n\n` +
    cta;
  return {
    result: {
      ok: true,
      title: `${mode === 'pos' ? 'Pós-jogo' : 'Pré-jogo'}: ${headline}`,
      body,
      questions: { [c.home.tag]: hq.map((s) => q(c.home.tag, s).slice(2)), [c.away.tag]: aq.map((s) => q(c.away.tag, s).slice(2)) },
      data: { match: m.smId, mode, facts: c.facts, gpt: true, headline, home: c.home.row, away: c.away.row, quotes: [c.home.quote?.id, c.away.quote?.id].filter(Boolean) },
      missing: [],
    },
  };
}

export { cleanHeadline };

/* ---------- Futebol real × liga ---------- */

interface NewsOut {
  headline: string;
  comment: string;
  question: string;
}

/** Post de uma notícia real ligada ao elenco de um técnico da liga, redigido pelo GPT. */
export async function gptNews(ctx: AppContext, leagueId: string, view: LeagueView, base: GenResult, n: { title: string; url: string; source: string; matches: Array<{ player: string; smClubId: string; club: string }> }): Promise<{ result?: GenResult; note?: string }> {
  const ready = gptTextReady();
  if (!ready.ok || !base.ok) return { note: ready.reason ? `GPT indisponível (${ready.reason}); usado o texto das regras.` : undefined };
  const m = n.matches[0]!;
  const coach = who(view, m.smClubId, m.club);
  const row = view.divisions.flatMap((d) => d.standings.map((r) => ({ r, d: d.name }))).find((x) => x.r.smClubId === m.smClubId);
  const pack = [
    `Notícia real (${n.source}): "${cleanHeadline(n.title)}"`,
    `Na liga virtual do Soccer Manager, ${m.player} está no elenco do ${m.club}${coach.startsWith('@') ? ' (o app marca o técnico)' : ''}.`,
    row ? `${m.club} na liga: ${row.r.position}º da ${row.d} com ${row.r.points} pontos em ${row.r.played} jogos, últimos 5: ${row.r.form.slice(-5).join('')}` : '',
    ...n.matches.slice(1, 3).map((x) => `Também citado na notícia: ${x.player}, do elenco do ${x.club} na liga`),
  ].filter(Boolean).join('\n');
  let out: NewsOut;
  try {
    const r = await gptJson<NewsOut>(ctx, leagueId, {
      instructions: `${STYLE}\nFormato: {"headline": string, "comment": string, "question": string}`,
      input: 'Post "Futebol real × Soccer Manager". headline: manchete curta (até 70 caracteres) juntando a notícia real com o time da liga. comment: 1 ou 2 frases ligando a notícia ao momento do time na liga, com humor. question: 1 pergunta provocativa para o técnico desse elenco.\n\nPACOTE DE FATOS:\n' + pack,
      purpose: 'futebol_real',
      maxTokens: 600,
    });
    out = r.data;
  } catch (e) {
    return { note: `${(e as Error).message} Usado o texto das regras.` };
  }
  const headline = String(out.headline ?? '').trim().replace(/^\*|\*$/g, '');
  const comment = String(out.comment ?? '').trim();
  const question = String(out.question ?? '').trim().replace(/^[❓\s]+/, '');
  if (!headline || !comment || !question) return { note: 'O GPT devolveu o post incompleto; usado o texto das regras.' };
  const all = `${headline}\n${comment}\n${question}`;
  if (strayNumbers(pack, all).length || strayMentions([coach], all).length) return { note: 'O GPT saiu dos fatos da notícia; usado o texto das regras.' };
  const q = coach.startsWith('@') ? `${coach}, ${lowerStart(question)}` : question;
  return {
    result: {
      ...base,
      title: `Futebol real: ${headline}`,
      body:
        `🌍 *FUTEBOL REAL × SOCCER MANAGER*\n*${headline}*\n\n📰 ${n.source}: "${cleanHeadline(n.title)}"\n🔗 ${n.url}` +
        `\n\n⚽ ${comment}\n\n❓ ${q}` +
        `\n\n_Notícia do futebol real, da fonte acima. Não muda rating no jogo; o Insider só cruza com os elencos da liga._`,
      questions: { [coach]: [q] },
      data: { ...base.data, gpt: true, headline },
    },
  };
}
