import { cleanHeadline, extractHeadlines, isFeed, isNewsSitemap, matchClubs, matchPlayers, parseFeed, parseNewsSitemap, robotsAllows, type Headline, type RosterPlayer } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { activity, must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Radar de Tendências e Futebol Real × Liga.
 * - Fontes: o servidor lê a página (ou o RSS) respeitando o robots.txt, guarda só título, link e data,
 *   e registra a situação real de cada fonte (ok, bloqueado pelo site, proibido no robots, erro).
 * - Cada manchete é cruzada com os jogadores dos elencos da liga.
 * - Referências: links e prints importados pelo admin, com formato e favorito.
 */

const UA = 'SMInsiderBot/1.0 (+https://sm-insider-web.onrender.com; leitura de manchetes para uma liga privada)';
const FORMATS = ['meme', 'manchete', 'comparativo', 'ranking', 'enquete', 'mercado', 'curiosidade', 'outro'] as const;
const lastManual = new Map<string, number>();

/** Fontes sugeridas pelo admin (cadastradas na primeira abertura da tela). */
const DEFAULT_SOURCES = [
  { name: 'TNT Sports', url: 'https://tntsports.com.br/' },
  { name: '365Scores · Magazine', url: 'https://www.365scores.com/pt-br/news/magazine/' },
  { name: 'ESPN Brasil · Futebol', url: 'https://www.espn.com.br/futebol/' },
  { name: 'OneFootball', url: 'https://onefootball.com/pt-br/inicio' },
];

export async function get(url: string, ms = 20_000) {
  return fetch(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'pt-BR,pt;q=0.9' }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
}

const robotsCache = new Map<string, { at: number; text: string | null }>();
export async function allowed(url: string): Promise<boolean> {
  const u = new URL(url);
  const c = robotsCache.get(u.origin);
  let text = c && Date.now() - c.at < 6 * 3600_000 ? c.text : undefined;
  if (text === undefined) {
    try {
      const r = await get(`${u.origin}/robots.txt`, 10_000);
      text = r.ok ? await r.text() : null; // sem robots.txt = sem restrição
    } catch {
      text = null;
    }
    robotsCache.set(u.origin, { at: Date.now(), text });
  }
  return !text || robotsAllows(text, u.pathname, 'sminsiderbot');
}

type Status = 'ok' | 'bloqueado' | 'robots' | 'sem_itens' | 'erro';
/** Canal do YouTube pela API oficial (YouTube Data API v3, chave grátis do Google). O feed RSS é proibido pelo robots.txt. */
async function readYouTube(channelId: string): Promise<{ status: Status; error: string | null; items: Headline[] }> {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) return { status: 'erro', error: 'Falta a chave YOUTUBE_API_KEY no servidor (grátis no Google Cloud).', items: [] };
  const playlist = `UU${channelId.slice(2)}`;
  const r = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=25&playlistId=${playlist}&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(15_000) });
  const j = (await r.json().catch(() => ({}))) as { items?: Array<{ snippet?: { title?: string; publishedAt?: string; resourceId?: { videoId?: string }; thumbnails?: Record<string, { url?: string }> } }>; error?: { message?: string } };
  if (!r.ok) return { status: r.status === 403 ? 'bloqueado' : 'erro', error: `YouTube: ${j.error?.message ?? `HTTP ${r.status}`}`, items: [] };
  const items: Headline[] = (j.items ?? [])
    .map((it) => it.snippet)
    .filter((sn): sn is NonNullable<typeof sn> => !!sn?.title && !!sn.resourceId?.videoId && !/^(private|deleted) video$/i.test(sn.title))
    .map((sn) => ({ url: `https://www.youtube.com/watch?v=${sn.resourceId!.videoId}`, title: sn.title!, published: sn.publishedAt ?? null, image: sn.thumbnails?.maxres?.url ?? sn.thumbnails?.high?.url ?? sn.thumbnails?.medium?.url ?? null }));
  return items.length ? { status: 'ok', error: null, items } : { status: 'sem_itens', error: 'O canal não devolveu vídeos.', items: [] };
}

async function readSource(url: string): Promise<{ status: Status; error: string | null; items: Headline[] }> {
  try {
    const yt = url.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/);
    if (yt) return await readYouTube(yt[1]!);
    if (!(await allowed(url))) return { status: 'robots', error: 'O robots.txt do site não permite leitura automática desta página.', items: [] };
    const r = await get(url);
    if (r.status === 401 || r.status === 403 || r.status === 429 || r.status === 451) return { status: 'bloqueado', error: `O site recusou a leitura automática (HTTP ${r.status}). Use a importação por link ou print.`, items: [] };
    if (!r.ok) return { status: 'erro', error: `O site respondeu HTTP ${r.status}.`, items: [] };
    const body = await r.text();
    // sitemap de notícias: o trecho depois de # filtra o caminho (ex.: …/latest.xml#/uefachampionsleague/)
    const path = url.includes('#') ? decodeURIComponent(url.split('#')[1]!) : null;
    const items = isNewsSitemap(body) ? parseNewsSitemap(body, path).slice(0, 80) : isFeed(body, r.headers.get('content-type') ?? '') ? parseFeed(body) : extractHeadlines(body, r.url || url);
    if (!items.length) return { status: 'sem_itens', error: 'A página abriu, mas as manchetes são montadas por script e não aparecem para leitura automática. Use a importação por link ou print.', items: [] };
    return { status: 'ok', error: null, items };
  } catch (e) {
    return { status: 'erro', error: `Não foi possível ler: ${(e as Error).message}`, items: [] };
  }
}

export async function roster(ctx: AppContext, league: LeagueRow): Promise<RosterPlayer[]> {
  const view = await loadLeagueView(ctx, league);
  const clubName = new Map(view.divisions.flatMap((d) => d.standings.map((r) => [r.smClubId, r.name] as const)));
  return view.divisions.flatMap((d) => d.players).map((p) => ({ name: p.name, smClubId: p.smClubId, clubName: (p.smClubId && clubName.get(p.smClubId)) || '' }));
}

export async function clubList(ctx: AppContext, leagueId: string) {
  const { data } = await ctx.db.from('clubs').select('sm_club_id,name').eq('league_id', leagueId);
  return ((data ?? []) as Array<{ sm_club_id: number | string; name: string }>).map((c) => ({ smClubId: String(c.sm_club_id), name: c.name }));
}

/** Lê as fontes ativas da liga e guarda as manchetes novas com o cruzamento. */
export async function collectTrends(ctx: AppContext, league: LeagueRow): Promise<{ sources: number; added: number }> {
  const sources = must(await ctx.db.from('trend_sources').select('id,name,url,comp').eq('league_id', league.id).eq('active', true), 'fontes') as Array<{ id: string; name: string; url: string; comp: string | null }>;
  if (!sources.length) return { sources: 0, added: 0 };
  const players = await roster(ctx, league);
  const leagueClubs = await clubList(ctx, league.id);
  let added = 0;
  for (const s of sources) {
    const r = await readSource(s.url);
    await ctx.db.from('trend_sources').update({ last_status: r.status, last_error: r.error, last_checked_at: new Date().toISOString(), last_count: r.items.length }).eq('id', s.id);
    if (!r.items.length) continue;
    const rows = r.items.map((h) => ({ league_id: league.id, source_id: s.id, kind: 'noticia', url: h.url, title: cleanHeadline(h.title).slice(0, 300), source_name: s.name, published_at: h.published, matches: matchPlayers(h.title, players), clubs: matchClubs(h.title, h.keywords, leagueClubs), keywords: h.keywords?.slice(0, 500) ?? null, image_url: h.image ?? null, comp: s.comp ?? null }));
    const ins = await ctx.db.from('trend_items').upsert(rows, { onConflict: 'league_id,url', ignoreDuplicates: true }).select('id');
    if (!ins.error) added += ins.data?.length ?? 0;
  }
  // recalcula o cruzamento das notícias recentes (elenco muda; regras de nome melhoram)
  const recent = must(await ctx.db.from('trend_items').select('id,title,matches,clubs,keywords').eq('league_id', league.id).eq('kind', 'noticia').gte('created_at', new Date(Date.now() - 7 * 86400_000).toISOString()).limit(500), 'recentes') as Array<{ id: string; title: string; matches: unknown; clubs: unknown; keywords: string | null }>;
  for (const it of recent) {
    const m = matchPlayers(it.title, players);
    const c = matchClubs(it.title, it.keywords, leagueClubs);
    if (JSON.stringify(m) !== JSON.stringify(it.matches ?? []) || JSON.stringify(c) !== JSON.stringify(it.clubs ?? [])) await ctx.db.from('trend_items').update({ matches: m, clubs: c }).eq('id', it.id);
  }
  // limpeza: notícias com mais de 30 dias (referências ficam)
  await ctx.db.from('trend_items').delete().eq('league_id', league.id).eq('kind', 'noticia').eq('favorite', false).lt('created_at', new Date(Date.now() - 30 * 86400_000).toISOString());
  return { sources: sources.length, added };
}

export async function collectAllTrends(ctx: AppContext) {
  const leagues = must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone'), 'ligas') as LeagueRow[];
  for (const l of leagues) await collectTrends(ctx, l);
}

/** Notícias com jogador da liga para o quadro Futebol Real × Liga (a escolhida ou a mais recente). */
export async function newsForContent(ctx: AppContext, leagueId: string, newsId?: string) {
  let q = ctx.db.from('trend_items').select('id,title,url,source_name,published_at,matches').eq('league_id', leagueId).eq('kind', 'noticia').order('created_at', { ascending: false }).limit(150);
  if (newsId) q = q.eq('id', newsId);
  const rows = must(await q, 'notícias') as Array<{ id: string; title: string; url: string; source_name: string | null; published_at: string | null; matches: Array<{ player: string; smClubId: string; club: string }> }>;
  return rows.filter((r) => r.matches?.length).map((r) => ({ id: r.id, title: cleanHeadline(r.title), url: r.url, source: r.source_name ?? 'Fonte externa', published: r.published_at, matches: r.matches }));
}

export function registerTrends(app: FastifyInstance, ctx: AppContext) {
  const league = async (id: string) => must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone').eq('id', id).single(), 'liga') as LeagueRow;

  app.get('/leagues/:id/trends', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    let sources = must(await ctx.db.from('trend_sources').select('id,name,url,active,last_status,last_error,last_checked_at,last_count').eq('league_id', id).order('created_at'), 'fontes') as Array<Record<string, unknown>>;
    if (!sources.length) {
      must(await ctx.db.from('trend_sources').insert(DEFAULT_SOURCES.map((s) => ({ ...s, league_id: id }))), 'fontes padrão');
      sources = must(await ctx.db.from('trend_sources').select('id,name,url,active,last_status,last_error,last_checked_at,last_count').eq('league_id', id).order('created_at'), 'fontes') as Array<Record<string, unknown>>;
    }
    const items = must(await ctx.db.from('trend_items').select('id,kind,url,title,source_name,published_at,image_path,format,note,favorite,matches,created_at').eq('league_id', id).order('created_at', { ascending: false }).limit(300), 'itens') as Array<{ id: string; kind: string; image_path: string | null; url: string | null } & Record<string, unknown>>;
    const paths = items.map((i) => i.image_path).filter((x): x is string => !!x);
    const signed = paths.length ? ((await ctx.db.storage.from('artworks').createSignedUrls(paths, 3600)).data ?? []) : [];
    const urlOf = new Map(signed.map((x) => [x.path, x.signedUrl]));
    // conteúdos já gerados a partir de cada notícia
    const used = must(await ctx.db.from('content_items').select('data_snapshot').eq('league_id', id).not('data_snapshot->>news', 'is', null).limit(300), 'usados') as Array<{ data_snapshot: { news?: string } }>;
    const usedSet = new Set(used.map((u) => u.data_snapshot.news));
    return {
      sources,
      news: items.filter((i) => i.kind === 'noticia').map((i) => ({ ...i, used: !!i.url && usedSet.has(i.url) })),
      refs: items.filter((i) => i.kind === 'referencia').map((i) => ({ ...i, image_url: i.image_path ? urlOf.get(i.image_path) ?? null : null })),
    };
  });

  app.post('/leagues/:id/trends/refresh', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const wait = 3 * 60_000 - (Date.now() - (lastManual.get(id) ?? 0));
    if (wait > 0) throw new HttpError(429, `Leitura feita há pouco. Tente de novo em ${Math.ceil(wait / 1000)} s.`);
    lastManual.set(id, Date.now());
    const r = await collectTrends(ctx, await league(id));
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'trends.refresh', entity: 'trend_sources', metadata: r });
    return r;
  });

  app.post('/leagues/:id/trends/sources', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ name: z.string().trim().min(2).max(60), url: z.string().trim().url().max(500) }).parse(req.body);
    if (!/^https:\/\//.test(b.url)) throw new HttpError(400, 'Use um endereço https.');
    must(await ctx.db.from('trend_sources').insert({ league_id: id, name: b.name, url: b.url }), 'fonte');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'trends.source.add', entity: 'trend_sources', metadata: { url: b.url } });
    return { ok: true };
  });

  app.patch('/leagues/:id/trends/sources/:sid', async (req) => {
    const { id, sid } = req.params as { id: string; sid: string };
    requireRole(await authenticate(ctx, req), id, 'league_admin');
    const b = z.object({ active: z.boolean() }).parse(req.body);
    must(await ctx.db.from('trend_sources').update(b).eq('id', sid).eq('league_id', id), 'fonte');
    return { ok: true };
  });

  app.delete('/leagues/:id/trends/sources/:sid', async (req) => {
    const { id, sid } = req.params as { id: string; sid: string };
    requireRole(await authenticate(ctx, req), id, 'league_admin');
    must(await ctx.db.from('trend_sources').delete().eq('id', sid).eq('league_id', id), 'fonte');
    return { ok: true };
  });

  /** Importa uma referência: link (o servidor tenta ler o título) e/ou print, com formato e anotação. */
  app.post('/leagues/:id/trends/refs', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        url: z.string().trim().url().max(500).optional(),
        title: z.string().trim().max(200).optional(),
        note: z.string().trim().max(600).optional(),
        format: z.enum(FORMATS).default('outro'),
        dataUrl: z.string().regex(/^data:image\/(png|jpe?g|webp);base64,/).optional(),
      })
      .parse(req.body);
    if (!b.url && !b.dataUrl) throw new HttpError(400, 'Informe um link ou envie um print.');
    let title = b.title ?? '';
    let source: string | null = b.url ? new URL(b.url).hostname.replace(/^www\./, '') : 'Print';
    let readStatus: 'lido' | 'bloqueado' | 'nao_lido' = 'nao_lido';
    if (b.url && !title) {
      try {
        if (await allowed(b.url)) {
          const r = await get(b.url, 15_000);
          if (r.ok) {
            const html = (await r.text()).slice(0, 400_000);
            const meta = (p: string) => html.match(new RegExp(`<meta[^>]+(?:property|name)="${p}"[^>]+content="([^"]+)"`, 'i'))?.[1] ?? html.match(new RegExp(`<meta[^>]+content="([^"]+)"[^>]+(?:property|name)="${p}"`, 'i'))?.[1];
            title = (meta('og:title') ?? html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
            source = meta('og:site_name') ?? source;
            readStatus = title ? 'lido' : 'nao_lido';
          } else readStatus = 'bloqueado';
        } else readStatus = 'bloqueado';
      } catch {
        readStatus = 'nao_lido';
      }
    }
    if (!title) title = b.note?.slice(0, 120) || (b.url ? `Referência de ${source}` : 'Print de referência');
    let image: string | null = null;
    if (b.dataUrl) {
      const buf = Buffer.from(b.dataUrl.split(',')[1]!, 'base64');
      const meta = await sharp(buf).metadata().catch(() => null);
      if (!meta?.width) throw new HttpError(400, 'Imagem inválida.');
      image = `${id}/refs/${randomUUID()}.jpg`;
      const up = await ctx.db.storage.from('artworks').upload(image, await sharp(buf).rotate().resize(1200, 1600, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 85 }).toBuffer(), { contentType: 'image/jpeg' });
      if (up.error) throw new Error(`upload do print: ${up.error.message}`);
    }
    const ins = await ctx.db.from('trend_items').insert({ league_id: id, kind: 'referencia', url: b.url ?? null, title, source_name: source, image_path: image, format: b.format, note: b.note ?? null, created_by: u.id }).select('id').single();
    if (ins.error) throw new HttpError(ins.error.code === '23505' ? 409 : 500, ins.error.code === '23505' ? 'Esse link já está nas referências.' : ins.error.message);
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'trends.ref.add', entity: 'trend_items', entityId: (ins.data as { id: string }).id, metadata: { format: b.format, read: readStatus } });
    return { id: (ins.data as { id: string }).id, title, read: readStatus };
  });

  app.patch('/leagues/:id/trends/items/:iid', async (req) => {
    const { id, iid } = req.params as { id: string; iid: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ favorite: z.boolean().optional(), format: z.enum(FORMATS).optional(), note: z.string().trim().max(600).nullable().optional() }).parse(req.body);
    must(await ctx.db.from('trend_items').update(b).eq('id', iid).eq('league_id', id), 'item');
    return { ok: true };
  });

  app.delete('/leagues/:id/trends/items/:iid', async (req) => {
    const { id, iid } = req.params as { id: string; iid: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    must(await ctx.db.from('trend_items').delete().eq('id', iid).eq('league_id', id).eq('kind', 'referencia'), 'referência');
    return { ok: true };
  });
}
