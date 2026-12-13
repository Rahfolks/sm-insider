import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { contactIndex } from './bolao.js';
import { decrypt } from './crypto.js';
import { headToHead, positionDelta, type LeagueView } from '@sm/core';
import { saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import type { LeagueRow } from './sync.js';
import { gptJson, gptTextReady } from './gptText.js';
import { loadLeagueView } from './leagueView.js';

/*
 * Termômetro de interação: quanto cada técnico participa do grupo.
 * Só contagens (mensagens por hora, votos, respostas aos posts, palpites do Bolão); nunca o texto.
 * Pesos: responder a um post 3, votar 2, palpitar no Bolão 2, mensagem comum 1 (até 40 por período, para não premiar flood).
 */
export type Tier = 'fogo' | 'ativo' | 'morno' | 'sumido' | 'sem_numero';
export interface CoachEngagement {
  id: string;
  name: string;
  club: string | null;
  smClubId: string | null;
  linked: boolean;
  messages: number;
  replies: number;
  votes: number;
  picks: number;
  mentions: number;
  activeDays: number;
  lastSeen: string | null;
  score: number;
  tier: Tier;
}

export function scoreOf(e: Pick<CoachEngagement, 'messages' | 'replies' | 'votes' | 'picks'>): number {
  return Math.min(e.messages, 40) + e.replies * 3 + e.votes * 2 + e.picks * 2;
}
export function tierOf(score: number, linked: boolean, max: number): Tier {
  if (!linked) return 'sem_numero';
  if (score === 0) return 'sumido';
  const rel = max > 0 ? score / max : 0;
  if (rel >= 0.6) return 'fogo';
  if (rel >= 0.25) return 'ativo';
  return 'morno';
}

async function leagueOf(ctx: AppContext, id: string) {
  return must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
}

export async function engagement(ctx: AppContext, leagueId: string, days: number) {
  const since = new Date(Date.now() - days * 864e5);
  const sinceDay = since.toISOString().slice(0, 10);
  const [coachesR, tenR, contactsR, actR, repR, pollsR, roundsR, pubsR] = await Promise.all([
    ctx.db.from('coaches').select('id,name').eq('league_id', leagueId).eq('active', true),
    ctx.db.from('club_tenures').select('coach_id,clubs(name,sm_club_id)').eq('league_id', leagueId).is('ended_at', null),
    ctx.db.from('coach_contacts').select('coach_id,whatsapp_jid,whatsapp_alt,opt_out,coaches!inner(league_id)').eq('coaches.league_id', leagueId),
    ctx.db.from('wa_activity').select('coach_id,day,messages,sender_hash').eq('league_id', leagueId).gte('day', sinceDay).limit(20000),
    ctx.db.from('wa_messages').select('coach_id,received_at').eq('league_id', leagueId).gte('received_at', since.toISOString()).limit(5000),
    ctx.db.from('wa_polls').select('id').gte('created_at', since.toISOString()).limit(2000),
    ctx.db.from('bolao_rounds').select('id').eq('league_id', leagueId),
    ctx.db.from('content_items').select('body').eq('league_id', leagueId).eq('status', 'published').gte('updated_at', since.toISOString()).limit(400),
  ]);
  const coaches = (coachesR.data ?? []) as Array<{ id: string; name: string }>;
  const club = new Map(((tenR.data ?? []) as unknown as Array<{ coach_id: string; clubs: { name: string; sm_club_id: number } | null }>).map((t) => [t.coach_id, t.clubs]));
  const contacts = (contactsR.data ?? []) as Array<{ coach_id: string; whatsapp_jid: string | null; whatsapp_alt: string | null; opt_out: boolean | null }>;
  const linked = new Set(contacts.filter((c) => (c.whatsapp_jid || c.whatsapp_alt) && !c.opt_out).map((c) => c.coach_id));

  const pollIds = ((pollsR.data ?? []) as Array<{ id: string }>).map((p) => p.id);
  const votes = pollIds.length ? ((await ctx.db.from('wa_poll_votes').select('voter,poll_id').in('poll_id', pollIds)).data ?? []) : [];
  const jids = await contactIndex(ctx, leagueId);
  const roundIds = ((roundsR.data ?? []) as Array<{ id: string }>).map((r) => r.id);
  const picks = roundIds.length ? ((await ctx.db.from('bolao_picks').select('coach_id,updated_at').in('bolao_id', roundIds).gte('updated_at', since.toISOString())).data ?? []) : [];

  const A = (actR.data ?? []) as Array<{ coach_id: string | null; day: string; messages: number; sender_hash: string }>;
  const R = (repR.data ?? []) as Array<{ coach_id: string | null; received_at: string }>;
  const bodies = ((pubsR.data ?? []) as Array<{ body: string }>).map((p) => p.body);

  const rows: CoachEngagement[] = coaches.map((c) => {
    const mine = A.filter((a) => a.coach_id === c.id);
    const reps = R.filter((r) => r.coach_id === c.id);
    const v = (votes as Array<{ voter: string }>).filter((x) => jids.get(x.voter.replace(/:\d+@/, '@'))?.coachId === c.id).length;
    const p = (picks as Array<{ coach_id: string }>).filter((x) => x.coach_id === c.id).length;
    const daysSet = new Set([...mine.map((a) => a.day), ...reps.map((r) => r.received_at.slice(0, 10))]);
    const last = [...daysSet].sort().pop() ?? null;
    const e = { messages: mine.reduce((s, a) => s + a.messages, 0), replies: reps.length, votes: v, picks: p };
    const cl = club.get(c.id) ?? null;
    return { id: c.id, name: c.name, club: cl?.name ?? null, smClubId: cl ? String(cl.sm_club_id) : null, linked: linked.has(c.id), ...e, mentions: bodies.filter((b) => b.includes(`@${c.name}`)).length, activeDays: daysSet.size, lastSeen: last, score: scoreOf(e), tier: 'sumido' as Tier };
  });
  const max = Math.max(0, ...rows.map((r) => r.score));
  for (const r of rows) r.tier = tierOf(r.score, r.linked, max);
  rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const unknownMsgs = A.filter((a) => !a.coach_id).reduce((s, a) => s + a.messages, 0);
  return { days, tracking: A.length > 0 || R.length > 0 || votes.length > 0, rows, unknownMsgs, unknownPeople: new Set(A.filter((a) => !a.coach_id).map((a) => a.sender_hash)).size };
}

const FALLBACK = [
  (t: string, extra: string) => `📢 *CONVOCAÇÃO DA RESENHA*\n\n${t}, o grupo sentiu falta de vocês. ${extra}\n\nQuem aparecer primeiro ganha moral; quem sumir de novo vira pauta da próxima resenha 👀`,
  (t: string, extra: string) => `🚨 *ALERTA DE TÉCNICO SUMIDO*\n\n${t}: a liga continua, a resenha também. ${extra}\n\nResponde aqui que o microfone é de vocês 🎤`,
  (t: string, extra: string) => `👻 *CADÊ VOCÊS?*\n\n${t}, tem gente falando do time de vocês e ninguém pra defender. ${extra}\n\nAparece aqui e manda o recado 🍿`,
];

export function registerEngagement(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/engagement', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const days = Math.min(90, Math.max(3, Number((req.query as { days?: string }).days ?? 14) || 14));
    return engagement(ctx, id, days);
  });

  /** Post para trazer técnicos pouco ativos de volta: provoca cada um pelo momento do clube dele. */
  app.post('/leagues/:id/engagement/call', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ coachIds: z.array(z.string().uuid()).min(1).max(6) }).parse(req.body);
    const league = await leagueOf(ctx, id);
    const view = await loadLeagueView(ctx, league);
    const { data: rows } = await ctx.db.from('club_tenures').select('coach_id,coaches(name),clubs(sm_club_id)').eq('league_id', id).is('ended_at', null).in('coach_id', b.coachIds);
    const people = ((rows ?? []) as unknown as Array<{ coach_id: string; coaches: { name: string } | null; clubs: { sm_club_id: number } | null }>).filter((r) => r.coaches);
    if (!people.length) throw new HttpError(400, 'Nenhum desses técnicos tem clube na liga.');
    const facts = people.map((p) => {
      const sid = String(p.clubs?.sm_club_id ?? '');
      const d = view.divisions.find((x) => x.standings.some((s) => s.smClubId === sid));
      const st = d?.standings.find((s) => s.smClubId === sid);
      const next = d?.matches.filter((m) => !m.played && (m.homeId === sid || m.awayId === sid)).sort((a, z2) => a.round - z2.round)[0];
      const opp = next ? (next.homeId === sid ? next.away : next.home) : null;
      return { name: p.coaches!.name, line: `@${p.coaches!.name}: ${st ? `${st.name}, ${st.position}º da ${d!.name} com ${st.points} pts` : 'clube sem tabela'}${opp ? `; próximo jogo contra ${opp}` : ''}` };
    });
    const tags = facts.map((f) => `@${f.name}`).join(', ');
    let body = '';
    if (gptTextReady().ok) {
      try {
        const r = await gptJson<{ body: string }>(ctx, id, {
          purpose: 'convocacao',
          maxTokens: 500,
          instructions:
            'Você escreve um post curto para o grupo de WhatsApp de uma liga de Soccer Manager chamando de volta técnicos que andam sumidos da conversa. Tom de resenha, provocativo e bem-humorado, NUNCA humilhante nem falando de vida pessoal. Comece com um título em negrito com *asteriscos* e 1 emoji. Depois uma linha por técnico, citando o @nome exatamente como no pacote e provocando pelo momento do clube dele (posição, próximo adversário). Termine com uma frase curta chamando todos a responder. Máximo 600 caracteres. Não invente fatos. Responda {"body": "..."}.',
          input: `Técnicos:\n${facts.map((f) => f.line).join('\n')}`,
        });
        const t = r.data.body?.trim();
        if (t && facts.every((f) => t.includes(`@${f.name}`))) body = t.slice(0, 900);
      } catch {
        /* reserva abaixo */
      }
    }
    if (!body) {
      const extra = facts.map((f) => f.line.replace(/^@[^:]+: /, `${f.line.split(':')[0]}, `)).join('. ');
      body = FALLBACK[Math.floor(Math.random() * FALLBACK.length)]!(tags, `${extra}.`);
    }
    const saved = await saveContent(ctx, league, {
      program: 'post_stat',
      scope: {},
      tone: 'provocativo',
      title: `Convocação: ${facts.map((f) => f.name).join(', ')}`.slice(0, 160),
      body,
      data: { plain: true, topic: { key: `convocacao:${b.coachIds.sort().join(',')}`, title: 'Convocação de técnicos sumidos', kind: 'convocacao', coachIds: b.coachIds, players: [], line: body.slice(0, 200) } },
      missing: [],
      actorId: u.id,
    });
    return { id: saved.id, body };
  });
}



/* ---------- Mensagens individuais (grupo e privado) ---------- */

/** Frases batidas que deixam a provocação com cara de robô: se aparecerem, o texto é refeito. */
export const CLICHES = [
  /sentiu (sua |a sua )?falta/i, /cad[eê] (voc[eê]|vc)/i, /aparece a[ií]/i, /d[aá] (um |o )?sinal de vida/i, /sumid[oa]/i, /fantasma/i,
  /microfone/i, /\bbora\b/i, /resenha t[aá] (fria|parada)/i, /o grupo (t[aá]|est[aá]) esperando/i, /n[aã]o deixa(r)? barato/i,
  /vem pro jogo/i, /entra na (conversa|resenha)/i, /saudade/i, /chegou a hora/i, /mostra(r)? quem manda/i, /hora da verdade/i,
  /(conta|diz|escreve|crava|fala|responde)( a[ií]| l[aá])? no grupo/i, /deixa (o |teu |seu )?palpite/i, /qual (é|e) (o |teu |seu )?plano/i, /d[aá] (teu|seu) palpite/i,
];
export const clicheHits = (t: string) => CLICHES.filter((r) => r.test(t)).map((r) => r.source);

interface CoachFacts { id: string; name: string; lines: string[] }

/** Pacote de fatos concretos de cada técnico: é daqui que sai a originalidade (números, nomes, contradições). */
export function coachFacts(view: LeagueView, coach: { id: string; name: string; smClubId: string | null }, e: CoachEngagement | undefined, coachBySmId: Map<string, string>): CoachFacts {
  const L: string[] = [];
  const sid = coach.smClubId ?? '';
  const d = view.divisions.find((x) => x.standings.some((r) => r.smClubId === sid));
  const st = d?.standings.find((r) => r.smClubId === sid);
  if (d && st) {
    const leader = d.standings[0]!;
    const above = d.standings.find((r) => r.position === st.position - 1);
    const below = d.standings.find((r) => r.position === st.position + 1);
    L.push(`Clube: ${st.name}, ${st.position}º de ${d.standings.length} na ${d.name}, ${st.points} pts em ${st.played} jogos (${st.won}V ${st.drawn}E ${st.lost}D), gols ${st.gf} a favor e ${st.ga} contra.`);
    if (st.form.length) L.push(`Últimos resultados (antigo→recente): ${st.form.join(' ')}.`);
    if (st.position > 1) L.push(`A ${leader.points - st.points} pts do líder ${leader.name}${coachBySmId.get(leader.smClubId) ? ` (@${coachBySmId.get(leader.smClubId)})` : ''}.`);
    if (above) L.push(`Logo acima: ${above.name} com ${above.points} pts${coachBySmId.get(above.smClubId) ? ` (@${coachBySmId.get(above.smClubId)})` : ''}.`);
    if (below) L.push(`Logo abaixo, encostando: ${below.name} com ${below.points} pts${coachBySmId.get(below.smClubId) ? ` (@${coachBySmId.get(below.smClubId)})` : ''}.`);
    const delta = positionDelta(d, sid);
    if (delta) L.push(delta > 0 ? `Subiu ${delta} posição(ões) na última rodada.` : `Caiu ${-delta} posição(ões) na última rodada.`);
    const mine = d.matches.filter((m) => m.homeId === sid || m.awayId === sid);
    const last = mine.filter((m) => m.played).sort((a, b) => b.round - a.round)[0];
    if (last && last.homeGoals !== null && last.awayGoals !== null) {
      const home = last.homeId === sid;
      const gf = home ? last.homeGoals : last.awayGoals, ga = home ? last.awayGoals : last.homeGoals;
      const opp = home ? last.away : last.home, oppId = home ? last.awayId : last.homeId;
      L.push(`Último jogo (rodada ${last.round}): ${gf > ga ? 'venceu' : gf < ga ? 'perdeu para' : 'empatou com'} ${opp}${coachBySmId.get(oppId) ? ` (@${coachBySmId.get(oppId)})` : ''} por ${gf} a ${ga}.`);
    }
    const next = mine.filter((m) => !m.played).sort((a, b) => a.round - b.round)[0];
    if (next) {
      const home = next.homeId === sid;
      const oppId = home ? next.awayId : next.homeId, opp = home ? next.away : next.home;
      const op = d.standings.find((r) => r.smClubId === oppId);
      const h = headToHead(d, sid, oppId).filter((m) => m.played);
      const w = h.filter((m) => (m.homeId === sid ? m.homeGoals! > m.awayGoals! : m.awayGoals! > m.homeGoals!)).length;
      const l = h.filter((m) => (m.homeId === sid ? m.homeGoals! < m.awayGoals! : m.awayGoals! < m.homeGoals!)).length;
      L.push(`Próximo jogo (rodada ${next.round}, ${home ? 'em casa' : 'fora'}): contra ${opp}${op ? `, ${op.position}º` : ''}${coachBySmId.get(oppId) ? ` (@${coachBySmId.get(oppId)})` : ''}${h.length ? `; no confronto direto: ${w}V ${h.length - w - l}E ${l}D` : ''}.`);
    }
    const top = d.players.filter((p) => p.smClubId === sid && p.goals > 0).sort((a, b) => b.goals - a.goals)[0];
    if (top) L.push(`Artilheiro do time: ${top.name} com ${top.goals} gols em ${top.games} jogos.`);
  }
  if (e) {
    L.push(`No grupo (últimos dias): ${e.messages} mensagens, ${e.replies} respostas a posts, ${e.votes} votos em enquete, ${e.picks} palpites no Bolão; foi marcado ${e.mentions} vezes nos posts.`);
    if (e.mentions > 0 && e.replies === 0) L.push(`Foi marcado ${e.mentions} vezes e não respondeu nenhuma.`);
    if (e.votes > 0 && e.messages === 0) L.push('Vota nas enquetes mas não escreve uma palavra.');
    if (e.lastSeen) L.push(`Última mensagem: ${e.lastSeen.split('-').reverse().join('/')}.`);
    else L.push('Nenhuma mensagem no período.');
  }
  return { id: coach.id, name: coach.name, lines: L };
}

const VOICE = `Você é o redator mais venenoso (e engraçado) de uma liga de Soccer Manager entre amigos no WhatsApp. Escreve como narrador de rádio debochado misturado com o amigo que zoa no bar: ironia afiada, comparação inesperada, exagero cômico, frase curta que dá coceira de responder.
O OBJETIVO é cutucar o orgulho do técnico até ele não aguentar e vir se defender. Relatório educado não serve.
REGRAS:
- Cada mensagem usa pelo menos DOIS fatos concretos do pacote daquele técnico e transforma esses fatos em zoeira (não em resumo). Ex. de transformação: "23 gols sofridos" vira uma imagem absurda sobre a defesa; "votou 10 vezes e não escreveu nada" vira piada sobre o silêncio; "artilheiro com 2 gols" vira ironia sobre o ataque.
- Pode usar outro técnico do pacote (o adversário, o vizinho de tabela) para provocar: "o @fulano já tá contando os pontos".
- O FINAL é uma provocação específica: aposta, previsão debochada, comparação, desafio com consequência. PROIBIDO terminar pedindo para "contar/dizer/escrever/cravar no grupo", "deixa teu palpite", "qual é o plano" ou qualquer convite genérico.
- Proibido: clichês ("sentiu falta", "cadê você", "aparece aí", "sinal de vida", "sumido", "fantasma", "microfone", "bora", "saudade", "não deixa barato", "hora da verdade", "mostra quem manda", "entra na resenha"). Proibido começar com "E aí".
- Nenhuma estrutura pode se repetir entre os técnicos: abertura e fechamento diferentes em cada um (um abre com número seco, outro com pergunta retórica, outro com uma manchete inventada em CAIXA ALTA, outro narrando como locutor, outro falando como se fosse o adversário).
- Não repita a mesma imagem, metáfora ou palavra de efeito em dois técnicos (ex.: "catraca", "aposto"), nem a mesma abertura no privado (não comece todos com "Vi que").
- Zoeira só sobre futebol, a liga e a participação no grupo. Nada de aparência, família, trabalho, dinheiro, política, religião, palavrão ou ofensa pessoal.
- Não invente fatos. Se o pacote não tem, não use.
- No máximo 1 emoji por mensagem (pode ser nenhum).
FORMATOS:
- "group": para o grupo, cita o técnico como @Nome exatamente como no pacote, até 260 caracteres, público e afiado (a plateia do grupo tem que rir).
- "dm": para o privado, segunda pessoa (sem @), tom de cúmplice que entrega a fofoca: "tão falando que...", "vi que...", mais pessoal, até 320 caracteres, terminando com uma provocação que só se resolve ele indo responder no grupo (sem usar as frases proibidas).
Responda {"items": [{"id": "...", "group": "...", "dm": "..."}]}.`;

export async function writeCallouts(ctx: AppContext, leagueId: string, packs: CoachFacts[]) {
  const input = packs.map((p) => `TÉCNICO id=${p.id} nome=@${p.name}\n${p.lines.map((l) => `- ${l}`).join('\n')}`).join('\n\n');
  type Out = { items?: Array<{ id: string; group?: string; dm?: string }> };
  let r = await gptJson<Out>(ctx, leagueId, { purpose: 'convocacao-individual', maxTokens: 1800, instructions: VOICE, input });
  const bad = (r.data.items ?? []).filter((it) => clicheHits(`${it.group ?? ''} ${it.dm ?? ''}`).length || !(it.group ?? '').includes('@'));
  if (bad.length) {
    const why = bad.map((b) => `id=${b.id}: ${clicheHits(`${b.group} ${b.dm}`).join(', ') || 'faltou o @Nome'}`).join('; ');
    const again = await gptJson<Out>(ctx, leagueId, { purpose: 'convocacao-individual', maxTokens: 1800, instructions: VOICE, input: `${input}\n\nRefaça SOMENTE estes, sem os clichês apontados e com fatos mais específicos: ${why}` });
    const fix = new Map((again.data.items ?? []).map((x) => [x.id, x]));
    r = { ...r, data: { items: (r.data.items ?? []).map((x) => fix.get(x.id) ?? x) } };
  }
  return (r.data.items ?? []).map((x) => ({ id: x.id, group: (x.group ?? '').trim().slice(0, 400), dm: (x.dm ?? '').trim().slice(0, 500) }));
}

export function registerCallouts(app: FastifyInstance, ctx: AppContext) {
  /** Uma provocação por técnico, em duas versões: grupo (com @) e privado. */
  app.post('/leagues/:id/engagement/messages', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ coachIds: z.array(z.string().uuid()).min(1).max(8), days: z.number().int().min(3).max(90).default(14) }).parse(req.body);
    if (!gptTextReady().ok) throw new HttpError(503, 'A IA de texto está desligada; sem ela as mensagens sairiam genéricas.');
    const league = await leagueOf(ctx, id);
    const [view, eng, idx] = await Promise.all([loadLeagueView(ctx, league), engagement(ctx, id, b.days), (await import('./central.js')).coachIndex(ctx, id)]);
    const bySm = new Map([...idx].map(([sm, c]) => [sm, c.name]));
    const packs = b.coachIds.map((cid) => eng.rows.find((r) => r.id === cid)).filter((r): r is CoachEngagement => !!r).map((r) => coachFacts(view, r, r, bySm));
    if (!packs.length) throw new HttpError(400, 'Nenhum desses técnicos está ativo na liga.');
    const out = await writeCallouts(ctx, id, packs);
    const { data: dms } = await ctx.db.from('engagement_dms').select('coach_id,sent_at').eq('league_id', id).in('coach_id', b.coachIds).gte('sent_at', new Date(Date.now() - 7 * 864e5).toISOString());
    return {
      items: packs.map((p) => {
        const o = out.find((x) => x.id === p.id);
        const row = eng.rows.find((r) => r.id === p.id)!;
        const lastDm = (dms ?? []).filter((x) => x.coach_id === p.id).map((x) => x.sent_at as string).sort().pop() ?? null;
        return { coachId: p.id, name: p.name, club: row.club, group: o?.group ?? '', dm: o?.dm ?? '', canDm: row.linked, lastDm, facts: p.lines.slice(0, 4) };
      }),
    };
  });

  /** Junta as provocações escolhidas num post do grupo (vai para a Fila). */
  app.post('/leagues/:id/engagement/group', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ title: z.string().trim().max(80).default(''), items: z.array(z.object({ coachId: z.string().uuid(), text: z.string().trim().min(5).max(400) })).min(1).max(8) }).parse(req.body);
    const league = await leagueOf(ctx, id);
    const body = `${b.title ? `*${b.title}*\n\n` : ''}${b.items.map((i) => i.text).join('\n\n')}`;
    const saved = await saveContent(ctx, league, {
      program: 'post_stat', scope: {}, tone: 'provocativo', title: `Convocação: ${b.items.length} técnico(s)`, body,
      data: { plain: true, topic: { key: `convocacao:${b.items.map((i) => i.coachId).sort().join(',')}:${Date.now()}`, title: 'Convocação', kind: 'convocacao', coachIds: b.items.map((i) => i.coachId), players: [], line: body.slice(0, 200) } },
      missing: [], actorId: u.id,
    });
    return { id: saved.id, body };
  });

  /** Manda a mensagem no privado do técnico pelo WhatsApp da liga. Um por técnico a cada 20 horas. */
  app.post('/leagues/:id/engagement/dm', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ coachId: z.string().uuid(), text: z.string().trim().min(5).max(600) }).parse(req.body);
    if (ctx.wa.status().state !== 'connected') throw new HttpError(409, 'WhatsApp desconectado. Reconecte em Ajustes › WhatsApp.');
    const { data: c } = await ctx.db.from('coach_contacts').select('whatsapp_jid,whatsapp_alt,opt_out,coaches!inner(league_id,name)').eq('coach_id', b.coachId).eq('coaches.league_id', id).maybeSingle();
    if (!c || !(c.whatsapp_jid || c.whatsapp_alt)) throw new HttpError(400, 'Esse técnico não tem número vinculado.');
    if (c.opt_out) throw new HttpError(403, 'Esse técnico pediu para não receber mensagens do app.');
    const { data: recent } = await ctx.db.from('engagement_dms').select('sent_at').eq('league_id', id).eq('coach_id', b.coachId).gte('sent_at', new Date(Date.now() - 20 * 3600e3).toISOString()).limit(1);
    if (recent?.length) throw new HttpError(429, 'Já foi uma mensagem no privado para esse técnico nas últimas 20 horas.');
    let jid = '';
    try {
      jid = decrypt((c.whatsapp_jid ?? c.whatsapp_alt) as string, ctx.env.APP_ENCRYPTION_KEY).replace(/:\d+@/, '@');
    } catch {
      throw new HttpError(500, 'Não consegui ler o número desse técnico. Vincule de novo em Liga › Treinadores.');
    }
    const sent = await ctx.wa.sendText(jid, b.text);
    must(await ctx.db.from('engagement_dms').insert({ league_id: id, coach_id: b.coachId, sent_by: u.id, chars: b.text.length, wa_message_id: sent.messageId }), 'registro');
    return { ok: true };
  });
}
