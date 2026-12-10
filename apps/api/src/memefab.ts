import { memeIdeas, memeStyle, MEME_REACTIONS, type CoachQuote, type LeagueView, type MemeCard, type MemeIdea, type MemeLevel } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { crestColors, crestDataUri, renderMeme, renderMemeCard } from './art.js';
import { authenticate, HttpError, requireRole } from './auth.js';
import { recentPhrases, saveContent } from './content.js';
import { activity, must, type AppContext } from './context.js';
import { loadLeagueView } from './leagueView.js';
import { coachQuotes } from './quotes.js';
import { aiStatus, gptConfig, gptImage } from './aiImage.js';
import { gptJson, gptTextReady, strayMentions, strayNumbers } from './gptText.js';
import { duelFactPack } from './gptWriter.js';
import { findMatch, matchContext, who } from '@sm/core';
import type { LeagueRow } from './sync.js';

/*
 * Central de Memes.
 * - Ideias por quadro (Resenha FC, Falou e Não Bancou, Crise no CT, Cavalo Paraguaio...) com os dados
 *   reais da liga, as falas dos técnicos no grupo e o nível de humor escolhido.
 * - Imagens: cards de dados (placar, tabela, print da fala), Biblioteca de reações (imagens enviadas
 *   e autorizadas pelo admin) ou IA (Pollinations, cenas de futebol com pessoas genéricas).
 * - Todo meme vira um conteúdo em rascunho e segue o fluxo de aprovação. Nada é enviado sozinho.
 */

const POLL = 'https://image.pollinations.ai/prompt/';
const BLOCK = /\b(nud[ea]s?|nsfw|sex[oy]?|sexy|porn\w*|nazi\w*|gore|blood|sangue|suic\w*|estupr\w*|rape|drogas?|cocaine|coca[ií]na)\b/i;
let lastAi = 0;
/** Pessoas reais conhecidas que a fábrica não desenha (além dos técnicos e jogadores da liga). */
const FAMOUS = new Set(['messi', 'ronaldo', 'cristiano', 'neymar', 'mbappe', 'haaland', 'pele', 'maradona', 'guardiola', 'mourinho', 'ancelotti', 'klopp', 'vinicius', 'vini', 'salah', 'kane', 'benzema', 'modric', 'lula', 'bolsonaro', 'trump', 'biden', 'musk', 'tite', 'dorival', 'abel', 'ronaldinho', 'romario', 'zico', 'kaka', 'galvao', 'casagrande', 'neto']);
const TAGS = MEME_REACTIONS.map((r) => r.key) as [string, ...string[]];
const IMG_PATH = /^[0-9a-f-]+\/(memes|library)\/[0-9a-z-]+\.jpg$/;
const LEVEL = z.enum(['leve', 'provocativo', 'pesada']);

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

async function realNames(ctx: AppContext, leagueId: string): Promise<string[]> {
  const [co, pl] = await Promise.all([ctx.db.from('coaches').select('name').eq('league_id', leagueId), ctx.db.from('players').select('name').eq('league_id', leagueId).limit(2000)]);
  const names = [...((co.data ?? []) as Array<{ name: string }>), ...((pl.data ?? []) as Array<{ name: string }>)].map((x) => x.name);
  return [...new Set(names.flatMap((n) => norm(n).split(/[^a-z]+/).filter((w) => w.length >= 4)))];
}

type League = LeagueRow & { meme_level: MemeLevel; auto_memes: boolean };
const leagueRow = async (ctx: AppContext, id: string) => must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone,meme_level,auto_memes').eq('id', id).single(), 'liga') as League;

/** Memes recentes: quantos por clube (equilíbrio entre técnicos) e quais ideias já viraram meme. */
async function memeHistory(ctx: AppContext, leagueId: string) {
  const since = new Date(Date.now() - 21 * 86400_000).toISOString();
  const prog = must(await ctx.db.from('programs').select('id').eq('key', 'fabrica_memes').single(), 'programa') as { id: string };
  const rows = must(await ctx.db.from('content_items').select('data_snapshot,status').eq('league_id', leagueId).eq('program_id', prog.id).gte('created_at', since).limit(300), 'memes recentes') as Array<{ data_snapshot: { club?: string | null; idea?: string | null } | null; status: string }>;
  const recentClubs: Record<string, number> = {};
  const doneIds: string[] = [];
  for (const r of rows) {
    if (r.status === 'rejected') continue;
    const c = r.data_snapshot?.club;
    if (c) recentClubs[c] = (recentClubs[c] ?? 0) + 1;
    if (r.data_snapshot?.idea) doneIds.push(r.data_snapshot.idea);
  }
  return { recentClubs, doneIds };
}

/** Hora em que o grupo mais responde ao Insider (fuso da liga), quando há respostas suficientes. */
async function bestTime(ctx: AppContext, leagueId: string, tz: string) {
  const since = new Date(Date.now() - 60 * 86400_000).toISOString();
  const rows = must(await ctx.db.from('wa_messages').select('received_at').eq('league_id', leagueId).gte('received_at', since).limit(2000), 'horários') as Array<{ received_at: string }>;
  if (rows.length < 15) return { hour: null, sample: rows.length };
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz || 'America/Sao_Paulo', hour: '2-digit', hour12: false });
  const n = new Array(24).fill(0) as number[];
  for (const r of rows) n[Number(f.format(new Date(r.received_at))) % 24]!++;
  return { hour: n.indexOf(Math.max(...n)), sample: rows.length };
}

async function storeDraft(ctx: AppContext, leagueId: string, buf: Buffer, source: 'ia' | 'upload' | 'dados', folder: 'memes' | 'library' = 'memes') {
  const jpg = await sharp(buf).rotate().resize(1080, 1080, { fit: 'cover' }).jpeg({ quality: 88 }).toBuffer();
  const path = `${leagueId}/${folder}/${randomUUID()}.jpg`;
  const up = await ctx.db.storage.from('artworks').upload(path, jpg, { contentType: 'image/jpeg', upsert: false });
  if (up.error) throw new Error(`upload da imagem: ${up.error.message}`);
  const signed = await ctx.db.storage.from('artworks').createSignedUrl(path, 3600);
  return { image: path, url: signed.data?.signedUrl ?? null, source };
}

/** Imagem de dados reais: placar, tabela (atual ou de uma rodada passada) ou print da fala. */
async function cardImage(ctx: AppContext, l: League, view: LeagueView, b: MemeCard): Promise<Buffer> {
  const ref = async (smId: string, name: string) => ({ name, smId, crest: await crestDataUri(smId) });
  if (b.kind === 'placar') {
    const d = view.divisions.find((x) => x.matches.some((m) => m.smId === b.matchId));
    const m = d?.matches.find((x) => x.smId === b.matchId);
    if (!d || !m || !m.played) throw new HttpError(404, 'Jogo não encontrado ou ainda não disputado.');
    const sc = (club: string) => m.goals.filter((g) => g.smClubId === club).map((g) => `${g.player}${g.minute !== null ? ` ${g.minute}'` : ''}`);
    return renderMemeCard({ kind: 'placar', round: m.round, date: m.date, division: d.name, home: await ref(m.homeId, m.home), away: await ref(m.awayId, m.away), homeGoals: m.homeGoals ?? 0, awayGoals: m.awayGoals ?? 0, homeScorers: sc(m.homeId), awayScorers: sc(m.awayId) });
  }
  if (b.kind === 'fala') {
    if (!/^\d+$/.test(b.quoteId)) throw new HttpError(400, 'Fala inválida.');
    const q = must(await ctx.db.from('wa_messages').select('text,received_at,coaches(name)').eq('league_id', l.id).eq('id', Number(b.quoteId)).eq('hidden', false).maybeSingle(), 'fala') as unknown as { text: string; received_at: string; coaches: { name: string } | null } | null;
    if (!q?.coaches) throw new HttpError(404, 'Fala não encontrada.');
    const club = view.coaches.find((c) => c.name === q.coaches!.name)?.club ?? '';
    const when = new Intl.DateTimeFormat('pt-BR', { timeZone: l.timezone || 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(q.received_at)).replace(',', '');
    return renderMemeCard({ kind: 'fala', group: l.name, coach: q.coaches.name, club, text: q.text.slice(0, 300), when });
  }
  const d = view.divisions.find((x) => x.name === b.division);
  const table = b.round ? d?.history.find((h) => h.round === b.round)?.standings : d?.standings;
  const idx = table?.findIndex((r) => r.smClubId === b.clubId) ?? -1;
  if (!d || !table || idx < 0) throw new HttpError(404, 'Clube não encontrado na tabela.');
  const from = Math.max(0, Math.min(idx - 2, table.length - 5));
  const rows = await Promise.all(table.slice(from, from + 5).map(async (r) => ({ position: r.position, name: r.name, smId: r.smClubId, crest: await crestDataUri(r.smClubId), points: r.points, played: r.played, gd: r.gf - r.ga })));
  return renderMemeCard({ kind: 'tabela', division: d.name, round: b.round, highlight: b.clubId, rows });
}

interface ComposeInput {
  format: MemeIdea['format'];
  images: string[];
  legenda: string;
  top: string;
  bottom: string;
  caption: string;
  clubId?: string | null;
  idea?: string | null;
  quadro?: string | null;
  phrases?: string[];
}

/** Compõe o meme final, cria o conteúdo (rascunho) e registra a arte. */
async function composeMeme(ctx: AppContext, l: League, view: LeagueView, b: ComposeInput, opts: { actorId?: string | null; externalKey?: string } = {}) {
  const bufs: Buffer[] = [];
  for (const path of b.images) {
    const dl = await ctx.db.storage.from('artworks').download(path);
    if (dl.error || !dl.data) throw new HttpError(404, 'Imagem não encontrada. Gere de novo.');
    bufs.push(Buffer.from(await dl.data.arrayBuffer()));
  }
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
  const titleSrc = b.format === 'classico' || b.format === 'comparacao' || (b.format === 'lado' && !b.legenda.trim()) ? [b.top, b.bottom].filter(Boolean).join(' / ') : b.legenda.split('\n')[0]!;
  const saved = await saveContent(ctx, l, {
    program: 'fabrica_memes',
    scope: {},
    tone: 'humoristico',
    title: titleSrc.slice(0, 180) || 'Meme da Central',
    body: b.caption,
    data: { plain: true, meme: true, format: b.format, images: b.images, club: b.clubId ?? null, idea: b.idea ?? null, quadro: b.quadro ?? null, phrases: b.phrases ?? [] },
    missing: [],
    actorId: opts.actorId ?? null,
    externalKey: opts.externalKey,
  });
  if (!saved.created) return { id: saved.id, url: null, created: false };
  const tpl = must(await ctx.db.from('art_templates').select('id').eq('key', 'meme').single(), 'template') as { id: string };
  const path = `${l.id}/${saved.id}-${Date.now()}.png`;
  const upr = await ctx.db.storage.from('artworks').upload(path, png, { contentType: 'image/png', upsert: true });
  if (upr.error) throw new Error(`upload do meme: ${upr.error.message}`);
  must(await ctx.db.from('artworks').insert({ league_id: l.id, content_id: saved.id, template_id: tpl.id, data: { kind: 'fabrica' }, storage_path: path, status: 'ready' }), 'registro da arte');
  await activity(ctx, { leagueId: l.id, actorId: opts.actorId ?? null, action: 'meme.created', entity: 'content_items', entityId: saved.id, metadata: { idea: b.idea ?? null } });
  const signed = await ctx.db.storage.from('artworks').createSignedUrl(path, 3600);
  return { id: saved.id, url: signed.data?.signedUrl ?? null, created: true };
}

/** Monta uma ideia sozinha: card de dados → Biblioteca de reações. Sem IA (limite de 45 s). */
async function composeIdea(ctx: AppContext, l: League, view: LeagueView, idea: MemeIdea, phrases: string[], opts: { actorId?: string | null; externalKey?: string } = {}) {
  const slots = idea.format === 'duas' || idea.format === 'lado' || idea.format === 'comparacao' ? 2 : 1;
  const images: string[] = [];
  for (let i = 0; i < slots; i++) {
    const card = idea.cards?.[i];
    if (card) {
      images.push((await storeDraft(ctx, l.id, await cardImage(ctx, l, view, card), 'dados')).image);
      continue;
    }
    const tag = idea.reactions?.[i];
    const lib = tag ? (must(await ctx.db.from('meme_library').select('storage_path').eq('league_id', l.id).eq('tag', tag).limit(50), 'biblioteca') as Array<{ storage_path: string }>) : [];
    if (!lib.length) return null;
    images.push(lib[Math.floor(Math.random() * lib.length)]!.storage_path);
  }
  return composeMeme(ctx, l, view, { format: idea.format, images, legenda: idea.legenda, top: idea.top, bottom: idea.bottom, caption: idea.caption, clubId: idea.clubId, idea: idea.id, quadro: idea.quadro, phrases }, opts);
}

async function ideasFor(ctx: AppContext, l: League, view: LeagueView, o: { level?: MemeLevel; only?: string; seed?: number; max?: number }) {
  const [quotes, hist, avoid] = await Promise.all([coachQuotes(ctx, l.id, view), memeHistory(ctx, l.id), recentPhrases(ctx, l.id)]);
  return memeIdeas(view, { seed: o.seed ?? Date.now() ^ Math.floor(Math.random() * 1e9), avoid, level: o.level ?? l.meme_level, quotes, recentClubs: hist.recentClubs, doneIds: hist.doneIds, only: o.only, max: o.max });
}

/**
 * Depois da rodada: monta até 3 memes como rascunho (Fila da Central Editorial), uma vez por rodada.
 * Só usa cards de dados e a Biblioteca de reações. Nada é enviado sem aprovação.
 */
export async function autoMemes(ctx: AppContext, league: LeagueRow): Promise<number> {
  const l = await leagueRow(ctx, league.id);
  if (!l.auto_memes) return 0;
  const view = await loadLeagueView(ctx, l);
  const rounds = view.divisions.map((d) => {
    const r = d.matches.filter((m) => m.played).reduce((a, m) => Math.max(a, m.round), 0);
    return r && d.matches.filter((m) => m.round === r).every((m) => m.played) ? r : 0;
  });
  const r = Math.max(...rounds, 0);
  if (!r) return 0;
  const keyBase = `memes:${l.game_world_id}:r${r}`;
  const exists = must(await ctx.db.from('content_items').select('id').like('external_key', `${keyBase}:%`).limit(1), 'memes da rodada') as unknown[];
  if (exists.length) return 0;
  const { ideas, phrases } = await ideasFor(ctx, l, view, { max: 12 });
  let n = 0;
  for (const idea of ideas.filter((i) => !i.done)) {
    if (n >= 3) break;
    try {
      const res = await composeIdea(ctx, l, view, idea, phrases, { externalKey: `${keyBase}:${n}` });
      if (res?.created) n++;
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message, idea: idea.id }, 'meme automático falhou');
    }
  }
  if (n) await activity(ctx, { leagueId: l.id, action: 'memes.auto', entity: 'content_items', metadata: { round: r, created: n } });
  return n;
}

export function registerMemeFactory(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/memes/ideas', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const q = z.object({ level: LEVEL.optional(), only: z.string().max(120).optional() }).parse(req.query);
    const l = await leagueRow(ctx, id);
    const view = await loadLeagueView(ctx, l);
    const [r, best, lib] = await Promise.all([
      ideasFor(ctx, l, view, { level: q.level, only: q.only, max: q.only ? 1 : 12 }),
      bestTime(ctx, id, l.timezone),
      ctx.db.from('meme_library').select('tag').eq('league_id', id),
    ]);
    const tags: Record<string, number> = {};
    for (const x of (lib.data ?? []) as Array<{ tag: string }>) tags[x.tag] = (tags[x.tag] ?? 0) + 1;
    return { ...r, level: q.level ?? l.meme_level, auto: l.auto_memes, bestTime: best, library: tags, ai: await aiStatus(ctx) };
  });

  /**
   * Fábrica rápida: 1 toque → o GPT escreve 3 memes com os fatos da liga (de um jogo, de um clube
   * ou "surpreenda-me"), desenha cada imagem e monta o card do Insider. Tudo vira rascunho.
   */
  app.post('/leagues/:id/memes/quick', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ matchId: z.string().max(40).optional(), clubId: z.string().regex(/^\d+$/).optional(), ideia: z.string().trim().max(240).optional(), count: z.number().int().min(1).max(3).default(3) }).parse(req.body ?? {});
    if (b.ideia && BLOCK.test(b.ideia)) throw new HttpError(400, 'Essa ideia não dá. A Central faz zoeira de futebol, nada de conteúdo adulto, violento ou ofensivo.');
    const ready = gptTextReady();
    if (!ready.ok) throw new HttpError(409, `GPT indisponível: ${ready.reason}.`);
    if (!gptConfig().enabled) throw new HttpError(409, 'GPT não configurado.');
    const l = await leagueRow(ctx, id);
    const view = await loadLeagueView(ctx, l);
    const quotes = await coachQuotes(ctx, id, view);
    const rows = view.divisions.flatMap((d) => d.standings.map((r) => ({ r, d })));
    const tagOf = (clubId: string) => who(view, clubId, rows.find((x) => x.r.smClubId === clubId)?.r.name ?? '');

    // pacote de fatos
    let pack = '';
    let clubs: string[] = [];
    const lastOf = (clubId: string) =>
      view.divisions.flatMap((d) => d.matches.filter((m) => m.played && (m.homeId === clubId || m.awayId === clubId)).map((m) => ({ d, m }))).sort((a, c) => c.m.round - a.m.round)[0];
    if (b.matchId) {
      const f = findMatch(view, b.matchId);
      if (!f) throw new HttpError(404, 'Jogo não encontrado.');
      pack = duelFactPack(matchContext(view, f.div, f.m, quotes), []);
      clubs = [f.m.homeId, f.m.awayId];
    } else if (b.clubId) {
      const x = rows.find((y) => y.r.smClubId === b.clubId);
      if (!x) throw new HttpError(404, 'Clube não encontrado.');
      const last = lastOf(b.clubId);
      pack = last ? duelFactPack(matchContext(view, last.d, last.m, quotes), []) : `${x.r.name}: ${x.r.position}º da ${x.d.name} com ${x.r.points} pontos em ${x.r.played} jogos`;
      pack = `Foco: ${x.r.name} (técnico ${tagOf(b.clubId)}).\n${pack}`;
      clubs = last ? [last.m.homeId, last.m.awayId] : [b.clubId];
    } else {
      const r = await ideasFor(ctx, l, view, { max: 8 });
      const ideas = r.ideas.filter((i) => !i.done).slice(0, 6);
      if (!ideas.length) throw new HttpError(409, 'Ainda não há fatos suficientes na liga para memes.');
      pack = ideas.map((i) => `- ${i.legenda.replace(/\n+/g, ' / ')}${i.clubId ? ` (clube: ${rows.find((y) => y.r.smClubId === i.clubId)?.r.name ?? ''}, técnico ${tagOf(i.clubId)})` : ''}`).join('\n');
      pack = `Fatos e situações reais da rodada:\n${pack}`;
      clubs = [...new Set(ideas.map((i) => i.clubId).filter((x): x is string => !!x))];
    }
    const tags = [...new Set(clubs.map(tagOf).filter((t) => t.startsWith('@')))];
    const clubNames = clubs.map((c) => rows.find((y) => y.r.smClubId === c)?.r.name).filter(Boolean);

    const level = { leve: 'leve, zoeira de amigos', provocativo: 'provocativo, cutuca sem humilhar', pesada: 'resenha pesada, zoeira forte mas sem ofensa pessoal' }[l.meme_level] ?? 'provocativo';
    let memes: Array<{ legenda: string; caption: string; scene: string; club: string }> = [];
    try {
      const r = await gptJson<{ memes: typeof memes }>(ctx, id, {
        instructions:
          'Você cria memes de futebol para o Donos da Bola, página de resenha de uma liga virtual do Soccer Manager entre amigos (grupo de WhatsApp), no estilo das páginas Que Jogada e Tudo é Futebol. ' +
          `Humor ${level}. Português do Brasil, linguagem de torcedor, curto e com punchline. ` +
          'Use SOMENTE os fatos do pacote. Todo número que escrever precisa estar no pacote. Não invente jogadores, placares nem declarações. ' +
          'legenda: o texto que vai no card do meme (1 a 3 linhas curtas; pode usar o formato fala + linha em branco + resposta). Sem @ e sem nome de técnico na legenda. ' +
          'caption: mensagem curta para o grupo que acompanha o meme, marcando o técnico com a @marcação exata do pacote (só as que aparecem lá). ' +
          'scene: descrição EM INGLÊS de uma imagem engraçada de futebol para ilustrar, com pessoas genéricas (nunca pessoas reais, nunca nomes), sem texto, sem escudos, sem logos. ' +
          'club: nome do clube alvo (exatamente como no pacote). Os 3 memes precisam ter piadas e cenas diferentes. Responda só com JSON: {"memes":[{"legenda":"","caption":"","scene":"","club":""}]}',
        input: `${b.ideia ? `Ideia do editor (use como direção): ${b.ideia}\n\n` : ''}Crie ${b.count} memes.\n\nPACOTE DE FATOS:\n${pack}\n\nMarcações permitidas: ${tags.join(', ') || 'nenhuma'}\nClubes: ${clubNames.join(', ')}`,
        purpose: 'meme_texto',
        maxTokens: 1500,
      });
      memes = Array.isArray(r.data.memes) ? r.data.memes : [];
    } catch (e) {
      throw e instanceof HttpError ? e : new HttpError(502, (e as Error).message);
    }
    const check = `${pack}\n${b.ideia ?? ''}`;
    const notes: string[] = [];
    const valid = memes
      .slice(0, b.count)
      .filter((m) => m && typeof m.legenda === 'string' && typeof m.scene === 'string' && m.legenda.trim() && m.scene.trim())
      .filter((m) => {
        const t = `${m.legenda}\n${m.caption ?? ''}`;
        if (strayNumbers(check, t).length || strayMentions(tags, t).length || BLOCK.test(m.scene)) {
          notes.push('Um meme saiu dos fatos da liga e foi descartado.');
          return false;
        }
        return true;
      });
    if (!valid.length) throw new HttpError(502, 'O GPT não conseguiu montar memes fiéis aos fatos. Tente de novo.');
    const names = await realNames(ctx, id);
    const out = await Promise.allSettled(
      valid.map(async (m) => {
        const clubId = rows.find((y) => y.r.name.toLowerCase() === String(m.club ?? '').toLowerCase())?.r.smClubId ?? (clubs.length === 1 ? clubs[0]! : null);
        const words = norm(m.scene).split(/[^a-z]+/);
        const scene = names.some((n) => words.includes(n)) || words.some((w) => FAMOUS.has(w)) ? 'funny scene of a generic football coach reacting on the touchline' : m.scene;
        const img = await gptImage(ctx, id, `${scene}, ${memeStyle('foto', await crestColors(clubId))}. Square social media meme image, no captions, no text, no watermark.`, 'meme');
        const draft = await storeDraft(ctx, id, img, 'ia');
        const caption = (m.caption ?? '').trim() || (clubId && tagOf(clubId).startsWith('@') ? `${tagOf(clubId)}, explica essa 👀` : 'Explica essa 👀');
        const r = await composeMeme(ctx, l, view, { format: 'post', images: [draft.image], legenda: m.legenda.trim(), top: '', bottom: '', caption, clubId, idea: null, quadro: 'gpt' }, { actorId: u.id });
        return { id: r.id, url: r.url, legenda: m.legenda.trim(), caption, clubId };
      }),
    );
    const items = out.filter((x): x is PromiseFulfilledResult<{ id: string; url: string | null; legenda: string; caption: string; clubId: string | null }> => x.status === 'fulfilled').map((x) => x.value);
    for (const x of out) if (x.status === 'rejected') notes.push(`Uma imagem falhou: ${(x.reason as Error).message}`);
    if (!items.length) throw new HttpError(502, notes[0] ?? 'Não consegui gerar os memes agora.');
    return { items, notes, ai: await aiStatus(ctx) };
  });

  /** Gera a imagem da cena com IA e guarda como rascunho. */
  app.post('/leagues/:id/memes/image', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ scene: z.string().trim().min(5).max(400), style: z.enum(['foto', 'cartum']).default('foto'), seed: z.number().int().optional(), clubId: z.string().regex(/^\d+$/).nullable().optional(), engine: z.enum(['auto', 'gpt', 'gratuito']).default('auto'), quality: z.enum(['low', 'medium', 'high']).optional() }).parse(req.body);
    if (BLOCK.test(b.scene)) throw new HttpError(400, 'Essa cena não dá. A Central faz zoeira de futebol, nada de conteúdo adulto, violento ou ofensivo.');
    const words = norm(b.scene).split(/[^a-z]+/);
    const hit = (await realNames(ctx, id)).find((n) => words.includes(n)) ?? words.find((w) => FAMOUS.has(w));
    if (hit) throw new HttpError(400, 'A IA não desenha pessoas reais (técnicos ou jogadores). Descreva a cena com personagens genéricos, ou use uma imagem da Biblioteca de reações.');
    const prompt = `${b.scene}, ${memeStyle(b.style, await crestColors(b.clubId))}`;
    // GPT (pago, melhor) quando configurado; o gratuito fica como reserva
    let note: string | null = null;
    if (b.engine !== 'gratuito' && gptConfig().enabled) {
      try {
        const buf = await gptImage(ctx, id, `${prompt}. Square social media image, no captions, no watermark.`, 'meme', b.quality);
        return { ...(await storeDraft(ctx, id, buf, 'ia')), engine: 'gpt' as const, note: null };
      } catch (e) {
        if (b.engine === 'gpt' || (e instanceof HttpError && e.status === 400)) throw e;
        note = `GPT indisponível (${(e as Error).message}). Usei o gerador gratuito.`;
        ctx.log.warn({ err: (e as Error).message }, 'GPT falhou, usando gratuito');
      }
    } else if (b.engine === 'gpt') throw new HttpError(409, 'Geração com GPT não configurada (falta a chave da OpenAI no servidor).');
    const wait = 46_000 - (Date.now() - lastAi);
    if (wait > 0) throw new HttpError(429, `${note ? `${note} ` : ''}O gerador gratuito libera uma imagem a cada 45 segundos. Tente de novo em ${Math.ceil(wait / 1000)} s.`);
    lastAi = Date.now();
    const url = `${POLL}${encodeURIComponent(prompt)}?width=768&height=768&safe=true&seed=${b.seed ?? Math.floor(Math.random() * 1e6)}`;
    let buf: Buffer;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(90_000), headers: process.env.POLLINATIONS_TOKEN ? { Authorization: `Bearer ${process.env.POLLINATIONS_TOKEN}` } : {} });
      if (r.status === 402 || r.status === 429) throw new HttpError(429, 'O gerador gratuito está ocupado. Espere um minuto e tente de novo.');
      if (!r.ok) throw new HttpError(502, `O gerador de imagens respondeu ${r.status}. Tente de novo ou use uma imagem.`);
      buf = Buffer.from(await r.arrayBuffer());
      const meta = await sharp(buf).metadata();
      if (!meta.width) throw new Error('imagem inválida');
    } catch (e) {
      if (e instanceof HttpError) throw e;
      ctx.log.warn({ err: (e as Error).message }, 'gerador de imagens falhou');
      throw new HttpError(502, 'O gerador de imagens não respondeu. Tente de novo em instantes ou use uma imagem.');
    }
    return { ...(await storeDraft(ctx, id, buf, 'ia')), engine: 'gratuito' as const, note };
  });

  /** Imagem com dados reais da liga: placar, tabela (atual ou de uma rodada) ou print da fala. */
  app.post('/leagues/:id/memes/card', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('placar'), matchId: z.string().min(1).max(40) }),
        z.object({ kind: z.literal('tabela'), division: z.string().min(1).max(80), clubId: z.string().regex(/^\d+$/), round: z.number().int().positive().optional() }),
        z.object({ kind: z.literal('fala'), quoteId: z.string().regex(/^\d+$/) }),
      ])
      .parse(req.body);
    const l = await leagueRow(ctx, id);
    return storeDraft(ctx, id, await cardImage(ctx, l, await loadLeagueView(ctx, l), b), 'dados');
  });

  /** Imagem enviada pelo admin (meme próprio). */
  app.post('/leagues/:id/memes/upload', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ dataUrl: z.string().regex(/^data:image\/(png|jpe?g|webp);base64,/) }).parse(req.body);
    const buf = Buffer.from(b.dataUrl.split(',')[1]!, 'base64');
    const meta = await sharp(buf).metadata().catch(() => null);
    if (!meta?.width) throw new HttpError(400, 'Imagem inválida.');
    return storeDraft(ctx, id, buf, 'upload');
  });

  /* ---- Biblioteca de reações: imagens autorizadas, com etiqueta, reaproveitadas pelos memes ---- */
  app.get('/leagues/:id/memes/library', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const rows = must(await ctx.db.from('meme_library').select('id,tag,label,storage_path,created_at').eq('league_id', id).order('created_at', { ascending: false }).limit(300), 'biblioteca') as Array<{ id: string; tag: string; label: string | null; storage_path: string; created_at: string }>;
    const signed = rows.length ? ((await ctx.db.storage.from('artworks').createSignedUrls(rows.map((r) => r.storage_path), 3600)).data ?? []) : [];
    const urlOf = new Map(signed.map((x) => [x.path, x.signedUrl]));
    return { items: rows.map((r) => ({ id: r.id, tag: r.tag, label: r.label, image: r.storage_path, url: urlOf.get(r.storage_path) ?? null })) };
  });

  app.post('/leagues/:id/memes/library', { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ dataUrl: z.string().regex(/^data:image\/(png|jpe?g|webp);base64,/), tag: z.enum(TAGS), label: z.string().trim().max(60).optional() }).parse(req.body);
    const buf = Buffer.from(b.dataUrl.split(',')[1]!, 'base64');
    const meta = await sharp(buf).metadata().catch(() => null);
    if (!meta?.width) throw new HttpError(400, 'Imagem inválida.');
    const st = await storeDraft(ctx, id, buf, 'upload', 'library');
    const row = must(await ctx.db.from('meme_library').insert({ league_id: id, storage_path: st.image, tag: b.tag, label: b.label || null, created_by: u.id }).select('id').single(), 'biblioteca') as { id: string };
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'meme.library.add', entity: 'meme_library', entityId: row.id, metadata: { tag: b.tag } });
    return { id: row.id, tag: b.tag, label: b.label ?? null, image: st.image, url: st.url };
  });

  app.delete('/leagues/:id/memes/library/:item', async (req) => {
    const { id, item } = req.params as { id: string; item: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const row = must(await ctx.db.from('meme_library').select('storage_path').eq('league_id', id).eq('id', item).maybeSingle(), 'biblioteca') as { storage_path: string } | null;
    if (!row) throw new HttpError(404, 'Imagem não encontrada.');
    must(await ctx.db.from('meme_library').delete().eq('id', item), 'remover da biblioteca');
    // o arquivo fica: memes já montados com ele continuam abrindo
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'meme.library.remove', entity: 'meme_library', entityId: item });
    return { ok: true };
  });

  /** Compõe o meme final e cria o conteúdo (rascunho) com a arte pronta. */
  app.post('/leagues/:id/memes', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        format: z.enum(['post', 'duas', 'lado', 'legenda', 'comparacao', 'classico']).default('post'),
        images: z.array(z.string().regex(IMG_PATH)).min(1).max(2),
        legenda: z.string().max(400).default(''),
        top: z.string().max(90).default(''),
        bottom: z.string().max(90).default(''),
        caption: z.string().trim().min(3).max(1000),
        clubId: z.string().regex(/^\d+$/).nullable().optional(),
        idea: z.string().max(120).nullable().optional(),
        quadro: z.string().max(40).nullable().optional(),
        phrases: z.array(z.string().max(80)).max(20).optional(),
      })
      .parse(req.body);
    if (b.images.some((i) => !i.startsWith(`${id}/`))) throw new HttpError(400, 'Imagem de outra liga.');
    const l = await leagueRow(ctx, id);
    const r = await composeMeme(ctx, l, await loadLeagueView(ctx, l), b, { actorId: u.id });
    return { id: r.id, url: r.url };
  });

  /** Gera e monta sozinho alguns memes (cards de dados + Biblioteca), como rascunhos para revisar. */
  app.post('/leagues/:id/memes/auto', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ count: z.number().int().min(1).max(5).default(3), level: LEVEL.optional() }).parse(req.body ?? {});
    const l = await leagueRow(ctx, id);
    const view = await loadLeagueView(ctx, l);
    const { ideas, phrases } = await ideasFor(ctx, l, view, { level: b.level, max: 15 });
    const out: Array<{ id: string; url: string | null; idea: string; label: string; title: string; body: string }> = [];
    const skipped: string[] = [];
    for (const idea of ideas.filter((i) => !i.done)) {
      if (out.length >= b.count) break;
      try {
        const r = await composeIdea(ctx, l, view, idea, phrases, { actorId: u.id });
        if (r?.created) out.push({ id: r.id, url: r.url, idea: idea.id, label: idea.label, title: (idea.legenda || `${idea.top} / ${idea.bottom}`).split('\n')[0]!.slice(0, 180), body: idea.caption });
        else skipped.push(idea.label);
      } catch (e) {
        ctx.log.warn({ err: (e as Error).message, idea: idea.id }, 'meme automático falhou');
        skipped.push(idea.label);
      }
    }
    return { items: out, skipped };
  });

  /** Histórico de memes (rascunhos, aprovados e publicados). */
  app.get('/leagues/:id/memes/history', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const prog = must(await ctx.db.from('programs').select('id').eq('key', 'fabrica_memes').single(), 'programa') as { id: string };
    const rows = must(await ctx.db.from('content_items').select('id,title,body,status,created_at,data_snapshot,artworks(storage_path,created_at),publications(status,sent_at,wa_groups(name))').eq('league_id', id).eq('program_id', prog.id).order('created_at', { ascending: false }).limit(40), 'histórico') as unknown as Array<{ id: string; title: string; body: string; status: string; created_at: string; data_snapshot: { quadro?: string | null; club?: string | null } | null; artworks: Array<{ storage_path: string; created_at: string }>; publications: Array<{ status: string; sent_at: string | null; wa_groups: { name: string } | null }> }>;
    const paths = rows.map((r) => [...(r.artworks ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]?.storage_path ?? null);
    const valid = paths.filter((x): x is string => !!x);
    const signed = valid.length ? ((await ctx.db.storage.from('artworks').createSignedUrls(valid, 3600)).data ?? []) : [];
    const urlOf = new Map(signed.map((x) => [x.path, x.signedUrl]));
    return {
      items: rows.map((r, i) => ({ id: r.id, title: r.title, body: r.body, status: r.status, created_at: r.created_at, quadro: r.data_snapshot?.quadro ?? null, club: r.data_snapshot?.club ?? null, url: paths[i] ? urlOf.get(paths[i]!) ?? null : null, sent: (r.publications ?? []).filter((p) => p.status === 'sent').map((p) => ({ at: p.sent_at, group: p.wa_groups?.name ?? null })) })),
    };
  });

  /** Nível do humor e memes automáticos depois da rodada. */
  app.patch('/leagues/:id/memes/settings', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ meme_level: LEVEL.optional(), auto_memes: z.boolean().optional() }).parse(req.body);
    must(await ctx.db.from('leagues').update(b).eq('id', id), 'configuração');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'memes.settings', entity: 'leagues', entityId: id, metadata: b });
    return { ok: true };
  });
}
