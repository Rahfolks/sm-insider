import { matchPlayers, type RosterPlayer } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { teamKey } from './realFootball.js';
import type { LeagueRow } from './sync.js';
import { allowed, get, roster } from './trends.js';

/*
 * Mercado da Bola: o vai e vem do futebol mundial.
 * O servidor lê a tabela pública do mercado (jogador, clube, clube interessado, situação),
 * respeitando o robots.txt, e guarda só esses fatos com o link da fonte. Nada de texto ou foto da matéria.
 * Cada negócio é cruzado com a liga: jogador que também está num elenco do Donos da Bola
 * e clube real com o mesmo nome de um clube da liga viram gancho para marcar o técnico.
 */

export const MARKET_SOURCES = [{ name: '365Scores', url: 'https://www.365scores.com/pt-br/news/magazine/transferencias-futebol-hoje/' }];
const REFRESH_MIN = 30;

export type DealStatus = 'fechado' | 'negociando' | 'interesse' | 'melou' | 'livre' | 'renovou' | 'outro';
export interface Deal { player: string; from: string | null; to: string | null; statusRaw: string; status: DealStatus }

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const strip = (h: string) =>
  h
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();

export function dealStatus(raw: string): DealStatus {
  const t = plain(raw);
  if (/renov/.test(t)) return 'renovou';
  if (/recus|cancel|desist|melou|vetad|travad|descart/.test(t)) return 'melou';
  if (/sem clube|livre|rescind|rescis|fim de contrato|deixou|dispensad/.test(t)) return 'livre';
  if (/fechad|acert|assin|oficial|contratad|concluid|anunciad|confirmad|emprestad|vendid/.test(t)) return 'fechado';
  if (/negoci|propost|ofert|conversa|avancad|tratativ/.test(t)) return 'negociando';
  if (/interess|sondag|mira|monitor|observ|desej|alvo|pretend/.test(t)) return 'interesse';
  return 'outro';
}

const noClub = (s: string | null) => (s && /^(-|—|sem clube|nenhum|n\/a|livre)$/i.test(s.trim()) ? null : s?.trim() || null);

/** Lê a tabela do mercado (Jogador | Clube | Clube interessado | Situação) de uma página HTML. */
export function parseMarketTable(html: string): Deal[] {
  const out: Deal[] = [];
  for (const tb of html.match(/<table[\s\S]*?<\/table>/gi) ?? []) {
    const rows = (tb.match(/<tr[\s\S]*?<\/tr>/gi) ?? []).map((r) => (r.match(/<t[hd][^>]*>[\s\S]*?<\/t[hd]>/gi) ?? []).map(strip));
    if (rows.length < 2) continue;
    const head = rows[0]!.map(plain);
    const col = (re: RegExp) => head.findIndex((h) => re.test(h));
    const iP = col(/jogador|atleta|nome/);
    const iTo = col(/interessad|destino|para|novo clube/);
    const iFrom = head.findIndex((h, i) => i !== iTo && /clube|time|origem|^de$/.test(h));
    const iS = col(/status|situac/);
    if (iP < 0 || iS < 0 || (iFrom < 0 && iTo < 0)) continue;
    for (const r of rows.slice(1)) {
      const player = r[iP]?.trim();
      const statusRaw = r[iS]?.trim() ?? '';
      if (!player || player.length > 60 || !statusRaw) continue;
      out.push({ player, from: noClub(iFrom >= 0 ? r[iFrom] ?? null : null), to: noClub(iTo >= 0 ? r[iTo] ?? null : null), statusRaw: statusRaw.slice(0, 60), status: dealStatus(statusRaw) });
    }
  }
  return out;
}

export const dealKey = (d: Pick<Deal, 'player' | 'from' | 'to'>) => createHash('sha1').update(`${plain(d.player)}|${plain(d.from ?? '')}|${plain(d.to ?? '')}`).digest('hex').slice(0, 20);

/** Lê as fontes e grava os negócios (novos entram; mudança de situação fica registrada). */
export async function refreshMarket(ctx: AppContext, leagueId: string) {
  const report: Array<{ source: string; status: string; count: number }> = [];
  for (const s of MARKET_SOURCES) {
    try {
      if (!(await allowed(s.url))) {
        report.push({ source: s.name, status: 'robots', count: 0 });
        continue;
      }
      const r = await get(s.url);
      if (!r.ok) {
        report.push({ source: s.name, status: `HTTP ${r.status}`, count: 0 });
        continue;
      }
      const deals = parseMarketTable(await r.text());
      const now = new Date().toISOString();
      const { data: old } = await ctx.db.from('market_deals').select('key,status').eq('league_id', leagueId).in('key', deals.map(dealKey));
      const before = new Map((old ?? []).map((o) => [o.key as string, o.status as string]));
      const seen = new Set<string>();
      const rows = deals.flatMap((d) => {
        const key = dealKey(d);
        if (seen.has(key)) return [];
        seen.add(key);
        const prev = before.get(key);
        return [{ league_id: leagueId, key, player: d.player, from_club: d.from, to_club: d.to, status: d.status, status_raw: d.statusRaw, source: s.name, source_url: s.url, last_seen: now, ...(prev === undefined ? { first_seen: now } : {}), ...(prev !== undefined && prev !== d.status ? { prev_status: prev, status_changed_at: now } : {}) }];
      });
      // novos e alterados primeiro (colunas diferentes), depois só o last_seen dos demais
      const fresh = rows.filter((r) => !before.has(r.key) || before.get(r.key) !== r.status);
      const same = rows.filter((r) => before.has(r.key) && before.get(r.key) === r.status);
      for (const part of [fresh, same]) if (part.length) must(await ctx.db.from('market_deals').upsert(part, { onConflict: 'league_id,key' }), 'mercado');
      report.push({ source: s.name, status: deals.length ? 'ok' : 'sem_itens', count: deals.length });
    } catch (e) {
      report.push({ source: s.name, status: `erro: ${(e as Error).message}`.slice(0, 120), count: 0 });
    }
  }
  lastRefresh.set(leagueId, { at: Date.now(), report });
  return report;
}
const lastRefresh = new Map<string, { at: number; report: Array<{ source: string; status: string; count: number }> }>();

type Row = { key: string; player: string; from_club: string | null; to_club: string | null; status: DealStatus; status_raw: string | null; prev_status: string | null; source: string; source_url: string; first_seen: string; last_seen: string; status_changed_at: string | null; posted_at: string | null };
export interface LeagueLink { players: Array<{ player: string; club: string; smClubId: string; coach: string | null }>; clubs: Array<{ side: 'from' | 'to'; club: string; smClubId: string; coach: string | null }> }

/** Cruza o negócio com a liga: mesmo jogador num elenco do Donos e clube real com o nome de um clube da liga. */
export function leagueLink(d: { player: string; from_club: string | null; to_club: string | null }, players: RosterPlayer[], clubs: Array<{ smClubId: string; name: string }>, coach: (id: string) => string | null): LeagueLink {
  const hits = matchPlayers(d.player, players).filter((m) => {
    // só nome completo igual (2+ palavras): apelido ou sobrenome sozinho pode ser outro jogador
    // (o Martinelli do Fluminense não é o Gabriel Martinelli; o Vitinho do Botafogo não é o do PSG)
    const a = plain(d.player).replace(/[^a-z0-9]+/g, ' ').trim(), b = plain(m.player).replace(/[^a-z0-9]+/g, ' ').trim();
    return a.split(' ').length >= 2 && a === b;
  });
  const ck = (n: string | null) => (n ? clubs.find((c) => teamKey(c.name) === teamKey(n)) : undefined);
  const out: LeagueLink = { players: hits.map((m) => ({ player: m.player, club: m.club, smClubId: m.smClubId, coach: coach(m.smClubId) })), clubs: [] };
  const f = ck(d.from_club), t = ck(d.to_club);
  if (f) out.clubs.push({ side: 'from', club: f.name, smClubId: f.smClubId, coach: coach(f.smClubId) });
  if (t) out.clubs.push({ side: 'to', club: t.name, smClubId: t.smClubId, coach: coach(t.smClubId) });
  return out;
}

export const STATUS_LABEL: Record<DealStatus, { icon: string; label: string }> = {
  fechado: { icon: '✅', label: 'Fechado' },
  negociando: { icon: '🤝', label: 'Negociando' },
  interesse: { icon: '👀', label: 'Interesse' },
  melou: { icon: '❌', label: 'Melou' },
  livre: { icon: '🆓', label: 'Livre no mercado' },
  renovou: { icon: '✍️', label: 'Renovou' },
  outro: { icon: '📌', label: 'Mercado' },
};

const ddmm = (d = new Date()) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });

/** Ganchos da liga para o texto: provocação curta e só com o que o cruzamento achou. */
export function hookLines(rows: Array<{ player: string; from_club: string | null; to_club: string | null; status: DealStatus; link: LeagueLink }>, tag: (c: string | null) => string) {
  const out: string[] = [];
  for (const r of rows) {
    for (const p of r.link.players) {
      const st = r.status === 'fechado' ? `foi fechado com o ${r.to_club ?? 'novo clube'}` : r.status === 'negociando' ? `está em negociação com o ${r.to_club ?? 'outro clube'}` : r.status === 'interesse' ? `está na mira do ${r.to_club ?? 'mercado'}` : r.status === 'melou' ? `teve o negócio melado` : r.status === 'livre' ? 'está livre no mercado' : 'está no noticiário do mercado';
      out.push(`• Na vida real, *${r.player}* ${st}. Aqui ele joga no ${p.club}${p.coach ? ` do ${tag(p.coach)}` : ''}: vende antes que desvalorize ou segura?`);
    }
    for (const c of r.link.clubs) {
      if (!c.coach) continue;
      out.push(
        c.side === 'to'
          ? `• O ${r.to_club} da vida real ${r.status === 'fechado' ? 'fechou com' : r.status === 'melou' ? 'levou um não de' : 'quer'} *${r.player}*. ${tag(c.coach)}, e o seu ${c.club} no Donos, vai buscar quem?`
          : `• O ${r.from_club} da vida real ${r.status === 'fechado' ? 'perdeu' : 'pode perder'} *${r.player}*. ${tag(c.coach)}, seu ${c.club} aguenta um desmanche desses?`,
      );
    }
  }
  return [...new Set(out)].slice(0, 5);
}

export function marketBody(rows: Array<{ player: string; from_club: string | null; to_club: string | null; status: DealStatus; link: LeagueLink }>, hooks: string[], sources: Array<{ name: string; url: string }>) {
  const L = [`💸 *MERCADO DA BOLA · ${ddmm()}*`, '_O vai e vem do futebol mundial_', ''];
  for (const r of rows) {
    const s = STATUS_LABEL[r.status];
    const route = r.from_club && r.to_club ? `${r.from_club} → ${r.to_club}` : r.to_club ? `→ ${r.to_club}` : r.from_club ? `${r.from_club} → ?` : '';
    L.push(`${s.icon} *${r.player}* · ${route} _(${s.label.toLowerCase()})_`);
  }
  if (hooks.length) L.push('', '🎮 *E no Donos da Bola?*', ...hooks);
  L.push('', '👇 Qual desses negócios você fazia no seu time?');
  L.push('', `Fonte: ${sources.map((s) => `${s.name} (${s.url})`).join(' · ')}`);
  return L.join('\n');
}

export function registerMercadoBola(app: FastifyInstance, ctx: AppContext) {
  const ctxLeague = async (id: string) => must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;

  /** Lista o mercado (atualiza a fonte se a leitura tiver mais de 30 min ou se pedirem). */
  app.get('/leagues/:id/mercado-bola', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'coach');
    const q = z.object({ refresh: z.coerce.boolean().default(false) }).parse(req.query ?? {});
    const last = lastRefresh.get(id);
    if (q.refresh || !last || Date.now() - last.at > REFRESH_MIN * 60_000) await refreshMarket(ctx, id);
    const league = await ctxLeague(id);
    const since = new Date(Date.now() - 21 * 86400_000).toISOString();
    const { data } = await ctx.db.from('market_deals').select('*').eq('league_id', id).gte('last_seen', since).order('last_seen', { ascending: false }).limit(300);
    const rows = (data ?? []) as Row[];
    const players = await roster(ctx, league);
    const view = await loadLeagueView(ctx, league);
    const clubs = view.divisions.flatMap((d) => d.standings.map((r) => ({ smClubId: r.smClubId, name: r.name })));
    const coaches = await coachIndex(ctx, id);
    const coach = (cid: string) => coaches.get(cid)?.name ?? null;
    const newest = rows.reduce((a, r) => (r.last_seen > a ? r.last_seen : a), '');
    return {
      checkedAt: lastRefresh.get(id) ? new Date(lastRefresh.get(id)!.at).toISOString() : null,
      report: lastRefresh.get(id)?.report ?? [],
      sources: MARKET_SOURCES,
      deals: rows.map((r) => ({ ...r, current: r.last_seen === newest, isNew: Date.now() - new Date(r.first_seen).getTime() < 36 * 3600_000, changed: !!r.status_changed_at && Date.now() - new Date(r.status_changed_at).getTime() < 36 * 3600_000, link: leagueLink(r, players, clubs, coach) })),
    };
  });

  /** Monta o post do Mercado da Bola com os negócios escolhidos: arte própria, texto editável e ganchos da liga. */
  app.post('/leagues/:id/mercado-bola/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ keys: z.array(z.string().max(40)).min(1).max(8), audience: z.enum(['tecnicos', 'nenhum']).default('tecnicos') }).parse(req.body ?? {});
    const league = await ctxLeague(id);
    const { data } = await ctx.db.from('market_deals').select('*').eq('league_id', id).in('key', b.keys);
    const byKey = new Map(((data ?? []) as Row[]).map((r) => [r.key, r]));
    const picked = b.keys.map((k) => byKey.get(k)).filter((r): r is Row => !!r);
    if (!picked.length) throw new HttpError(400, 'Nenhum negócio encontrado. Atualize o mercado.');
    const players = await roster(ctx, league);
    const view = await loadLeagueView(ctx, league);
    const clubs = view.divisions.flatMap((d) => d.standings.map((r) => ({ smClubId: r.smClubId, name: r.name })));
    const coaches = await coachIndex(ctx, id);
    const coach = (cid: string) => coaches.get(cid)?.name ?? null;
    const rows = picked.map((r) => ({ player: r.player, from_club: r.from_club, to_club: r.to_club, status: r.status, link: leagueLink(r, players, clubs, coach) }));
    const tag = (c: string | null) => (c ? (b.audience === 'tecnicos' ? `@${c}` : c) : 'técnico');
    const hooks = hookLines(rows, tag);
    const sources = [...new Map(picked.map((r) => [r.source, { name: r.source, url: r.source_url }])).values()];
    const body = marketBody(rows, hooks, sources);
    const coachIds = [...new Set(rows.flatMap((r) => [...r.link.players.map((p) => p.smClubId), ...r.link.clubs.map((c) => c.smClubId)]).map((cid) => coaches.get(cid)?.id).filter(Boolean))];
    const saved = await saveContent(ctx, league, {
      program: 'mercado_bola',
      scope: {},
      tone: 'provocativo',
      title: `Mercado da Bola · ${ddmm()}: ${rows.map((r) => r.player).slice(0, 3).join(', ')}`.slice(0, 160),
      body,
      data: {
        plain: true,
        mercadoBola: { date: ddmm(), source: sources.map((s) => s.name).join(' · '), rows: rows.map((r) => ({ player: r.player, from: r.from_club, to: r.to_club, status: r.status, league: r.link.players[0] ? `${r.link.players[0].club}${r.link.players[0].coach ? ` · @${r.link.players[0].coach}` : ''}` : r.link.clubs[0]?.coach ? `${r.link.clubs[0].club} · @${r.link.clubs[0].coach}` : null })) },
        topic: { key: `mercado-bola:${ddmm()}`, title: `Mercado da Bola · ${ddmm()}`, kind: 'mercado', coachIds },
      },
      missing: [],
      actorId: u.id,
    });
    await ctx.db.from('market_deals').update({ posted_at: new Date().toISOString() }).eq('league_id', id).in('key', picked.map((r) => r.key));
    const art = (await createArtwork(ctx, league, saved.id, view).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });
}
