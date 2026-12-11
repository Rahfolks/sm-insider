import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import type { LeagueRow } from './sync.js';
import { pollResults } from './polls.js';

/** Enquete livre: texto de chamada + enquete nativa do WhatsApp. Vira rascunho na Fila; os votos são lidos pelo app. */
export function registerEnquete(app: FastifyInstance, ctx: AppContext) {
  app.post('/leagues/:id/enquete', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        title: z.string().trim().min(2).max(120),
        body: z.string().trim().min(2).max(2000),
        question: z.string().trim().min(2).max(255),
        options: z.array(z.string().trim().min(1).max(100)).min(2).max(12),
      })
      .parse(req.body);
    if (new Set(b.options.map((o) => o.toLowerCase())).size !== b.options.length) throw new HttpError(400, 'Tem opção repetida na enquete.');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const saved = await saveContent(ctx, league, {
      program: 'enquete',
      scope: {},
      tone: 'provocativo',
      title: b.title,
      body: b.body,
      data: { plain: true, poll: { question: b.question, options: b.options } },
      missing: [],
      actorId: u.id,
    });
    return { id: saved.id };
  });

  /** Últimas enquetes com a contagem de votos. */
  app.get('/leagues/:id/enquetes', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const rows = must(await ctx.db.from('content_items').select('id,title,status,created_at,programs!inner(key)').eq('league_id', id).eq('programs.key', 'enquete').order('created_at', { ascending: false }).limit(8), 'enquetes') as Array<{ id: string; title: string; status: string; created_at: string }>;
    return { items: await Promise.all(rows.map(async (r) => ({ id: r.id, title: r.title, status: r.status, created_at: r.created_at, results: await pollResults(ctx, r.id) }))) };
  });
}
