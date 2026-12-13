import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { contactIndex } from './bolao.js';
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

