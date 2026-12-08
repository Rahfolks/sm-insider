import { memeIdeas, memeStyle } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { crestColors, crestDataUri, renderMeme, renderMemeCard } from './art.js';
import { authenticate, HttpError, requireRole } from './auth.js';
import { recentPhrases, saveContent } from './content.js';
import { activity, must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/*
 * Fábrica de Memes.
 * Imagens por IA: Pollinations (gratuito, sem chave). A cena é sempre de futebol com personagens
 * genéricos (uniforme nas cores do escudo do clube): o servidor recusa pedidos com nomes de técnicos ou jogadores da liga e acrescenta um
 * estilo fixo ("cartoon, sem pessoas reais, sem texto, sem logos"). Também aceita imagem enviada.
 * O meme final é composto aqui (texto de meme + faixa com escudo) e vira um conteúdo normal,
 * que segue o fluxo de aprovação e publicação.
 */

const POLL = 'https://image.pollinations.ai/prompt/';
const BLOCK = /\b(nud[ea]s?|nsfw|sex[oy]?|sexy|porn\w*|nazi\w*|gore|blood|sangue|suic\w*|estupr\w*|rape|drogas?|cocaine|coca[ií]na)\b/i;
let lastAi = 0;
/** Pessoas reais conhecidas que a fábrica não desenha (além dos técnicos e jogadores da liga). */
const FAMOUS = new Set(['messi', 'ronaldo', 'cristiano', 'neymar', 'mbappe', 'haaland', 'pele', 'maradona', 'guardiola', 'mourinho', 'ancelotti', 'klopp', 'vinicius', 'vini', 'salah', 'kane', 'benzema', 'modric', 'lula', 'bolsonaro', 'trump', 'biden', 'musk', 'tite', 'dorival', 'abel', 'ronaldinho', 'romario', 'zico', 'kaka', 'galvao', 'casagrande', 'neto']);

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function realNames(ctx: AppContext, leagueId: string): Promise<string[]> {
  const [co, pl] = await Promise.all([ctx.db.from('coaches').select('name').eq('league_id', leagueId), ctx.db.from('players').select('name').eq('league_id', leagueId).limit(2000)]);
  const names = [...((co.data ?? []) as Array<{ name: string }>), ...((pl.data ?? []) as Array<{ name: string }>)].map((x) => x.name);
  // nome e sobrenome com 4+ letras ("Pep Carioca" → "carioca"; "Harry KANE" → "kane")
  return [...new Set(names.flatMap((n) => norm(n).split(/[^a-z]+/).filter((w) => w.length >= 4)))];
}

export function registerMemeFactory(app: FastifyInstance, ctx: AppContext) {
  const league = async (id: string) => must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone').eq('id', id).single(), 'liga') as LeagueRow;

  app.get('/leagues/:id/memes/ideas', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const l = await league(id);
    const view = await loadLeagueView(ctx, l);
    return memeIdeas(view, { seed: Date.now() ^ Math.floor(Math.random() * 1e9), avoid: await recentPhrases(ctx, id) });
  });

  /** Gera a imagem da cena com IA e guarda como rascunho. */
  app.post('/leagues/:id/memes/image', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ scene: z.string().trim().min(5).max(400), style: z.enum(['foto', 'cartum']).default('foto'), seed: z.number().int().optional(), clubId: z.string().regex(/^\d+$/).nullable().optional() }).parse(req.body);
    if (BLOCK.test(b.scene)) throw new HttpError(400, 'Essa cena não dá. A fábrica faz zoeira de futebol, nada de conteúdo adulto, violento ou ofensivo.');
    const words = norm(b.scene).split(/[^a-z]+/);
    const hit = (await realNames(ctx, id)).find((n) => words.includes(n)) ?? words.find((w) => FAMOUS.has(w));
    if (hit) throw new HttpError(400, 'A fábrica não desenha pessoas reais (técnicos ou jogadores). Descreva a cena com personagens genéricos: "um goleiro", "um técnico", "um torcedor".');
    const wait = 46_000 - (Date.now() - lastAi);
    if (wait > 0) throw new HttpError(429, `O gerador gratuito libera uma imagem a cada 45 segundos. Tente de novo em ${Math.ceil(wait / 1000)} s.`);
    lastAi = Date.now();
    const prompt = `${b.scene}, ${memeStyle(b.style, await crestColors(b.clubId))}`;
    const url = `${POLL}${encodeURIComponent(prompt)}?width=768&height=768&safe=true&seed=${b.seed ?? Math.floor(Math.random() * 1e6)}`;
    let buf: Buffer;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90_000), headers: process.env.POLLINATIONS_TOKEN ? { Authorization: `Bearer ${process.env.POLLINATIONS_TOKEN}` } : {} });
      if (r.status === 402 || r.status === 429) throw new HttpError(429, 'O gerador gratuito está ocupado. Espere um minuto e tente de novo.');
      if (!r.ok) throw new HttpError(502, `O gerador de imagens respondeu ${r.status}. Tente de novo ou envie uma imagem.`);
      buf = Buffer.from(await r.arrayBuffer());
      const meta = await sharp(buf).metadata();
      if (!meta.width) throw new Error('imagem inválida');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      ctx.log.warn({ err: (e as Error).message }, 'gerador de imagens falhou');
      throw new HttpError(502, 'O gerador de imagens não respondeu. Tente de novo em instantes ou envie uma imagem.');
    }
    return storeDraft(ctx, id, buf, 'ia');
  });

  /** Imagem com dados reais da liga: placar de um jogo ou trecho da tabela com o clube em destaque. */
  app.post('/leagues/:id/memes/card', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('placar'), matchId: z.string().min(1).max(40) }),
        z.object({ kind: z.literal('tabela'), division: z.string().min(1).max(80), clubId: z.string().regex(/^\d+$/) }),
      ])
      .parse(req.body);
    const view = await loadLeagueView(ctx, await league(id));
    const ref = async (smId: string, name: string) => ({ name, smId, crest: await crestDataUri(smId) });
    if (b.kind === 'placar') {
      const d = view.divisions.find((x) => x.matches.some((m) => m.smId === b.matchId));
      const m = d?.matches.find((x) => x.smId === b.matchId);
      if (!d || !m || !m.played) throw new HttpError(404, 'Jogo não encontrado ou ainda não disputado.');
      const sc = (club: string) => m.goals.filter((g) => g.smClubId === club).map((g) => `${g.player}${g.minute !== null ? ` ${g.minute}'` : ''}`);
      const jpg = await renderMemeCard({ kind: 'placar', round: m.round, date: m.date, division: d.name, home: await ref(m.homeId, m.home), away: await ref(m.awayId, m.away), homeGoals: m.homeGoals ?? 0, awayGoals: m.awayGoals ?? 0, homeScorers: sc(m.homeId), awayScorers: sc(m.awayId) });
      return storeDraft(ctx, id, jpg, 'dados');
    }
    const d = view.divisions.find((x) => x.name === b.division);
    const idx = d?.standings.findIndex((r) => r.smClubId === b.clubId) ?? -1;
    if (!d || idx < 0) throw new HttpError(404, 'Clube não encontrado na tabela.');
    const from = Math.max(0, Math.min(idx - 2, d.standings.length - 5));
    const rows = await Promise.all(d.standings.slice(from, from + 5).map(async (r) => ({ position: r.position, name: r.name, smId: r.smClubId, crest: await crestDataUri(r.smClubId), points: r.points, played: r.played, gd: r.gf - r.ga })));
    return storeDraft(ctx, id, await renderMemeCard({ kind: 'tabela', division: d.name, highlight: b.clubId, rows }), 'dados');
  });

  /** Imagem enviada pelo admin (fallback ou meme próprio). */
  app.post('/leagues/:id/memes/upload', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ dataUrl: z.string().regex(/^data:image\/(png|jpe?g|webp);base64,/) }).parse(req.body);
    const buf = Buffer.from(b.dataUrl.split(',')[1]!, 'base64');
    const meta = await sharp(buf).metadata().catch(() => null);
    if (!meta?.width) throw new HttpError(400, 'Imagem inválida.');
    return storeDraft(ctx, id, await sharp(buf).rotate().resize(1080, 1080, { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer(), 'upload');
  });

  /** Compõe o meme final e cria o conteúdo (rascunho) com a arte pronta. */
  app.post('/leagues/:id/memes', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        format: z.enum(['post', 'duas', 'lado', 'legenda', 'comparacao', 'classico']).default('post'),
        images: z.array(z.string().regex(/^[0-9a-f-]+\/memes\/[0-9a-z-]+\.jpg$/)).min(1).max(2),
        legenda: z.string().max(400).default(''),
        top: z.string().max(90).default(''),
        bottom: z.string().max(90).default(''),
        caption: z.string().trim().min(3).max(1000),
        clubId: z.string().regex(/^\d+$/).nullable().optional(),
      })
      .parse(req.body);
    if (b.images.some((i) => !i.startsWith(`${id}/`))) throw new HttpError(400, 'Imagem de outra liga.');
    const l = await league(id);
    const bufs: Buffer[] = [];
    for (const path of b.images) {
      const dl = await ctx.db.storage.from('artworks').download(path);
      if (dl.error || !dl.data) throw new HttpError(404, 'Imagem não encontrada. Gere de novo.');
      bufs.push(Buffer.from(await dl.data.arrayBuffer()));
    }
    const view = await loadLeagueView(ctx, l);
    const row = b.clubId ? view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === b.clubId) : undefined;
    const coach = b.clubId ? view.coaches.find((c) => c.smClubId === b.clubId)?.name : undefined;
    const png = await renderMeme({
      format: b.format,
      images: bufs,
      legenda: b.legenda,
      top: b.top,
      bottom: b.bottom,
      club: row ? { name: row.name, smId: row.smClubId, crest: await crestDataUri(row.smClubId) } : undefined,
      handle: coach ? `@${coach}` : row?.name,
      footer: `${l.name} · Temporada ${l.season}`,
    });
    const saved = await saveContent(ctx, l, {
      program: 'fabrica_memes',
      scope: {},
      tone: 'humoristico',
      title: (b.format === 'classico' || b.format === 'comparacao' || (b.format === 'lado' && !b.legenda.trim()) ? [b.top, b.bottom].filter(Boolean).join(' / ') : b.legenda.split('\n')[0]!).slice(0, 180) || 'Meme da Fábrica',
      body: b.caption,
      data: { plain: true, meme: true, format: b.format, images: b.images, club: b.clubId ?? null },
      missing: [],
      actorId: u.id,
    });
    const tpl = must(await ctx.db.from('art_templates').select('id').eq('key', 'meme').single(), 'template') as { id: string };
    const path = `${id}/${saved.id}-${Date.now()}.png`;
    const upr = await ctx.db.storage.from('artworks').upload(path, png, { contentType: 'image/png', upsert: true });
    if (upr.error) throw new Error(`upload do meme: ${upr.error.message}`);
    must(await ctx.db.from('artworks').insert({ league_id: id, content_id: saved.id, template_id: tpl.id, data: { kind: 'fabrica' }, storage_path: path, status: 'ready' }), 'registro da arte');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'meme.created', entity: 'content_items', entityId: saved.id });
    const signed = await ctx.db.storage.from('artworks').createSignedUrl(path, 3600);
    return { id: saved.id, url: signed.data?.signedUrl ?? null };
  });
}

async function storeDraft(ctx: AppContext, leagueId: string, buf: Buffer, source: 'ia' | 'upload' | 'dados') {
  const jpg = await sharp(buf).resize(1080, 1080, { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer();
  const path = `${leagueId}/memes/${randomUUID()}.jpg`;
  const up = await ctx.db.storage.from('artworks').upload(path, jpg, { contentType: 'image/jpeg', upsert: false });
  if (up.error) throw new Error(`upload da imagem: ${up.error.message}`);
  const signed = await ctx.db.storage.from('artworks').createSignedUrl(path, 3600);
  return { image: path, url: signed.data?.signedUrl ?? null, source };
}
