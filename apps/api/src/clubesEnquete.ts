import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { decrypt } from './crypto.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Enquete dos clubes: os técnicos votam em quais clubes entram na liga.
 * Lista por país, arte no tema da liga e enquetes nativas do WhatsApp (até 12 opções cada,
 * então a lista é dividida por país em quantas enquetes precisar). Vira rascunho na Fila.
 */

export type ClubGroup = { country: string; flag: string; clubs: string[] };

const FLAGS: Record<string, string> = {
  italia: '🇮🇹', espanha: '🇪🇸', inglaterra: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', alemanha: '🇩🇪', franca: '🇫🇷', portugal: '🇵🇹', holanda: '🇳🇱', paises_baixos: '🇳🇱',
  brasil: '🇧🇷', argentina: '🇦🇷', escocia: '🏴󠁧󠁢󠁳󠁣󠁴󠁿', belgica: '🇧🇪', turquia: '🇹🇷',
};
export const countryKey = (c: string) => c.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().replace(/\s+/g, '_');
export const flagOf = (c: string) => FLAGS[countryKey(c)] ?? '🏳️';

/** Lê a lista colada no formato do grupo: linha de país (com ou sem bandeira/asterisco) e clubes numerados. */
export function parseClubList(text: string): ClubGroup[] {
  const out: ClubGroup[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\\/g, '').trim();
    if (!line) continue;
    const club = line.match(/^\d+\s*[.)\-–]\s*(.+)$/);
    if (club) {
      const name = club[1]!.replace(/\*/g, '').trim();
      if (!out.length) out.push({ country: 'Clubes', flag: '🏳️', clubs: [] });
      if (name) out[out.length - 1]!.clubs.push(name);
      continue;
    }
    const country = line.replace(/\*/g, '').replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{E0020}-\u{E007F}\uFE0F\u200D]/gu, '').replace(/[:–-]+$/, '').trim();
    if (country) out.push({ country, flag: flagOf(country), clubs: [] });
  }
  return out.filter((g) => g.clubs.length);
}

/** Divide os países em enquetes de até 12 opções, sem quebrar um país no meio (a não ser que ele sozinho passe de 12). */
export function splitPolls(groups: ClubGroup[], max = 12): ClubGroup[][] {
  const polls: ClubGroup[][] = [];
  const total = groups.reduce((t, g) => t + g.clubs.length, 0);
  const target = Math.ceil(total / Math.max(1, Math.ceil(total / max)));
  let cur: ClubGroup[] = [], n = 0;
  for (const g of groups) {
    for (let i = 0; i < g.clubs.length; i += max) {
      const part = { ...g, clubs: g.clubs.slice(i, i + max) };
      if (cur.length && (n + part.clubs.length > max || n >= target)) {
        polls.push(cur);
        cur = [];
        n = 0;
      }
      cur.push(part);
      n += part.clubs.length;
    }
  }
  if (cur.length) polls.push(cur);
  return polls;
}

export function clubesBody(title: string, intro: string, groups: ClubGroup[], pick: number, polls: number) {
  let i = 0;
  const lines = [`🗳️ *${title.toUpperCase()}*`, '', intro, ''];
  for (const g of groups) {
    lines.push(`${g.flag} *${g.country}*`);
    for (const c of g.clubs) lines.push(`${++i}. ${c}`);
    lines.push('');
  }
  lines.push(polls > 1 ? `👇 Cada técnico vota em *1 clube só*, em uma das ${polls} enquetes abaixo (se votar nas duas, vale o último voto). Os ${pick} mais votados entram.` : `👇 Cada técnico vota em *1 clube* na enquete abaixo. Os ${pick} mais votados entram.`);
  return lines.join('\n');
}

/** Texto curto para ir com o banner: os clubes ficam nas opções das enquetes. */
export function chamadaBody(title: string, intro: string, groups: ClubGroup[], pick: number, polls: number) {
  const total = groups.reduce((n, g) => n + g.clubs.length, 0);
  return [
    `🗳️ *${title.toUpperCase()}*`,
    '',
    intro,
    '',
    `${groups.map((g) => `${g.flag} ${g.country}`).join(' · ')}`,
    `${total} clubes na disputa, só ${pick} entram.`,
    '',
    polls > 1
      ? `👇 Os clubes estão nas ${polls} enquetes abaixo. Cada técnico vota em *1 clube só*: se votar nas duas, vale o último voto. Os ${pick} mais votados entram.`
      : `👇 Os clubes estão na enquete abaixo. Cada técnico vota em *1 clube*. Os ${pick} mais votados entram.`,
  ].join('\n');
}

type VoteRow = { voter: string; options: string[]; voted_at: string | null };

/** 1 voto por técnico: fica o voto mais recente (de qualquer enquete) e, dentro dele, a primeira opção marcada. */
export function oneVotePerCoach(votes: VoteRow[]): Map<string, string> {
  const last = new Map<string, VoteRow>();
  for (const v of votes) {
    if (!v.options?.length) continue;
    const cur = last.get(v.voter);
    if (!cur || String(v.voted_at ?? '') >= String(cur.voted_at ?? '')) last.set(v.voter, v);
  }
  return new Map([...last].map(([voter, v]) => [voter, v.options[0]!]));
}

export function registerClubesEnquete(app: FastifyInstance, ctx: AppContext) {
  app.post('/leagues/:id/enquete-clubes', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        title: z.string().trim().min(2).max(80).default('Escolha dos clubes'),
        intro: z.string().trim().max(500).default(''),
        groups: z.array(z.object({ country: z.string().trim().min(1).max(40), flag: z.string().max(20).optional(), clubs: z.array(z.string().trim().min(1).max(40)).min(1).max(24) })).min(1).max(10),
        pick: z.number().int().min(1).max(12).default(5),
        mentionAll: z.boolean().default(true),
        division: z.enum(['1', '2']).default('1'),
        style: z.enum(['banner', 'lista']).default('banner'),
      })
      .parse(req.body);
    const groups: ClubGroup[] = b.groups.map((g) => ({ country: g.country, flag: g.flag || flagOf(g.country), clubs: g.clubs }));
    const all = groups.flatMap((g) => g.clubs.map((c) => c.toLowerCase()));
    if (new Set(all).size !== all.length) throw new HttpError(400, 'Tem clube repetido na lista.');
    if (all.length < 2) throw new HttpError(400, 'Coloque pelo menos 2 clubes.');
    if (b.pick >= all.length) throw new HttpError(400, `Com ${all.length} clubes, escolha menos de ${all.length} para a votação fazer sentido.`);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const parts = splitPolls(groups);
    const intro = b.intro || `Treinadores, vocês decidem: quais ${b.pick} clubes entram na ${league.name}?`;
    const polls = parts.map((p, i) => ({
      question: `${p.map((g) => g.flag).join(' ')} ${p.map((g) => g.country).join(', ')}${parts.length > 1 ? ` (${i + 1}/${parts.length})` : ''} · vote em 1 clube só`.slice(0, 250),
      options: p.flatMap((g) => g.clubs),
      selectable: 1,
      meta: { kind: 'clubes', part: i + 1, of: parts.length },
    }));
    const body = b.style === 'banner' ? chamadaBody(b.title, intro, groups, b.pick, polls.length) : clubesBody(b.title, intro, groups, b.pick, polls.length);
    const saved = await saveContent(ctx, league, {
      program: 'enquete_clubes',
      scope: {},
      tone: 'provocativo',
      title: b.title,
      body,
      data: { plain: true, mentionAll: b.mentionAll, division: b.division, polls, clubes: { title: b.title, pick: b.pick, groups, style: b.style } },
      missing: [],
      actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'arte da enquete dos clubes falhou');
      return null;
    }))?.signedUrl ?? null;
    return { id: saved.id, body, art, polls: polls.length, pollList: polls.map((p) => ({ question: p.question, options: p.options, selectable: p.selectable })) };
  });

  /** Enquetes de clubes já criadas: resultado parcial (1 voto por técnico, vale o último), quem votou em quê e quem falta. */
  app.get('/leagues/:id/enquete-clubes', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const rows = must(await ctx.db.from('content_items').select('id,title,status,created_at,data_snapshot,programs!inner(key)').eq('league_id', id).eq('programs.key', 'enquete_clubes').in('status', ['approved', 'scheduled', 'published', 'draft']).order('created_at', { ascending: false }).limit(5), 'enquetes') as Array<{ id: string; title: string; status: string; created_at: string; data_snapshot: { clubes?: { pick: number; groups: ClubGroup[] } } }>;
    const names = await voterNames(ctx, id);
    const items = await Promise.all(
      rows.map((r) => enqueteStatus(ctx, r, names)),
    );
    return { items };
  });

  /** Parcial para compartilhar: texto + arte do resultado do momento, vira rascunho para enviar ao grupo. */
  app.post('/leagues/:id/enquete-clubes/:cid/parcial', async (req) => {
    const { id, cid } = req.params as { id: string; cid: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ division: z.enum(['1', '2']).default('1'), final: z.boolean().default(false), mode: z.enum(['whatsapp', 'um']).default('whatsapp') }).parse(req.body ?? {});
    const row = must(await ctx.db.from('content_items').select('id,title,status,created_at,data_snapshot').eq('id', cid).eq('league_id', id).single(), 'enquete') as EnqRow;
    const st = await enqueteStatus(ctx, row, await voterNames(ctx, id));
    if (!st.sent) throw new HttpError(409, 'Essa enquete ainda não foi enviada ao grupo.');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const res = b.mode === 'um' ? st.resultsOne : st.results;
    const ranked = res.filter((r) => r.votes > 0);
    const none = res.filter((r) => r.votes === 0).map((r) => r.club);
    const body = parcialBody(row.title, st.pick, ranked, none, st.voters, st.members, b.final);
    const saved = await saveContent(ctx, league, {
      program: 'enquete_clubes_parcial',
      scope: {},
      tone: 'provocativo',
      title: `${b.final ? 'Resultado' : 'Parcial'} · ${row.title}`,
      body,
      data: { plain: true, division: b.division, enquete: cid, parcial: { title: row.title, pick: st.pick, final: b.final, voters: st.voters, members: st.members, results: ranked.map((r) => ({ club: r.club, votes: r.votes })), none } },
      missing: [],
      actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'arte da parcial falhou');
      return null;
    }))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });

  /** Dá um nome a um número do grupo (quem ainda não tem técnico ligado). */
  app.put('/leagues/:id/contact-names', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ jid: z.string().min(5).max(80), name: z.string().trim().max(60) }).parse(req.body);
    if (!b.name) await ctx.db.from('wa_contact_names').delete().eq('league_id', id).eq('jid', b.jid);
    else must(await ctx.db.from('wa_contact_names').upsert({ league_id: id, jid: b.jid, name: b.name, updated_at: new Date().toISOString() }), 'nome');
    return { ok: true };
  });
}

type EnqRow = { id: string; title: string; status: string; created_at: string; data_snapshot: { clubes?: { pick: number; groups: ClubGroup[] } } };

/** Resultado parcial de uma enquete de clubes: 1 voto por técnico (o último), quem votou em quê e quem falta. */
async function enqueteStatus(ctx: AppContext, r: EnqRow, names: Map<string, string>) {
    const { data: polls } = await ctx.db.from('wa_polls').select('id,group_jid').eq('content_id', r.id);
    const counts = new Map<string, number>();
    for (const g of r.data_snapshot?.clubes?.groups ?? []) for (const c of g.clubs) counts.set(c, 0);
    const ids = (polls ?? []).map((p) => p.id as string);
    const votes = ids.length ? ((await ctx.db.from('wa_poll_votes').select('voter,options,voted_at,voter_name').in('poll_id', ids)).data ?? []) as Array<VoteRow & { voter_name: string | null }> : [];
    const groupJid = (polls?.[0]?.group_jid as string | undefined) ?? null;
    const parts = groupJid ? await participants(ctx, groupJid) : [];
    const alias = new Map<string, string>(); // LID -> número
    for (const p of parts) if (p.phoneJid) alias.set(p.jid, p.phoneJid);
    const key = (jid: string) => alias.get(jid) ?? jid;
    const pushName = new Map<string, string>();
    for (const v of votes) if (v.voter_name) pushName.set(key(v.voter), v.voter_name);
    const who = (jid: string) => {
      const k = key(jid);
      const phone = k.endsWith('@s.whatsapp.net') ? fmtPhone(k) : null;
      return { jid: k, name: names.get(k) ?? names.get(jid) ?? pushName.get(k) ?? null, phone };
    };
    const final = oneVotePerCoach(votes.map((v) => ({ ...v, voter: key(v.voter) })));
    const multi = new Set<string>();
    const per = new Map<string, number>();
    for (const v of votes) if (v.options?.length) per.set(key(v.voter), (per.get(key(v.voter)) ?? 0) + 1);
    for (const [k, n] of per) if (n > 1) multi.add(k);
    const lastAt = new Map<string, string>();
    for (const v of votes) if (v.options?.length) { const k = key(v.voter); if (!lastAt.has(k) || String(v.voted_at) > lastAt.get(k)!) lastAt.set(k, String(v.voted_at)); }
    // tudo o que cada um marcou (um voto vigente por enquete), como o WhatsApp mostra
    const all = new Map<string, string[]>();
    for (const v of votes) for (const o of v.options ?? []) all.set(key(v.voter), [...(all.get(key(v.voter)) ?? []), o]);
    const voters = [...final].map(([jid, club]) => ({ ...who(jid), club, clubs: all.get(jid) ?? [club], at: lastAt.get(jid) ?? null, both: multi.has(jid) })).sort((x, y) => String(y.at).localeCompare(String(x.at)));
    const sum = new Map(counts);
    for (const v of voters) counts.set(v.club, (counts.get(v.club) ?? 0) + 1);
    for (const v of voters) for (const c of v.clubs) sum.set(c, (sum.get(c) ?? 0) + 1);
    const label = (v: (typeof voters)[number]) => v.name ?? v.phone ?? 'Sem nome';
    const voted = new Set(voters.map((v) => v.jid));
    const me = ctx.wa.status().me ? String(ctx.wa.status().me).replace(/:\d+@/, '@') : '';
    const pending = parts.map((p) => who(p.jid)).filter((p) => !voted.has(p.jid) && p.jid !== me && !(me && p.jid.split('@')[0] === me.split('@')[0]));
    return {
      id: r.id,
      title: r.title,
      status: r.status,
      created_at: r.created_at,
      pick: r.data_snapshot?.clubes?.pick ?? 5,
      sent: ids.length > 0,
      voters: voters.length,
      members: parts.length || null,
      votesTotal: [...sum.values()].reduce((a, b2) => a + b2, 0),
      // padrão: como aparece no WhatsApp (soma das enquetes, cada técnico pode ter 1 voto em cada)
      results: [...sum.entries()].map(([club, n]) => ({ club, votes: n, who: voters.filter((v) => v.clubs.includes(club)).map(label) })).sort((x, y) => y.votes - x.votes),
      // alternativa: 1 voto por técnico, vale o último
      resultsOne: [...counts.entries()].map(([club, n]) => ({ club, votes: n, who: voters.filter((v) => v.club === club).map(label) })).sort((x, y) => y.votes - x.votes),
      list: voters,
      pending,
    };
}

/** Situação da última vaga: quem está dentro, quem está empatado na linha de corte. */
export function cutLine(ranked: Array<{ club: string; votes: number }>, pick: number) {
  const cut = ranked[pick - 1]?.votes ?? 0;
  const above = ranked.filter((r) => r.votes > cut).length;
  const atCut = ranked.filter((r) => r.votes === cut);
  const tie = cut > 0 && atCut.length > pick - above;
  return { cut, tie, inside: ranked.filter((r) => (tie ? r.votes > cut : ranked.indexOf(r) < pick)), tied: tie ? atCut : [] };
}

export function parcialBody(title: string, pick: number, ranked: Array<{ club: string; votes: number }>, none: string[], voters: number, members: number | null, final: boolean) {
  const { tie, tied, inside } = cutLine(ranked, pick);
  const lines = [`🗳️ *${final ? 'RESULTADO' : 'PARCIAL'} · ${title.toUpperCase()}*`, `${voters}${members ? ` de ${members}` : ''} técnicos votaram`, ''];
  for (const r of ranked) lines.push(`${inside.includes(r) ? '✅' : tie && tied.includes(r) ? '⚖️' : '▫️'} ${r.club} — ${r.votes}`);
  if (none.length) lines.push('', `Sem voto: ${none.join(', ')}`);
  lines.push('');
  const vagas = pick - inside.length;
  if (tie) lines.push(vagas === 1 ? `A ${pick}ª vaga está *empatada* entre ${tied.length} clubes 👀` : `${vagas} vagas *empatadas* entre ${tied.length} clubes 👀`);
  else lines.push(final ? `Esses são os ${pick} clubes que entram! 🏆` : `Por enquanto, esses ${pick} estão dentro. Ainda dá para virar 👀`);
  return lines.join('\n');
}

/** +55 27 99840-8080 */
export function fmtPhone(jid: string) {
  const d = jid.split('@')[0]!.replace(/\D/g, '');
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    const ddd = d.slice(2, 4), n = d.slice(4);
    return `+55 ${ddd} ${n.slice(0, n.length - 4)}-${n.slice(-4)}`;
  }
  return `+${d}`;
}

async function participants(ctx: AppContext, groupJid: string) {
  try {
    if (ctx.wa.status().state !== 'connected') return [];
    return (await ctx.wa.groupParticipants(groupJid)).map((p) => ({ jid: p.jid.replace(/:\d+@/, '@'), phoneJid: p.phoneJid ? p.phoneJid.replace(/:\d+@/, '@') : null }));
  } catch {
    return [];
  }
}

/** Nomes conhecidos dos números: apelido dado nesta liga e técnicos ligados em qualquer liga do app. */
async function voterNames(ctx: AppContext, leagueId: string) {
  const map = new Map<string, string>();
  const { data: cc } = await ctx.db.from('coach_contacts').select('whatsapp_jid,whatsapp_alt,coaches!inner(name)');
  for (const c of (cc ?? []) as unknown as Array<{ whatsapp_jid: string | null; whatsapp_alt: string | null; coaches: { name: string } }>) {
    for (const enc of [c.whatsapp_jid, c.whatsapp_alt]) {
      if (!enc) continue;
      try {
        map.set(decrypt(enc, ctx.env.APP_ENCRYPTION_KEY).replace(/:\d+@/, '@'), c.coaches.name);
      } catch {
        /* chave antiga */
      }
    }
  }
  const { data: nn } = await ctx.db.from('wa_contact_names').select('jid,name').eq('league_id', leagueId);
  for (const n of nn ?? []) map.set(n.jid as string, n.name as string);
  return map;
}
