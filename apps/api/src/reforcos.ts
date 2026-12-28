import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { loadLeagueView } from './leagueView.js';
import { must, type AppContext } from './context.js';
import { dealDate, type LeagueRow } from './sync.js';

/*
 * Reforços de cada clube: a lista "Todas as transferências" do mundo no SM
 * (transfer-market-mobile.php?action=all-transfers) chega pela sincronização como uma página "raw".
 * Fica em transfers (uma linha por TransferID) e vira a lista por clube, separada por divisão, para o grupo votar
 * em quem fez o melhor mercado.
 */

type Any = Record<string, unknown>;
export const ALL_TRANSFERS = 'action=all-transfers';

/** Posição resumida a partir da sigla do SM: "D,MD,M(D)" → LAT, "MA(DEC),A(DE)" → PNT. */
export function shortPos(raw: string): string {
  const d = raw.replace(/<[^>]+>/g, '').trim();
  if (!d) return '';
  const tok = d.split(',')[0]!;
  const sideOf = (t: string) => (t.match(/\(([A-Z]+)\)/) ?? [])[1] ?? (d.match(/\(([A-Z]+)\)/) ?? [])[1] ?? '';
  const base = tok.replace(/\(.*/, '');
  const side = sideOf(tok);
  const all = d.split(',').map((x) => x.replace(/\(.*/, ''));
  if (base === 'G') return 'GOL';
  if (base === 'D') return side.includes('C') ? (all.includes('MD') && side === 'C' ? 'VOL' : 'ZAG') : 'LAT';
  if (base === 'MD') return 'VOL';
  if (base === 'M') return 'MEI';
  if (base === 'MA') return side === 'C' ? 'MEI' : 'PNT';
  if (base === 'A') return 'ATA';
  return base;
}

const AMB = new Set(['SILVA', 'RONALDO', 'MBAPPÉ', 'PEDRO', 'COSTA', 'LUCAS', 'JESUS', 'JÚNIOR', 'GOMES', 'MOREIRA', 'VEIGA', 'COULIBALY', 'HALL', 'JAMES', 'SALAH', 'GABRIEL', 'KING', 'SCOTT', 'SIMÕES', 'SANTOS', 'MORA']);
const title = (s: string) => s.toLowerCase().replace(/(^|[\s\-'])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
/** "V.OSIMHEN" → "Osimhen"; "C.RONALDO" → "C. Ronaldo" (sobrenome comum leva a inicial). */
export function playerLabel(p: string): string {
  const i = p.indexOf('.');
  if (i < 0 || i > 3) return title(p);
  const sur = p.slice(i + 1).trim();
  return (AMB.has(sur.toUpperCase()) ? `${p.slice(0, i)}. ` : '') + title(sur);
}

export const money = (v: number) => (v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : String(v));

export interface SmTransferRow {
  sm_ref: string;
  player_name: string;
  player_sm_id: string | null;
  from_sm: string | null;
  to_sm: string | null;
  from_name: string | null;
  to_name: string | null;
  fee: number | null;
  market_value: number | null;
  rating_at: number | null;
  age_at: number | null;
  position: string;
  status: 'concluida' | 'aceita';
  offers: string[];
  deal_date: string | null;
}

/** Converte a resposta do SM em linhas (só concluídas e ofertas aceitas). */
export function parseAllTransfers(data: unknown, now = new Date()): SmTransferRow[] {
  const list = (data as { Transfers?: unknown } | null)?.Transfers;
  if (!Array.isArray(list)) return [];
  const num = (x: unknown) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : Number(x));
  const out: SmTransferRow[] = [];
  for (const t of list as Any[]) {
    const status = Number(t.Status);
    if (status !== 9 && status !== 3) continue;
    if (!t.TransferID || !t.PlayerName) continue;
    const from = String(t.ClubFromID ?? '0');
    out.push({
      sm_ref: `at:${t.TransferID}`,
      player_name: String(t.PlayerName),
      player_sm_id: t.PlayerDataID ? String(t.PlayerDataID) : null,
      from_sm: from && from !== '0' ? from : null,
      to_sm: t.ClubToID ? String(t.ClubToID) : null,
      from_name: from === '0' ? 'Passe livre' : t.ClubFromName ? String(t.ClubFromName) : null,
      to_name: t.ClubToName ? String(t.ClubToName) : null,
      fee: num(t.Amount),
      market_value: num(t.Value),
      rating_at: num(t.PlayerRating),
      age_at: num(t.Age),
      position: shortPos(String(t.PositionDis ?? '')),
      status: status === 9 ? 'concluida' : 'aceita',
      offers: [t.PlayerOffer1Name, t.PlayerOffer2Name, t.PlayerOffer3Name].filter((x) => typeof x === 'string' && x).map(String),
      deal_date: dealDate(t.AcceptDate, now),
    });
  }
  return [...new Map(out.map((r) => [r.sm_ref, r])).values()];
}

/** Grava a lista de transferências vinda na sincronização. Ofertas aceitas que sumiram da lista são apagadas. */
export async function ingestAllTransfers(ctx: AppContext, leagueId: string, raw: Array<{ url?: unknown; data?: unknown }>) {
  const page = raw.find((r) => String(r.url ?? '').includes(ALL_TRANSFERS));
  if (!page) return null;
  const rows = parseAllTransfers(page.data);
  if (!rows.length) return { saved: 0 };
  const clubs = must(await ctx.db.from('clubs').select('id,sm_club_id').eq('league_id', leagueId), 'clubes') as Array<{ id: string; sm_club_id: number }>;
  const idOf = new Map(clubs.map((c) => [String(c.sm_club_id), c.id]));
  const mine = rows.filter((r) => (r.to_sm && idOf.has(r.to_sm)) || (r.from_sm && idOf.has(r.from_sm)));
  const db = mine.map((r) => ({
    league_id: leagueId,
    sm_ref: r.sm_ref,
    player_name: r.player_name,
    player_sm_id: r.player_sm_id,
    from_club_id: r.from_sm ? idOf.get(r.from_sm) ?? null : null,
    to_club_id: r.to_sm ? idOf.get(r.to_sm) ?? null : null,
    from_name: r.from_name,
    to_name: r.to_name,
    fee: r.fee,
    market_value: r.market_value,
    rating_at: r.rating_at,
    age_at: r.age_at,
    position: r.position,
    status: r.status,
    offers: r.offers,
    deal_date: r.deal_date,
  }));
  for (let i = 0; i < db.length; i += 300) must(await ctx.db.from('transfers').upsert(db.slice(i, i + 300), { onConflict: 'league_id,sm_ref' }), 'transferências');
  const keep = new Set(db.map((r) => r.sm_ref));
  const { data: pend } = await ctx.db.from('transfers').select('sm_ref').eq('league_id', leagueId).eq('status', 'aceita').like('sm_ref', 'at:%');
  const gone = (pend ?? []).map((x) => String(x.sm_ref)).filter((x) => !keep.has(x));
  if (gone.length) await ctx.db.from('transfers').delete().eq('league_id', leagueId).in('sm_ref', gone);
  return { saved: db.length };
}

export interface Reforco {
  id: string;
  player: string;
  label: string;
  pos: string;
  rating: number | null;
  age: number | null;
  from: string;
  fromLeague: boolean;
  fee: number | null;
  value: number | null;
  offers: string[];
  status: 'concluida' | 'aceita';
  disputed: boolean;
  date: string | null;
  seenAt: string | null;
}
export interface ClubReforcos {
  smId: string;
  name: string;
  division: string;
  coach: { id: string; name: string } | null;
  arrivals: Reforco[];
  departures: number;
  spent: number;
}

const divKey = (d: string | null) => (d ?? '').match(/\d+/)?.[0] ?? '1';

export async function loadReforcos(ctx: AppContext, leagueId: string) {
  const [cl, tr, coaches] = await Promise.all([
    ctx.db.from('clubs').select('id,sm_club_id,name,division').eq('league_id', leagueId),
    ctx.db.from('transfers').select('sm_ref,player_name,from_club_id,to_club_id,from_name,fee,market_value,rating_at,age_at,position,status,offers,deal_date,first_seen_at').eq('league_id', leagueId).like('sm_ref', 'at:%').limit(2000),
    coachIndex(ctx, leagueId),
  ]);
  const clubs = (cl.data ?? []) as Array<{ id: string; sm_club_id: number; name: string; division: string | null }>;
  const byId = new Map(clubs.map((c) => [c.id, c]));
  const rows = (tr.data ?? []) as Array<Any>;
  const pending = new Map<string, number>();
  for (const t of rows) if (t.status === 'aceita') pending.set(String(t.player_name), (pending.get(String(t.player_name)) ?? 0) + 1);
  const out = new Map<string, ClubReforcos>();
  for (const c of clubs) out.set(c.id, { smId: String(c.sm_club_id), name: c.name, division: divKey(c.division), coach: coaches.get(String(c.sm_club_id)) ?? null, arrivals: [], departures: 0, spent: 0 });
  for (const t of rows) {
    const to = t.to_club_id ? out.get(String(t.to_club_id)) : undefined;
    const fromClub = t.from_club_id ? byId.get(String(t.from_club_id)) : undefined;
    if (to) {
      const fee = t.fee === null ? null : Number(t.fee);
      to.arrivals.push({
        id: String(t.sm_ref),
        player: String(t.player_name),
        label: playerLabel(String(t.player_name)),
        pos: String(t.position ?? ''),
        rating: t.rating_at === null ? null : Number(t.rating_at),
        age: t.age_at === null ? null : Number(t.age_at),
        from: fromClub?.name ?? String(t.from_name ?? ''),
        fromLeague: !!fromClub,
        fee,
        value: t.market_value === null ? null : Number(t.market_value),
        offers: Array.isArray(t.offers) ? (t.offers as string[]).map(playerLabel) : [],
        status: t.status === 'aceita' ? 'aceita' : 'concluida',
        disputed: t.status === 'aceita' && (pending.get(String(t.player_name)) ?? 0) > 1,
        date: t.deal_date ? String(t.deal_date) : null,
        seenAt: t.first_seen_at ? String(t.first_seen_at) : null,
      });
      if (t.status !== 'aceita' && fee) to.spent += fee;
    }
    const from = t.from_club_id ? out.get(String(t.from_club_id)) : undefined;
    if (from && t.status !== 'aceita') from.departures++;
  }
  const list = [...out.values()];
  for (const c of list) c.arrivals.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || a.label.localeCompare(b.label));
  list.sort((a, b) => a.division.localeCompare(b.division) || b.arrivals.length - a.arrivals.length || a.name.localeCompare(b.name));
  const dates = rows.map((t) => String(t.deal_date ?? '')).filter(Boolean).sort();
  return { clubs: list, total: rows.length, from: dates[0] ?? null, to: dates[dates.length - 1] ?? null };
}

const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');

export function reforcoLine(r: Reforco): string {
  let price: string;
  if (r.from === 'Passe livre') price = 'passe livre';
  else if (!r.fee && r.offers.length) price = `troca por ${r.offers.join(' + ')}`;
  else price = `${money(r.fee ?? 0)}${r.offers.length ? ` + ${r.offers.join(' + ')}` : ''}`;
  const from = r.from && r.from !== 'Passe livre' ? ` — ${r.from}` : '';
  const pend = r.status === 'aceita' ? (r.disputed ? ' ⏳ _em disputa_' : ' ⏳') : '';
  return `• ${r.label} (${[r.pos, r.rating].filter(Boolean).join(', ')})${from} · ${price}${pend}`;
}

export function reforcosBody(clubs: ClubReforcos[], o: { division: string; compName: string; mode: 'completo' | 'resumo'; tags: boolean; from: string | null; to: string | null; vote: boolean }) {
  const icon = o.division === '2' ? '🟠' : o.division === '1' ? '🔵' : '🔄';
  const lines = [`${icon} *${o.compName.toUpperCase()} · REFORÇOS DE CADA CLUBE*`, `_${o.from && o.to && o.from !== o.to ? `Mercado de ${ddmm(o.from)} a ${ddmm(o.to)}` : o.to ? `Mercado até ${ddmm(o.to)}` : 'Mercado'} · tudo que foi fechado no jogo_`, ''];
  const empty: string[] = [];
  let anyPending = false;
  let anyDisputed = false;
  for (const c of clubs) {
    const who = c.coach ? (o.tags ? `@${c.coach.name}` : c.coach.name) : 'sem técnico';
    const n = c.arrivals.length;
    if (!n) {
      empty.push(`*${c.name}* (${who})`);
      continue;
    }
    lines.push(`*${c.name}* (${who}) — ${n} reforço${n > 1 ? 's' : ''}${c.spent ? ` · ${money(c.spent)} gastos` : ''}`);
    const show = o.mode === 'resumo' ? c.arrivals.slice(0, 5) : c.arrivals;
    for (const r of show) {
      lines.push(reforcoLine(r));
      if (r.status === 'aceita') anyPending = true;
      if (r.disputed) anyDisputed = true;
    }
    if (show.length < n) lines.push(`_+ ${n - show.length} reforço${n - show.length > 1 ? 's' : ''}_`);
    lines.push('');
  }
  if (empty.length) lines.push(`Ainda sem reforço: ${empty.join(' · ')}`, '');
  if (anyPending) lines.push('⏳ = oferta aceita, ainda não concluída');
  if (anyDisputed) lines.push('_Em disputa_ = mais de um clube com oferta aceita pelo mesmo jogador');
  if (anyPending || anyDisputed) lines.push('');
  if (o.vote) lines.push('🗳️ Com a lista na mão: *quem fez o melhor mercado até agora?*');
  return lines.join('\n').trim();
}

export function registerReforcos(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/reforcos', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    return loadReforcos(ctx, id);
  });

  /** Post da divisão: a lista de reforços de cada clube, com os técnicos marcados, para o grupo votar. */
  app.post('/leagues/:id/reforcos/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        division: z.enum(['1', '2', 'all']).default('1'),
        mode: z.enum(['completo', 'resumo']).default('completo'),
        tags: z.boolean().default(true),
        vote: z.boolean().default(true),
        poll: z.boolean().default(false),
        clubs: z.array(z.string()).max(40).optional(),
      })
      .parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { branding?: { title?: string; divisions?: Record<string, { title?: string }> } };
    const r = await loadReforcos(ctx, id);
    if (!r.total) throw new HttpError(400, 'Nenhuma transferência sincronizada ainda. Rode a sincronização com o SM aberto.');
    let clubs = r.clubs.filter((c) => b.division === 'all' || c.division === b.division);
    if (b.clubs?.length) clubs = clubs.filter((c) => b.clubs!.includes(c.smId));
    if (!clubs.length) throw new HttpError(400, 'Nenhum clube nessa seleção.');
    const br = league.branding;
    const compName = b.division === 'all' ? br?.title ?? league.name : br?.divisions?.[b.division]?.title ?? br?.title ?? league.name;
    const body = reforcosBody(clubs, { division: b.division, compName, mode: b.mode, tags: b.tags, from: r.from, to: r.to, vote: b.vote });
    const title = `Reforços · ${compName}${r.to ? ` · até ${ddmm(r.to)}` : ''}`;
    const withArrivals = clubs.filter((c) => c.arrivals.length);
    const divPoll = b.poll && withArrivals.length >= 2 ? { question: 'Quem fez o melhor mercado até agora?', options: withArrivals.slice(0, 12).map((c) => c.name) } : null;
    const saved = await saveContent(ctx, league, {
      program: 'reforcos',
      scope: {},
      tone: 'jornalistico',
      title,
      body,
      data: {
        plain: true,
        division: b.division === 'all' ? null : b.division,
        reforcos: { division: b.division, mode: b.mode, clubs: clubs.map((c) => ({ club: c.smId, n: c.arrivals.length, spent: c.spent })) },
        ...(divPoll ? { poll: divPoll } : {}),
        topic: { key: `reforcos:${b.division}:${r.to ?? ''}`, title, kind: 'reforcos', coachIds: clubs.map((c) => c.coach?.id).filter(Boolean) },
      },
      missing: [],
      actorId: u.id,
    });
    return { id: saved.id, title, body, art: null, poll: divPoll };
  });

  /** Post de um clube: arte com o resumo do mercado (reforços, gastos, saídas) e, se pedir, uma enquete. */
  app.post('/leagues/:id/reforcos/club/:club/post', async (req) => {
    const { id, club } = req.params as { id: string; club: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        tags: z.boolean().default(true),
        art: z.boolean().default(true),
        poll: z.enum(['nenhuma', 'nota', 'melhor']).default('nenhuma'),
      })
      .parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { branding?: { theme?: string; title?: string; divisions?: Record<string, { title?: string }> } };
    const r = await loadReforcos(ctx, id);
    const c = r.clubs.find((x) => x.smId === club);
    if (!c) throw new HttpError(404, 'Clube não encontrado nesta liga.');
    if (!c.arrivals.length) throw new HttpError(400, `${c.name} ainda não tem reforço.`);
    const br = league.branding;
    const compName = br?.divisions?.[c.division]?.title ?? br?.title ?? league.name;
    const style: 'ucl' | 'uel' = c.division === '2' && br?.theme === 'ucl' ? 'uel' : 'ucl';
    const who = c.coach ? (b.tags ? `@${c.coach.name}` : c.coach.name) : null;
    const n = c.arrivals.length;
    const head = [`🔄 *REFORÇOS · ${c.name.toLocaleUpperCase('pt-BR')}*`, who ? `Técnico: ${who}` : null, '', `📥 ${n} reforço${n > 1 ? 's' : ''} · 💰 ${c.spent ? money(c.spent) : '0'} investidos · 📤 ${c.departures} saída${c.departures === 1 ? '' : 's'}`].filter((x) => x !== null) as string[];
    const lines = [...head, '', ...c.arrivals.map(reforcoLine)];
    if (c.arrivals.some((a) => a.status === 'aceita')) lines.push('', '⏳ = oferta aceita, ainda não concluída');
    let poll: { question: string; options: string[] } | null = null;
    if (b.poll === 'nota') poll = { question: `Como você avalia o mercado do ${c.name}?`, options: ['🔥 Nota 10, montou um timaço', '👍 Bom, reforçou bem', '😐 Mediano, faltou peça', '👎 Fraco, gastou mal'] };
    if (b.poll === 'melhor') {
      const opts = [...new Set(c.arrivals.slice(0, 11).map((a) => `${a.label} (${a.pos}, ${a.rating ?? '–'})`))];
      poll = opts.length >= 2 ? { question: `Qual o melhor reforço do ${c.name}?`, options: opts } : { question: `Como você avalia o mercado do ${c.name}?`, options: ['🔥 Nota 10, montou um timaço', '👍 Bom, reforçou bem', '😐 Mediano, faltou peça', '👎 Fraco, gastou mal'] };
    }
    if (poll) lines.push('', `🗳️ ${poll.question} Vota aí 👇`);
    const body = lines.join('\n').trim();
    const title = `Reforços · ${c.name}${r.to ? ` · até ${ddmm(r.to)}` : ''}`;
    const rows = c.arrivals.slice(0, 10).map((a) => ({
      name: a.label,
      pos: a.pos,
      rating: a.rating,
      from: a.from === 'Passe livre' ? '' : a.from,
      price: a.from === 'Passe livre' ? 'Passe livre' : !a.fee && a.offers.length ? `Troca: ${a.offers.join(' + ')}` : `${money(a.fee ?? 0)}${a.offers.length ? ` + ${a.offers.join(' + ')}` : ''}`,
      pending: a.status === 'aceita',
    }));
    const saved = await saveContent(ctx, league, {
      program: 'reforcos',
      scope: {},
      tone: 'jornalistico',
      title,
      body,
      data: {
        plain: true,
        division: c.division,
        reforcoClube: { style, club: c.smId, name: c.name, coach: c.coach?.name ?? null, date: r.to ? `Até ${ddmm(r.to)}` : '', count: n, spent: c.spent ? money(c.spent) : '0', departures: c.departures, rows, more: Math.max(0, n - rows.length), comp: compName },
        ...(poll ? { poll } : {}),
        topic: { key: `reforcos:club:${c.smId}:${r.to ?? ''}`, title, kind: 'reforcos', coachIds: c.coach ? [c.coach.id] : [] },
      },
      missing: [],
      actorId: u.id,
    });
    let art: string | null = null;
    if (b.art)
      art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
        ctx.log.warn({ err: (e as Error).message }, 'arte dos reforços falhou');
        return null;
      }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art, poll };
  });
}
