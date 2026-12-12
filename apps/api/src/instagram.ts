import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { saveContent } from './content.js';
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
