import { statIdeas, who } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { gptImage } from './aiImage.js';
import { crestColors } from './art.js';
import { authenticate, HttpError, requireRole } from './auth.js';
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
/** Bandeira que veio como duas letras pequenas (print do Windows) ou "AR" colado no emoji → emoji da bandeira. */
const SMALL = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀsᴛᴜᴠᴡxʏᴢ';
export function fixFlags(t: string): string {
  const ri = (ch: string) => String.fromCodePoint(0x1f1e6 + ch.charCodeAt(0) - 65);
  return t.replace(new RegExp(`[${SMALL}]{2}`, 'gu'), (m) => {
    const up = [...m].map((c) => String.fromCharCode(65 + SMALL.indexOf(c))).join('');
    return /^[A-Z]{2}$/.test(up) ? ri(up[0]!) + ri(up[1]!) : m;
  });
}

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

  /**
   * "Colar post": a legenda de um post de outra página vira um post nosso, no mesmo formato
   * (lista com emoji + provocação), ligado aos clubes e técnicos da liga quando o jogador citado
   * está num elenco da liga. Crédito "via @perfil" no fim. Só usa os fatos da legenda colada.
   */
  app.post('/leagues/:id/stats/from-post', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z
      .object({
        caption: z.string().trim().max(4000).default(''),
        source: z.string().trim().max(40).default(''),
        image: z.string().max(7_000_000).regex(/^data:image\/(png|jpe?g|webp);base64,/).optional(),
      })
      .parse(req.body);
    if (!gptTextReady().ok) throw new HttpError(409, 'GPT indisponível agora.');
    const onlyLink = /^\s*https?:\/\/\S+\s*$/.test(b.caption);
    if (!b.image && onlyLink)
      throw new HttpError(400, 'Isso é só o link do post: o app não consegue abrir o Instagram sem a conexão da Meta. Mande o print do post (ou a imagem salva) no campo "Print do post", ou cole o texto da legenda.');
    if (!b.image && b.caption.length < 10) throw new HttpError(400, 'Cole a legenda do post ou mande o print.');
    // print/imagem do post: o GPT lê o texto que está na imagem
    if (b.image) {
      const x = await gptJson<{ text: string; source: string }>(ctx, id, {
        instructions:
          'Você lê o print de um post de página de futebol (Instagram, X ou similar). Transcreva fielmente SÓ o texto do card (o post em si), mantendo exatamente os emojis de cada linha, as linhas da lista e as linhas em branco. Bandeiras: escreva o emoji da bandeira (🇦🇷, 🇧🇷...); se aparecer como duas letras (AR, ES, PT), converta para o emoji. Uma frase que só quebrou de linha por falta de espaço vira uma linha só. Linha em negrito no card: escreva entre **asteriscos duplos**. NÃO inclua o cabeçalho do perfil (nome da página, selo, @), a interface do app (curtidas, música, botões, horário) nem a legenda de baixo. Não invente nada, não resuma. ' +
          'source: o @ do perfil que publicou, se estiver visível (sem o @), senão "". Responda só com JSON: {"text": string, "source": string}',
        input: onlyLink ? 'Transcreva o post da imagem.' : `Transcreva o post da imagem.${b.caption ? ` Texto extra que o editor colou: ${b.caption}` : ''}`,
        images: [b.image],
        purpose: 'post_stat',
        maxTokens: 1200,
      });
      const t = fixFlags(String(x.data.text ?? '')).trim();
      if (t.length < 10) throw new HttpError(422, 'Não consegui ler texto nesse print. Tente um print mais nítido ou cole a legenda.');
      b.caption = (onlyLink ? t : [t, b.caption].filter(Boolean).join('\n\n')).slice(0, 4000);
      if (!b.source && x.data.source) b.source = String(x.data.source).slice(0, 40);
    }
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);

    // jogadores citados na legenda que estão em algum elenco da liga
    const norm = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const cap = norm(b.caption);
    const links: Array<{ player: string; club: string; clubId: string; tag: string; goals: number; games: number }> = [];
    for (const d of view.divisions) {
      for (const p of d.players) {
        if (!p.smClubId) continue;
        const last = norm(p.name.trim().split(/\s+/).at(-1) ?? '');
        if (last.length < 4 || !new RegExp(`\\b${last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(cap)) continue;
        if (links.some((l) => l.player === p.name)) continue;
        links.push({ player: p.name, club: p.clubName, clubId: p.smClubId, tag: who(view, p.smClubId, p.clubName), goals: p.goals, games: p.games });
      }
    }
    const top = links.slice(0, 4);
    const tags = [...new Set(top.map((l) => l.tag).filter((t) => t.startsWith('@')))];
    const ligaFacts = top.map((l) => `${l.player} joga no ${l.club} da liga (técnico: ${l.tag}); na liga: ${l.goals} gols em ${l.games} jogos.`).join('\n');

    const r = await gptJson<{ label: string; text: string }>(ctx, id, {
      instructions:
        'Você adapta um post de página de futebol do Instagram para a página Donos da Bola (resenha de uma liga virtual do Soccer Manager entre amigos, grupo de WhatsApp). ' +
        'MANTENHA O FORMATO DO ORIGINAL: a mesma frase de abertura (pode ajustar poucas palavras), a mesma lista na mesma ordem, com os MESMOS emojis e bandeiras colados no texto como no original (ex.: "⚽🇦🇷Dybala: 32"), as mesmas linhas em branco e a linha de destaque em **negrito** se houver. Não troque emojis, não acrescente itens, não mude números. ' +
        'Depois do conteúdo, linha em branco e UMA frase curta de provocação para o grupo (a única parte nova). ' +
        'Se houver jogadores da liga citados, a provocação faz o contraste com a liga e cutuca o técnico dono do jogador usando a @marcação exata fornecida (ex.: "Na vida real é isso, mas no Arsenal do @Fulano ele já tem 9. Qual é o verdadeiro?"). Números da liga só os da LIGAÇÃO COM A LIGA. Sem hashtags, sem @ da página original, sem ofensa pessoal, sem palavrão. ' +
        'label: título curto do post (máx. 60 caracteres). Responda só com JSON: {"label": string, "text": string}',
      input: `${ligaFacts ? `LIGAÇÃO COM A LIGA:\n${ligaFacts}\nMarcações permitidas: ${tags.join(', ') || 'nenhuma'}\n\n` : 'Nenhum jogador da liga citado: provoque o grupo em geral, sem @.\n\n'}LEGENDA ORIGINAL:\n${b.caption}`,
      purpose: 'post_stat',
      maxTokens: 900,
    });
    // emoji colado na bandeira, como no original ("⚽🇦🇷Dybala")
    let text = fixFlags(String(r.data.text ?? '')).replace(/(\p{Extended_Pictographic}\uFE0F?) +(?=\p{Regional_Indicator})/gu, '$1').trim();
    // o cabeçalho do perfil original não entra no card (o nosso já tem o Donos da Bola)
    text = text.replace(/^\**\s*[A-Z0-9_.]{3,30}\s*[✔✓☑️]*\s*\**\s*\n+/u, '');
    const label = String(r.data.label ?? '').trim().slice(0, 60) || 'Post colado';
    const allowedNums = `${b.caption}\n${ligaFacts}\n1 2 3 4 5 6 7 8 9 10`;
    const badN = strayNumbers(allowedNums, text);
    const badM = strayMentions(tags, text);
    if (!text) throw new HttpError(502, 'O GPT não devolveu o texto. Tente de novo.');
    const note = badN.length || badM.length ? `Confira: ${[...badN.map((n) => `número ${n} não está na legenda`), ...badM.map((m) => `${m} não é técnico da liga`)].join('; ')}.` : null;
    // crédito da página original logo antes da provocação final (a última linha segue sendo a legenda do grupo)
    const src = b.source.replace(/^@?/, '').replace(/[^\w.]/g, '');
    if (src) {
      const lines = text.split('\n');
      let last = lines.length - 1;
      while (last > 0 && !lines[last]!.trim()) last--;
      lines.splice(last, 0, `📲 via @${src}`, '');
      text = lines.join('\n');
    }
    return { idea: { id: `colado:${Date.now()}`, kind: 'colado', label, text, closing: '', clubs: [...new Set(top.map((l) => l.clubId))], tags }, note };
  });

  /** Foto genérica gerada pelo GPT para o card (jogador anônimo nas cores do clube; nunca uma pessoa real). */
  app.post('/leagues/:id/stats/photo', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ clubId: z.string().max(40).optional(), hint: z.string().trim().max(200).default('') }).parse(req.body);
    const colors = b.clubId ? await crestColors(b.clubId) : [];
    const kit = colors.length ? `${colors.slice(0, 2).join(' and ')} kit` : 'dark football kit';
    const scenes = [
      `A professional football player in a ${kit} celebrating a goal with arms wide open, seen from behind, stadium lights, crowd blurred`,
      `A professional football player in a ${kit} holding a match ball under his arm, face in shadow, night stadium, dramatic rim light`,
      `Close-up of football boots and a ball on the grass line, player in a ${kit} socks, floodlights bokeh`,
      `A professional football player in a ${kit} running with the ball, motion blur, low angle, face not visible`,
    ];
    const prompt = `${scenes[Math.floor(Math.random() * scenes.length)]}${b.hint ? `. Context: ${b.hint.replace(/[^\p{L}\p{N} ,.'-]/gu, '')}` : ''}. Photorealistic sports photography, square framing. Generic anonymous player, not resembling any real person. No text, no letters, no numbers, no logos, no club crests, no sponsors.`;
    const img = await gptImage(ctx, id, prompt, 'post_stat', undefined, '1024x1024');
    const jpg = await sharp(img).resize(900, 900, { fit: 'cover' }).jpeg({ quality: 84 }).toBuffer();
    return { photo: `data:image/jpeg;base64,${jpg.toString('base64')}` };
  });

  /** Salva o post (texto editado) como rascunho na Fila e gera o card. */
  app.post('/leagues/:id/stats', { bodyLimit: 12 * 1024 * 1024 }, async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ ideaId: z.string().max(80).optional(), label: z.string().max(120).default('Post de estatística'), text: z.string().trim().min(5).max(1500), clubs: z.array(z.string().max(40)).max(5).default([]), photos: z.array(z.string().max(7_000_000).regex(/^data:image\/(png|jpe?g|webp);base64,/)).max(2).default([]) }).parse(req.body);
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
    const view = await loadLeagueView(ctx, league);
    // fotos do card (enviadas por você ou geradas): ficam no storage, a arte lê de lá
    const photoPaths: string[] = [];
    for (const u of b.photos) {
      const jpg = await sharp(Buffer.from(u.split(',')[1]!, 'base64')).rotate().resize(1100, 1100, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 86 }).toBuffer();
      const path = `${league.id}/stat-photos/${randomUUID()}.jpg`;
      const up = await ctx.db.storage.from('artworks').upload(path, jpg, { contentType: 'image/jpeg', upsert: true });
      if (up.error) throw new HttpError(502, `Não consegui guardar a foto (${up.error.message}).`);
      photoPaths.push(path);
    }
    const saved = await saveContent(ctx, league, {
      program: 'post_stat',
      scope: {},
      tone: 'provocativo',
      title: b.label,
      // a arte já traz a lista; a legenda é o fechamento (com as @marcações para notificar)
      body: b.text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? b.text,
      data: { plain: true, stat: { text: b.text, clubs: b.clubs, idea: b.ideaId ?? null, photos: photoPaths } },
      missing: [],
      actorId: u.id,
    });
    const art = await createArtwork(ctx, league, saved.id, view);
    return { id: saved.id, url: art.signedUrl, caption: b.text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? b.text };
  });
}
