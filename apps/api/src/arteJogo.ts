import { findMatch, matchContext } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { gptJson, gptTextReady, strayMentions, strayNumbers } from './gptText.js';
import { duelFactPack } from './gptWriter.js';
import { loadLeagueView } from './leagueView.js';
import { coachQuotes } from './quotes.js';
import type { LeagueRow } from './sync.js';

/*
 * Arte do jogo: capa provocativa de pré ou pós-jogo, pronta para mandar no grupo.
 * Manchete curta e legenda pelo GPT (com os fatos do jogo), foto gerada com as cores dos clubes.
 * Vira rascunho na Fila; só vai para o grupo quando você publica.
 */
export function registerArteJogo(app: FastifyInstance, ctx: AppContext) {
  app.post('/leagues/:id/arte-jogo', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ matchId: z.string().min(1).max(40), headline: z.string().trim().max(80).optional() }).parse(req.body);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    const f = findMatch(view, b.matchId);
    if (!f) throw new HttpError(404, 'Jogo não encontrado.');
    const m = f.m;
    const played = m.played && m.homeGoals !== null;
    const mode = played ? 'pos' : 'pre';
    const c = matchContext(view, f.div, m, await coachQuotes(ctx, id, view));
    const tags = [c.home.tag, c.away.tag].filter((t) => t.startsWith('@'));

    let headline = b.headline || '';
    let caption = '';
    let note: string | null = null;
    if (gptTextReady().ok) {
      const pack = duelFactPack(c, []);
      try {
        const r = await gptJson<{ headline: string; caption: string }>(ctx, id, {
          instructions:
            'Você cria a capa de um jogo para o Donos da Bola, página de resenha de uma liga virtual do Soccer Manager entre amigos (grupo de WhatsApp), no estilo Que Jogada e Tudo é Futebol. ' +
            'Tom provocativo, engraçado, sem ofensa pessoal e sem palavrão. Use SOMENTE os fatos do pacote; todo número precisa estar no pacote. ' +
            'headline: manchete de capa com no máximo 55 caracteres, de impacto (sem @, sem nome de técnico). ' +
            'caption: legenda curta para o grupo (1 ou 2 linhas) que provoca os dois técnicos usando as @marcações exatas fornecidas. ' +
            'Responda só com JSON: {"headline": string, "caption": string}',
          input: `${mode === 'pos' ? 'Capa de PÓS-JOGO: zoar quem perdeu e exaltar (com ironia) quem ganhou; empate é zoeira para os dois.' : 'Capa de PRÉ-JOGO: anúncio do confronto, clima de provocação e rivalidade.'}${b.headline ? ` A manchete já foi escolhida pelo editor: "${b.headline}". Escreva só a legenda combinando com ela.` : ''}\n\nMarcações permitidas: ${tags.join(', ') || 'nenhuma'}\n\nPACOTE DE FATOS:\n${pack}`,
          purpose: 'arte_jogo',
          maxTokens: 500,
        });
        const h = String(r.data.headline ?? '').trim().replace(/^\*|\*$/g, '');
        const cap = String(r.data.caption ?? '').trim();
        const check = `${pack}\n${b.headline ?? ''}`;
        if (h && cap && !strayNumbers(check, `${h}\n${cap}`).length && !strayMentions(tags, `${h}\n${cap}`).length) {
          if (!b.headline) headline = h.slice(0, 80);
          caption = cap;
        } else note = 'O GPT saiu dos fatos do jogo; usei um texto padrão.';
      } catch (e) {
        note = `${(e as Error).message} Usei um texto padrão.`;
      }
    } else note = 'GPT indisponível; usei um texto padrão.';
    if (!headline) {
      headline = played
        ? m.homeGoals! === m.awayGoals!
          ? `${m.home} e ${m.away} ficam no ${m.homeGoals}×${m.awayGoals}`
          : `${m.homeGoals! > m.awayGoals! ? m.home : m.away} passa por cima`
        : `${m.home} × ${m.away}: quem vai sair zoado?`;
    }
    if (!caption) {
      const t = tags.length === 2 ? `${tags[0]} × ${tags[1]}` : `${m.home} × ${m.away}`;
      caption = played ? `Fim de papo: ${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}. ${t}, o grupo quer explicação 👀` : `Hoje tem ${m.home} × ${m.away}. ${t}, quem sai zoado dessa? 👀`;
    }

    const saved = await saveContent(ctx, league, {
      program: 'arte_jogo',
      scope: { matchId: m.smId, mode },
      tone: 'provocativo',
      title: headline,
      body: caption,
      data: { plain: true, match: m.smId, mode, headline },
      missing: [],
      actorId: u.id,
    });
    const art = await createArtwork(ctx, league, saved.id, view, { ai: false });
    return { id: saved.id, url: art.signedUrl, headline, caption, mode, note: note ?? art.ai ?? null };
  });
}
