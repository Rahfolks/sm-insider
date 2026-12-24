import { findMatch, matchContext } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { stripLead } from './cupInterview.js';
import { clicheHits } from './engagement.js';
import { gptJson, gptTextReady, strayMentions, strayNumbers } from './gptText.js';
import { lowerStart } from './gptWriter.js';
import { duelFactPack } from './gptWriter.js';
import { loadLeagueView } from './leagueView.js';
import { coachQuotes } from './quotes.js';
import type { LeagueRow } from './sync.js';

/*
 * Arte do jogo: capa provocativa de pré ou pós-jogo, pronta para mandar no grupo.
 * Manchete curta e legenda pelo GPT (com os fatos do jogo), foto gerada com as cores dos clubes.
 * Vira rascunho na Fila; só vai para o grupo quando você publica.
 */
export function registerArteJogo(app: FastifyInstance, ctx: AppContext) {
  app.post('/leagues/:id/arte-jogo', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ matchId: z.string().min(1).max(40), headline: z.string().trim().max(80).optional(), avoid: z.array(z.string().max(300)).max(20).default([]), style: z.enum(['partida', 'capa']).default('partida') }).parse(req.body);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const f = findMatch(view, b.matchId);
    if (!f) throw new HttpError(404, 'Jogo não encontrado.');
    const m = f.m;
    const played = m.played && m.homeGoals !== null;
    const mode = played ? 'pos' : 'pre';
    const c = matchContext(view, f.div, m, await coachQuotes(ctx, id, view));
    const tags = [c.home.tag, c.away.tag].filter((t) => t.startsWith('@'));

    let headline = b.headline || '';
    let gen: Qs | null = null;
    let note: string | null = null;
    const homeTag = c.home.tag, awayTag = c.away.tag;
    // Perguntas já feitas nesta rodada (outros jogos e versões anteriores deste): nenhuma pode se repetir.
    const used = [...b.avoid.map(bareQuestion), ...(await roundQuestions(ctx, id, view, m.round))].filter(Boolean);
    if (gptTextReady().ok) {
      const pack = [duelFactPack(c, []), ...(played ? await reportFacts(ctx, id, m) : [])].join('\n');
      const avoid = [...used];
      for (let attempt = 0; attempt < 3 && !gen; attempt++) {
        try {
          const r = await gptJson<{ headline: string; intro: string; home: string | string[]; away: string | string[]; cta: string }>(ctx, id, {
            instructions:
              'Você é um amigo zoeiro do grupo de WhatsApp do Donos da Bola, liga virtual do Soccer Manager entre amigos. Vai fazer UMA pergunta para cada técnico do confronto, em português do Brasil, do jeito que um brasileiro escreve no zap: natural, curto, com ironia, como quem cutuca um amigo. ' +
              (mode === 'pos'
                ? 'PÓS-JOGO: quem venceu leva ironia em cima de um detalhe do jogo (quem decidiu, quem foi mal mesmo vencendo, a tabela agora); quem perdeu leva cutucada direta num detalhe que dói (quem falhou, o placar, o que o rival fez). Empate: os dois na berlinda, cada um por um motivo diferente. '
                : 'PRÉ-JOGO: cutuque cada técnico antes do jogo com um fato dele: posição, sequência, gols sofridos, o jogo do turno, quem é favorito. Jogue um contra o outro. ') +
              'Regras: (1) a pergunta do mandante e a do visitante usam fatos DIFERENTES e estruturas DIFERENTES; (2) cite nomes de jogadores e detalhes do pacote em vez de falar genérico; (3) até 140 caracteres, sem precisar abrir com o fato seguido de dois-pontos; (4) nada de vocabulário de jornalista ou de coletiva ("como avalia", "o que espera", "expectativa", "o que faltou", "mérito", "dá para"), nada de bordão repetido ("pose", "posar", "diretoria imaginária", "vergonha no grupo", "sim ou não", "desculpa oficial", "atestado", "defendam no grupo", "quem leva a melhor", "próximo rival", "hora da verdade", "promete", "clássico", "bora", "microfone"); (5) não comece com o nome do técnico nem com saudação (o app marca); (6) se uma pergunta já está na lista JÁ USADO, não repita a ideia, o fato nem o começo dela. ' +
              'Exemplos só de TOM (não copie): "Thuram fez o que quis na sua zaga. Tinha alguém marcando ele ou foi no esquema cada um por si?" / "Três jogos sem vencer e agora pega o líder fora. Vai jogar por uma bola ou já tá conformado?" ' +
              'Só futebol e liga: sem ofensa pessoal, vida pessoal ou palavrão. Use SOMENTE os fatos do pacote; todo número precisa estar no pacote. ' +
              'Responda só com JSON: {"headline": manchete de capa até 55 caracteres, de impacto, sem @ e sem nome de técnico, "intro": 1 frase curta e debochada sobre o jogo, "home": 1 pergunta ao técnico do mandante, "away": 1 pergunta ao técnico do visitante, "cta": 1 frase final curta com 1 emoji, citando ' + [homeTag, awayTag].join(' e ') + ', puxando um detalhe deste jogo (sem "defendam no grupo")}',
            input: `${mode === 'pos' ? `Resultado: ${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}.` : `Jogo ainda não disputado: ${m.home} (mandante) × ${m.away}.`} Técnico do mandante: ${homeTag}. Técnico do visitante: ${awayTag}.${b.headline ? ` A manchete já foi escolhida pelo editor: "${b.headline}".` : ''}\n\nPACOTE DE FATOS:\n${pack}${avoid.length ? `\n\nJÁ USADO NESTA RODADA (não repita ideia, fato, piada nem começo):\n${avoid.slice(-30).map((x) => `- ${x.slice(0, 200)}`).join('\n')}` : ''}`,
            purpose: 'arte_jogo',
            maxTokens: 600,
          });
          const clean = (x: unknown) => (typeof x === 'string' ? x.replace(/^[\s❓•-]+/, '').replace(/^\*|\*$/g, '').trim() : '');
          const one = (x: unknown) => clean(Array.isArray(x) ? x[0] : x);
          const q: Qs = { headline: clean(r.data.headline), intro: clean(r.data.intro), home: [one(r.data.home)].filter(Boolean), away: [one(r.data.away)].filter(Boolean), cta: clean(r.data.cta) };
          if (!q.home.length || !q.away.length || !q.intro || !q.cta) continue;
          const all = [q.headline, q.intro, ...q.home, ...q.away, q.cta].join('\n');
          const check = `${pack}\n${b.headline ?? ''}`;
          if (strayNumbers(check, all).length || strayMentions(tags, all).length || clicheHits(all).length) continue;
          const bad = [...q.home, ...q.away].filter((x) => genericHits(x).length || x.length > 170);
          const rep = [...q.home, ...q.away].filter((x) => repeats(x, avoid));
          if (genericHits(q.cta).length || bad.length || rep.length || repeats(q.home[0]!, q.away)) {
            avoid.push(...bad, ...rep);
            continue;
          }
          gen = q;
        } catch (e) {
          note = `${(e as Error).message} Usei as perguntas padrão.`;
          break;
        }
      }
      if (!gen && !note) note = 'O GPT repetiu pergunta ou saiu dos fatos; usei as perguntas padrão (sem repetir as da rodada).';
    } else note = 'GPT indisponível; usei as perguntas padrão.';
    if (!gen) gen = ruleQuestions(mode, m.home, m.away, m.homeGoals, m.awayGoals, homeTag, awayTag, m.smId, used);
    if (!headline) headline = gen.headline.slice(0, 80);
    const caption = questionsCaption(gen, m.home, m.away, homeTag, awayTag);

    const saved = await saveContent(ctx, league, {
      program: 'arte_jogo',
      scope: { matchId: m.smId, mode },
      tone: 'provocativo',
      title: headline,
      body: caption,
      data: { plain: true, match: m.smId, mode, headline, style: b.style, ...(b.style === 'partida' ? { partida: await partidaInfo(ctx, id, m) } : {}) },
      missing: [],
      actorId: u.id,
    });
    const art = await createArtwork(ctx, league, saved.id, view, { ai: false });
    return { id: saved.id, url: art.signedUrl, headline, caption, mode, note: note ?? art.ai ?? null };
  });
}

type Qs = { headline: string; intro: string; home: string[]; away: string[]; cta: string };

/** Legenda com perguntas separadas para cada técnico (sem repetir o nome depois da marcação). */
export function questionsCaption(q: Qs, home: string, away: string, homeTag: string, awayTag: string) {
  const ask = (t: string, x: string) => (t.startsWith('@') ? `❓ ${t}, ${lowerStart(stripLead(t, x))}` : `❓ ${stripLead(t, x)}`);
  return [
    q.intro,
    '',
    `🎙️ *${home}*${homeTag.startsWith('@') ? ` · ${homeTag}` : ''}`,
    ...q.home.map((x) => ask(homeTag, x)),
    '',
    `🎙️ *${away}*${awayTag.startsWith('@') ? ` · ${awayTag}` : ''}`,
    ...q.away.map((x) => ask(awayTag, x)),
    '',
    q.cta,
  ].join('\n');
}

// Perguntas padrão (sem GPT): várias opções por situação, sorteadas por jogo e sem repetir as já usadas na rodada.
const PRE_HOME = [
  'jogar em casa e não ganhar vai ter que explicar como?',
  'se o visitante sair daí com ponto, você muda alguma coisa ou finge que foi azar?',
  'em casa não tem desculpa de viagem. Vai pra cima desde o começo ou vai esperar o erro deles?',
  'qual jogador seu você confia de olho fechado pra decidir esse?',
  'perder em casa pra esse time, como é que você ia encarar o grupo depois?',
];
const PRE_AWAY = [
  'vai lá buscar ponto ou só cumprir tabela?',
  'fora de casa o seu time costuma sumir. Dessa vez vai ser diferente por quê?',
  'empate fora já tá bom pra você ou vai arriscar?',
  'se tomar gol cedo, tem plano B ou é rezar?',
  'quem do seu time vai fazer a diferença lá dentro, se é que alguém vai?',
];
const POS_WIN = [
  'ganhou, beleza. Mas teve algum momento que você achou que ia dar ruim?',
  'quem foi o cara desse jogo pra você? E não vale falar o óbvio.',
  'essa vitória foi do seu time ou foi o adversário que ajudou bastante?',
  'vai comemorar ou já tá olhando quem vem na próxima?',
  'deu pra dormir tranquilo ou ficou alguma coisa engasgada desse jogo?',
];
const POS_LOSE = [
  'em que momento você percebeu que não ia dar?',
  'qual jogador seu deveria pedir desculpa pro grupo depois dessa?',
  'mexeu certo no jogo ou foi assistindo o placar acontecer?',
  'o rival vai mandar print disso a semana inteira. Tem resposta ou vai ficar quieto?',
  'foi o time que jogou mal ou a escalação que já começou errada?',
];
const POS_DRAW = [
  'esse empate te deixou mais aliviado ou mais irritado?',
  'faltou o quê pra transformar esse ponto em três?',
  'se fosse pra trocar um jogador seu por um deles depois desse jogo, quem seria?',
  'quem saiu mais incomodado desse placar, você ou ele?',
  'empate em casa ou fora, pra você esse ponto vale o quê na tabela?',
];
const CTAS = [
  '{t}: o placar já falou, agora é com vocês 👀',
  '{t}: quem responder primeiro ganha a moral da rodada 🔥',
  '{t}: tô esperando a versão de cada um 🍿',
  '{t}: um de vocês vai ter que engolir esse resultado 😏',
];

function pick(pool: string[], seed: string, avoid: string[]) {
  let h = 0;
  for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  for (let i = 0; i < pool.length; i++) {
    const x = pool[(h + i) % pool.length]!;
    if (!repeats(x, avoid)) return x;
  }
  return pool[h % pool.length]!;
}

/** Perguntas padrão (sem GPT), uma por técnico, diferentes entre si e das já usadas na rodada. */
export function ruleQuestions(mode: 'pre' | 'pos', home: string, away: string, hg: number | null, ag: number | null, homeTag: string, awayTag: string, seed = '', avoid: string[] = []): Qs {
  const t = `${homeTag.startsWith('@') ? homeTag : home} e ${awayTag.startsWith('@') ? awayTag : away}`;
  const draw = hg === ag;
  const homeWon = (hg ?? 0) > (ag ?? 0);
  const poolH = mode === 'pre' ? PRE_HOME : draw ? POS_DRAW : homeWon ? POS_WIN : POS_LOSE;
  const poolA = mode === 'pre' ? PRE_AWAY : draw ? POS_DRAW : homeWon ? POS_LOSE : POS_WIN;
  const qh = pick(poolH, `${seed}h`, avoid);
  const qa = pick(poolA, `${seed}a`, [...avoid, qh]);
  const cta = pick(CTAS, seed, []).replace('{t}', t);
  if (mode === 'pre') return { headline: `${home} × ${away}: quem vai sair zoado?`, intro: `Hoje tem ${home} × ${away}, e o grupo já escolheu de quem vai rir.`, home: [qh], away: [qa], cta };
  return {
    headline: draw ? `${home} e ${away} ficam no ${hg}×${ag}` : `${homeWon ? home : away} passa por cima`,
    intro: `Fim de papo: ${home} ${hg}×${ag} ${away}.`,
    home: [qh],
    away: [qa],
    cta,
  };
}

/** Termos genéricos e bordões que já cansaram no grupo. */
const GENERIC = [
  /\bpos(e|ar|ando|ou)\b/i, /diretoria imagin/i, /vergonha no grupo/i, /defend(a|am|er) no grupo/i, /sim ou n[aã]o/i, /desculpa oficial/i, /atestado/i,
  /m[eé]rito/i, /como (voc[eê] )?avalia/i, /o que (voc[eê] )?espera/i, /expectativa/i, /o que faltou/i, /j[aá] d[aá] (pra|para)/i, /quem leva a melhor/i,
  /pr[oó]ximo rival/i, /\bpromet/i, /cl[aá]ssico/i, /seis pontos/i, /venham? (debater|acertar|defender)/i, /emoldur/i, /desfile/i,
];
export const genericHits = (t: string) => GENERIC.filter((r) => r.test(t)).map((r) => r.source);

const STOP = new Set('para pelo pela pelos pelas como mais menos esse essa isso este esta isto aquele quem qual quais voce você vocês seus suas sobre ainda depois antes porque porquê quando onde entre time jogo vai foi tem ter está esta estava ficou fica'.split(' '));
const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9º ]+/g, ' ').split(/\s+/).filter(Boolean);
const keyWords = (t: string) => new Set(norm(t).filter((w) => w.length >= 4 && !STOP.has(w)));

/** Mesma ideia ou mesmo começo de uma pergunta já feita. */
export function repeats(q: string, list: string[]) {
  const a = keyWords(q);
  const head = norm(q).slice(0, 3).join(' ');
  return list.some((x) => {
    if (!x) return false;
    if (norm(x).slice(0, 3).join(' ') === head && head.split(' ').length === 3) return true;
    const b2 = keyWords(x);
    if (!a.size || !b2.size) return false;
    let inter = 0;
    a.forEach((w) => b2.has(w) && inter++);
    return inter / Math.min(a.size, b2.size) >= 0.6;
  });
}

/** Tira o ❓ e a marcação do técnico, deixando só a pergunta. */
export const bareQuestion = (l: string) => l.replace(/^[\s❓•-]+/, '').replace(/^@[^,:?]{1,40}[,:]\s*/, '').trim();

/** Perguntas já publicadas ou em rascunho para os jogos desta rodada (arte do jogo e pós/pré-jogo). */
async function roundQuestions(ctx: AppContext, leagueId: string, view: Awaited<ReturnType<typeof loadLeagueView>>, round: number) {
  try {
    const ids = view.divisions.flatMap((d) => d.matches.filter((x) => x.round === round).map((x) => x.smId));
    if (!ids.length) return [];
    const { data } = await ctx.db.from('content_items').select('body').eq('league_id', leagueId).in('scope->>matchId', ids).order('created_at', { ascending: false }).limit(80);
    return (data ?? []).flatMap((r) => String(r.body ?? '').split('\n').filter((l) => l.trim().startsWith('❓')).map(bareQuestion)).filter(Boolean).slice(0, 60);
  } catch {
    return [];
  }
}

/** Números do relatório oficial do SM (posse, chutes, gols, notas) para perguntas com detalhe do jogo. */
async function reportFacts(ctx: AppContext, leagueId: string, m: { smId: string; home: string; away: string; homeId: string; awayId: string }) {
  const out: string[] = [];
  try {
    const fix = Number(m.smId);
    if (!Number.isFinite(fix)) return out;
    const [{ data: rep }, { data: ps }] = await Promise.all([
      ctx.db.from('match_reports').select('data').eq('league_id', leagueId).eq('sm_fix_id', fix).maybeSingle(),
      ctx.db.from('match_player_stats').select('name,rating,sm_club_id,goals,assists,mom,red,minutes').eq('league_id', leagueId).eq('sm_fix_id', fix),
    ]);
    const d = (rep?.data ?? {}) as { poss?: number[]; shots?: number[]; onTarget?: number[]; goals?: Array<{ mins: string; name: string; side: string }>; red?: number[] };
    if (d.poss?.length === 2) out.push(`Posse de bola: ${m.home} ${d.poss[0]}% x ${d.poss[1]}% ${m.away}`);
    if (d.shots?.length === 2) out.push(`Finalizações: ${m.home} ${d.shots[0]} (${d.onTarget?.[0] ?? '?'} no alvo) x ${d.shots[1]} (${d.onTarget?.[1] ?? '?'} no alvo) ${m.away}`);
    for (const g of d.goals ?? []) out.push(`Gol: ${g.name} (${g.side === 'h' ? m.home : m.away}) aos ${g.mins.replace(/'/g, '')} minutos`);
    const players = (ps ?? []) as Array<{ name: string; rating: number; sm_club_id: string; goals: number; assists: number; mom: boolean; red: number; minutes: number }>;
    const mom = players.find((p) => p.mom);
    if (mom) out.push(`Melhor em campo: ${mom.name} (${mom.sm_club_id === m.homeId ? m.home : m.away}), nota ${mom.rating}`);
    for (const [club, name] of [[m.homeId, m.home], [m.awayId, m.away]] as const) {
      const mine = players.filter((p) => p.sm_club_id === club && p.rating > 0).sort((a, b) => b.rating - a.rating);
      if (!mine.length) continue;
      out.push(`Maior nota do ${name}: ${mine[0]!.name} (${mine[0]!.rating})`);
      const worst = mine[mine.length - 1]!;
      if (worst.rating < mine[0]!.rating) out.push(`Menor nota do ${name}: ${worst.name} (${worst.rating})`);
      for (const p of mine.filter((x) => x.assists > 0)) out.push(`Assistência: ${p.name} (${name}) deu ${p.assists}`);
      for (const p of mine.filter((x) => x.red > 0)) out.push(`Expulso: ${p.name} (${name})`);
    }
  } catch {
    /* sem relatório: fica só o pacote da tabela */
  }
  return out;
}

/** Estádio e público do relatório do SM e fotos dos técnicos (ranking do SM), para a arte no formato da tela de jogo. */
async function partidaInfo(ctx: AppContext, leagueId: string, m: { smId: string; homeId: string; awayId: string; played: boolean }) {
  const out: { venue: string | null; crowd: string | null; poss: [number, number] | null; homePic: string | null; awayPic: string | null } = { venue: null, crowd: null, poss: null, homePic: null, awayPic: null };
  try {
    const fix = Number(m.smId);
    if (m.played && Number.isFinite(fix)) {
      const { data } = await ctx.db.from('match_reports').select('data').eq('league_id', leagueId).eq('sm_fix_id', fix).maybeSingle();
      const d = (data?.data ?? {}) as { stadium?: string; crowd?: string; poss?: unknown[] };
      const ps = (d.poss ?? []).map(Number);
      if (ps.length === 2 && ps.every((x) => Number.isFinite(x)) && ps[0]! + ps[1]! > 0) out.poss = [ps[0]!, ps[1]!];
      if (d.stadium) out.venue = String(d.stadium);
      if (d.crowd) out.crowd = String(d.crowd).replace(/,/g, '.');
    }
    if (!out.venue) {
      const { data } = await ctx.db.from('match_reports').select('data').eq('league_id', leagueId).eq('home_club', m.homeId).not('data->>stadium', 'is', null).order('sm_fix_id', { ascending: false }).limit(1);
      const st = (data?.[0]?.data as { stadium?: string } | undefined)?.stadium;
      if (st) out.venue = String(st);
    }
    const { data: h } = await ctx.db.from('league_history').select('best').eq('league_id', leagueId).maybeSingle();
    const best = (h?.best ?? {}) as { custID?: unknown[]; clubID?: unknown[]; pics?: Record<string, string> };
    (best.clubID ?? []).forEach((club, i) => {
      const pic = best.pics?.[String(best.custID?.[i])] ?? null;
      if (String(club) === m.homeId) out.homePic = pic;
      if (String(club) === m.awayId) out.awayPic = pic;
    });
  } catch {
    /* arte sai sem estádio/foto */
  }
  return out;
}
