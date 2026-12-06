import { generate, programByKey, type GenResult, type GenScope, type LeagueView, type Tone } from '@sm/core';
import { rewriteWithAI } from './ai.js';
import { crestDataUri, renderArt } from './art.js';
import { activity, must, type AppContext } from './context.js';
import type { LeagueRow } from './sync.js';

export interface Draft {
  result: GenResult;
  ai?: { used: boolean; note?: string };
}

export async function draftContent(ctx: AppContext, view: LeagueView, program: string, scope: GenScope, tone: Tone, useAI: boolean): Promise<Draft> {
  const result = generate(view, program, scope, tone);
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
  return { id, created: true };
}

/** Gera a arte do conteúdo e guarda no bucket privado "artworks". */
export async function createArtwork(ctx: AppContext, league: LeagueRow, contentId: string, view: LeagueView): Promise<{ path: string; signedUrl: string | null }> {
  const c = must(await ctx.db.from('content_items').select('id,title,scope,programs(key,name)').eq('id', contentId).single(), 'conteúdo') as unknown as {
    id: string;
    title: string;
    scope: GenScope;
    programs: { key: string; name: string };
  };
  const prog = programByKey(c.programs.key);
  let clubs: string[] | undefined;
  let clubIds: string[] = [];
  let score: string | undefined;
  if (c.scope.matchId) {
    for (const d of view.divisions) {
      const m = d.matches.find((x) => x.smId === c.scope.matchId);
      if (m) {
        clubs = [m.home, m.away];
        clubIds = [m.homeId, m.awayId];
        if (m.played) score = `${m.homeGoals}–${m.awayGoals}`;
      }
    }
  }
  const crestImages = await Promise.all(clubIds.map((id) => crestDataUri(id)));
  const png = await renderArt({ program: c.programs.name, title: c.title, league: `${league.name} · Temporada ${league.season}`, subtitle: c.scope.division, clubs, score, crestImages });
  const template = must(await ctx.db.from('art_templates').select('id').eq('key', prog?.art ?? 'noticia').single(), 'template') as { id: string };
  const path = `${league.id}/${contentId}-${Date.now()}.png`;
  const up = await ctx.db.storage.from('artworks').upload(path, png, { contentType: 'image/png', upsert: true });
  if (up.error) throw new Error(`upload da arte: ${up.error.message}`);
  must(await ctx.db.from('artworks').insert({ league_id: league.id, content_id: contentId, template_id: template.id, data: { clubs, score }, storage_path: path, status: 'ready' }), 'registro da arte');
  const signed = await ctx.db.storage.from('artworks').createSignedUrl(path, 3600);
  return { path, signedUrl: signed.data?.signedUrl ?? null };
}
