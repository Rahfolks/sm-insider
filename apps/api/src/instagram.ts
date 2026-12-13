import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { saveContent } from './content.js';
import { gptJson } from './gptText.js';
import { ligaIndex } from './hub.js';
import { loadLeagueView } from './leagueView.js';
import { must, type AppContext } from './context.js';
import type { LeagueRow } from './sync.js';

/*
 * Curiosidades e entretenimento: lê os posts públicos de um perfil do Instagram pela API oficial
 * da Meta ("Business Discovery"). Precisa de:
 *   INSTAGRAM_USER_ID      id da SUA conta profissional do Instagram (ligada a uma Página do Facebook)
 *   INSTAGRAM_ACCESS_TOKEN token de usuário com instagram_basic, instagram_manage_insights, pages_read_engagement
 * Só funciona para perfis Comercial/Criador (as páginas de futebol são). Nada é baixado nem
 * guardado: o app mostra os posts e você escolhe o que vira conteúdo.
 */

export interface IgPost {
  id: string;
  caption: string;
  type: string;
  mediaUrl: string | null;
  permalink: string;
  timestamp: string;
  likes: number | null;
  comments: number | null;
}

/** "https://www.instagram.com/aupseven?igsh=..." | "@aupseven" | "aupseven" → "aupseven" */
export function igUsername(input: string): string | null {
  const t = input.trim();
  const m = t.match(/instagram\.com\/([A-Za-z0-9._]{1,30})/i);
  const u = (m ? m[1]! : t.replace(/^@/, '')).toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(u) || ['p', 'reel', 'reels', 'stories', 'explore'].includes(u)) return null;
  return u;
}

const cfg = () => ({ user: process.env.INSTAGRAM_USER_ID?.trim() ?? '', token: process.env.INSTAGRAM_ACCESS_TOKEN?.trim() ?? '' });

async function fetchProfile(username: string, limit: number) {
  const { user, token } = cfg();
  if (!user || !token) throw new HttpError(409, 'Instagram ainda não conectado (faltam INSTAGRAM_USER_ID e INSTAGRAM_ACCESS_TOKEN no servidor).');
  const fields = `business_discovery.username(${username}){username,name,followers_count,media_count,media.limit(${limit}){id,caption,media_type,media_url,permalink,timestamp,like_count,comments_count}}`;
  const url = `https://graph.facebook.com/${encodeURIComponent(user)}?fields=${encodeURIComponent(fields)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const j = (await res.json().catch(() => ({}))) as { business_discovery?: any; error?: { message?: string; code?: number; error_subcode?: number } };
  if (!res.ok || j.error) {
    const e = j.error ?? {};
    if (e.code === 190) throw new HttpError(409, 'O token do Instagram venceu ou foi revogado. Gere um novo e atualize INSTAGRAM_ACCESS_TOKEN no Render.');
    if (e.code === 110 || /cannot be found|does not exist|Invalid user id/i.test(e.message ?? '')) throw new HttpError(404, `Não achei @${username}. O perfil precisa existir e ser Comercial ou Criador de Conteúdo.`);
    if (e.code === 4 || e.code === 17 || e.code === 32) throw new HttpError(429, 'Limite de consultas do Instagram atingido. Tente de novo em alguns minutos.');
    throw new HttpError(502, `Instagram: ${e.message ?? `erro ${res.status}`}`);
  }
  const bd = j.business_discovery;
  if (!bd) throw new HttpError(404, `Não achei @${username}.`);
  const posts: IgPost[] = (bd.media?.data ?? []).map((m: any) => ({
    id: String(m.id),
    caption: String(m.caption ?? ''),
    type: String(m.media_type ?? 'IMAGE'),
    mediaUrl: m.media_url ? String(m.media_url) : null,
    permalink: String(m.permalink ?? `https://www.instagram.com/${username}/`),
    timestamp: String(m.timestamp ?? ''),
    likes: typeof m.like_count === 'number' ? m.like_count : null,
    comments: typeof m.comments_count === 'number' ? m.comments_count : null,
  }));
  return { username: String(bd.username ?? username), name: String(bd.name ?? ''), followers: typeof bd.followers_count === 'number' ? bd.followers_count : null, posts };
}

export function registerInstagram(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/instagram/status', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const c = cfg();
    return { configured: !!(c.user && c.token) };
  });

  app.post('/leagues/:id/instagram/posts', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ profile: z.string().trim().min(1).max(300), limit: z.number().int().min(3).max(24).default(12) }).parse(req.body);
    const u = igUsername(b.profile);
    if (!u) throw new HttpError(400, 'Cole o link do perfil (instagram.com/perfil) ou o @.');
    return fetchProfile(u, b.limit);
  });

  /** Repassar com crédito: comentário nosso + crédito + link do post original. Só texto (o WhatsApp mostra o link). */
  app.post('/leagues/:id/instagram/repost', async (req) => {
    const { id } = req.params as { id: string };
    const user = await authenticate(ctx, req);
    requireRole(user, id, 'editor');
    const b = z.object({ username: z.string().trim().min(1).max(40), permalink: z.string().url().max(300), comment: z.string().trim().max(600).default('') }).parse(req.body);
    const u = igUsername(b.username);
    if (!u || !/^https:\/\/(www\.)?instagram\.com\//.test(b.permalink)) throw new HttpError(400, 'Link inválido.');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const body = [b.comment, `📲 via @${u}`, b.permalink].filter(Boolean).join('\n\n');
    const saved = await saveContent(ctx, league, {
      program: 'post_stat',
      scope: {},
      tone: 'provocativo',
      title: `Repost · @${u}`,
      body,
      data: { plain: true, repost: { username: u, permalink: b.permalink } },
      missing: [],
      actorId: user.id,
    });
    return { id: saved.id, body };
  });
}

/** Link de post do X/Twitter ou do Instagram → plataforma, perfil e link limpo. */
export function socialRef(input: string): { platform: 'x' | 'instagram' | 'youtube'; username: string | null; url: string } | null {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|mobile\.)/, '').toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (['x.com', 'twitter.com'].includes(host)) {
    const i = parts.indexOf('status');
    if (i < 1 || !/^\d{5,25}$/.test(parts[i + 1] ?? '')) return null;
    const user = parts[i - 1]!;
    if (!/^[A-Za-z0-9_]{1,15}$/.test(user)) return null;
    return { platform: 'x', username: user, url: `https://x.com/${user}/status/${parts[i + 1]}` };
  }
  if (host === 'youtu.be' && /^[A-Za-z0-9_-]{6,20}$/.test(parts[0] ?? '')) return { platform: 'youtube', username: null, url: `https://www.youtube.com/watch?v=${parts[0]}` };
  if (host === 'youtube.com' || host === 'm.youtube.com') {
    const v = u.searchParams.get('v') ?? (parts[0] === 'shorts' ? parts[1] : null);
    if (v && /^[A-Za-z0-9_-]{6,20}$/.test(v)) return { platform: 'youtube', username: null, url: parts[0] === 'shorts' ? `https://www.youtube.com/shorts/${v}` : `https://www.youtube.com/watch?v=${v}` };
    return null;
  }
  if (host === 'instagram.com') {
    const i = parts.findIndex((p) => ['p', 'reel', 'reels', 'tv'].includes(p));
    if (i < 0 || !/^[A-Za-z0-9_-]{5,40}$/.test(parts[i + 1] ?? '')) return null;
    const user = i > 0 && /^[a-z0-9._]{1,30}$/i.test(parts[0]!) ? parts[0]!.toLowerCase() : null;
    return { platform: 'instagram', username: user, url: `https://www.instagram.com/${parts[i] === 'reels' ? 'reel' : parts[i]}/${parts[i + 1]}/` };
  }
  return null;
}

export function registerSocialRepost(app: FastifyInstance, ctx: AppContext) {
  /** Lê o texto do post, acha os clubes reais que são da liga e sugere um comentário marcando os técnicos. */
  app.post('/leagues/:id/social/prepare', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ url: z.string().trim().min(8).max(400), text: z.string().trim().max(2000).default(''), username: z.string().trim().max(40).default('') }).parse(req.body);
    const ref = socialRef(b.url);
    if (!ref) throw new HttpError(400, 'Cole o link de um post do X (x.com/perfil/status/...), do Instagram (instagram.com/p/... ou /reel/...) ou de um vídeo do YouTube.');
    const username = (b.username.replace(/^@/, '') || ref.username || '').slice(0, 30) || null;
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const links = b.text ? ligaIndex(view, await coachIndex(ctx, id)).mentioned(b.text) : [];
    const tags = links.filter((l) => l.coach).map((l) => `@${l.coach}`);
    let comment = tags.length ? `${tags.join(' ')}, e aí? 👀` : '';
    if (b.text) {
      try {
        const facts = links.map((l) => `${l.club} na liga é do técnico @${l.coach ?? '(sem técnico)'} (${l.position}º da ${l.division})`).join('\n');
        const r = await gptJson<{ comment: string }>(ctx, id, {
          purpose: 'repost-social',
          maxTokens: 300,
          instructions: 'Você escreve o comentário curto (1 a 2 frases, até 220 caracteres, português do Brasil, tom de resenha de grupo de futebol, 1 emoji no máximo) que acompanha um post repassado num grupo de WhatsApp de uma liga de Soccer Manager. Se houver técnicos da liga ligados aos clubes citados, provoque-os pelo @ exatamente como escrito. Não invente fatos além do post. Responda {"comment": "..."}.',
          input: `Post${username ? ` de @${username}` : ''}: ${b.text}\n${facts ? `\nClubes do post que existem na liga:\n${facts}` : '\nNenhum clube do post existe na liga: faça um comentário geral chamando o grupo.'}`,
        });
        const c = r.data.comment?.trim();
        if (c) comment = c.slice(0, 600);
      } catch {
        /* sem IA: fica o comentário padrão */
      }
    }
    return { platform: ref.platform, username, url: ref.url, links, comment };
  });

  /** Repassa com crédito: comentário (com @técnicos) + crédito + link (o WhatsApp mostra a prévia). */
  app.post('/leagues/:id/social/repost', async (req) => {
    const { id } = req.params as { id: string };
    const user = await authenticate(ctx, req);
    requireRole(user, id, 'editor');
    const b = z.object({ url: z.string().trim().max(400), username: z.string().trim().max(40).default(''), comment: z.string().trim().max(600).default(''), coachIds: z.array(z.string().uuid()).max(6).default([]) }).parse(req.body);
    const ref = socialRef(b.url);
    if (!ref) throw new HttpError(400, 'Link inválido.');
    const who = b.username.replace(/^@/, '') || ref.username;
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const net = ref.platform === 'x' ? 'X' : ref.platform === 'youtube' ? 'YouTube' : 'Instagram';
    const credit = who ? (ref.platform === 'youtube' ? `📺 ${who} no YouTube` : `📲 via @${who}${ref.platform === 'x' ? ' no X' : ''}`) : `📲 via ${net}`;
    const body = [b.comment, credit, ref.url].filter(Boolean).join('\n\n');
    const saved = await saveContent(ctx, league, {
      program: 'post_stat',
      scope: {},
      tone: 'provocativo',
      title: `Repost · ${who ? `@${who}` : ref.platform}`,
      body,
      data: { plain: true, repost: { platform: ref.platform, username: who, permalink: ref.url }, topic: b.coachIds.length ? { key: `repost:${ref.url}`, title: b.comment.slice(0, 80) || 'Repost', kind: 'repost', coachIds: b.coachIds, players: [], line: b.comment.slice(0, 200) } : undefined },
      missing: [],
      actorId: user.id,
    });
    return { id: saved.id, body };
  });
}


/** Seção de um canal (ex.: CazéTV): vídeos e cortes recentes lidos pelo YouTube, com o técnico da liga ligado ao clube citado. */
export function registerCanal(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/canal/:name', async (req) => {
    const { id, name } = req.params as { id: string; name: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const nm = name.slice(0, 40);
    const src = (await ctx.db.from('trend_sources').select('id,name,last_status,last_error,last_checked_at').eq('league_id', id).ilike('name', `${nm}%`)).data ?? [];
    const ids = src.map((x) => x.id as string);
    const items = ids.length ? ((await ctx.db.from('trend_items').select('id,title,url,published_at,created_at,image_url,source_name').eq('league_id', id).in('source_id', ids).order('published_at', { ascending: false, nullsFirst: false }).limit(40)).data ?? []) : [];
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const liga = ligaIndex(await loadLeagueView(ctx, league), await coachIndex(ctx, id));
    return {
      configured: !!process.env.YOUTUBE_API_KEY?.trim(),
      sources: src.map((x) => ({ name: x.name, status: x.last_status, error: x.last_error, checkedAt: x.last_checked_at })),
      items: items.map((it) => ({ id: it.id, title: it.title, url: it.url, at: it.published_at ?? it.created_at, image: it.image_url, short: /\/shorts\/|#shorts/i.test(`${it.url} ${it.title}`), links: liga.mentioned(it.title as string) })),
    };
  });
}
