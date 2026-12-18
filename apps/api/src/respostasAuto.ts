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
const POS = /(merito|aula|estrela|reacao|foi melhor|merecia mais|sabe o que faz|genio|monstro|eficiente|e bom|bom pro|sabe montar)/;
const NEG = /(pontaria|apagao|escalacao|castigo|relaxou|ja tava perdido|nao soube|culpa|azar|amarelou|frouxo|dormiu|vergonha|ruim|demissao|desculpa|varzea|incompetencia|chorando|chorao|medroso|cai-cai|bater)/;

/** O que o voto do técnico diz sobre ele e sobre o rival. */
export function stanceOf(option: string, me: string, rival: string | null): Stance {
  const o = norm(option);
  const mine = o.includes(norm(me)), his = rival ? o.includes(norm(rival)) : false;
  if (mine) return NEG.test(o) && !POS.test(o) ? 'selfBlame' : 'selfPraise';
  if (his) return NEG.test(o) && !POS.test(o) ? 'blameRival' : 'praiseRival';
  return 'neutral';
}

// Tom de quem está no grupo: minúscula, curto, sem título, sem "prezado". Cada situação tem várias falas.
const VOTE_LINES: Record<Stance, Array<(c: string, opt: string, r: string) => string>> = {
  selfPraise: [
    (c, o) => `kkkkk o ${c} votou nele mesmo 😂 “${o}”… confiança é tudo né`,
    (c) => `${c} votando em si mesmo na enquete 🤡 nem disfarçou kkkk`,
    (c, o) => `o ${c} foi lá e marcou “${o}” 😂 sem vergonha nenhuma`,
  ],
  selfBlame: [
    (c) => `olha o ${c} assumindo a culpa no voto 🫡 pelo menos é sincero`,
    (c, o) => `${c} votou “${o}”… se entregou sozinho kkkk`,
  ],
  praiseRival: [
    (c, _o, r) => `o ${c} votou que foi mérito do ${r} 😳 entregou de bandeja`,
    (c, _o, r) => `${c} deu o braço a torcer pro ${r} na enquete kkkk respeito`,
  ],
  blameRival: [
    (c, _o, r) => `${c} votou jogando a culpa no ${r} kkkk clássico`,
    (c, _o, r) => `o ${c} já votou colocando na conta do ${r} 😂`,
  ],
  neutral: [
    (c, o) => `${c} foi de “${o}”… em cima do muro né 🧱`,
    (c) => `o ${c} votou mas não quis se comprometer kkkk`,
  ],
};
const MISSING = [
  (ns: string) => `e o ${ns}? nem votou ainda 👀`,
  (ns: string) => `${ns} sumiu da enquete kkkk cadê?`,
  (ns: string) => `${ns}, tô esperando teu voto hein 👀`,
];
const LURK = [
  (ns: string) => `${ns} eu sei que vcs viram 👀 um toque só na enquete, bora`,
  (ns: string) => `vi que o ${ns} leu e ficou quieto kkkk vota aí, custa nada`,
  (ns: string) => `${ns} visualizou e saiu de fininho 😂 cadê o voto?`,
];

export function parcialBody(head: string, votes: Array<{ coach: string; option: string; rival: string | null }>, missing: string[], counts: Array<{ option: string; votes: number }>, seed: string, lurkers: string[] = []) {
  void head;
  const lines = votes.map((v) => pick(VOTE_LINES[stanceOf(v.option, v.coach, v.rival)], seed + v.coach)(`@${v.coach}`, v.option, v.rival ? `@${v.rival}` : 'rival'));
  const list = (ns: string[]) => (ns.length > 1 ? `${ns.slice(0, -1).join(', ')} e ${ns[ns.length - 1]}` : ns[0] ?? '');
  if (missing.length) lines.push(pick(MISSING, seed + 'm')(list(missing.map((m) => `@${m}`))));
  if (lurkers.length) lines.push(pick(LURK, seed + 'l')(list(lurkers.map((m) => `@${m}`))));
  const total = counts.reduce((a, c) => a + c.votes, 0);
  const lead = [...counts].sort((a, b) => b.votes - a.votes);
  if (total >= 2 && lead[0]) {
    const tie = lead[1] && lead[1].votes === lead[0].votes;
    lines.push(tie ? `até agora tá empatado: ${lead[0].votes} a ${lead[1]!.votes} 👀` : `por enquanto “${lead[0].option}” tá ganhando, ${lead[0].votes} de ${total} votos`);
  }
  return lines.join('\n');
}

/** Cutucada só para quem viu e não participou. */
export function lurkBody(lurkers: string[], seed: string) {
  const list = lurkers.length > 1 ? `${lurkers.slice(0, -1).map((n) => `@${n}`).join(', ')} e @${lurkers[lurkers.length - 1]}` : `@${lurkers[0]}`;
  return pick(LURK, seed)(list);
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
  (r: string, c: string, q: string) => `${r} o ${c} mandou essa aqui ó: “${q}” 😂 vai responder ou vai ficar quieto?`,
  (r: string, c: string, q: string) => `eita ${r}, o ${c} falou que “${q}”… tu concorda? 👀`,
  (r: string, c: string, q: string) => `${r} tu viu o que o ${c} falou? “${q}” kkkkk`,
  (r: string, c: string, q: string, club: string) => `${r} o ${c} tá dizendo que “${q}”. vai deixar o ${club} falar sozinho? 👀`,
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

  // 3) quem viu e não participou: uma cutucada por post, 40 min a 3 h depois do envio
  const pubs = must(await ctx.db.from('publications').select('id,content_id,sent_at').eq('group_id', group.id).eq('mode', 'live').eq('status', 'sent').gte('sent_at', new Date(now.getTime() - 3 * 3600_000).toISOString()).lte('sent_at', new Date(now.getTime() - 40 * 60_000).toISOString()), 'posts') as Array<{ id: string; content_id: string }>;
  for (const pb of pubs) {
    if (budget <= 0) return;
    if (has(`lurk:${pb.id}`)) continue;
    const pp = must(await ctx.db.from('wa_polls').select('id,meta').eq('content_id', pb.content_id), 'enquetes do post') as Array<{ id: string; meta: { home?: string; away?: string } | null }>;
    if (!pp.length) continue; // só posts com enquete (participar = 1 toque)
    const reads = must(await ctx.db.from('wa_reads').select('coach_id').eq('publication_id', pb.id), 'leituras') as Array<{ coach_id: string }>;
    if (!reads.length) continue;
    const vs = must(await ctx.db.from('wa_poll_votes').select('voter').in('poll_id', pp.map((x) => x.id)), 'votos') as Array<{ voter: string }>;
    const voted = new Set(vs.map((v) => contacts.get(v.voter.replace(/:\d+@/, '@'))?.coachId).filter(Boolean));
    const talk = must(await ctx.db.from('wa_messages').select('coach_id').eq('quoted_publication_id', pb.id), 'falas') as Array<{ coach_id: string | null }>;
    for (const t of talk) if (t.coach_id) voted.add(t.coach_id);
    const involved = new Set(pp.flatMap((x) => [x.meta?.home, x.meta?.away]).map((n) => (n ? coachOfClubName(n)?.id : null)).filter(Boolean));
    const names = new Map([...coachesByClub.values()].map((c) => [c.id, c.name]));
    const lurkers = [...new Set(reads.map((r) => r.coach_id))].filter((id) => !voted.has(id)).sort((a, b) => Number(involved.has(b)) - Number(involved.has(a))).slice(0, 3).map((id) => names.get(id)).filter((n): n is string => !!n);
    if (!lurkers.length) continue;
    await post(`lurk:${pb.id}`, `Cutucada · ${lurkers.join(', ')}`, lurkBody(lurkers, pb.id));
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
    const body = pick(REPLY_LINES, String(m.id))(`@${rival.name}`, `@${me.name}`, excerpt(m.text).replace(/[.!]+$/, ''), club);
    await post(`reply:${m.id}`, `Direito de resposta · ${me.name}`, body);
    must(await ctx.db.from('auto_replies').insert({ league_id: league.id, ref: `replypub:${m.quoted_publication_id}:${m.coach_id}` }), 'registro da fala');
  }
}
