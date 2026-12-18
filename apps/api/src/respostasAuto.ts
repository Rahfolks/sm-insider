import { createHash } from 'node:crypto';
import { contactIndex } from './bolao.js';
import { coachIndex } from './central.js';
import { activity, must, type AppContext } from './context.js';
import { saveContent } from './content.js';
import { nextAllowed } from './resenhaAuto.js';
import type { LeagueRow } from './sync.js';

/*
 * Respostas automáticas no grupo oficial (liga com auto_respostas ligado):
 *  1) Voto de técnico do confronto numa enquete do app → parcial provocando o rival.
 *  2) Técnico do confronto responde (citando) um post do app → o app devolve a fala para o rival.
 * Proteções: só técnicos do próprio jogo, uma vez por técnico e post, no máximo 2 parciais por enquete
 * e 30 min entre elas, 8 respostas automáticas por dia, nada entre 23h e 9h, fala pesada não é repassada.
 * O envio passa pelo publicador (trava do grupo oficial, limite diário e botão de pânico valem).
 */

const MAX_PER_DAY = 8;
const hash = (s: string) => parseInt(createHash('sha1').update(s).digest('hex').slice(0, 8), 16);
const pick = <T>(a: T[], seed: string) => a[hash(seed) % a.length]!;
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export type Stance = 'selfPraise' | 'selfBlame' | 'praiseRival' | 'blameRival' | 'neutral';
const POS = /(merito|aula|estrela|reacao|foi melhor|merecia mais|sabe o que faz|depende)/;
const NEG = /(pontaria|apagao|escalacao|castigo|relaxou|ja tava perdido|nao soube|culpa|azar)/;

/** O que o voto do técnico diz sobre ele e sobre o rival. */
export function stanceOf(option: string, me: string, rival: string | null): Stance {
  const o = norm(option);
  const mine = o.includes(norm(me)), his = rival ? o.includes(norm(rival)) : false;
  if (mine) return NEG.test(o) && !POS.test(o) ? 'selfBlame' : 'selfPraise';
  if (his) return NEG.test(o) && !POS.test(o) ? 'blameRival' : 'praiseRival';
  return 'neutral';
}

const VOTE_LINES: Record<Stance, Array<(c: string, opt: string, r: string) => string>> = {
  selfPraise: [(c, o) => `🪞 ${c} votou em “${o}”. Votou em si mesmo, claro.`, (c, o) => `🪞 ${c} cravou “${o}”. Autoestima em dia.`],
  selfBlame: [(c, o) => `🫡 ${c} votou em “${o}”. Assumiu a culpa em público. Respeito.`],
  praiseRival: [(c, o, r) => `🏳️ ${c} votou em “${o}”. Deu o braço a torcer pro ${r}.`],
  blameRival: [(c, o, r) => `🎯 ${c} votou em “${o}”. Jogou a culpa no ${r}.`],
  neutral: [(c, o) => `🧱 ${c} votou em “${o}”. Em cima do muro.`, (c, o) => `🧱 ${c} foi de “${o}”. Não quis se comprometer.`],
};

export function parcialBody(head: string, votes: Array<{ coach: string; option: string; rival: string | null }>, missing: string[], counts: Array<{ option: string; votes: number }>, seed: string) {
  const lines = votes.map((v) => pick(VOTE_LINES[stanceOf(v.option, v.coach, v.rival)], seed + v.coach)(`@${v.coach}`, v.option, v.rival ? `@${v.rival}` : 'rival'));
  const miss = missing.length ? `\n${missing.map((m) => `@${m}`).join(' e ')}, ainda sem voto. Vai deixar assim?` : '';
  const total = counts.reduce((a, c) => a + c.votes, 0);
  const tally = total ? `\n\n📊 Parcial (${total} voto${total > 1 ? 's' : ''}): ${counts.filter((c) => c.votes).map((c) => `${c.option} ${c.votes}`).join(' · ')}` : '';
  return `🗳️ *${head}*\n${lines.join('\n')}${miss}${tally}`;
}

/** Fala pesada (ofensa, briga de verdade) não é repassada. */
export const tooHeavy = (t: string) => /\b(porra|caralho|puta|fdp|vsf|vtnc|arrombad|corno|viad|macac|retardad|lixo humano|te pego|vou te)\w*/i.test(norm(t));

export function excerpt(t: string, max = 150) {
  const clean = t.replace(/\s+/g, ' ').replace(/@\S+/g, '').trim();
  const first = clean.split(/(?<=[.!?])\s/)[0] ?? clean;
  const s = first.length >= 30 ? first : clean;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

const REPLY_LINES = [
  (r: string, c: string, q: string, club: string) => `🎙️ ${r}, o ${c} respondeu:\n_“${q}”_\nVai deixar o ${club} falar sozinho?`,
  (r: string, c: string, q: string) => `🎙️ Direito de resposta, ${r}. O ${c} mandou essa:\n_“${q}”_\nA bola tá contigo.`,
  (r: string, c: string, q: string) => `🎙️ ${r}, olha o que o ${c} falou:\n_“${q}”_\nConcorda ou vai rebater?`,
];

export async function runRespostas(ctx: AppContext) {
  const leagues = must(await ctx.db.from('leagues').select('*').eq('auto_respostas', true), 'ligas') as Array<LeagueRow & { timezone?: string | null }>;
  for (const league of leagues) {
    try {
      await respostasLiga(ctx, league);
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message, league: league.name }, 'respostas automáticas falharam');
    }
  }
}

async function respostasLiga(ctx: AppContext, league: LeagueRow & { timezone?: string | null }) {
  const tz = league.timezone ?? 'America/Sao_Paulo';
  const now = new Date();
  if (nextAllowed(now, tz).getTime() !== now.getTime()) return; // madrugada: não responde
  const group = ((must(await ctx.db.from('wa_groups').select('id,jid').eq('league_id', league.id).eq('kind', 'official').eq('allowed', true).not('jid', 'is', null).limit(1), 'grupo') as Array<{ id: string; jid: string }>)[0]);
  if (!group) return;
  const dayAgo = new Date(now.getTime() - 24 * 3600_000).toISOString();
  const done = must(await ctx.db.from('auto_replies').select('ref,created_at').eq('league_id', league.id).gte('created_at', dayAgo), 'respostas feitas') as Array<{ ref: string; created_at: string }>;
  if (done.length >= MAX_PER_DAY) return;
  const has = (ref: string) => done.some((d) => d.ref === ref);
  const coachesByClub = await coachIndex(ctx, league.id);
  const clubs = must(await ctx.db.from('clubs').select('sm_club_id,name').eq('league_id', league.id), 'clubes') as Array<{ sm_club_id: number; name: string }>;
  const coachOfClubName = (name: string) => {
    const c = clubs.find((x) => x.name === name);
    return c ? coachesByClub.get(String(c.sm_club_id)) ?? null : null;
  };
  const contacts = await contactIndex(ctx, league.id);
  let budget = MAX_PER_DAY - done.length;
  let sentNow = 0; // espaça as respostas da mesma rodada em 3 minutos

  const post = async (ref: string, title: string, body: string) => {
    const saved = await saveContent(ctx, league, { program: 'resposta_auto', scope: {}, tone: 'provocativo', title: title.slice(0, 160), body, data: { plain: true, auto: true }, missing: [], status: 'approved', externalKey: `auto_reply:${league.id}:${ref}` });
    if (!saved.created) return;
    must(await ctx.db.from('auto_replies').insert({ league_id: league.id, ref, content_id: saved.id }), 'registro da resposta');
    const ins = await ctx.db.from('publications').insert({ league_id: league.id, content_id: saved.id, group_id: group.id, mode: 'live', status: 'scheduled', scheduled_at: new Date(Date.now() + sentNow++ * 3 * 60_000).toISOString(), with_art: false, dedupe_key: `auto_reply:${saved.id}` });
    if (!ins.error) await ctx.db.from('content_items').update({ status: 'scheduled' }).eq('id', saved.id);
    budget--;
    await activity(ctx, { leagueId: league.id, action: 'resposta.auto', entity: 'content_items', entityId: saved.id, metadata: { ref } });
  };

  // 1) votos de técnicos do confronto (voto com 5+ minutos, para não pegar quem ainda vai trocar)
  const polls = must(await ctx.db.from('wa_polls').select('id,question,options,meta,created_at').eq('league_id', league.id).eq('group_jid', group.jid).gte('created_at', dayAgo), 'enquetes') as Array<{ id: string; question: string; options: string[]; meta: { kind?: string; home?: string; away?: string } | null; created_at: string }>;
  for (const p of polls) {
    if (budget <= 0) return;
    if (!p.meta?.home || !p.meta?.away) continue;
    const hc = coachOfClubName(p.meta.home), ac = coachOfClubName(p.meta.away);
    if (!hc && !ac) continue;
    const votes = must(await ctx.db.from('wa_poll_votes').select('voter,options,voted_at').eq('poll_id', p.id), 'votos') as Array<{ voter: string; options: string[]; voted_at: string }>;
    const counts = p.options.map((o) => ({ option: o, votes: votes.filter((v) => v.options[0] === o).length }));
    const fresh: Array<{ coach: string; option: string; rival: string | null; id: string }> = [];
    for (const v of votes) {
      if (!v.options.length || now.getTime() - new Date(v.voted_at).getTime() < 5 * 60_000) continue;
      const who = contacts.get(v.voter.replace(/:\d+@/, '@'));
      const me = who && [hc, ac].find((c) => c?.id === who.coachId);
      if (!me) continue;
      if (has(`vote:${p.id}:${me.id}`)) continue;
      const rival = me.id === hc?.id ? ac : hc;
      fresh.push({ coach: me.name, option: v.options[0]!, rival: rival?.name ?? null, id: me.id });
    }
    if (!fresh.length) continue;
    const prev = done.filter((d) => d.ref.startsWith(`parcial:${p.id}:`));
    if (prev.length >= 2) continue;
    if (prev.some((d) => now.getTime() - new Date(d.created_at).getTime() < 30 * 60_000)) continue;
    const votedIds = new Set([...fresh.map((f) => f.id), ...done.filter((d) => d.ref.startsWith(`vote:${p.id}:`)).map((d) => d.ref.split(':')[2])]);
    const missing = [hc, ac].filter((c): c is NonNullable<typeof c> => !!c && !votedIds.has(c.id)).map((c) => c.name);
    const head = p.question.split(':')[0] ?? p.question;
    await post(`parcial:${p.id}:${prev.length + 1}`, `Parcial · ${head}`, parcialBody(`Parcial · ${head}`, fresh, missing, counts, p.id));
    for (const f of fresh) must(await ctx.db.from('auto_replies').insert({ league_id: league.id, ref: `vote:${p.id}:${f.id}` }), 'registro do voto');
  }

  // 2) técnico do confronto respondeu citando um post do app → devolve para o rival
  const msgs = must(await ctx.db.from('wa_messages').select('id,coach_id,text,quoted_publication_id,received_at').eq('league_id', league.id).eq('group_id', group.id).eq('hidden', false).not('coach_id', 'is', null).not('quoted_publication_id', 'is', null).gte('received_at', new Date(now.getTime() - 3 * 3600_000).toISOString()).order('received_at'), 'falas') as Array<{ id: number; coach_id: string; text: string; quoted_publication_id: string }>;
  for (const m of msgs) {
    if (budget <= 0) return;
    if (has(`reply:${m.id}`) || has(`replypub:${m.quoted_publication_id}:${m.coach_id}`)) continue;
    if (m.text.trim().length < 12 || tooHeavy(m.text)) continue;
    const { data: pub } = await ctx.db.from('publications').select('content_id').eq('id', m.quoted_publication_id).maybeSingle();
    if (!pub) continue;
    const pollsOf = must(await ctx.db.from('wa_polls').select('meta').eq('content_id', pub.content_id), 'enquetes do post') as Array<{ meta: { home?: string; away?: string } | null }>;
    // confronto em que esse técnico está
    let me: { id: string; name: string } | null = null, rival: { id: string; name: string } | null = null, club = '';
    for (const pm of pollsOf) {
      if (!pm.meta?.home || !pm.meta?.away) continue;
      const hc = coachOfClubName(pm.meta.home), ac = coachOfClubName(pm.meta.away);
      if (hc?.id === m.coach_id) [me, rival, club] = [hc, ac, pm.meta.home];
      else if (ac?.id === m.coach_id) [me, rival, club] = [ac, hc, pm.meta.away];
      if (me) break;
    }
    if (!me || !rival) continue;
    const body = pick(REPLY_LINES, String(m.id))(`@${rival.name}`, `@${me.name}`, excerpt(m.text), club);
    await post(`reply:${m.id}`, `Direito de resposta · ${me.name}`, body);
    must(await ctx.db.from('auto_replies').insert({ league_id: league.id, ref: `replypub:${m.quoted_publication_id}:${m.coach_id}` }), 'registro da fala');
  }
}
