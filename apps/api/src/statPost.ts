import { statIdeas } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { gptJson, gptTextReady, strayMentions, strayNumbers } from './gptText.js';
import { loadLeagueView } from './leagueView.js';
import { coachQuotes } from './quotes.js';
import type { LeagueRow } from './sync.js';

/*
 * Posts de estatística no estilo das páginas de futebol do Instagram: card branco com o perfil
 * "Donos da Bola", texto em lista com emoji e escudos dos clubes embaixo. Tudo vem dos dados.
 */
export function registerStatPosts(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/stats', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const ideas = statIdeas(view, await coachQuotes(ctx, id, view));
    return { ideas: ideas.map(({ facts: _f, ...i }) => i) };
  });

  /** Gera um fechamento novo (GPT) para uma ideia, conferindo números e @marcações. */
  app.post('/leagues/:id/stats/closing', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ ideaId: z.string().min(1).max(80), avoid: z.array(z.string().max(400)).max(10).default([]) }).parse(req.body);
    if (!gptTextReady().ok) return { closing: null, note: 'GPT indisponível.' };
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const idea = statIdeas(view, await coachQuotes(ctx, id, view)).find((i) => i.id === b.ideaId);
    if (!idea) return { closing: null, note: 'Essa estatística não existe mais (os dados mudaram).' };
    try {
      const r = await gptJson<{ closing: string }>(ctx, id, {
        instructions:
          'Você escreve a última linha de um post de estatística da página Donos da Bola (resenha de uma liga virtual do Soccer Manager entre amigos, grupo de WhatsApp), no estilo das páginas de futebol do Instagram. ' +
          'Uma frase curta (máx. 140 caracteres), provocativa e engraçada, sem ofensa pessoal e sem palavrão, que puxe o grupo para comentar. ' +
          'Não repita os números da lista; se usar número, ele precisa estar no texto. Use só as @marcações fornecidas. Pode terminar com 1 emoji. ' +
          'Responda só com JSON: {"closing": string}',
        input: `Marcações permitidas: ${idea.tags.join(', ') || 'nenhuma'}\n${b.avoid.length ? `Não repita estas: ${b.avoid.join(' | ')}\n` : ''}\nPOST:\n${idea.facts}`,
        purpose: 'post_stat',
        maxTokens: 300,
      });
      const c = String(r.data.closing ?? '').trim();
      if (!c || strayNumbers(idea.facts, c).length || strayMentions(idea.tags, c).length) return { closing: null, note: 'O GPT saiu dos fatos; mantive o fechamento.' };
      return { closing: c.slice(0, 200) };
    } catch (e) {
      return { closing: null, note: (e as Error).message };
    }
  });

  /** Salva o post (texto editado) como rascunho na Fila e gera o card. */
  app.post('/leagues/:id/stats', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ ideaId: z.string().max(80).optional(), label: z.string().max(120).default('Post de estatística'), text: z.string().trim().min(5).max(1500), clubs: z.array(z.string().max(40)).max(5).default([]) }).parse(req.body);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const saved = await saveContent(ctx, league, {
      program: 'post_stat',
      scope: {},
      tone: 'provocativo',
      title: b.label,
      // a arte já traz a lista; a legenda é o fechamento (com as @marcações para notificar)
      body: b.text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? b.text,
      data: { plain: true, stat: { text: b.text, clubs: b.clubs, idea: b.ideaId ?? null } },
      missing: [],
      actorId: u.id,
    });
    const art = await createArtwork(ctx, league, saved.id, view);
    return { id: saved.id, url: art.signedUrl, caption: b.text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? b.text };
  });
}
