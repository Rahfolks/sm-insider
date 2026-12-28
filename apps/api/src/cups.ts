import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { gptJson, gptTextReady } from './gptText.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
export interface CupMatch {
  sm_fix_id: number;
  comp_type: string;
  comp_name: string;
  round_name: string | null;
  match_date: string | null;
  home_id: string;
  away_id: string;
  home_name: string;
  away_name: string;
  home_score: number | null;
  away_score: number | null;
  home_pen: number | null;
  away_pen: number | null;
  played: boolean;
  note: string | null;
  goals?: Array<{ name: string; minute: number | null; club: string }> | null;
}

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const clean = (s: unknown) => String(s ?? '').replace(/&[a-z]+;/g, ' ').replace(/<[^>]+>/g, '').trim();

/** Lê uma resposta de copa do SM (competition-ajax.php?action=leaguecup|smfacup|supercup) e devolve os jogos dos clubes da liga. */
export function parseCup(data: Any, clubIds: Set<string>): CupMatch[] {
  const type = String(data?.compInfo?.type ?? '');
  if (!type || type === 'league') return [];
  const out: CupMatch[] = [];
  for (const block of [data?.results, data?.fixtures]) {
    if (!block?._data || typeof block._data !== 'object') continue;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(block.turnDate ?? '')) ? String(block.turnDate) : null;
    for (const [tourn, list] of Object.entries(block._data as Record<string, Any[]>)) {
      if (!Array.isArray(list)) continue;
      for (const [j, m] of list.entries()) {
        const h = String(m?.homeTeam ?? ''), a = String(m?.awayTeam ?? '');
        const id = num(m?.fixID);
        if (!id || !h || !a || (!clubIds.has(h) && !clubIds.has(a))) continue;
        const played = String(m?.played ?? '0') === '1';
        out.push({
          // nas copas SMFA a chave é o grupo ("Group A"); o nome da copa vem em tournName
          sm_fix_id: id, comp_type: type, comp_name: clean(block.tournName) || clean(tourn), round_name: (clean(block.tournName) && clean(tourn) && clean(tourn) !== clean(block.tournName) ? [clean(tourn), clean(block.roundName)].filter(Boolean).join(' · ') : clean(block.roundName)) || null, match_date: date,
          home_id: h, away_id: a, home_name: clean(m.homeName), away_name: clean(m.awayName),
          home_score: played ? num(m.homeScore) : null, away_score: played ? num(m.awayScore) : null,
          home_pen: played && (num(m.homePenScore) || num(m.awayPenScore)) ? num(m.homePenScore) : null,
          away_pen: played && (num(m.homePenScore) || num(m.awayPenScore)) ? num(m.awayPenScore) : null,
          played, note: m?._msg ? clean(m._msg) : null,
          goals: played && Array.isArray(block.scorers?.[tourn]?.[j])
            ? (block.scorers[tourn][j] as Any[]).map((g) => ({ name: clean(`${g?.forename ?? ''} ${g?.surname ?? ''}`), minute: num(g?.time), club: String(g?.club ?? '') })).filter((g) => g.name)
            : null,
        });
      }
    }
  }
  return out;
}

export async function ingestCups(ctx: AppContext, leagueId: string, raw: Array<{ url?: unknown; data?: unknown }>) {
  const { data: clubs } = await ctx.db.from('clubs').select('sm_club_id').eq('league_id', leagueId);
  const ids = new Set((clubs ?? []).map((c) => String(c.sm_club_id)));
  const rows = raw.flatMap((r) => parseCup(r.data, ids)).map((m) => ({ ...m, league_id: leagueId, updated_at: new Date().toISOString() }));
  const uniq = [...new Map(rows.map((r) => [r.sm_fix_id, r])).values()];
  if (uniq.length) must(await ctx.db.from('cup_matches').upsert(uniq, { onConflict: 'league_id,sm_fix_id' }), 'copas');
  return { matches: uniq.length, comps: [...new Set(uniq.map((u) => u.comp_name))] };
}

export function registerCups(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/cups', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    const { data } = await ctx.db.from('cup_matches').select('*').eq('league_id', id).neq('comp_type', 'friendly').order('match_date', { ascending: false });
    const by = new Map<string, CupMatch[]>();
    for (const m of (data ?? []) as CupMatch[]) by.set(m.comp_name, [...(by.get(m.comp_name) ?? []), m]);
    const updatedAt = ((data ?? []) as Array<{ updated_at?: string }>).reduce<string | null>((a, m) => (m.updated_at && (!a || m.updated_at > a) ? m.updated_at : a), null);
    return { updatedAt, comps: [...by].map(([name, matches]) => ({ name, type: matches[0]!.comp_type, matches })) };
  });

  const leagueOf = async (id: string) => must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
  const matchOf = async (id: string, fix: number) => {
    const m = must(await ctx.db.from('cup_matches').select('*').eq('league_id', id).eq('sm_fix_id', fix).single(), 'jogo da copa') as CupMatch;
    const { data: all } = await ctx.db.from('cup_matches').select('*').eq('league_id', id).eq('comp_name', m.comp_name);
    return { m, all: (all ?? []) as CupMatch[] };
  };

  /** Título provocativo para a enquete de um jogo de copa (GPT, com reserva própria). */
  app.post('/leagues/:id/cups/:fix/title', async (req) => {
    const { id, fix } = req.params as { id: string; fix: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ avoid: z.array(z.string().max(200)).max(10).default([]) }).parse(req.body ?? {});
    const { m, all } = await matchOf(id, Number(fix));
    const coaches = await coachIndex(ctx, id);
    return { title: await cupTitle(ctx, id, m, all, coaches, b.avoid) };
  });

  /** Monta o post da final (ou de qualquer jogo de copa em aberto): texto com os técnicos marcados, caminho até ali, enquete e arte. */
  app.post('/leagues/:id/cups/:fix/poll', async (req) => {
    const { id, fix } = req.params as { id: string; fix: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        title: z.string().trim().min(3).max(140).optional(),
        question: z.string().trim().min(3).max(255).optional(),
        options: z.array(z.string().trim().min(1).max(100)).min(2).max(6).optional(),
        audience: z.enum(['tecnicos', 'todos', 'nenhum']).default('tecnicos'),
        art: z.boolean().default(true),
      })
      .parse(req.body ?? {});
    const league = await leagueOf(id);
    const { m, all } = await matchOf(id, Number(fix));
    if (m.played) throw new HttpError(400, 'Esse jogo já foi disputado.');
    const coaches = await coachIndex(ctx, id);
    const title = b.title ?? (await cupTitle(ctx, id, m, all, coaches, []));
    const post = cupPost(m, all, coaches, title, b.audience);
    const question = b.question ?? post.question;
    const options = b.options ?? post.options;
    if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw new HttpError(400, 'Tem opção repetida na enquete.');
    const saved = await saveContent(ctx, league, {
      program: 'copa_final',
      scope: {},
      tone: 'provocativo',
      title: `${post.stage} · ${m.comp_name}: ${title}`.slice(0, 160),
      body: post.body,
      data: {
        plain: true,
        mentionAll: b.audience === 'todos',
        headline: title,
        poll: { question, options, meta: { kind: 'copa', fix: m.sm_fix_id, comp: m.comp_name, round: m.round_name, home: m.home_name, away: m.away_name } },
        copa: { comp: m.comp_name, round: m.round_name, date: m.match_date, home: { id: m.home_id, name: m.home_name }, away: { id: m.away_id, name: m.away_name } },
        topic: { key: `copa:${m.sm_fix_id}`, title: `${post.stage} · ${m.comp_name}`, kind: 'copa', coachIds: [coaches.get(m.home_id)?.id, coaches.get(m.away_id)?.id].filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    let art: string | null = null;
    if (b.art) art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, title, body: post.body, question, options, art };
  });
}

export const cupStage = (round: string | null) => {
  const r = (round ?? '').toLowerCase();
  const leg = /jogo 1/.test(r) ? ' (ida)' : /jogo 2/.test(r) ? ' (volta)' : '';
  if (/semi/.test(r)) return `Semifinal${leg}`;
  if (/quart/.test(r)) return `Quartas de final${leg}`;
  if (/oitav/.test(r)) return `Oitavas de final${leg}`;
  if (/final/.test(r)) return `Final${leg}`;
  if (/group|grupo/.test(r)) return `Fase de grupos (${(round ?? '').replace(/^group\s*/i, 'Grupo ')})`;
  return round ?? 'Copa';
};
const STAGE = cupStage;
const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : null);

/** Jogos já disputados de um clube na mesma copa, do mais antigo ao mais recente. */
export function cupPath(clubId: string, all: CupMatch[], before: CupMatch) {
  return all
    .filter((x) => x.played && x.sm_fix_id !== before.sm_fix_id && (x.home_id === clubId || x.away_id === clubId) && (!before.match_date || !x.match_date || x.match_date <= before.match_date))
    .sort((a, b) => (a.match_date ?? '').localeCompare(b.match_date ?? ''))
    .map((x) => {
      const home = x.home_id === clubId;
      const gf = (home ? x.home_score : x.away_score) ?? 0, ga = (home ? x.away_score : x.home_score) ?? 0;
      const pf = home ? x.home_pen : x.away_pen, pa = home ? x.away_pen : x.home_pen;
      const won = gf > ga || (gf === ga && pf !== null && pa !== null && pf > pa);
      return `${won ? '✅' : gf === ga && pf === null ? '🟰' : '❌'} ${gf}×${ga} ${home ? x.away_name : x.home_name}${pf !== null && pa !== null ? ` (${pf}–${pa} pên.)` : ''} · ${STAGE(x.round_name)}`;
    });
}

export function cupPost(m: CupMatch, all: CupMatch[], coaches: Map<string, { name: string }>, title: string, audience: 'tecnicos' | 'todos' | 'nenhum') {
  const stage = STAGE(m.round_name);
  const final = stage === 'Final';
  const tag = (cid: string) => {
    const n = coaches.get(cid)?.name;
    return n ? (audience === 'nenhum' ? ` (${n})` : ` @${n}`) : '';
  };
  const path = (cid: string, name: string) => {
    const p = cupPath(cid, all, m);
    return p.length ? `*${name}*\n${p.map((l) => `   ${l}`).join('\n')}` : '';
  };
  const paths = [path(m.home_id, m.home_name), path(m.away_id, m.away_name)].filter(Boolean);
  const body =
    `${final ? '🏆' : '⚔️'} *${stage.toUpperCase()} · ${m.comp_name.toUpperCase()}*\n*${title}*\n\n` +
    `${m.home_name}${tag(m.home_id)}\n   ×\n${m.away_name}${tag(m.away_id)}\n` +
    (m.match_date ? `\n📅 ${ddmm(m.match_date)}\n` : '') +
    (paths.length ? `\n🛣️ *Caminho até aqui*\n${paths.join('\n\n')}\n` : '') +
    `\n👇 ${final ? 'Vota aí: quem levanta a taça?' : 'Vota aí: quem passa?'}`;
  const question = final ? `🏆 ${m.comp_name}: quem levanta a taça?` : `⚔️ ${m.home_name} × ${m.away_name}: quem passa?`;
  const options = final
    ? [`🏆 ${m.home_name}`, `🏆 ${m.away_name}`, '🧤 Só nos pênaltis']
    : [m.home_name, m.away_name, '🧤 Só nos pênaltis'];
  return { stage, body, question: question.slice(0, 255), options: options.map((o) => o.slice(0, 100)) };
}

const CUP_TITLES = [
  'Noventa minutos separam um técnico da glória e o outro do meme',
  'Taça não aceita desculpa de escalação',
  'Um sai com a taça, o outro sai do grupo de vergonha',
  'Final não se joga, se ganha. Quem tem coragem de cravar?',
  'Hoje alguém vira lenda e alguém vira figurinha',
  'Chegar na final é bonito. Perder é pra sempre',
];
async function cupTitle(ctx: AppContext, leagueId: string, m: CupMatch, all: CupMatch[], coaches: Map<string, { name: string }>, avoid: string[]): Promise<string> {
  const fallback = () => {
    const pool = CUP_TITLES.filter((t) => !avoid.includes(t));
    return (pool.length ? pool : CUP_TITLES)[Math.floor(Math.random() * (pool.length || CUP_TITLES.length))]!;
  };
  if (!gptTextReady().ok) return fallback();
  const side = (cid: string, name: string) => `${name} (técnico ${coaches.get(cid)?.name ?? 'sem técnico'}): ${cupPath(cid, all, m).join('; ') || 'sem jogos registrados'}`;
  try {
    const r = await gptJson<{ title: string }>(ctx, leagueId, {
      purpose: 'copa-titulo',
      maxTokens: 200,
      instructions:
        'Você escreve o título do post de um jogo de copa (normalmente a final) de uma liga de Soccer Manager num grupo de WhatsApp de amigos. Uma frase curta (até 80 caracteres), português do Brasil, provocativa e original, pondo pressão nos dois técnicos. Pode usar o caminho de cada um até ali (pênaltis, goleada, sufoco). Nada de clichê ("o grande dia chegou", "quem leva?"), sem emoji, sem aspas, sem inventar números. Responda {"title": "..."}.',
      input: `${STAGE(m.round_name)} da ${m.comp_name}: ${m.home_name} × ${m.away_name}.\n${side(m.home_id, m.home_name)}\n${side(m.away_id, m.away_name)}${avoid.length ? `\n\nNão repita:\n${avoid.map((x) => `- ${x}`).join('\n')}` : ''}`,
    });
    const t = r.data.title?.trim().replace(/^["“]|["”]$/g, '');
    return t && t.length <= 100 ? t : fallback();
  } catch {
    return fallback();
  }
}
