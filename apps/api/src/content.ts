import { coachIndex } from './central.js';
import { hiResCrest } from './realFootball.js';
import { HttpError } from './auth.js';
import { generate, programByKey, type GenResult, type GenScope, type LeagueView, type Tone } from '@sm/core';
import { rewriteWithAI } from './ai.js';
import { gptDuel, gptNews } from './gptWriter.js';
import { newsForContent } from './trends.js';
import sharp from 'sharp';
import { capaPrompt, craquePrompt, renderArtwork, type Brand } from './art.js';
import { gptConfig, gptImage } from './aiImage.js';
import { buildArtSpec } from './artSpec.js';
import { activity, must, type AppContext } from './context.js';
import { memoryLines, rememberContent } from './memory.js';
import type { LeagueRow } from './sync.js';

export interface Draft {
  result: GenResult;
  ai?: { used: boolean; note?: string };
}

/** Frases usadas nos últimos conteúdos da liga (o sorteio evita repetir). */
export async function recentPhrases(ctx: AppContext, leagueId: string): Promise<string[]> {
  const rows = must(await ctx.db.from('content_items').select('data_snapshot').eq('league_id', leagueId).order('created_at', { ascending: false }).limit(40), 'recentes') as Array<{ data_snapshot: { phrases?: unknown } | null }>;
  return rows.flatMap((r) => (Array.isArray(r.data_snapshot?.phrases) ? (r.data_snapshot!.phrases as unknown[]).filter((x): x is string => typeof x === 'string') : []));
}

/** Manchetes e perguntas das últimas entrevistas, para o GPT não repetir frases. */
/** Memória do confronto: o que já saiu sobre esses dois clubes/técnicos. */
async function duelMemory(ctx: AppContext, leagueId: string, matchId: string): Promise<string[]> {
  const { data: m } = await ctx.db.from('matches').select('home_club_id,away_club_id').eq('league_id', leagueId).eq('sm_match_id', Number(matchId)).maybeSingle();
  if (!m) return [];
  const ids = [m.home_club_id as string, m.away_club_id as string];
  const { data: ten } = await ctx.db.from('club_tenures').select('coach_id').in('club_id', ids).is('ended_at', null);
  return memoryLines(ctx, leagueId, { keys: [`confronto:${[...ids].sort().join('-')}`], coachIds: (ten ?? []).map((t) => t.coach_id as string) }, 6);
}

export async function recentDuelLines(ctx: AppContext, leagueId: string): Promise<string[]> {
  const rows = must(await ctx.db.from('content_items').select('body,programs!inner(key)').eq('league_id', leagueId).in('programs.key', ['cara_a_cara', 'pos_jogo']).order('created_at', { ascending: false }).limit(12), 'entrevistas recentes') as Array<{ body: string }>;
  return rows.flatMap((r) => r.body.split('\n').filter((l) => l.startsWith('❓') || (/^\*[^*]+\*$/.test(l) && !l.includes('CARA A CARA'))).map((l) => l.replace(/^❓\s*@[^,]+,\s*/, '').replace(/\*/g, '').trim()));
}

export async function draftContent(ctx: AppContext, view: LeagueView, program: string, scope: GenScope, tone: Tone, useAI: boolean, leagueId?: string): Promise<Draft> {
  const result = generate(view, program, scope, tone);
  // Entrevistas pré e pós-jogo: o GPT redige a partir dos fatos reais (com conferência); se falhar, fica o texto das regras
  if (result.ok && leagueId && scope.matchId && (program === 'cara_a_cara' || program === 'pos_jogo') && scope.mode !== 'resposta') {
    const mode = program === 'pos_jogo' ? 'pos' : ((result.data as { mode?: 'pre' | 'pos' }).mode ?? 'pre');
    const [news, avoid, memory] = await Promise.all([newsForContent(ctx, leagueId).catch(() => []), recentDuelLines(ctx, leagueId).catch(() => []), duelMemory(ctx, leagueId, scope.matchId).catch(() => [])]);
    const g = await gptDuel(ctx, leagueId, view, scope.matchId, mode, scope.duelQuotes ?? [], news, avoid, memory);
    if (g.result?.ok) return { result: { ...g.result, data: { ...result.data, ...g.result.data } }, ai: { used: true, note: 'Escrito pelo GPT com os dados da liga.' } };
    if (g.note) return { result, ai: { used: false, note: g.note } };
  }
  if (result.ok && leagueId && program === 'giro_europeu' && !scope.digest) {
    const n = (scope.news ?? []).find((x) => x.matches.length);
    if (n) {
      const g = await gptNews(ctx, leagueId, view, result, n);
      if (g.result) return { result: g.result, ai: { used: true, note: 'Escrito pelo GPT a partir da notícia e dos dados da liga.' } };
      if (g.note) return { result, ai: { used: false, note: g.note } };
    }
  }
  if (!result.ok || !useAI) return { result };
  const ai = await rewriteWithAI(ctx.env, result.body, tone);
  return { result: { ...result, body: ai.text }, ai: { used: ai.used, note: ai.note } };
}

export async function saveContent(
  ctx: AppContext,
  league: LeagueRow,
  input: { program: string; scope: GenScope; tone: Tone; title: string; body: string; data: Record<string, unknown>; missing: unknown[]; status?: 'draft' | 'approved'; externalKey?: string; actorId?: string | null },
): Promise<{ id: string; created: boolean }> {
  const prog = must(await ctx.db.from('programs').select('id').eq('key', input.program).single(), 'programa') as { id: string };
  const row = {
    league_id: league.id,
    program_id: prog.id,
    scope: input.scope,
    tone: input.tone,
    status: input.status ?? 'draft',
    title: input.title,
    body: input.body,
    data_snapshot: { ...input.data, missing: input.missing },
    external_key: input.externalKey ?? null,
    created_by: input.actorId ?? null,
    approved_by: input.status === 'approved' ? input.actorId ?? null : null,
    approved_at: input.status === 'approved' ? new Date().toISOString() : null,
  };
  const ins = await ctx.db.from('content_items').insert(row).select('id').single();
  if (ins.error) {
    // external_key repetida = o Autopilot já gerou este conteúdo hoje
    if (ins.error.code === '23505' && input.externalKey) {
      const ex = must(await ctx.db.from('content_items').select('id').eq('external_key', input.externalKey).single(), 'conteúdo existente') as { id: string };
      return { id: ex.id, created: false };
    }
    throw new Error(`salvar conteúdo: ${ins.error.message}`);
  }
  const id = (ins.data as { id: string }).id;
  must(await ctx.db.from('content_versions').insert({ league_id: league.id, content_id: id, version: 1, title: input.title, body: input.body, edited_by: input.actorId ?? null }), 'versão');
  await activity(ctx, { leagueId: league.id, actorId: input.actorId, action: 'content.created', entity: 'content_items', entityId: id, metadata: { program: input.program, status: row.status } });
  // memória editorial: o assunto deste conteúdo (confronto, clube, enquete) ganha mais uma linha
  await rememberContent(ctx, league.id, { program: input.program, title: input.title, body: input.body, scope: input.scope as Record<string, unknown>, data: input.data }).catch(() => undefined);
  return { id, created: true };
}

/** Gera a arte do conteúdo e guarda no bucket privado "artworks". */
/** Cada divisão com a própria identidade (ex.: Divisão 1 = Champions League, Divisão 2 = Europa League). */
export function divisionBrand(branding: Brand & { divisions?: Record<string, Brand> }, spec: Record<string, unknown>, scope: Record<string, unknown> | null, data: Record<string, unknown> | null): Brand {
  const divs = branding.divisions;
  if (!divs) return branding;
  const raw = [spec.division, scope?.division, data?.division, (data?.enquete as { division?: unknown } | undefined)?.division, (data?.cobranca as { division?: unknown } | undefined)?.division]
    .find((v) => typeof v === 'string' && v.trim()) as string | undefined;
  if (!raw) return branding;
  const n = raw.match(/\d+/)?.[0] ?? (/segunda|europa/i.test(raw) ? '2' : /primeira|champions/i.test(raw) ? '1' : null);
  // a divisão herda o @ da liga quando não tem um próprio
  return n && divs[n] ? { handle: branding.handle, ...divs[n] } : branding;
}

export async function createArtwork(ctx: AppContext, league: LeagueRow, contentId: string, view: LeagueView, opts: { ai?: boolean } = {}): Promise<{ path: string; signedUrl: string | null; ai?: string }> {
  const c = must(await ctx.db.from('content_items').select('id,title,body,scope,data_snapshot,programs(key,name)').eq('id', contentId).single(), 'conteúdo') as unknown as {
    id: string;
    title: string;
    body: string;
    scope: GenScope;
    data_snapshot: Record<string, unknown>;
    programs: { key: string; name: string };
  };
  if (c.programs.key === 'fabrica_memes') throw new HttpError(409, 'Meme da Fábrica: refaça a imagem na Fábrica de Memes.');
  const prog = programByKey(c.programs.key);
  const spec = await buildArtSpec(view, { title: c.title, body: c.body, scope: c.scope ?? {}, programKey: c.programs.key, programName: c.programs.name, data: c.data_snapshot ?? {} }, league.name, league.season, {
    photo: async (path) => {
      const f = await ctx.db.storage.from('artworks').download(path);
      if (f.error || !f.data) return null;
      return `data:image/jpeg;base64,${Buffer.from(await f.data.arrayBuffer()).toString('base64')}`;
    },
  });
  // escudos em alta para a capa (o do SM é pequeno e fica borrado grande)
  if (spec.kind === 'capa') {
    for (const side of [spec.club, spec.home, spec.away]) {
      if (!side?.name) continue;
      const hi = await hiResCrest(ctx, side.name);
      if (hi) (side as { heroCrest?: string }).heroCrest = hi;
    }
  }
  if (spec.kind === 'sorteio') {
    for (const r of [...spec.d1, ...spec.d2]) {
      const hi = await hiResCrest(ctx, r.club).catch(() => null);
      if (hi) r.crest = hi;
    }
  }
  if (spec.kind === 'partida') {
    for (const side of [spec.home, spec.away]) {
      const hi = await hiResCrest(ctx, side.name).catch(() => null);
      if (hi) side.crest = hi;
    }
  }
  // Mercado da Bola: escudo real (football-data) dos clubes citados, quando existir
  if (spec.kind === 'mercadoBola') {
    for (const r of spec.rows) {
      r.fromCrest = r.from ? await hiResCrest(ctx, r.from).catch(() => null) : null;
      r.toCrest = r.to ? await hiResCrest(ctx, r.to).catch(() => null) : null;
    }
  }
  // capa de futebol real: o técnico da liga dono do clube citado entra na placa
  if (spec.kind === 'capa' && spec.liga && spec.club?.smId) spec.liga.coach = (await coachIndex(ctx, league.id)).get(spec.club.smId)?.name ?? null;
  // Capa com foto do GPT (só quando pedida na mão: as automáticas usam as cores dos clubes, sem custo)
  let aiNote: string | undefined;
  if (spec.kind === 'capa' && opts.ai && gptConfig().enabled) {
    try {
      const sc = spec.sceneColors ?? [spec.colors, []];
      const img = await gptImage(ctx, league.id, capaPrompt(spec.scene ?? 'generic', sc[0], sc[1], spec.mood), 'arte', undefined, '1024x1536');
      // tratamento editorial (P&B contrastado, sem o brilho liso de IA); a cor do clube entra por cima na arte
      const jpg = await sharp(img).resize(1080, 1350, { fit: 'cover', position: 'north' }).modulate({ saturation: 0.12, brightness: 0.95 }).linear(1.28, -30).sharpen({ sigma: 0.8 }).jpeg({ quality: 86 }).toBuffer();
      spec.bg = `data:image/jpeg;base64,${jpg.toString('base64')}`;
      aiNote = 'Foto gerada pelo GPT.';
    } catch (e) {
      aiNote = `Foto do GPT indisponível (${(e as Error).message}); usadas as cores dos clubes.`;
      ctx.log.warn({ err: (e as Error).message }, 'fundo da capa pelo GPT falhou');
    }
  }
  // Craque da Rodada (vencedor): imagem do craque gerada pelo GPT
  if (spec.kind === 'craque' && spec.winner && opts.ai && gptConfig().enabled) {
    try {
      const img = await gptImage(ctx, league.id, craquePrompt(spec.colors ?? []), 'arte', undefined, '1024x1536');
      const jpg = await sharp(img).resize(1080, 1350, { fit: 'cover', position: 'north' }).modulate({ saturation: 0.12, brightness: 0.95 }).linear(1.28, -30).sharpen({ sigma: 0.8 }).jpeg({ quality: 86 }).toBuffer();
      spec.bg = `data:image/jpeg;base64,${jpg.toString('base64')}`;
      aiNote = 'Imagem do craque gerada pelo GPT.';
    } catch (e) {
      aiNote = `Imagem do GPT indisponível (${(e as Error).message}); usada a arte sem foto.`;
    }
  }
  const branding = ((await ctx.db.from('leagues').select('branding').eq('id', league.id).maybeSingle()).data?.branding ?? null) as (Brand & { divisions?: Record<string, Brand> }) | null;
  if (branding?.theme) (spec as { brand?: Brand }).brand = divisionBrand(branding, spec as unknown as Record<string, unknown>, c.scope as Record<string, unknown> | null, c.data_snapshot);
  const png = await renderArtwork(spec);
  // template do programa; se ainda não existir no banco, usa o genérico em vez de falhar
  const tpl = must(await ctx.db.from('art_templates').select('id,key').in('key', [prog?.art ?? 'noticia', 'noticia']), 'template') as Array<{ id: string; key: string }>;
  const template = tpl.find((t) => t.key === prog?.art) ?? tpl[0];
  if (!template) throw new Error('Nenhum template de arte cadastrado.');
  const path = `${league.id}/${contentId}-${Date.now()}.png`;
  const up = await ctx.db.storage.from('artworks').upload(path, png, { contentType: 'image/png', upsert: true });
  if (up.error) throw new Error(`upload da arte: ${up.error.message}`);
  must(await ctx.db.from('artworks').insert({ league_id: league.id, content_id: contentId, template_id: template.id, data: { kind: spec.kind }, storage_path: path, status: 'ready' }), 'registro da arte');
  const signed = await ctx.db.storage.from('artworks').createSignedUrl(path, 3600);
  return { path, signedUrl: signed.data?.signedUrl ?? null, ai: aiNote };
}
