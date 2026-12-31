import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { coachIndex } from './central.js';
import { createArtwork, saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import type { CupMatch } from './cups.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/* Chaveamento da copa interna da liga (competição "leaguecup" do SM): fases, quem já está classificado,
 * leitura dos confrontos com os técnicos e a arte da chave. Cada fase é sorteada pelo SM: o app só mostra
 * cruzamentos que o jogo já definiu, nunca inventa os próximos. */

export interface Side { id: string; name: string; coach: string | null; coachId: string | null }
export interface Tie { fix: number; home: Side; away: Side; hs: number | null; as: number | null; hp: number | null; ap: number | null; played: boolean; winner: 'home' | 'away' | null; date: string | null }
export interface Phase { key: string; label: string; round: string | null; date: string | null; ties: Tie[]; kind: 'pre' | 'r16' | 'qf' | 'sf' | 'final' | 'outra' }
export interface Bracket { comp: string; clubs: number; phases: Phase[]; byes: Side[]; updatedAt: string | null }

const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const LABEL: Record<Phase['kind'], string> = { pre: 'Fase preliminar', r16: 'Oitavas de final', qf: 'Quartas de final', sf: 'Semifinal', final: 'Final', outra: 'Fase' };

export function buildBracket(comp: string, matches: CupMatch[], clubNames: Map<string, string>, coaches: Map<string, { id: string; name: string }>): Bracket {
  const side = (id: string, name: string): Side => ({ id, name: clubNames.get(id) ?? name, coach: coaches.get(id)?.name ?? null, coachId: coaches.get(id)?.id ?? null });
  const byRound = new Map<string, CupMatch[]>();
  for (const m of matches) byRound.set(m.round_name ?? '?', [...(byRound.get(m.round_name ?? '?') ?? []), m]);
  const rounds = [...byRound].sort((a, b) => String(a[1][0]?.match_date ?? '').localeCompare(String(b[1][0]?.match_date ?? '')));
  const all = new Set(matches.flatMap((m) => [m.home_id, m.away_id]));
  const total = Math.max(clubNames.size, all.size);
  let remaining = total;
  const phases: Phase[] = [];
  for (const [round, ms] of rounds) {
    // jogos de ida e volta: um confronto por par de clubes
    const pairs = new Map<string, CupMatch[]>();
    for (const m of ms) { const k = [m.home_id, m.away_id].sort().join('-'); pairs.set(k, [...(pairs.get(k) ?? []), m]); }
    const ties: Tie[] = [...pairs.values()].map((legs) => {
      const m = legs[legs.length - 1]!;
      const played = legs.every((l) => l.played);
      let hs: number | null = null, as: number | null = null;
      if (played) { hs = 0; as = 0; for (const l of legs) { const same = l.home_id === m.home_id; hs += Number(same ? l.home_score : l.away_score) || 0; as += Number(same ? l.away_score : l.home_score) || 0; } }
      const hp = m.home_pen, ap = m.away_pen;
      const winner = !played ? null : hs! > as! ? 'home' : as! > hs! ? 'away' : hp !== null && ap !== null ? (hp > ap ? 'home' : 'away') : null;
      return { fix: m.sm_fix_id, home: side(m.home_id, m.home_name), away: side(m.away_id, m.away_name), hs, as, hp, ap, played, winner, date: m.match_date };
    });
    const n = ties.length;
    let kind: Phase['kind'];
    if (n * 2 === remaining) { kind = n === 1 ? 'final' : n === 2 ? 'sf' : n === 4 ? 'qf' : n === 8 ? 'r16' : 'outra'; remaining = n; }
    else if (n * 2 < remaining) { kind = 'pre'; remaining -= n; }
    else kind = 'outra';
    phases.push({ key: round, label: kind === 'outra' ? round : LABEL[kind], round, date: ms[0]?.match_date ?? null, ties, kind });
  }
  const pre = phases.find((p) => p.kind === 'pre');
  const inPre = new Set(pre ? pre.ties.flatMap((t) => [t.home.id, t.away.id]) : []);
  const byes = pre ? [...clubNames.keys()].filter((id) => !inPre.has(id)).map((id) => side(id, clubNames.get(id) ?? '')) : [];
  return { comp, clubs: total, phases, byes, updatedAt: null };
}

const at = (s: Side) => (s.coach ? `@${s.coach}` : s.name);
function tieLine(t: Tie, tags: boolean): string {
  const H = `*${t.home.name}*${tags && t.home.coach ? ` (${at(t.home)})` : ''}`, A = `*${t.away.name}*${tags && t.away.coach ? ` (${at(t.away)})` : ''}`;
  if (!t.played) {
    const q = [`quem cai logo de cara?`, `mata-mata não perdoa: quem segura a pressão?`, `um sai da copa já nessa fase. Quem?`, `vale vaga e vale zoeira. Quem passa?`];
    return `⚔️ ${H} × ${A}${t.date ? ` · ${ddmm(t.date)}` : ''}\n   ${q[(t.fix >>> 0) % q.length]}`;
  }
  const pen = t.hp !== null && t.ap !== null ? ` (pên. ${t.hp}-${t.ap})` : '';
  const w = t.winner === 'home' ? t.home : t.winner === 'away' ? t.away : null, l = t.winner === 'home' ? t.away : t.winner === 'away' ? t.home : null;
  return `✅ ${H} ${t.hs} × ${t.as} ${A}${pen}${w && l ? `\n   ${w.name} segue vivo. ${l.name} ${tags && l.coach ? `(${at(l)}) ` : ''}já pode focar na liga.` : ''}`;
}

export function bracketBody(b: Bracket, o: { tags: boolean; poll: boolean }): string {
  const cur = [...b.phases].reverse().find((p) => p.ties.some((t) => !t.played)) ?? b.phases[b.phases.length - 1];
  const lines = [`🏆 *${b.comp.toLocaleUpperCase('pt-BR')} · CHAVEAMENTO*`];
  if (!cur) return `${lines[0]}\n\nA copa ainda não tem jogos sorteados no SM.`;
  lines.push(`_${cur.label}${cur.date ? ` · ${ddmm(cur.date)}` : ''}_`, '');
  for (const t of cur.ties) lines.push(tieLine(t, o.tags), '');
  const done = b.phases.filter((p) => p !== cur && p.ties.every((t) => t.played));
  for (const p of done.slice(-1)) {
    lines.push(`📋 *${p.label}:* ${p.ties.map((t) => `${t.home.name} ${t.hs}×${t.as} ${t.away.name}`).join(' · ')}`, '');
  }
  if (cur.kind === 'pre' && b.byes.length) lines.push(`🎟️ *Já nas oitavas sem jogar (${b.byes.length}):* ${b.byes.map((s) => s.name).join(', ')}.`, '', `As oitavas são sorteadas pelo SM depois da ${cur.label.toLocaleLowerCase('pt-BR')}.`, '');
  if (o.poll) lines.push('📊 Vota aí na enquete: quem leva a taça?');
  return lines.join('\n').trim();
}

export async function loadBrackets(ctx: AppContext, leagueId: string) {
  const { data } = await ctx.db.from('cup_matches').select('*').eq('league_id', leagueId).eq('comp_type', 'leaguecup').order('match_date');
  const { data: clubs } = await ctx.db.from('clubs').select('sm_club_id,name').eq('league_id', leagueId);
  const names = new Map((clubs ?? []).map((c) => [String(c.sm_club_id), String(c.name)]));
  const coaches = await coachIndex(ctx, leagueId);
  const by = new Map<string, CupMatch[]>();
  for (const m of (data ?? []) as CupMatch[]) by.set(m.comp_name, [...(by.get(m.comp_name) ?? []), m]);
  const updatedAt = ((data ?? []) as Array<{ updated_at?: string }>).reduce<string | null>((a, m) => (m.updated_at && (!a || m.updated_at > a) ? m.updated_at : a), null);
  return [...by].map(([comp, ms]) => ({ ...buildBracket(comp, ms, names, coaches), updatedAt }));
}

export function registerChaveamento(app: FastifyInstance, ctx: AppContext) {
  app.get('/leagues/:id/chaveamento', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'coach');
    return { comps: await loadBrackets(ctx, id) };
  });

  app.post('/leagues/:id/chaveamento/post', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ comp: z.string().max(120).optional(), tags: z.boolean().default(true), poll: z.boolean().default(true), mentionAll: z.boolean().default(true) }).parse(req.body ?? {});
    const league = must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { branding?: { theme?: string } | null };
    const comps = await loadBrackets(ctx, id);
    const br = comps.find((c) => !b.comp || c.comp === b.comp);
    if (!br || !br.phases.length) throw new HttpError(400, 'A copa ainda não tem jogos sincronizados. Rode a sincronização com o SM aberto.');
    const body = bracketBody(br, { tags: b.tags, poll: b.poll });
    const alive = new Set<string>();
    for (const p of br.phases) for (const t of p.ties) { if (!t.played) { alive.add(t.home.id); alive.add(t.away.id); } else if (t.winner) alive.add(t.winner === 'home' ? t.home.id : t.away.id); }
    for (const s of br.byes) alive.add(s.id);
    const names = new Map(br.phases.flatMap((p) => p.ties.flatMap((t) => [[t.home.id, t.home.name], [t.away.id, t.away.name]] as Array<[string, string]>)).concat(br.byes.map((s) => [s.id, s.name] as [string, string])));
    const opts = [...alive].map((x) => names.get(x) ?? '').filter(Boolean).slice(0, 12);
    const poll = b.poll && opts.length >= 2 ? { question: `Quem leva a ${br.comp}?`, options: opts } : null;
    const cur = [...br.phases].reverse().find((p) => p.ties.some((t) => !t.played)) ?? br.phases[br.phases.length - 1]!;
    const title = `Chaveamento · ${br.comp} · ${cur.label}`;
    const style: 'ucl' | 'uel' = league.branding?.theme === 'uel' ? 'uel' : 'ucl';
    const saved = await saveContent(ctx, league, {
      program: 'central_das_copas',
      scope: {},
      tone: 'jornalistico',
      title,
      body,
      data: {
        plain: true,
        mentionAll: b.mentionAll,
        ...(poll ? { poll } : {}),
        chave: { style, comp: br.comp, phases: br.phases, byes: br.byes },
        topic: { key: `chave:${br.comp}:${cur.key}`, title, kind: 'copa', coachIds: [...new Set(cur.ties.flatMap((t) => [t.home.coachId, t.away.coachId]).filter(Boolean))] },
      },
      missing: [],
      actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'arte do chaveamento falhou');
      return null;
    }))?.signedUrl ?? null;
    return { id: saved.id, title, body, art, poll };
  });
}
