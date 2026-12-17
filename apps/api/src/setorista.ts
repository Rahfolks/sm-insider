import { headToHead, lastPlayedRound, nextRound, roundMatches, type DivisionView, type LeagueView, type Match } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { clicheHits } from './engagement.js';
import { gptJson, gptTextReady, strayMentions, strayNumbers } from './gptText.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Plantão do Setorista por confronto: um boato inventado (e avisado como tal) para CADA jogo da rodada,
 * sempre partindo de fatos reais do confronto (tabela, sequência, gols, jogo do turno, último resultado).
 * Cada confronto recebe um ângulo diferente e pode ser refeito sozinho. Nada de vida pessoal: só futebol e liga.
 */

export interface Rumor { matchId: string; target: string; tag: string; manchete: string; boato: string; cred: number; angle: string }

export const ANGLES = [
  { key: 'audio', tag: 'ÁUDIO VAZADO', hint: 'um áudio vazado do técnico dizendo algo arrogante ou desesperado sobre o confronto' },
  { key: 'promessa', tag: 'PROMESSA', hint: 'uma promessa absurda que o técnico teria feito se perder (ou se ganhar) este jogo' },
  { key: 'reuniao', tag: 'REUNIÃO DE EMERGÊNCIA', hint: 'a diretoria imaginária convocando reunião de emergência por causa deste jogo' },
  { key: 'espiao', tag: 'ESPIONAGEM', hint: 'um técnico pego espionando o treino/escalação do rival' },
  { key: 'liga', tag: 'PEDIDO À LIGA', hint: 'um pedido absurdo feito à organização da liga por causa do confronto (adiar, mudar regra, trocar juiz)' },
  { key: 'supersticao', tag: 'SUPERSTIÇÃO', hint: 'uma superstição ou ritual ridículo que o técnico adotou para este jogo' },
  { key: 'treino', tag: 'TREINO SECRETO', hint: 'um treino secreto com método ridículo, inspirado num número real do time' },
  { key: 'declaracao', tag: 'DECLARAÇÃO POLÊMICA', hint: 'uma frase arrogante que o técnico teria dito sobre o rival, usando a tabela' },
  { key: 'aposta', tag: 'APOSTA', hint: 'uma aposta humilhante que os dois técnicos teriam feito entre si' },
  { key: 'escalacao', tag: 'ESCALAÇÃO VAZADA', hint: 'uma escalação vazada com uma decisão absurda motivada pelo momento do time' },
] as const;

const FORM = (f: string[]) => f.slice(-5).map((x) => (x === 'W' ? 'V' : x === 'D' ? 'E' : x === 'L' ? 'D' : x)).join('');
const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : null);

/** Fatos reais de um confronto, para o boato não inventar números. */
export function matchFacts(div: DivisionView, m: Match, tag: (cid: string) => string): string[] {
  const L: string[] = [];
  const row = (id: string) => div.standings.find((r) => r.smClubId === id);
  L.push(`Confronto: ${m.home} (mandante, técnico ${tag(m.homeId)}) × ${m.away} (visitante, técnico ${tag(m.awayId)}), rodada ${m.round} da ${div.name}${m.date ? `, dia ${ddmm(m.date)}` : ''}.`);
  for (const [id, name] of [[m.homeId, m.home], [m.awayId, m.away]] as const) {
    const r = row(id);
    if (r) {
      L.push(`${name}: ${r.position}º com ${r.points} pts em ${r.played} jogos (${r.won}V ${r.drawn}E ${r.lost}D), ${r.gf} gols marcados e ${r.ga} sofridos${r.form.length ? `, últimos jogos ${FORM(r.form as string[])} (V vitória, E empate, D derrota)` : ''}.`);
      if (r.position === 1) L.push(`${name} é o LÍDER da ${div.name}.`);
      if (r.position === div.standings.length) L.push(`${name} é o LANTERNA da ${div.name}.`);
    }
    const last = div.matches.filter((x) => x.played && (x.homeId === id || x.awayId === id)).sort((a, b) => b.round - a.round)[0];
    if (last) {
      const home = last.homeId === id;
      const gf = (home ? last.homeGoals : last.awayGoals) ?? 0, ga = (home ? last.awayGoals : last.homeGoals) ?? 0;
      L.push(`Último jogo do ${name}: ${gf > ga ? 'venceu' : gf < ga ? 'perdeu' : 'empatou'} ${gf}×${ga} contra o ${home ? last.away : last.home} (rodada ${last.round}).`);
    }
  }
  const h = row(m.homeId), a = row(m.awayId);
  if (h && a) L.push(`Diferença na tabela: ${Math.abs(h.points - a.points)} pts entre os dois.`);
  for (const x of headToHead(div, m.homeId, m.awayId)) L.push(`Já se enfrentaram nesta temporada (rodada ${x.round}): ${x.home} ${x.homeGoals}×${x.awayGoals} ${x.away}.`);
  return L;
}

/** Boato de reserva (sem GPT), com fatos do próprio confronto. */
export function ruleRumor(div: DivisionView, m: Match, angle: (typeof ANGLES)[number], tag: (cid: string) => string, seed = Math.random()): Rumor {
  const row = (id: string) => div.standings.find((r) => r.smClubId === id);
  const h = row(m.homeId), a = row(m.awayId);
  const worse = h && a ? (h.position > a.position ? 'home' : 'away') : 'home';
  const W = worse === 'home' ? { id: m.homeId, name: m.home, r: h } : { id: m.awayId, name: m.away, r: a };
  const B = worse === 'home' ? { id: m.awayId, name: m.away, r: a } : { id: m.homeId, name: m.home, r: h };
  const up = (s: string) => s.toLocaleUpperCase('pt-BR');
  const T = tag(W.id), R = tag(B.id);
  const p = W.r ? `${W.r.position}º` : 'lá embaixo';
  const lib: Record<string, Array<[string, string]>> = {
    audio: [[`Vazou áudio de ${T} no vestiário: "o ${B.name} tá ${B.r ? `${B.r.position}º` : 'na frente'} por sorte, e sorte acaba". O ${W.name} é ${p}.`, `${up(W.name)}: "SORTE ACABA"`]],
    promessa: [[`${T} teria prometido devolver o salário imaginário da temporada se perder para o ${B.name}. A diretoria já fez as contas: ${W.r?.ga ?? 0} gols sofridos não pagam nem o café.`, `${up(W.name)} APOSTA O SALÁRIO`]],
    reuniao: [[`A diretoria do ${W.name} (${p}) marcou reunião de emergência antes do ${B.name}. Pauta única: "quem deixou o ${R} ficar acima da gente?".`, `CRISE: REUNIÃO NO ${up(W.name)}`]],
    espiao: [[`Funcionário do ${W.name} foi flagrado com binóculo no CT do ${B.name}. ${T} nega: "estava só observando pássaros".`, `${up(W.name)} PEGO ESPIONANDO`]],
    liga: [[`${T} protocolou pedido à liga para adiar o jogo contra o ${B.name} "até o time entender o esquema". Pedido em análise eterna.`, `${up(W.name)} PEDE ADIAMENTO`]],
    supersticao: [[`${T} vai assistir ao ${W.name} × ${B.name} de costas e de meia trocada. Diz que foi assim que ganhou o último jogo.`, `${up(W.name)} APELA PRA MANDINGA`]],
    treino: [[`Treino secreto no ${W.name}: ${T} botou a defesa de ${W.r?.ga ?? 0} gols sofridos pra treinar a semana inteira contra cones. Os cones venceram.`, `CONES HUMILHAM ${up(W.name)}`]],
    declaracao: [[`${R} teria dito que o ${W.name} "é ${p} porque a tabela não tem mais casas pra baixo". ${T} ainda não respondeu.`, `"NÃO TEM MAIS CASA PRA BAIXO"`]],
    aposta: [[`${T} e ${R} fecharam aposta: quem perder troca a foto do perfil pelo escudo do rival por uma semana.`, `APOSTA: PERDEDOR VESTE A CAMISA`]],
    escalacao: [[`Escalação vazada do ${W.name}: ${T} vai com cinco zagueiros contra o ${B.name}. O sexto fica de olho no ${R}.`, `${up(W.name)} VEM COM 5 ZAGUEIROS`]],
  };
  const [boato, manchete] = lib[angle.key]![Math.floor(seed * lib[angle.key]!.length)]!;
  return { matchId: m.smId, target: W.id, tag: angle.tag, manchete, boato, cred: Math.floor(seed * 7), angle: angle.key };
}

type Gen = { manchete: string; boato: string; target: 'mandante' | 'visitante'; cred: number };

async function gptRumors(ctx: AppContext, leagueId: string, div: DivisionView, ms: Array<{ m: Match; angle: (typeof ANGLES)[number] }>, tag: (cid: string) => string, avoid: string[]): Promise<{ list: Array<Rumor | null>; note?: string }> {
  const ready = gptTextReady();
  if (!ready.ok) return { list: ms.map(() => null), note: `GPT indisponível (${ready.reason}); usado o texto das regras.` };
  const packs = ms.map(({ m, angle }, i) => ({ i, m, angle, facts: matchFacts(div, m, tag) }));
  const tags = [...new Set(ms.flatMap(({ m }) => [tag(m.homeId), tag(m.awayId)]))];
  const input =
    packs.map((p) => `### JOGO ${p.i + 1} · ângulo: ${p.angle.tag} (${p.angle.hint})\n${p.facts.join('\n')}`).join('\n\n') +
    (avoid.length ? `\n\nJÁ USADO (não repita frases, piadas, estruturas nem palavras-chave):\n${avoid.slice(0, 24).map((x) => `- ${x.slice(0, 160)}`).join('\n')}` : '');
  try {
    const r = await gptJson<{ jogos: Gen[] }>(ctx, leagueId, {
      purpose: 'setorista',
      maxTokens: 1600,
      instructions:
        'Você é o setorista de tabloide mais venenoso do Donos da Bola, liga de Soccer Manager entre amigos num grupo de WhatsApp. Escreve o PLANTÃO DO SETORISTA: um BOATO INVENTADO por jogo da rodada, no espírito de tabloide sensacionalista inglês, em português do Brasil. ' +
        'Cada boato é ficção assumida (o post avisa que é zoeira), mas PARTE de um fato real do pacote daquele jogo (posição, sequência, gols sofridos, último resultado, jogo do turno, diferença de pontos) e inventa só a reação absurda, seguindo o ÂNGULO indicado para o jogo. ' +
        'NÃO escreva aviso de ficção, "zoeira", "boato inventado" ou "é brincadeira" dentro do boato: o post já avisa uma vez no topo; o boato tem de soar como furo de tabloide, sério e exagerado. Cite os dois técnicos quando der e termine com uma alfinetada direta. Regras: só futebol e liga, nada de vida pessoal, família, aparência ou ofensa; todo número que aparecer tem de estar no pacote daquele jogo; cite pelo menos um técnico com o @ exatamente como no pacote; não use o nome de jogadores; cada jogo com estrutura, verbo de abertura e piada diferentes dos outros; nada de clichê ("hora da verdade", "mostra quem manda", "promete pegar fogo", "clássico", "jogo de seis pontos", "bora", "responde no grupo"). ' +
        'Formato JSON: {"jogos":[{"manchete": manchete de tabloide em CAIXA ALTA, até 48 caracteres, com trocadilho ou exagero, "boato": 1 ou 2 frases (até 240 caracteres), "target": "mandante" ou "visitante" (quem é o alvo principal), "cred": 1 a 10 (credibilidade do boato, quanto mais absurdo menor)}] na mesma ordem dos jogos}.',
      input,
    });
    const jogos = Array.isArray(r.data.jogos) ? r.data.jogos : [];
    const list = packs.map((p) => {
      const g = jogos[p.i];
      if (!g || typeof g.manchete !== 'string' || typeof g.boato !== 'string') return null;
      const manchete = g.manchete.trim().replace(/^["“]|["”]$/g, '').toLocaleUpperCase('pt-BR').slice(0, 60);
      const boato = g.boato
        .trim()
        .replace(/^["“]|["”]$/g, '')
        // tira aviso de ficção repetido no fim (o post já avisa no topo)
        .replace(/([.!?])\s*(?:é\s+)?(?:(?:pura|só|tudo)\s+)?(?:ficção|zoeira|boato inventado|brincadeira)[^.!?]{0,40}[.!]*\s*$/i, '$1')
        .trim();
      const facts = p.facts.join('\n');
      const all = `${manchete}\n${boato}`;
      if (!manchete || boato.length < 30 || boato.length > 320) return null;
      if (strayNumbers(facts, all).length || strayMentions(tags, all).length || clicheHits(all).length) return null;
      if (![tag(p.m.homeId), tag(p.m.awayId)].some((t) => all.includes(t))) return null;
      const target = g.target === 'visitante' ? p.m.awayId : p.m.homeId;
      return { matchId: p.m.smId, target, tag: p.angle.tag, manchete, boato, cred: Math.min(9, Math.max(0, Math.round(Number(g.cred) || 3) - 1)), angle: p.angle.key } as Rumor;
    });
    return { list, ...(list.some((x) => !x) ? { note: 'Alguns boatos saíram do roteiro (número inventado ou clichê) e foram trocados pelo texto das regras.' } : {}) };
  } catch (e) {
    return { list: ms.map(() => null), note: `${(e as Error).message} Usado o texto das regras.` };
  }
}

/** Rodadas disponíveis: a próxima (padrão) e a última disputada. */
export function roundsOf(div: DivisionView) {
  const nr = nextRound(div), lr = lastPlayedRound(div);
  return [...new Set([nr, lr].filter((x): x is number => x !== null))];
}

export function setoristaBody(divName: string, round: number, items: Array<Rumor & { home: string; away: string }>) {
  const credLabel = (c: number) => `${'🟥'.repeat(c + 1)}${'⬜'.repeat(9 - c)} ${c + 1}/10`;
  return (
    `🚨 *PLANTÃO DO SETORISTA* · ${divName} · Rodada ${round}\n_Boatos 100% inventados a partir de fatos reais da rodada. Qualquer semelhança com a realidade é zoeira._\n\n` +
    items.map((i) => `⚔️ *${i.home} × ${i.away}*\n📢 *${i.manchete}*\n${i.boato}\n🧪 Credibilidade: ${credLabel(i.cred)}`).join('\n\n') +
    `\n\n🎙️ *Direito de resposta*: desmente, confirma ou piora? 👇`
  );
}

export function registerSetorista(app: FastifyInstance, ctx: AppContext) {
  const load = async (id: string) => {
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view: LeagueView = await loadLeagueView(ctx, league);
    const coaches = await coachIndex(ctx, id);
    return { league, view, coaches };
  };
  const divOf = (view: LeagueView, name: string) => {
    const d = view.divisions.find((x) => x.name === name) ?? (view.divisions.length === 1 ? view.divisions[0] : undefined);
    if (!d) throw new HttpError(400, 'Escolha a divisão.');
    return d;
  };

  /** Confrontos da rodada por divisão (próxima rodada por padrão). */
  app.get('/leagues/:id/setorista', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const { view, coaches } = await load(id);
    const out = new Set(view.optOutClubs ?? []);
    return {
      divisions: view.divisions.map((d) => {
        const rounds = roundsOf(d);
        return {
          name: d.name,
          rounds: rounds.map((r) => ({
            round: r,
            played: roundMatches(d, r).every((m) => m.played),
            matches: roundMatches(d, r).map((m) => ({ id: m.smId, home: m.home, away: m.away, homeId: m.homeId, awayId: m.awayId, date: m.date, played: m.played, score: m.played ? `${m.homeGoals}×${m.awayGoals}` : null, homeCoach: coaches.get(m.homeId)?.name ?? null, awayCoach: coaches.get(m.awayId)?.name ?? null, optOut: out.has(m.homeId) || out.has(m.awayId) })),
          })),
        };
      }),
    };
  });

  /** Gera boatos para os jogos pedidos (todos da rodada ou um só, para refazer), cada um com um ângulo diferente. */
  app.post('/leagues/:id/setorista/rumors', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ division: z.string().max(80), round: z.number().int().min(1).max(99), matchIds: z.array(z.string().max(40)).min(1).max(12), avoid: z.array(z.string().max(400)).max(30).default([]), usedAngles: z.array(z.string().max(20)).max(20).default([]) }).parse(req.body ?? {});
    const { view, coaches } = await load(id);
    const div = divOf(view, b.division);
    const out = new Set(view.optOutClubs ?? []);
    const ms = roundMatches(div, b.round).filter((m) => b.matchIds.includes(m.smId) && !out.has(m.homeId) && !out.has(m.awayId));
    if (!ms.length) throw new HttpError(400, 'Nenhum confronto disponível (técnico pediu para não ser citado?).');
    const tag = (cid: string) => {
      const n = coaches.get(cid)?.name;
      return n ? `@${n}` : 'o técnico';
    };
    // ângulos diferentes por jogo, evitando os já usados nos outros confrontos
    const pool = [...ANGLES].sort(() => Math.random() - 0.5);
    const fresh = pool.filter((a) => !b.usedAngles.includes(a.key));
    const pick = (i: number) => (fresh[i] ?? pool[i % pool.length])!;
    const assigned = ms.map((m, i) => ({ m, angle: pick(i) }));
    const g = await gptRumors(ctx, id, div, assigned, tag, b.avoid);
    const rumors = assigned.map(({ m, angle }, i) => ({ ...(g.list[i] ?? ruleRumor(div, m, angle, tag)), home: m.home, away: m.away, gpt: !!g.list[i] }));
    return { rumors, note: g.note ?? null };
  });

  /** Monta o post do Plantão com os boatos escolhidos (texto editável) e a arte de tabloide. */
  app.post('/leagues/:id/setorista/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const item = z.object({ matchId: z.string().max(40), target: z.string().max(40), tag: z.string().max(40), manchete: z.string().trim().min(3).max(80), boato: z.string().trim().min(10).max(400), cred: z.number().int().min(0).max(9), angle: z.string().max(20).optional() });
    const b = z.object({ division: z.string().max(80), round: z.number().int().min(1).max(99), items: z.array(item).min(1).max(8) }).parse(req.body ?? {});
    const { league, view, coaches } = await load(id);
    const div = divOf(view, b.division);
    const ms = new Map(roundMatches(div, b.round).map((m) => [m.smId, m] as const));
    const items = b.items.flatMap((it) => {
      const m = ms.get(it.matchId);
      return m ? [{ ...it, angle: it.angle ?? '', home: m.home, away: m.away, homeId: m.homeId, awayId: m.awayId }] : [];
    });
    if (!items.length) throw new HttpError(400, 'Confrontos não encontrados nessa rodada.');
    const body = setoristaBody(div.name, b.round, items);
    const coachIds = [...new Set(items.flatMap((i) => [coaches.get(i.homeId)?.id, coaches.get(i.awayId)?.id]).filter(Boolean))];
    const saved = await saveContent(ctx, league, {
      program: 'setorista_fake',
      scope: { division: div.name },
      tone: 'humoristico',
      title: `Plantão do Setorista · ${div.name} · Rodada ${b.round}`,
      body,
      data: { round: b.round, division: div.name, fake: true, tabloid: true, items: items.map((i) => ({ club: i.target, tag: i.tag, text: i.boato, manchete: i.manchete, cred: i.cred, matchId: i.matchId, homeId: i.homeId, awayId: i.awayId, home: i.home, away: i.away })), topic: { key: `setorista:${div.name}:${b.round}`, title: `Plantão do Setorista · Rodada ${b.round}`, kind: 'setorista', coachIds } },
      missing: [],
      actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, view).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });
}
