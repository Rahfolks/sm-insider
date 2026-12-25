import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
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

  /** Enquetes de clubes já criadas. Cada técnico tem 1 voto: se votou em mais de uma enquete, vale o último. */
  app.get('/leagues/:id/enquete-clubes', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const rows = must(await ctx.db.from('content_items').select('id,title,status,created_at,data_snapshot,programs!inner(key)').eq('league_id', id).eq('programs.key', 'enquete_clubes').order('created_at', { ascending: false }).limit(5), 'enquetes') as Array<{ id: string; title: string; status: string; created_at: string; data_snapshot: { clubes?: { pick: number; groups: ClubGroup[] } } }>;
    const items = await Promise.all(
      rows.map(async (r) => {
        const { data: polls } = await ctx.db.from('wa_polls').select('id,options').eq('content_id', r.id);
        const counts = new Map<string, number>();
        const voters = new Set<string>();
        for (const g of r.data_snapshot?.clubes?.groups ?? []) for (const c of g.clubs) counts.set(c, 0);
        const ids = (polls ?? []).map((p) => p.id as string);
        if (ids.length) {
          const { data: votes } = await ctx.db.from('wa_poll_votes').select('voter,options,voted_at').in('poll_id', ids);
          for (const [voter, club] of oneVotePerCoach((votes ?? []) as VoteRow[])) {
            voters.add(voter);
            counts.set(club, (counts.get(club) ?? 0) + 1);
          }
        }
        return {
          id: r.id,
          title: r.title,
          status: r.status,
          created_at: r.created_at,
          pick: r.data_snapshot?.clubes?.pick ?? 5,
          sent: ids.length > 0,
          voters: voters.size,
          results: [...counts.entries()].map(([club, votes]) => ({ club, votes })).sort((a, b) => b.votes - a.votes),
        };
      }),
    );
    return { items };
  });
}
