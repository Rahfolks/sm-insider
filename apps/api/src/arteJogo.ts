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
    if (gptTextReady().ok) {
      const pack = duelFactPack(c, []);
      for (let attempt = 0; attempt < 2 && !gen; attempt++) {
        try {
          const r = await gptJson<{ headline: string; intro: string; home: string[]; away: string[]; cta: string }>(ctx, id, {
            instructions:
              'Você é o repórter mais venenoso do Donos da Bola, resenha de uma liga virtual do Soccer Manager entre amigos (grupo de WhatsApp). Monta a capa do jogo e faz PERGUNTAS SEPARADAS para cada técnico, em português do Brasil. ' +
              (mode === 'pos'
                ? 'PÓS-JOGO: quem venceu leva ironia (pose, sorte, o que vem pela frente, a tabela); quem perdeu leva cobrança sem dó (o placar, a sequência, a posição, a vergonha no grupo). Empate: os dois na berlinda. '
                : 'PRÉ-JOGO: pressão máxima em cada técnico antes do jogo: a posição na tabela, a sequência, os gols sofridos, o jogo do turno, quem é favorito e quem tem medo. Jogue um contra o outro. ') +
              'Cada pergunta é dirigida a UM técnico, usa um fato concreto e DIFERENTE do pacote, é curta (até 160 caracteres), encurrala e não dá para responder com "vamos ver". Nada de tom de coletiva ("como avalia", "o que espera", "qual a expectativa"), nada de começar com o nome do técnico (o app marca), nada de clichê ("hora da verdade", "mostra quem manda", "promete", "clássico", "jogo de seis pontos", "bora", "responde no grupo"). ' +
              'Só futebol e liga: sem ofensa pessoal, vida pessoal ou palavrão. Use SOMENTE os fatos do pacote; todo número precisa estar no pacote. ' +
              'Responda só com JSON: {"headline": manchete de capa até 55 caracteres, de impacto, sem @ e sem nome de técnico, "intro": 1 frase debochada sobre o jogo, "home": [2 perguntas ao técnico do mandante], "away": [2 perguntas ao técnico do visitante], "cta": 1 frase final com 1 emoji, citando ' + [homeTag, awayTag].join(' e ') + ', com um desafio específico deste confronto}',
            input: `${mode === 'pos' ? `Resultado: ${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}.` : `Jogo ainda não disputado: ${m.home} (mandante) × ${m.away}.`} Técnico do mandante: ${homeTag}. Técnico do visitante: ${awayTag}.${b.headline ? ` A manchete já foi escolhida pelo editor: "${b.headline}".` : ''}\n\nPACOTE DE FATOS:\n${pack}${b.avoid.length ? `\n\nJÁ USADO (não repita perguntas, piadas nem estruturas):\n${b.avoid.map((x) => `- ${x.slice(0, 200)}`).join('\n')}` : ''}`,
            purpose: 'arte_jogo',
            maxTokens: 800,
          });
          const clean = (x: unknown) => (typeof x === 'string' ? x.replace(/^[\s❓•-]+/, '').replace(/^\*|\*$/g, '').trim() : '');
          const q: Qs = {
            headline: clean(r.data.headline),
            intro: clean(r.data.intro),
            home: (Array.isArray(r.data.home) ? r.data.home : []).map(clean).filter(Boolean).slice(0, 2),
            away: (Array.isArray(r.data.away) ? r.data.away : []).map(clean).filter(Boolean).slice(0, 2),
            cta: clean(r.data.cta),
          };
          const all = [q.headline, q.intro, ...q.home, ...q.away, q.cta].join('\n');
          const check = `${pack}\n${b.headline ?? ''}`;
          if (!q.home.length || !q.away.length || !q.intro || !q.cta) continue;
          if (strayNumbers(check, all).length || strayMentions(tags, all).length || clicheHits(all).length) continue;
          gen = q;
        } catch (e) {
          note = `${(e as Error).message} Usei as perguntas padrão.`;
          break;
        }
      }
      if (!gen && !note) note = 'O GPT saiu dos fatos do jogo (número inventado ou clichê); usei as perguntas padrão.';
    } else note = 'GPT indisponível; usei as perguntas padrão.';
    if (!gen) gen = ruleQuestions(mode, m.home, m.away, m.homeGoals, m.awayGoals, homeTag, awayTag);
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

const PRE_HOME = ['jogar em casa e não ganhar vira o quê: azar ou incompetência com plateia?', 'se perder pro visitante no seu campo, aceita devolver a chave do estádio pro grupo?'];
const PRE_AWAY = ['vai sair de casa pra buscar ponto ou pra fazer turismo?', 'se tomar sacode fora, a desculpa vai ser o gramado ou a escalação?'];
const POS_WIN = ['ganhar esse jogo foi mérito ou o adversário que facilitou?', 'quanto tempo dura essa pose até o próximo tropeço?'];
const POS_LOSE = ['qual é a desculpa oficial: escalação, juiz ou o servidor do SM?', 'o rival vai ganhar um print desse placar. Vai responder ou mudar de assunto?'];
const POS_DRAW = ['esse empate tem cara de alívio ou de vergonha?', 'quem saiu mais incomodado com esse placar: você ou o rival?'];

/** Perguntas padrão (sem GPT), uma linha de ataque para cada lado. */
export function ruleQuestions(mode: 'pre' | 'pos', home: string, away: string, hg: number | null, ag: number | null, homeTag: string, awayTag: string): Qs {
  const t = `${homeTag.startsWith('@') ? homeTag : home} × ${awayTag.startsWith('@') ? awayTag : away}`;
  if (mode === 'pre') return { headline: `${home} × ${away}: quem vai sair zoado?`, intro: `Hoje tem ${home} × ${away}, e o grupo já escolheu de quem vai rir.`, home: PRE_HOME, away: PRE_AWAY, cta: `${t}: quem não responder antes do apito já entra perdendo 🎙️` };
  const draw = hg === ag;
  const homeWon = (hg ?? 0) > (ag ?? 0);
  return {
    headline: draw ? `${home} e ${away} ficam no ${hg}×${ag}` : `${homeWon ? home : away} passa por cima`,
    intro: `Fim de papo: ${home} ${hg}×${ag} ${away}.`,
    home: draw ? POS_DRAW : homeWon ? POS_WIN : POS_LOSE,
    away: draw ? POS_DRAW : homeWon ? POS_LOSE : POS_WIN,
    cta: `${t}: quem fugir da pergunta assina o atestado 🎙️`,
  };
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
