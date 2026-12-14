import { lastPlayedRound, nextRound, playedMatches, roundMatches, topScorers, type LeagueView, type Match } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { saveContent } from './content.js';
import { must, type AppContext } from './context.js';
import { gptJson, gptTextReady, strayMentions, strayNumbers } from './gptText.js';
import { loadLeagueView } from './leagueView.js';
import { topicsFor } from './memory.js';
import { hubSuggestion } from './hub.js';
import { safeImageUrl } from './remoteImage.js';
import { COMPETITIONS, loadReal, realConfigured, teamKey, type RealMatch } from './realFootball.js';
import type { LeagueRow } from './sync.js';

/*
 * Central de Enquetes Inteligentes: junta manchetes do futebol real e acontecimentos da liga,
 * liga ao técnico dono do jogador (pelo elenco do SM, não pelo clube real), estima o potencial
 * e redige a enquete. Nada sai sem aprovação.
 */

export type Category = 'mercado' | 'futebol_real' | 'comparacao' | 'pre_rodada' | 'pos_rodada' | 'rivalidade' | 'tribunal' | 'real_pre' | 'real_pos' | 'geral';
export const CATEGORIES = ['mercado', 'futebol_real', 'comparacao', 'pre_rodada', 'pos_rodada', 'rivalidade', 'tribunal', 'real_pre', 'real_pos', 'geral'] as const;
export const CATEGORY_LABEL: Record<Category, string> = {
  mercado: 'Mercado da bola',
  futebol_real: 'Futebol real × liga',
  comparacao: 'Comparação',
  pre_rodada: 'Pré-rodada',
  pos_rodada: 'Pós-rodada',
  rivalidade: 'Rivalidade',
  tribunal: 'Tribunal da Bola',
  real_pre: 'Rodada dos campeonatos',
  real_pos: 'Pós-rodada dos campeonatos',
  geral: 'Liga para todos',
};

export interface Suggestion {
  key: string;
  category: Category;
  title: string;
  why: string;
  facts: string;
  division: string | null;
  clubs: string[];
  coaches: Array<{ id: string | null; name: string; tag: string }>;
  players: string[];
  source: { name: string; url: string | null; at: string | null; image?: string | null } | null;
  score: number;
  scoreWhy: string[];
  /** geral = para o grupo todo, sem marcar ninguém; tecnicos = cutuca os técnicos ligados. */
  audience?: 'geral' | 'tecnicos';
  /** Campeonato real (quando a sugestão vem dele). */
  comp?: string | null;
}

type CoachRef = { id: string; name: string };
const norm = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const MARKET = /(contrat|vend|negoci|propost|transfer|mercado|valoriz|desvaloriz|renova|clausula|multa|sondag|interesse|oferta|milh)/i;

export async function coachIndex(ctx: AppContext, leagueId: string): Promise<Map<string, CoachRef>> {
  const { data } = await ctx.db.from('club_tenures').select('coach_id,coaches(name),clubs(sm_club_id)').eq('league_id', leagueId).is('ended_at', null);
  const m = new Map<string, CoachRef>();
  for (const r of (data ?? []) as unknown as Array<{ coach_id: string; coaches: { name: string } | null; clubs: { sm_club_id: number } | null }>) if (r.clubs && r.coaches) m.set(String(r.clubs.sm_club_id), { id: r.coach_id, name: r.coaches.name });
  return m;
}

export const sc = (n: number) => Math.max(5, Math.min(98, Math.round(n)));

export async function buildSuggestions(ctx: AppContext, league: LeagueRow, view: LeagueView, division?: string | null): Promise<Suggestion[]> {
  const L = league.id;
  const coaches = await coachIndex(ctx, L);
  const coachOf = (smClubId: string | null, club: string) => {
    const c = smClubId ? coaches.get(smClubId) : undefined;
    return { id: c?.id ?? null, name: c?.name ?? club, tag: c ? `@${c.name}` : `técnico do ${club}` };
  };
  const divOf = (smClubId: string | null) => view.divisions.find((d) => d.standings.some((r) => r.smClubId === smClubId))?.name ?? null;
  const out: Suggestion[] = [];

  // exposição da semana: técnico pouco mencionado ganha pontos (distribuição justa)
  const since7 = new Date(Date.now() - 7 * 864e5).toISOString();
  const pubs = must(await ctx.db.from('content_items').select('body').eq('league_id', L).in('status', ['published', 'scheduled', 'approved']).gte('created_at', since7).limit(200), 'semana') as Array<{ body: string }>;
  const exposure = (name: string) => pubs.filter((p) => p.body.includes(`@${name}`)).length;
  const exposureBonus = (names: string[]) => {
    const e = names.length ? Math.min(...names.map(exposure)) : 3;
    return e === 0 ? 14 : e === 1 ? 8 : e === 2 ? 3 : -4;
  };

  // 1) manchetes do futebol real ligadas a jogadores dos elencos da liga
  const since3 = new Date(Date.now() - 3 * 864e5).toISOString();
  const news = must(await ctx.db.from('trend_items').select('id,title,url,source_name,published_at,created_at,image_url').eq('league_id', L).eq('kind', 'noticia').gte('created_at', since3).order('created_at', { ascending: false }).limit(150), 'manchetes') as Array<{ id: string; title: string; url: string | null; source_name: string | null; published_at: string | null; created_at: string; image_url: string | null }>;
  const index = view.divisions.flatMap((d) => d.players).filter((p) => p.smClubId).map((p) => ({ p, last: norm(p.name.trim().split(/\s+/).at(-1) ?? '') })).filter((x) => x.last.length >= 4);
  for (const n of news) {
    const t = norm(n.title);
    const hits = index.filter((x) => new RegExp(`\\b${esc(x.last)}\\b`).test(t)).slice(0, 2);
    if (!hits.length) continue;
    const hp = hits.map((h) => h.p);
    const cs = hp.map((p) => coachOf(p.smClubId, p.clubName));
    const market = MARKET.test(n.title);
    const fresh = (Date.now() - Date.parse(n.published_at ?? n.created_at)) / 36e5;
    const why = hp.map((p, i) => `${p.name} é do ${p.clubName} (${cs[i]!.tag})${p.goals ? `, ${p.goals} gols na liga` : ''}`).join('; ');
    const b = exposureBonus(cs.map((c) => c.name));
    out.push({
      key: `news:${n.id}`,
      category: market ? 'mercado' : 'futebol_real',
      title: n.title,
      why,
      facts: `Notícia real (${n.source_name ?? 'fonte'}): ${n.title}\nNa liga Donos da Bola: ${why}.`,
      division: divOf(hp[0]!.smClubId),
      clubs: [...new Set(hp.map((p) => p.smClubId!))],
      coaches: cs,
      players: hp.map((p) => p.name),
      source: { name: n.source_name ?? 'Fonte', url: n.url, at: n.published_at ?? n.created_at, image: n.image_url },
      score: sc(52 + (market ? 10 : 4) + (fresh < 12 ? 12 : fresh < 36 ? 6 : 0) + b + (hp.length > 1 ? 5 : 0)),
      scoreWhy: [fresh < 12 ? 'notícia fresca' : 'notícia da semana', market ? 'assunto de mercado' : 'jogador de elenco da liga', ...(b > 0 ? ['técnico pouco citado na semana'] : [])],
    });
  }

  for (const d of view.divisions) {
    const pos = (id: string) => d.standings.find((r) => r.smClubId === id)?.position ?? 99;
    // 2) pós-rodada: goleada e zebra da última rodada
    const lr = lastPlayedRound(d);
    if (lr !== null) {
      for (const m of roundMatches(d, lr).filter((x) => x.played)) {
        const diff = (m.homeGoals ?? 0) - (m.awayGoals ?? 0);
        const [wId, wName, lId, lName] = diff > 0 ? [m.homeId, m.home, m.awayId, m.away] : [m.awayId, m.away, m.homeId, m.home];
        const zebra = diff !== 0 && pos(wId) - pos(lId) >= 5;
        if (Math.abs(diff) < 3 && !zebra) continue;
        const cs = [coachOf(wId, wName), coachOf(lId, lName)];
        out.push({
          key: `pos:${m.smId}`,
          category: 'pos_rodada',
          title: zebra ? `Zebra: ${wName} (${pos(wId)}º) bateu o ${lName} (${pos(lId)}º)` : `Goleada: ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}`,
          why: `${d.name}, rodada ${lr}. ${cs[0]!.tag} venceu, ${cs[1]!.tag} perdeu.`,
          facts: `Rodada ${lr} da ${d.name}: ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}. Posições: ${m.home} ${pos(m.homeId)}º, ${m.away} ${pos(m.awayId)}º. Técnicos: ${coachOf(m.homeId, m.home).tag} (mandante) e ${coachOf(m.awayId, m.away).tag} (visitante).`,
          division: d.name,
          clubs: [m.homeId, m.awayId],
          coaches: cs,
          players: [],
          source: null,
          score: sc(58 + (zebra ? 12 : 6) + exposureBonus(cs.map((c) => c.name))),
          scoreWhy: [zebra ? 'resultado inesperado' : 'placar elástico', 'rodada mais recente'],
        });
      }
    }
    // 3) pré-rodada: confronto direto da próxima rodada (topo ou fundo da tabela)
    const nr = nextRound(d);
    if (nr !== null) {
      const n = d.standings.length;
      const games = roundMatches(d, nr).filter((x) => !x.played).map((m) => ({ m, a: pos(m.homeId), b: pos(m.awayId) }));
      for (const { m, a, b } of games.filter((g) => (g.a <= 4 && g.b <= 4) || (g.a > n - 3 && g.b > n - 3) || Math.abs(g.a - g.b) === 1).slice(0, 2)) {
        const cs = [coachOf(m.homeId, m.home), coachOf(m.awayId, m.away)];
        const h2h = playedMatches(d).filter((x) => (x.homeId === m.homeId && x.awayId === m.awayId) || (x.homeId === m.awayId && x.awayId === m.homeId));
        const zone = a <= 4 && b <= 4 ? 'briga pelo topo' : a > n - 3 && b > n - 3 ? 'briga contra a lanterna' : 'vizinhos de tabela';
        out.push({
          key: `pre:${m.smId}`,
          category: h2h.length ? 'rivalidade' : 'pre_rodada',
          title: `${m.home} (${a}º) × ${m.away} (${b}º): ${zone}`,
          why: `${d.name}, rodada ${nr}. ${cs[0]!.tag} contra ${cs[1]!.tag}.`,
          facts: `Rodada ${nr} da ${d.name}: ${m.home} (${a}º) recebe ${m.away} (${b}º). ${zone}. Técnicos: ${cs[0]!.tag} e ${cs[1]!.tag}.${h2h.length ? ` Já se enfrentaram: ${h2h.map((x) => `${x.home} ${x.homeGoals}x${x.awayGoals} ${x.away}`).join('; ')}.` : ''}`,
          division: d.name,
          clubs: [m.homeId, m.awayId],
          coaches: cs,
          players: [],
          source: null,
          score: sc(60 + (a <= 4 && b <= 4 ? 10 : 4) + (h2h.length ? 6 : 0) + exposureBonus(cs.map((c) => c.name))),
          scoreWhy: [zone, ...(h2h.length ? ['revanche'] : []), 'próxima rodada'],
        });
      }
    }
    // 4) comparação: os dois artilheiros da divisão, de técnicos diferentes
    const top = topScorers(d.players, 6).filter((p) => p.goals > 0 && p.smClubId);
    const a = top[0];
    const b = top.find((p) => p.smClubId !== a?.smClubId);
    if (a && b) {
      const cs = [coachOf(a.smClubId, a.clubName), coachOf(b.smClubId, b.clubName)];
      out.push({
        key: `cmp:${a.smId}:${b.smId}:${a.goals}:${b.goals}`,
        category: 'comparacao',
        title: `${a.name} (${a.goals} gols) ou ${b.name} (${b.goals} gols)?`,
        why: `Os artilheiros da ${d.name}: ${a.name} do ${cs[0]!.tag}, ${b.name} do ${cs[1]!.tag}.`,
        facts: `Artilharia da ${d.name}: ${a.name} (${a.clubName}, ${a.goals} gols em ${a.games} jogos${a.rating ? `, nota ${a.rating.toFixed(1)}` : ''}) e ${b.name} (${b.clubName}, ${b.goals} gols em ${b.games} jogos${b.rating ? `, nota ${b.rating.toFixed(1)}` : ''}). Técnicos: ${cs[0]!.tag} e ${cs[1]!.tag}.`,
        division: d.name,
        clubs: [a.smClubId!, b.smClubId!],
        coaches: cs,
        players: [a.name, b.name],
        source: null,
        score: sc(50 + exposureBonus(cs.map((c) => c.name))),
        scoreWhy: ['dois artilheiros', 'resposta divide o grupo'],
      });
    }
  }

  // 5) mercado e Tribunal: negócio recente entre clubes da liga, com valor bem acima ou abaixo do mercado
  const deals: Suggestion[] = [];
  const cutoff = new Date(Date.now() - 21 * 864e5).toISOString().slice(0, 10);
  for (const t of (view.transfers ?? []).slice(0, 80)) {
    if (!t.amount || !t.value || t.value < 1_000_000 || (!t.fromId && !t.toId)) continue;
    if (t.date && /^\d{4}-\d{2}-\d{2}/.test(t.date) && t.date < cutoff) continue;
    const both = !!(t.fromId && t.toId);
    const ratio = t.amount / t.value;
    // negócio com clube de fora da liga só entra se for muito fora da curva
    if (both ? ratio < 1.4 && ratio > 0.6 && !t.offers.length : ratio < 2 && ratio > 0.4) continue;
    const buyer = coachOf(t.toId, t.toName);
    const seller = coachOf(t.fromId, t.fromName);
    const fmt = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')} mi` : `${Math.round(v / 1e3)} mil`);
    deals.push({
      key: `deal:${t.id}`,
      category: 'tribunal',
      title: `${t.player}: ${t.fromName} → ${t.toName} por ${fmt(t.amount)} (vale ${fmt(t.value)})`,
      why: `${ratio >= 1.4 ? 'Pagou bem acima do valor' : ratio <= 0.6 ? 'Vendeu bem abaixo do valor' : 'Troca com jogadores envolvidos'}. Comprador: ${buyer.tag}. Vendedor: ${seller.tag}.`,
      facts: `Negócio na liga: ${t.player}${t.age ? ` (${t.age} anos)` : ''}${t.rating ? `, rating ${t.rating}` : ''}, saiu do ${t.fromName} para o ${t.toName}. Valor pago: ${fmt(t.amount)}. Valor de mercado: ${fmt(t.value)}.${t.offers.length ? ` Envolveu: ${t.offers.join(', ')}.` : ''}${t.date ? ` Data: ${t.date}.` : ''} Comprador: ${buyer.tag}. Vendedor: ${seller.tag}.`,
      division: divOf(t.toId ?? t.fromId),
      clubs: [t.fromId, t.toId].filter((x): x is string => !!x),
      coaches: [buyer, seller].filter((c) => c.id),
      players: [t.player],
      source: null,
      score: sc(46 + (both ? 12 : 0) + Math.min(12, Math.abs(Math.log(ratio)) * 8) + exposureBonus([buyer.name, seller.name])),
      scoreWhy: ['negócio polêmico', both ? 'dois técnicos envolvidos' : 'um técnico envolvido'],
    });
  }
  // no máximo 3 julgamentos por vez, os mais polêmicos
  out.push(...deals.sort((a, b) => b.score - a.score).slice(0, 3));

  // novidade: assunto já explorado nos últimos 7 dias perde pontos; descartados e já usados saem
  const topics = await topicsFor(ctx, L, { days: 7, limit: 60 }).catch(() => []);
  const used = must(await ctx.db.from('content_items').select('data_snapshot').eq('league_id', L).gte('created_at', new Date(Date.now() - 21 * 864e5).toISOString()).not('data_snapshot->central', 'is', null).limit(300), 'usadas') as Array<{ data_snapshot: { central?: { key?: string } } }>;
  const usedKeys = new Set(used.map((u) => u.data_snapshot.central?.key).filter(Boolean));
  const dismissed = new Set(((await ctx.db.from('central_dismissed').select('suggestion_key').eq('league_id', L)).data ?? []).map((r) => r.suggestion_key as string));
  const seen = new Set<string>();
  out.push(...(await realSuggestions(ctx, view, coachOf, exposureBonus)), ...leagueGeneral(view));
  return out
    .map((s) => ({ ...s, audience: s.audience ?? 'tecnicos' }))
    .filter((s) => !usedKeys.has(s.key) && !dismissed.has(s.key) && (!division || s.division === division))
    .filter((s) => (seen.has(s.title) ? false : (seen.add(s.title), true)))
    .map((s) => {
      const old = topics.find((t) => s.players.some((p) => t.players.includes(p)) || s.coaches.some((c) => c.id && t.coach_ids.includes(c.id) && t.kind === s.category));
      return old ? { ...s, score: sc(s.score - 10), scoreWhy: [...s.scoreWhy, 'assunto já tocado na semana'] } : s;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 30);
}

/* ---------- campeonatos reais: rodada e pós-rodada, para todo mundo palpitar e discutir ---------- */
async function realSuggestions(
  ctx: AppContext,
  view: LeagueView,
  coachOf: (smClubId: string | null, club: string) => { id: string | null; name: string; tag: string },
  exposureBonus: (names: string[]) => number,
): Promise<Suggestion[]> {
  if (!realConfigured()) return [];
  const real = await loadReal(ctx).catch(() => null);
  if (!real?.matches.length) return [];
  const out: Suggestion[] = [];
  const now = Date.now();
  const smByKey = new Map(view.divisions.flatMap((d) => d.standings.map((r) => [teamKey(r.name), { id: r.smClubId, name: r.name, pos: r.position, div: d.name }] as const)));
  const ligaLine = (teams: string[]) => {
    const hits = teams.map((t) => smByKey.get(teamKey(t))).filter((x): x is NonNullable<typeof x> => !!x);
    return { hits, text: hits.map((h) => `Na liga Donos da Bola, o ${h.name} é do ${coachOf(h.id, h.name).tag} (${h.pos}º da ${h.div}).`).join(' ') };
  };
  const compName = (c: string) => COMPETITIONS.find((x) => x.code === c)?.name ?? c;
  const posIn = (c: string, team: string) => real.tables[c as keyof typeof real.tables]?.find((r) => teamKey(r.team) === teamKey(team))?.position ?? null;
  const fmtDay = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
  const fmtHour = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

  const byComp = new Map<string, RealMatch[]>();
  for (const m of real.matches) byComp.set(m.comp, [...(byComp.get(m.comp) ?? []), m]);
  for (const [comp, ms] of byComp) {
    const name = compName(comp);
    // pós-rodada: jogos encerrados nas últimas 48 h
    const done = ms.filter((m) => m.status === 'FINISHED' && m.homeGoals !== null && now - Date.parse(m.utcDate) < 48 * 3600_000);
    const notable = done
      .map((m) => {
        const diff = (m.homeGoals ?? 0) - (m.awayGoals ?? 0);
        const [w, l] = diff > 0 ? [m.home, m.away] : [m.away, m.home];
        const pw = posIn(comp, w);
        const pl = posIn(comp, l);
        const zebra = diff !== 0 && pw !== null && pl !== null && pw - pl >= 8;
        const big = Math.abs(diff) >= 3;
        const topDraw = diff === 0 && (posIn(comp, m.home) ?? 99) <= 4 && (posIn(comp, m.away) ?? 99) <= 4;
        return { m, diff, w, l, pw, pl, zebra, big, topDraw, weight: (zebra ? 3 : 0) + (big ? 2 : 0) + (topDraw ? 2 : 0) };
      })
      .filter((x) => x.weight > 0)
      .sort((a, b) => b.weight - a.weight)
      .slice(0, 2);
    for (const x of notable) {
      const { m } = x;
      const lg = ligaLine([m.home, m.away]);
      const title = x.zebra ? `${name}: ${x.w}${x.pw ? ` (${x.pw}º)` : ''} derrubou o ${x.l}${x.pl ? ` (${x.pl}º)` : ''}` : x.topDraw ? `${name}: ${m.home} e ${m.away} empatam no topo` : `${name}: ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}`;
      out.push({
        key: `realpos:${m.id}`,
        category: 'real_pos',
        title,
        why: `${x.zebra ? 'Resultado inesperado' : x.big ? 'Placar elástico' : 'Empate entre os de cima'} em ${fmtDay(m.utcDate)}.${lg.hits.length ? ` ${lg.text}` : ''}`,
        facts: `${name}${m.matchday ? `, rodada ${m.matchday}` : ''}: ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}.${x.pw || x.pl ? ` Posições antes da rodada (tabela atual): ${m.home} ${posIn(comp, m.home) ?? '?'}º, ${m.away} ${posIn(comp, m.away) ?? '?'}º.` : ''} ${lg.text}`.trim(),
        division: null,
        clubs: lg.hits.map((h) => h.id),
        coaches: lg.hits.map((h) => coachOf(h.id, h.name)),
        players: [],
        source: { name: `${name} · football-data.org`, url: null, at: m.utcDate },
        score: sc(56 + x.weight * 5 + (lg.hits.length ? 6 : 0)),
        scoreWhy: [x.zebra ? 'zebra' : x.big ? 'goleada' : 'confronto de topo', 'todo mundo pode opinar', ...(lg.hits.length ? ['time também está na liga'] : [])],
        audience: 'geral',
        comp,
      });
    }
    // resumo da rodada: "qual foi o resultado da rodada?" quando a rodada já teve 4+ jogos
    if (done.length >= 4) {
      const md = done[0]!.matchday;
      const top = [...done].sort((a, b) => Math.abs((b.homeGoals ?? 0) - (b.awayGoals ?? 0)) - Math.abs((a.homeGoals ?? 0) - (a.awayGoals ?? 0))).slice(0, 4);
      out.push({
        key: `realround:${comp}:${md ?? done[0]!.utcDate.slice(0, 10)}`,
        category: 'real_pos',
        title: `${name}: qual foi o jogo da rodada${md ? ` ${md}` : ''}?`,
        why: `${done.length} jogos encerrados nas últimas 48 h. Discussão aberta para o grupo.`,
        facts: `${name}${md ? `, rodada ${md}` : ''}. Resultados: ${done.map((m) => `${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}`).join('; ')}. Destaques para as opções: ${top.map((m) => `${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}`).join('; ')}.`,
        division: null,
        clubs: [],
        coaches: [],
        players: [],
        source: { name: `${name} · football-data.org`, url: null, at: done[0]!.utcDate },
        score: sc(54 + Math.min(10, done.length)),
        scoreWhy: ['resumo da rodada', 'todo mundo pode opinar'],
        audience: 'geral',
        comp,
      });
    }
    // rodada: jogos grandes nas próximas 72 h
    const next = ms.filter((m) => ['TIMED', 'SCHEDULED'].includes(m.status) && Date.parse(m.utcDate) - now < 72 * 3600_000 && Date.parse(m.utcDate) > now);
    const big = next
      .map((m) => ({ m, a: posIn(comp, m.home), b: posIn(comp, m.away) }))
      .map((x) => ({ ...x, w: comp === 'CL' ? (smByKey.has(teamKey(x.m.home)) ? 1 : 0) + (smByKey.has(teamKey(x.m.away)) ? 1 : 0) + 1 : (x.a ?? 99) <= 6 && (x.b ?? 99) <= 6 ? 3 : (x.a ?? 99) <= 6 || (x.b ?? 99) <= 6 ? (Math.abs((x.a ?? 50) - (x.b ?? 0)) <= 3 ? 2 : 0) : 0 }))
      .filter((x) => x.w > 0)
      .sort((p, q) => q.w - p.w)
      .slice(0, 2);
    for (const { m, a, b, w } of big) {
      const lg = ligaLine([m.home, m.away]);
      out.push({
        key: `realpre:${m.id}`,
        category: 'real_pre',
        title: `${name}: ${m.home}${a ? ` (${a}º)` : ''} × ${m.away}${b ? ` (${b}º)` : ''}`,
        why: `${fmtDay(m.utcDate)}, ${fmtHour(m.utcDate)}. Palpite aberto para o grupo.${lg.hits.length ? ` ${lg.text}` : ''}`,
        facts: `${name}${m.matchday ? `, rodada ${m.matchday}` : ''}${m.stage && comp === 'CL' ? ` (${m.stage.replace(/_/g, ' ').toLowerCase()})` : ''}: ${m.home}${a ? ` (${a}º)` : ''} x ${m.away}${b ? ` (${b}º)` : ''}, ${fmtDay(m.utcDate)} às ${fmtHour(m.utcDate)} (Brasília). ${lg.text}`.trim(),
        division: null,
        clubs: lg.hits.map((h) => h.id),
        coaches: lg.hits.map((h) => coachOf(h.id, h.name)),
        players: [],
        source: { name: `${name} · football-data.org`, url: null, at: m.utcDate },
        score: sc(52 + w * 6 + (lg.hits.length ? 6 : 0) + exposureBonus(lg.hits.map((h) => coachOf(h.id, h.name).name))),
        scoreWhy: ['jogo grande', 'palpite para todos', ...(lg.hits.length ? ['time também está na liga'] : [])],
        audience: 'geral',
        comp,
      });
    }
  }
  return out;
}

/* ---------- liga para todos: título e lanterna, sem marcar ninguém ---------- */
function leagueGeneral(view: LeagueView): Suggestion[] {
  const out: Suggestion[] = [];
  for (const d of view.divisions) {
    const st = [...d.standings].sort((a, b) => a.position - b.position);
    if (st.length < 6 || !st[0]?.played) continue;
    const leader = st[0]!;
    const race = st.filter((r) => leader.points - r.points <= 6).slice(0, 4);
    if (race.length >= 2) {
      out.push({
        key: `geral:titulo:${d.name}:${leader.played}`,
        category: 'geral',
        title: `Quem leva a ${d.name}?`,
        why: `${race.length} clubes separados por até ${leader.points - race.at(-1)!.points} pontos depois de ${leader.played} jogos.`,
        facts: `${d.name} depois de ${leader.played} jogos: ${race.map((r) => `${r.position}º ${r.name} (${r.points} pts)`).join(', ')}.`,
        division: d.name,
        clubs: race.map((r) => r.smClubId),
        coaches: [],
        players: [],
        source: null,
        score: sc(50 + (race.length >= 3 ? 8 : 0)),
        scoreWhy: ['briga pelo título', 'todo mundo pode votar'],
        audience: 'geral',
      });
    }
    const bottom = st.slice(-4);
    out.push({
      key: `geral:lanterna:${d.name}:${leader.played}`,
      category: 'geral',
      title: `Quem fica com a lanterna da ${d.name}?`,
      why: `Os 4 últimos depois de ${leader.played} jogos. Votação aberta, sem marcar ninguém.`,
      facts: `${d.name}, parte de baixo depois de ${leader.played} jogos: ${bottom.map((r) => `${r.position}º ${r.name} (${r.points} pts)`).join(', ')}.`,
      division: d.name,
      clubs: bottom.map((r) => r.smClubId),
      coaches: [],
      players: [],
      source: null,
      score: sc(46),
      scoreWhy: ['briga contra a lanterna', 'todo mundo pode votar'],
      audience: 'geral',
    });
  }
  return out;
}

const TONE: Record<Category, string> = {
  mercado: 'Mercado: pergunta se o técnico segura, vende, ou se o mercado está louco. Opções com personalidade.',
  futebol_real: 'Futebol real × liga: liga o que aconteceu de verdade com o elenco do técnico na liga. Pode cutucar quem tem o jogador.',
  comparacao: 'Comparação: "mesmo preço, uma vaga: quem você leva?" As opções são os nomes, com um detalhe engraçado.',
  pre_rodada: 'Pré-rodada: quem vence, ou qual técnico sai pressionado. Inclua empate se fizer sentido.',
  pos_rodada: 'Pós-rodada: zoeira com o resultado, sem humilhar. Ex.: "foi mérito de um ou vexame do outro?"',
  rivalidade: 'Rivalidade: revanche, quem manda no confronto. Provoca os dois por igual.',
  real_pre: 'Rodada de campeonato real: palpite de resultado ou de quem decide o jogo. Opções claras (vitória de um, empate, vitória do outro) com tempero.',
  real_pos: 'Pós-rodada de campeonato real: discussão sobre o que aconteceu (mérito ou vexame, quem foi o destaque, o que muda). Se for o jogo da rodada, as opções são os jogos.',
  geral: 'Liga para todos: pergunta sobre a liga em que qualquer um pode votar (quem leva, quem cai). Opções são os clubes, com uma pitada de humor.',
  tribunal: 'Tribunal da Bola: o negócio vai a julgamento. Mensagem com "Acusação:" e "Defesa:" (uma frase cada), opções de veredito (ex.: Culpado de roubo, Inocente: foi visão, Os dois erraram).',
};

async function draftPoll(ctx: AppContext, leagueId: string, s: Pick<Suggestion, 'category' | 'facts' | 'coaches' | 'title'>, avoid: string[] = [], audience: 'geral' | 'tecnicos' = 'tecnicos') {
  if (!gptTextReady().ok) throw new HttpError(409, 'GPT indisponível agora.');
  const tags = audience === 'geral' ? [] : s.coaches.map((c) => c.tag).filter((t) => t.startsWith('@'));
  const audienceTxt = audience === 'geral' ? ' PÚBLICO: enquete para o GRUPO TODO participar. Não marque ninguém (nenhuma @), não cobre um técnico específico; a pergunta tem que ser algo que qualquer um responde. Pode citar o nome do clube ou do técnico sem @ se ajudar o contexto.' : '';
  const r = await gptJson<{ title: string; message: string; question: string; options: string[] }>(ctx, leagueId, {
    instructions:
      'Você é o editor de enquetes do Insider Donos da Bola, resenha de uma liga do Soccer Manager entre 20 amigos num grupo de WhatsApp. ' +
      'Escreva uma enquete que gere conversa: personalidade, humor, linguagem de resenha brasileira, nada de texto com cara de robô, nada genérico, sem resposta óbvia. Sem ofensa pessoal, sem palavrão. ' +
      'message: 1 a 3 frases curtas de chamada (até 280 caracteres), começando direto no assunto, marcando os técnicos com as @marcações exatas fornecidas. ' +
      'question: a pergunta da enquete (até 120 caracteres). options: 2 a 4 opções curtas (até 40 caracteres cada), todas plausíveis, pode ter emoji. ' +
      'title: título interno curto (até 60 caracteres). Use SÓ os fatos fornecidos; todo número precisa estar nos fatos. ' +
      `Tom da categoria: ${TONE[s.category]}${audienceTxt} Responda só com JSON: {"title": string, "message": string, "question": string, "options": [string]}`,
    input: `FATOS:\n${s.facts}\n\nMarcações permitidas: ${tags.join(', ') || 'nenhuma'}${avoid.length ? `\nNão repita estas perguntas: ${avoid.slice(0, 8).join(' | ')}` : ''}`,
    purpose: 'central_enquete',
    maxTokens: 600,
  });
  const d = r.data;
  const options = [...new Set((Array.isArray(d.options) ? d.options : []).map((o) => String(o).trim().slice(0, 100)).filter(Boolean))].slice(0, 4);
  if (!d.question || options.length < 2) throw new HttpError(502, 'O GPT não montou a enquete. Tente de novo.');
  const text = `${d.message}\n${d.question}\n${options.join('\n')}`;
  const warn = [...strayNumbers(s.facts, text).map((n) => `número ${n} não está nos fatos`), ...strayMentions(tags, text).map((m) => `${m} não está no assunto`)];
  return { title: String(d.title || s.title).slice(0, 120), message: String(d.message ?? '').slice(0, 2000), question: String(d.question).slice(0, 255), options, warn };
}

export function registerCentral(app: FastifyInstance, ctx: AppContext) {
  const leagueOf = async (id: string) => must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;

  app.get('/leagues/:id/central', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const { division } = req.query as { division?: string };
    const league = await leagueOf(id);
    const view = await loadLeagueView(ctx, league);
    const items = await buildSuggestions(ctx, league, view, division || null);
    const recent = must(await ctx.db.from('content_items').select('id,title,status,created_at,data_snapshot,programs!inner(key)').eq('league_id', id).in('programs.key', ['central_enquete', 'tribunal', 'enquete', 'bolao_rodada']).order('created_at', { ascending: false }).limit(20), 'histórico') as unknown as Array<{ id: string; title: string; status: string; created_at: string; data_snapshot: Record<string, unknown>; programs: { key: string } }>;
    const ids = recent.map((r) => r.id);
    const polls = ids.length ? ((await ctx.db.from('wa_polls').select('id,content_id').in('content_id', ids)).data ?? []) : [];
    const votes = polls.length ? ((await ctx.db.from('wa_poll_votes').select('poll_id').in('poll_id', polls.map((p) => p.id))).data ?? []) : [];
    const history = recent.map((r) => {
      const ps = polls.filter((p) => p.content_id === r.id).map((p) => p.id);
      const c = r.data_snapshot.central as { category?: Category } | undefined;
      return { id: r.id, title: r.title, status: r.status, created_at: r.created_at, program: r.programs.key, category: c?.category ?? null, votes: votes.filter((v) => ps.includes(v.poll_id)).length };
    });
    // categorias que mais renderam votos (para o editor ver o que funciona)
    const byCat = new Map<string, { polls: number; votes: number }>();
    for (const h of history.filter((x) => x.status === 'published')) {
      const k = h.category ?? h.program;
      const v = byCat.get(k) ?? { polls: 0, votes: 0 };
      byCat.set(k, { polls: v.polls + 1, votes: v.votes + h.votes });
    }
    const real = realConfigured() ? await loadReal(ctx).catch(() => null) : null;
    return { items, history, real: { configured: realConfigured(), fetchedAt: real?.fetchedAt ?? null, error: real?.error ?? null, competitions: COMPETITIONS.map((c) => c.name) }, categories: CATEGORY_LABEL, performance: [...byCat.entries()].map(([k, v]) => ({ key: k, label: CATEGORY_LABEL[k as Category] ?? k, ...v })) };
  });

  /** Redige a enquete de uma sugestão (ou de um caso escrito pelo editor). */
  app.post('/leagues/:id/central/draft', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ key: z.string().max(200).optional(), manual: z.object({ category: z.enum(CATEGORIES), context: z.string().trim().min(10).max(1500), clubs: z.array(z.string().max(40)).max(4).default([]) }).optional(), avoid: z.array(z.string().max(300)).max(10).default([]), audience: z.enum(['geral', 'tecnicos']).optional() }).parse(req.body);
    const league = await leagueOf(id);
    const view = await loadLeagueView(ctx, league);
    let s: Suggestion | undefined;
    if (b.key && /^(hubnews|rmatch):/.test(b.key)) {
      s = (await hubSuggestion(ctx, league, b.key)) ?? undefined;
      if (!s) throw new HttpError(404, 'Essa notícia ou jogo não está mais disponível.');
    } else if (b.key) {
      s = (await buildSuggestions(ctx, league, view)).find((x) => x.key === b.key);
      if (!s) throw new HttpError(404, 'Essa sugestão não está mais disponível (já usada, descartada ou os dados mudaram).');
    } else if (b.manual) {
      const coaches = await coachIndex(ctx, id);
      const names = new Map(view.divisions.flatMap((d) => d.standings.map((r) => [r.smClubId, r.name] as const)));
      const cs = b.manual.clubs.map((c) => ({ id: coaches.get(c)?.id ?? null, name: coaches.get(c)?.name ?? names.get(c) ?? c, tag: coaches.get(c) ? `@${coaches.get(c)!.name}` : `técnico do ${names.get(c) ?? c}` }));
      s = { key: `manual:${Date.now()}`, category: b.manual.category, title: b.manual.context.slice(0, 80), why: 'Caso escrito pelo editor.', facts: `${b.manual.context}${cs.length ? `\nTécnicos envolvidos: ${cs.map((c) => `${c.tag} (${names.get(b.manual!.clubs[cs.indexOf(c)]!) ?? ''})`).join(', ')}.` : ''}`, division: null, clubs: b.manual.clubs, coaches: cs, players: [], source: null, score: 50, scoreWhy: ['manual'] };
    } else throw new HttpError(400, 'Escolha uma sugestão ou escreva o caso.');
    const audience = b.audience ?? s.audience ?? 'tecnicos';
    const d = await draftPoll(ctx, id, s, b.avoid, audience);
    return { suggestion: { ...s, audience }, draft: d };
  });

  /** Vira rascunho na Fila: mensagem + enquete do WhatsApp; a memória guarda o assunto. */
  app.post('/leagues/:id/central/create', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        key: z.string().max(200),
        category: z.enum(CATEGORIES),
        title: z.string().trim().min(2).max(120),
        message: z.string().trim().min(2).max(2000),
        question: z.string().trim().min(2).max(255),
        options: z.array(z.string().trim().min(1).max(100)).min(2).max(12),
        coachIds: z.array(z.string().uuid()).max(6).default([]),
        players: z.array(z.string().max(80)).max(6).default([]),
        source: z.object({ name: z.string().max(80), url: z.string().max(500).nullable(), image: z.string().max(1000).nullable().optional() }).nullable().default(null),
        mentionAll: z.boolean().default(false),
        /** manda a imagem da notícia como foto, com a mensagem de legenda */
        withImage: z.boolean().default(false),
      })
      .parse(req.body);
    if (new Set(b.options.map((o) => o.toLowerCase())).size !== b.options.length) throw new HttpError(400, 'Tem opção repetida na enquete.');
    const league = await leagueOf(id);
    const isTribunal = b.category === 'tribunal';
    const photo = b.withImage && b.source?.image && safeImageUrl(b.source.image) ? b.source.image : null;
    if (b.withImage && b.source?.image && !photo) throw new HttpError(400, 'A imagem da notícia não tem um endereço https válido. Desmarque "enviar a imagem" e tente de novo.');
    const body = isTribunal ? `⚖️ *TRIBUNAL DA BOLA*\n\n${b.message}` : b.message;
    const saved = await saveContent(ctx, league, {
      program: isTribunal ? 'tribunal' : 'central_enquete',
      scope: {},
      tone: 'provocativo',
      title: b.title,
      body: b.source?.url ? `${body}\n\n📰 ${b.source.name}: ${b.source.url}` : body,
      data: {
        plain: true,
        mentionAll: b.mentionAll,
        poll: { question: b.question, options: b.options, meta: { kind: 'central', category: b.category } },
        central: { key: b.key, category: b.category, source: b.source },
        ...(photo ? { image: { url: photo, from: 'source' } } : {}),
        topic: { key: b.players[0] ? `jogador:${b.players[0].toLowerCase()}` : `central:${b.key}`, title: b.players[0] ?? b.title, kind: b.category, coachIds: b.coachIds, players: b.players, line: b.question },
      },
      missing: [],
      actorId: u.id,
    });
    return { id: saved.id };
  });

  app.post('/leagues/:id/central/dismiss', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ key: z.string().min(1).max(200) }).parse(req.body);
    await ctx.db.from('central_dismissed').upsert({ league_id: id, suggestion_key: b.key }, { onConflict: 'league_id,suggestion_key' });
    return { ok: true };
  });
}

export type { Match };
