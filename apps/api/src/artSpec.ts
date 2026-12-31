import { fetchRemoteImage } from './remoteImage.js';
import sharp from 'sharp';
import { cupStage } from './cups.js';
import {
  bestRated,
  biggestUpset,
  findDivision,
  formPoints,
  generate,
  goalDiff,
  lastPlayedRound,
  nextRound,
  pct,
  positionDelta,
  powerRankingWithDelta,
  roundMatches,
  rowOf,
  topScorers,
  type DivisionView,
  type GenScope,
  type LeagueView,
  type Match, type FormResult, money, premium } from '@sm/core';
import { capaMood, crestColors, crestDataUri, kitHex, type ArtSpec, type CapaScene, type ClubRef, type ScoreGame } from './art.js';
import type { Bolao } from './leagueView.js';

export interface ContentForArt {
  title: string;
  body: string;
  scope: GenScope;
  programKey: string;
  programName: string;
  data: Record<string, unknown>;
}

/** "Harry KANE" → "Kane" */
const shortName = (n: string) => {
  const last = n.trim().split(/\s+/).at(-1) ?? n;
  return last.charAt(0) + last.slice(1).toLocaleLowerCase('pt-BR');
};

/** Tira marcação do WhatsApp e emojis (a fonte da arte não tem emoji). */
const clean = (t: string) => t.replace(/\*/g, '').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').replace(/^\s*[•—-]\s*/, '').trim();
/** Seções do jornal no texto: "TÍTULO" em linha própria seguido das linhas. */
const sections = (body: string) => {
  const out: Record<string, string[]> = {};
  let cur = '_';
  for (const raw of body.split('\n')) {
    const l = clean(raw);
    if (!l) continue;
    if (/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ ]{6,}$/.test(l)) {
      cur = l;
      out[cur] = [];
    } else (out[cur] ??= []).push(l);
  }
  return out;
};

const weekday = (d: string | null) => {
  if (!d) return null;
  const dt = new Date(`${d}T12:00:00Z`);
  return dt.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).replace('.', '');
};

/** Monta a especificação da arte a partir do conteúdo e dos dados sincronizados. Nada é inventado. */
export async function buildArtSpec(view: LeagueView, c: ContentForArt, leagueName: string, season: number, opts: { photo?: (path: string) => Promise<string | null> } = {}): Promise<ArtSpec> {
  const ref = async (name: string, smId: string): Promise<ClubRef> => ({ name, smId, crest: await crestDataUri(smId) });
  const nameToId = new Map(view.divisions.flatMap((d) => d.standings.map((r) => [r.name, r.smClubId] as const)));
  const refByName = (name: string) => ref(name, nameToId.get(name) ?? '');

  const d0 = view.divisions[0];
  const lr = d0 ? lastPlayedRound(d0) : null;
  const baseFooter = `Temporada ${season}${lr ? ` · Rodada ${lr}` : ''}`;
  const div: DivisionView | undefined = c.scope.division && c.scope.division !== '*' ? findDivision(view, c.scope.division) : undefined;
  const footer = div ? `${div.name} · ${baseFooter}` : baseFooter;
  const coach = (smId: string) => view.coaches.find((x) => x.smClubId === smId)?.name ?? null;
  void leagueName;

  const findMatch = (id?: string): { d: DivisionView; m: Match } | null => {
    if (!id) return null;
    for (const d of view.divisions) {
      const m = d.matches.find((x) => x.smId === id);
      if (m) return { d, m };
    }
    return null;
  };

  /** Frase de apoio: primeira linha de texto corrido do conteúdo (sem perguntas, links e cabeçalhos). */
  const subOf = (skip: string[]) =>
    c.body
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l.length > 40 && !/^[❓⚔🎙📰🔗⚽💬🌍_•]/u.test(l) && !l.startsWith('*') && !skip.some((k) => l.includes(k)))
      ?.replace(/[*_]/g, '')
      .trim();
  const sideOf = async (m: Match, d: DivisionView, home: boolean) => {
    const id = home ? m.homeId : m.awayId;
    const r = rowOf(d, id);
    return { ...(await ref(home ? m.home : m.away, id)), pos: r?.position, points: r?.points, form: r?.form };
  };

  async function capaSpec(): Promise<ArtSpec | null> {
    const gptHead = typeof c.data.headline === 'string' ? c.data.headline : null;
    if (c.programKey === 'cara_a_cara' || c.programKey === 'pos_jogo' || c.programKey === 'arte_jogo') {
      const f = findMatch(typeof c.data.match === 'string' ? c.data.match : c.scope.matchId);
      if (!f) return null;
      const { d, m } = f;
      const mode = c.programKey === 'pos_jogo' ? 'pos' : ((c.data.mode as string) ?? c.scope.mode ?? (m.played ? 'pos' : 'pre'));
      if (mode === 'resposta') return null;
      const played = m.played && m.homeGoals !== null && m.awayGoals !== null;
      if (c.programKey === 'arte_jogo' && c.data.style === 'partida') {
        const pd = (c.data.partida ?? {}) as { venue?: string | null; crowd?: string | null; poss?: [number, number] | null; homePic?: string | null; awayPic?: string | null };
        const scorers = (clubId: string) => {
          const by = new Map<string, number[]>();
          for (const g of m.goals.filter((x) => x.smClubId === clubId)) {
            const caps = g.player.split(/\s+/).filter((w) => w.length > 1 && w === w.toLocaleUpperCase('pt-BR'));
            const nm = (caps.length ? caps.join(' ') : g.player.split(/\s+/).at(-1) ?? g.player).toLocaleUpperCase('pt-BR');
            by.set(nm, [...(by.get(nm) ?? []), ...(g.minute !== null ? [g.minute] : [])]);
          }
          return [...by].sort((a, b) => (a[1][0] ?? 99) - (b[1][0] ?? 99)).map(([n, mins]) => `${n}${mins.length ? ` ${mins.sort((a, b) => a - b).map((x) => `${x}'`).join(', ')}` : ''}`);
        };
        const side = async (home: boolean) => {
          const id = home ? m.homeId : m.awayId;
          const r = rowOf(d, id);
          const pic = home ? pd.homePic : pd.awayPic;
          return { name: home ? m.home : m.away, crest: (await ref(home ? m.home : m.away, id)).crest ?? null, coach: coach(id), photo: pic ? await coachPhoto(pic) : null, pos: r?.position ?? null, points: r?.points ?? null, form: (r?.form ?? []) as FormResult[], goals: played ? scorers(id) : [] };
        };
        return {
          kind: 'partida', mode: played ? 'pos' : 'pre', round: m.round, division: d.name, season,
          venue: pd.venue ?? null, crowd: pd.crowd ?? null, poss: played ? (pd.poss ?? null) : null, date: m.date,
          headline: gptHead ?? (played ? `${m.home} ${m.homeGoals}×${m.awayGoals} ${m.away}` : `${m.home} × ${m.away}`),
          score: played ? [m.homeGoals!, m.awayGoals!] : null,
          home: await side(true), away: await side(false),
        } as ArtSpec;
      }
      const hw = played && m.homeGoals! > m.awayGoals!;
      const aw = played && m.awayGoals! > m.homeGoals!;
      const hc = await crestColors(m.homeId);
      const ac = await crestColors(m.awayId);
      const winC = aw ? ac : hc;
      const loseC = aw ? hc : ac;
      const scorer = (() => {
        const winnerId = hw ? m.homeId : aw ? m.awayId : null;
        const g = m.goals.filter((x) => x.smClubId === winnerId);
        const top = [...new Set(g.map((x) => x.player))].map((p) => ({ p, n: g.filter((x) => x.player === p).length })).sort((a, b) => b.n - a.n)[0];
        return top ? shortName(top.p) : null;
      })();
      const rh = rowOf(d, m.homeId);
      const ra = rowOf(d, m.awayId);
      const fallback = played
        ? hw || aw
          ? `${hw ? m.home : m.away} ${Math.max(m.homeGoals!, m.awayGoals!) - Math.min(m.homeGoals!, m.awayGoals!) >= 3 ? 'atropela' : 'vence'} ${hw ? m.away : m.home}${scorer ? ` com ${scorer} decisivo` : ''}`
          : `${m.home} e ${m.away} ficam no ${m.homeGoals}×${m.awayGoals}`
        : `${rh?.position ?? '?'}º contra ${ra?.position ?? '?'}º: ${m.home} × ${m.away}`;
      const scene: CapaScene = played ? (hw || aw ? 'win' : 'draw') : 'pre';
      return {
        kind: 'capa',
        kicker: `${played ? 'Pós-jogo' : 'Pré-jogo'} · Rodada ${m.round}`,
        headline: gptHead ?? fallback,
        sub: typeof c.data.sub === 'string' ? c.data.sub : c.programKey === 'arte_jogo' ? undefined : subOf(played ? [`${m.home} ${m.homeGoals}×`, 'Responde aqui'] : ['Responde aqui']),
        footer: `${d.name} · Temporada ${season}`,
        home: await sideOf(m, d, true),
        away: await sideOf(m, d, false),
        score: played ? `${m.homeGoals}×${m.awayGoals}` : null,
        colors: scene === 'win' ? [winC[0] ?? '', loseC[0] ?? ''] : [hc[0] ?? '', ac[0] ?? ''],
        scene,
        sceneColors: scene === 'win' ? [winC, loseC] : [hc, ac],
        preUni: played ? undefined : { date: m.date ?? null, round: m.round, division: d.name, uel: view.divisions.indexOf(d) === 1 },
      } as ArtSpec;
    }
    if ((c.programKey === 'copa_final' || c.programKey === 'copa_entrevista') && c.data.copa) {
      const k = c.data.copa as { comp: string; round: string | null; date: string | null; home: { id: string; name: string }; away: { id: string; name: string }; played?: boolean; score?: string | null; pens?: string | null; winner?: 'home' | 'away' | null; interview?: boolean };
      const side = async (x: { id: string; name: string }) => {
        const dv = view.divisions.find((d) => d.standings.some((r) => r.smClubId === x.id));
        const r = dv ? rowOf(dv, x.id) : undefined;
        return { ...(await ref(x.name, x.id)), pos: r?.position, points: r?.points, form: r?.form, coach: coach(x.id) };
      };
      const hc = await crestColors(k.home.id);
      const ac = await crestColors(k.away.id);
      const isFinal = /final/i.test(k.round ?? '') && !/semi|quart|oitav/i.test(k.round ?? '');
      const stage = cupStage(k.round);
      if (k.played) {
        const win = k.winner ?? null;
        const winC = win === 'away' ? ac : hc, loseC = win === 'away' ? hc : ac;
        return {
          kind: 'capa',
          kicker: `Pós-jogo · ${stage} · ${k.comp}`,
          headline: gptHead ?? `${k.home.name} ${k.score} ${k.away.name}`,
          sub: k.pens ? `Decidido nos pênaltis: ${k.pens}` : typeof c.data.sub === 'string' ? c.data.sub : undefined,
          footer: `${k.comp} · Temporada ${season}`,
          home: await side(k.home),
          away: await side(k.away),
          score: k.score ?? null,
          colors: win ? [winC[0] ?? '', loseC[0] ?? ''] : [hc[0] ?? '', ac[0] ?? ''],
          scene: win ? 'win' : 'draw',
          sceneColors: win ? [winC, loseC] : [hc, ac],
          sticker: isFinal && win ? ['🏆', 'CAMPEÃO', '#FFD23F'] : ['🎙️', 'ENTREVISTA', '#FFD23F'],
        } as ArtSpec;
      }
      return {
        kind: 'capa',
        kicker: `${k.interview ? 'Pré-jogo · ' : ''}${isFinal ? 'Final' : stage} · ${k.comp}`,
        headline: gptHead ?? `${k.home.name} × ${k.away.name}: quem levanta a taça?`,
        sub: typeof c.data.sub === 'string' ? c.data.sub : (isFinal ? 'Quem levanta a taça? Vota na enquete do grupo' : 'Quem passa? Vota na enquete do grupo'),
        footer: `${k.comp} · Temporada ${season}`,
        home: await side(k.home),
        away: await side(k.away),
        score: null,
        colors: [hc[0] ?? '', ac[0] ?? ''],
        scene: 'pre',
        sceneColors: [hc, ac],
        sticker: isFinal ? ['🏆', 'VALE TAÇA', '#FFD23F'] : k.interview ? ['🎙️', 'ENTREVISTA', '#FFD23F'] : ['⚔️', 'MATA-MATA', '#FFD23F'],
      } as ArtSpec;
    }
    if (c.programKey === 'mercado_do_dia') {
      const md = (c.data.marketDay ?? {}) as { day?: string; messages?: number; people?: number; clubs?: string[] };
      const id = md.clubs?.[0];
      const name = id ? view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === id)?.name : undefined;
      const cc = id ? await crestColors(id) : [];
      const [, mo, dd] = (md.day ?? '').split('-');
      const n = md.messages ?? 0;
      const p = md.people ?? 0;
      return {
        kind: 'capa',
        kicker: `Mercado do Dia${dd ? ` · ${dd}/${mo}` : ''}`,
        headline: gptHead ?? `${p} técnico${p === 1 ? '' : 's'} movimenta${p === 1 ? '' : 'm'} o mercado no grupo`,
        sub: `${n} anúncio${n === 1 ? '' : 's'} de ${p} técnico${p === 1 ? '' : 's'} · nada fechado até sair no jogo`,
        footer: baseFooter,
        club: id && name ? await ref(name, id) : undefined,
        market: await Promise.all(
          (md.clubs ?? []).slice(0, 10).map(async (cid) => ref(view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === cid)?.name ?? '', cid)),
        ).then((l) => l.filter((x) => x.name)),
        marketLabel: 'Movimentando o mercado',
        // liga com divisões Champions/Europa: capa dividida (azul × preto e laranja) no lugar do escudo
        split: view.divisions.length >= 2 && /champions/i.test(leagueName),
        mood: 'mercado',
        colors: [cc[0] ?? '#2FD07F', cc[1] ?? cc[0] ?? '#0B3D2E'],
        scene: 'news',
        sceneColors: [cc, []],
      } as ArtSpec;
    }
    if (c.programKey === 'giro_europeu') {
      const clubs = Array.isArray(c.data.clubs) ? (c.data.clubs as string[]) : typeof c.data.club === 'string' ? [c.data.club] : [];
      const id = clubs[0];
      const name = id ? view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === id)?.name : undefined;
      const cc = id ? await crestColors(id) : [];
      return {
        kind: 'capa',
        kicker: c.data.digest ? 'Futebol real · Semana' : 'Futebol real × Liga',
        headline: gptHead ?? c.title.replace(/^Futebol real( da semana)?:\s*/i, ''),
        sub: subOf([]),
        footer: baseFooter,
        club: id && name ? await ref(name, id) : undefined,
        liga: id ? (() => { const d = view.divisions.find((x) => x.standings.some((r) => r.smClubId === id)); return { coach: null, pos: d?.standings.find((r) => r.smClubId === id)?.position ?? null, division: d?.name ?? null }; })() : undefined,
        mood: capaMood(`${c.title} ${typeof c.data.headline === 'string' ? c.data.headline : ''}`),
        colors: [cc[0] ?? '', cc[1] ?? cc[0] ?? ''],
        scene: 'news',
        sceneColors: [cc, []],
      } as ArtSpec;
    }
    return null;
  }

  const bolao: Bolao = (view as LeagueView & { bolao?: Bolao }).bolao ?? {};
  const scorers = (m: Match, id: string) => m.goals.filter((g) => g.smClubId === id && g.player).map((g) => `${shortName(g.player)}${g.minute !== null ? ` ${g.minute}'` : ''}`);
  const game = async (m: Match, status: string, pills: boolean): Promise<ScoreGame> => ({
    home: await ref(m.home, m.homeId),
    away: await ref(m.away, m.awayId),
    hg: m.played ? m.homeGoals : null,
    ag: m.played ? m.awayGoals : null,
    status,
    bolao: pills ? (bolao[m.smId] ?? null) : undefined,
    homeGoals: m.played ? scorers(m, m.homeId) : [],
    awayGoals: m.played ? scorers(m, m.awayId) : [],
  });

  // Capa (foto ou cores dos clubes + manchete com o fato): entrevistas, pós-jogo e futebol real
  const capa = await capaSpec();
  if (capa) return capa;

  // Post de estatística (card branco estilo página de futebol, texto com emoji + escudos)
  if (c.data.genioUnlock) {
    const gu = c.data.genioUnlock as { style: 'ucl' | 'uel'; tier: number; tierName: string; rarity: string; holders: number; club: string; clubName: string; coach: string | null; pts: number; record: string; others: string[] };
    return { kind: 'genio_unlock', ...gu, club: await ref(gu.clubName, gu.club), footer: `Pré-temporada · Temporada ${season}` } as ArtSpec;
  }
  if (c.data.genioMural) {
    const gm = c.data.genioMural as { style: 'ucl' | 'uel'; comp: string; date: string; rows: Array<{ club: string; name: string; coach: string | null; pts: number; tier: number; tierShort: string | null; rarity: string | null; next: string | null }> };
    return { kind: 'genio_mural', style: gm.style, comp: gm.comp, date: gm.date, rows: await Promise.all(gm.rows.map(async (r) => ({ ...r, club: await ref(r.name, r.club) }))), footer: `Pré-temporada · Temporada ${season}` } as ArtSpec;
  }
  if (c.data.brilhar) {
    const bz = c.data.brilhar as { style: 'ucl' | 'uel'; comp: string; picks: Array<{ club: string; clubName: string; coach: string | null; player: string; pos: string; rating: number; isNew: boolean }> };
    return { kind: 'brilhar', style: bz.style, comp: bz.comp, picks: await Promise.all(bz.picks.map(async (p) => ({ club: await ref(p.clubName, p.club), coach: p.coach, player: p.player, pos: p.pos, rating: p.rating, isNew: p.isNew }))), footer: `Pré-temporada · Temporada ${season}` } as ArtSpec;
  }
  if (c.programKey === 'post_stat' && c.data.stat) {
    const st = c.data.stat as { text: string; clubs: string[]; photos?: string[] };
    const names = new Map(view.divisions.flatMap((d) => d.standings.map((r) => [r.smClubId, r.name] as const)));
    const tiles = await Promise.all(st.clubs.slice(0, 5).map(async (id) => ({ name: names.get(id) ?? '', crest: await crestDataUri(id), colors: await crestColors(id) })));
    const photos = opts.photo ? (await Promise.all((st.photos ?? []).slice(0, 2).map((p) => opts.photo!(p)))).filter((x): x is string => !!x) : [];
    return { kind: 'stat', text: st.text, tiles, photos };
  }

  // Craque da Rodada (votação ou vencedor)
  if ((c.programKey === 'craque_rodada' || c.programKey === 'craque_resultado') && c.data.craque) {
    const k = c.data.craque as { round: number; items: Array<{ player: string; smClubId: string; club: string; reason: string; goals: number }>; winner?: { player: string; votes: number; total: number } };
    const items = await Promise.all(k.items.map(async (it) => ({ player: it.player, club: it.club, crest: await crestDataUri(it.smClubId), reason: it.reason, goals: it.goals })));
    const w = k.winner ? items.find((x) => x.player === k.winner!.player) : undefined;
    const wc = k.winner ? k.items.find((x) => x.player === k.winner!.player)?.smClubId : undefined;
    return { kind: 'craque', round: k.round, items, winner: w ? { item: w, votes: k.winner!.votes, total: k.winner!.total } : undefined, footer: `Temporada ${season}`, colors: wc ? await crestColors(wc) : [] };
  }

  // Mercado da Bola: vai e vem do futebol mundial, com escudo real quando houver
  if (c.programKey === 'mercado_bola' && c.data.mercadoBola) {
    const mb = c.data.mercadoBola as { date: string; source: string; rows: Array<{ player: string; from: string | null; to: string | null; status: string; league: string | null }> };
    // escudos reais entram em content.ts (hiResCrest precisa do contexto)
    return { kind: 'mercadoBola', date: mb.date, source: mb.source, rows: mb.rows.map((r) => ({ ...r, fromCrest: null, toCrest: null })) } as ArtSpec;
  }

  // Destaque da partida: carta grande do jogador
  if ((c.programKey === 'destaque_partida' || c.programKey === 'craque_rodada_card') && c.data.destaque) {
    const d = c.data.destaque as { kicker: string; footer: string; line: string | null; gold?: boolean; player: { name: string; pos: string; rating: number; goals: number; assists: number; minutes: number; mom: boolean; club: string; clubId: string; coach: string | null; donos?: number }; match: { home: string; away: string; homeId: string; awayId: string; score: string; pens: string | null } };
    const cc = await crestColors(d.player.clubId);
    return {
      kind: 'destaque', kicker: d.kicker, footer: d.footer, line: d.line, gold: !!d.gold,
      player: { ...d.player, crest: (await ref(d.player.club, d.player.clubId)).crest ?? null },
      match: { home: d.match.home, away: d.match.away, homeCrest: (await ref(d.match.home, d.match.homeId)).crest ?? null, awayCrest: (await ref(d.match.away, d.match.awayId)).crest ?? null, score: d.match.score, pens: d.match.pens },
      colors: [kitHex(cc[0] ?? ''), kitHex(cc[1] ?? cc[0] ?? '')],
      division: (c.data.division as string | undefined) ?? null,
    } as ArtSpec;
  }

  // Scout da partida: placar, números do relatório do SM, destaques e tática
  if (c.programKey === 'scout_partida' && c.data.scout) {
    const sc = c.data.scout as { kicker: string; footer: string; venue: string | null; verdict: string | null; home: { id: string; name: string; coach: string | null; score: number; pen: number | null; goals: Array<{ name: string; mins: string }>; tactic: string | null }; away: { id: string; name: string; coach: string | null; score: number; pen: number | null; goals: Array<{ name: string; mins: string }>; tactic: string | null }; stats: Array<{ label: string; h: number; a: number; unit?: string }>; highlights: Array<{ tag: string; name: string; club: string; clubId: string; nota: number | null; line: string; tone: 'gold' | 'green' | 'red' }> };
    const hc = kitHex((await crestColors(sc.home.id))[0] ?? '');
    let ac = kitHex((await crestColors(sc.away.id))[0] ?? '');
    if (ac.toLowerCase() === hc.toLowerCase()) ac = '#FFD23F';
    const dress = async (x: typeof sc.home, color: string) => ({ name: x.name, crest: (await ref(x.name, x.id)).crest ?? null, color, coach: x.coach, score: x.score, pen: x.pen, goals: x.goals, tactic: x.tactic });
    return {
      kind: 'scout', kicker: sc.kicker, footer: sc.footer, venue: sc.venue, verdict: sc.verdict, stats: sc.stats,
      home: await dress(sc.home, hc), away: await dress(sc.away, ac),
      highlights: await Promise.all(sc.highlights.map(async (h) => ({ tag: h.tag, name: h.name, club: h.club, crest: (await ref(h.club, h.clubId)).crest ?? null, nota: h.nota, line: h.line, tone: h.tone }))),
    } as ArtSpec;
  }

  const ch = c.data.chave as { style: 'ucl' | 'uel'; comp: string; phases: Array<{ label: string; kind: string; date: string | null; ties: Array<{ home: { id: string; name: string; coach: string | null }; away: { id: string; name: string; coach: string | null }; hs: number | null; as: number | null; hp: number | null; ap: number | null; played: boolean; winner: 'home' | 'away' | null }> }>; byes: Array<{ id: string; name: string; coach: string | null }> } | undefined;
  if (ch) {
    const sd = async (x: { id: string; name: string; coach: string | null }) => ({ ...x, crest: await crestDataUri(x.id) });
    return {
      kind: 'chaveamento', style: ch.style, comp: ch.comp, footer: `${leagueName} · Temporada ${season}`,
      phases: await Promise.all(ch.phases.map(async (p) => ({ ...p, ties: await Promise.all(p.ties.map(async (t) => ({ ...t, home: await sd(t.home), away: await sd(t.away) }))) }))),
      byes: await Promise.all(ch.byes.map(sd)),
    } as ArtSpec;
  }
  switch (c.programKey) {
    case 'atualizacoes': {
      const a = c.data.atualizacoes as { mode?: 'nota' | 'valor'; up: Array<{ name: string; club: string; smClubId: string | null; coach: string | null; old: number | null; new: number | null }>; down: Array<{ name: string; club: string; smClubId: string | null; coach: string | null; old: number | null; new: number | null }> } | undefined;
      if (!a) break;
      const dress = async (x: (typeof a.up)[number]) => ({ name: x.name, club: x.club, coach: x.coach, old: Number(x.old), new: Number(x.new), crest: x.smClubId ? (await ref(x.club, x.smClubId)).crest ?? null : null });
      return { kind: 'atualizacoes', mode: a.mode ?? 'nota', date: new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }), up: await Promise.all(a.up.map(dress)), down: await Promise.all(a.down.map(dress)) };
    }
    case 'enquete_trechos': {
      const e = c.data.enquete as { round: number; division: string; items: Array<{ home: string; away: string; homeId: string; awayId: string; score: string; context: string; question: string }> } | undefined;
      if (!e?.items?.length) break;
      const items = await Promise.all(e.items.map(async (it) => ({ ...it, homeCrest: (await ref(it.home, it.homeId)).crest ?? null, awayCrest: (await ref(it.away, it.awayId)).crest ?? null })));
      return { kind: 'enquete', round: e.round, division: e.division, items } as ArtSpec;
    }
    case 'sorteio': {
      const cta = c.data.sorteioCta as { title: string; total: number; when: string | null; test: boolean } | undefined;
      if (cta) return { kind: 'sorteio_cta', ...cta } as ArtSpec;
      const t = c.data.sorteio as { title: string; picks: Array<{ pot: number; club: string; smClubId: string; coach: string; division: 1 | 2 }> } | undefined;
      if (!t) break;
      const rows = await Promise.all([...t.picks].sort((a, b) => a.pot - b.pot).map(async (p) => ({ ...p, crest: (await ref(p.club, p.smClubId)).crest ?? null })));
      return { kind: 'sorteio', title: t.title, d1: rows.filter((r) => r.division === 1), d2: rows.filter((r) => r.division === 2) } as ArtSpec;
    }
    case 'amistosos': {
      const cf = c.data.confronto as { style: 'ucl' | 'uel'; top: string; venue: string | null; home: { name: string; id: string; goals: string[]; coach: string | null }; away: { name: string; id: string; goals: string[]; coach: string | null }; hs: number | null; as: number | null; mom: string | null; footer: string; poss?: [number, number] | null; crowd?: string | null } | undefined;
      if (cf) {
        const side = async (x: typeof cf.home) => ({ ...(await ref(x.name, x.id)), goals: x.goals, coach: x.coach });
        return { kind: 'confronto', style: cf.style, top: cf.top, venue: cf.venue, home: await side(cf.home), away: await side(cf.away), hs: cf.hs, as: cf.as, mom: cf.mom, footer: cf.footer, poss: cf.poss ?? null, crowd: cf.crowd ?? null } as ArtSpec;
      }
      const a = c.data.amistosos as { mode: 'agenda' | 'resultados'; date: string; style?: 'ucl' | 'uel'; comp?: string; games: Array<{ home: string; homeId: string; away: string; awayId: string; hs: number | null; as: number | null; played: boolean }> } | undefined;
      if (!a?.games?.length) break;
      const dm = `${a.date.slice(8, 10)}/${a.date.slice(5, 7)}`;
      const wd = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'][new Date(`${a.date}T12:00:00Z`).getUTCDay()] ?? '';
      const res = a.mode === 'resultados';
      const gols = a.games.reduce((t, g) => t + (g.hs ?? 0) + (g.as ?? 0), 0);
      return {
        kind: 'painel',
        style: a.style ?? 'ucl',
        kicker: 'Pré-temporada',
        title: a.comp ?? leagueName,
        subtitle: res ? `Resultados dos amistosos · ${wd} ${dm} · ${gols} gols` : `Amistosos do dia · ${wd} ${dm} · os times ainda se ajustando`,
        footer: `Amistosos · Temporada ${season}`,
        heading: 'Amistosos da pré-temporada',
        label: res ? 'Resultados finais' : 'Jogos do dia',
        banner: res ? 'Resultados dos amistosos' : 'Amistosos do dia',
        band: `${['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'][new Date(`${a.date}T12:00:00Z`).getUTCDay()] ?? ''} ${Number(a.date.slice(8, 10))} de ${['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'][Number(a.date.slice(5, 7)) - 1]}${res ? ` · ${gols} gols` : ''}`,
        games: await Promise.all(
          a.games.map(async (g) => ({ home: await ref(g.home, g.homeId), away: await ref(g.away, g.awayId), hg: res && g.played ? g.hs : null, ag: res && g.played ? g.as : null, status: res ? 'Fim' : '' })),
        ),
      } as ArtSpec;
    }
    case 'enquete_clubes_parcial': {
      const conf = c.data.confirmados as Extract<ArtSpec, { kind: 'clubes_confirmados' }> | undefined;
      if (conf?.groups?.length) return { ...conf, kind: 'clubes_confirmados' } as ArtSpec;
      const e = c.data.parcial as Extract<ArtSpec, { kind: 'clubes_parcial' }> | undefined;
      if (!e?.results) break;
      return { ...e, kind: 'clubes_parcial' } as ArtSpec;
    }
    case 'enquete_clubes': {
      const e = c.data.clubes as { style?: 'banner' | 'lista'; title: string; pick: number; groups: Array<{ country: string; clubs: string[] }> } | undefined;
      if (!e?.groups?.length) break;
      const polls = Array.isArray(c.data.polls) ? (c.data.polls as unknown[]).length : 1;
      return { kind: 'clubes', style: e.style ?? 'lista', title: e.title, pick: e.pick, polls, groups: e.groups.map((g) => ({ country: g.country, clubs: g.clubs })) } as ArtSpec;
    }
    case 'tecnicos_ranking': {
      const t = c.data.tecnicos as { mode: 'ranking' | 'top' | 'bottom'; season: number; total: number; rows: Array<{ pic?: string | null; coach: string; club: string; clubId: string; points: number; avg: number; games: number; rank: number; titles: number; list: string }> } | undefined;
      if (!t) break;
      const rows = await Promise.all(t.rows.map(async (r) => ({ ...r, crest: (await ref(r.club, r.clubId)).crest ?? null, photo: r.pic ? await coachPhoto(r.pic) : null })));
      return { kind: 'tecnicos', mode: t.mode, season: t.season, total: t.total, rows } as ArtSpec;
    }
    case 'time_rodada': {
      const tr = c.data.timeRodada as { round: number; formation: string; craque: string; coachLine: string | null; division?: string | null; players: Array<{ name: string; smClubId: string; club: string; nota: number; rating: number; goals: number; assists: number; mom?: boolean; minutes?: number; pos?: string; group: 'GK' | 'DEF' | 'MID' | 'ATT'; craque: boolean }> } | undefined;
      if (!tr) break;
      const players = await Promise.all(tr.players.map(async (p) => {
        const cc = await crestColors(p.smClubId);
        const k1 = kitHex(cc[0] ?? ''), k2 = kitHex(cc[1] ?? (cc[0] === 'white' ? 'black' : 'white'));
        return { ...p, crest: (await ref(p.club, p.smClubId)).crest ?? null, colors: [k1, k2] as [string, string] };
      }));
      return { kind: 'timeRodada', round: tr.round, formation: tr.formation, footer: `GOL · AST · MIN da partida · estrela = craque do jogo`, players, craque: tr.craque, coachLine: tr.coachLine, division: tr.division ?? ((c.data.division as string | undefined) ?? null) };
    }
    case 'bolao_rodada': {
      const bl = c.data.bolao as { division: string; round: number; title: string; matchIds: string[] } | undefined;
      if (!bl) break;
      const games = (await Promise.all(bl.matchIds.map(async (id) => {
        const f = findMatch(id);
        if (!f) return null;
        const pos = (cid: string) => f.d.standings.find((r) => r.smClubId === cid)?.position ?? null;
        return {
          home: { ...(await ref(f.m.home, f.m.homeId)), pos: pos(f.m.homeId), coach: coach(f.m.homeId) },
          away: { ...(await ref(f.m.away, f.m.awayId)), pos: pos(f.m.awayId), coach: coach(f.m.awayId) },
          when: f.m.date,
        };
      }))).filter((g): g is NonNullable<typeof g> => !!g);
      if (!games.length) break;
      return { kind: 'bolao', kicker: `Bolão · Rodada ${bl.round} · ${bl.division}`, title: bl.title, footer: `${bl.division} · Temporada ${season}`, games, cta: 'Placar exato 3 pts · resultado 1 pt' };
    }
    case 'power_ranking': {
      const pp = c.data.powerPre as { style: 'ucl' | 'uel'; comp: string; date: string; rows: Array<{ rank: number; club: string; name: string; coach: string | null; score: number; star: { name: string; rating: number } | null; arrivals: number; spent: string }> } | undefined;
      if (pp) return { kind: 'power_pre', style: pp.style, comp: pp.comp, date: pp.date, rows: await Promise.all(pp.rows.map(async (r) => ({ ...r, club: await ref(r.name, r.club) }))), footer: `Pré-temporada · Temporada ${season}` } as ArtSpec;
      if (!div) break;
      const pr = powerRankingWithDelta(div);
      return {
        kind: 'ranking',
        kicker: 'Power Ranking',
        title: div.name,
        subtitle: 'Forma, aproveitamento e saldo — não só a tabela',
        footer,
        rows: await Promise.all(pr.map(async (e) => ({ ...(await ref(e.row.name, e.row.smClubId)), rank: e.rank, points: e.row.points, form: e.row.form, delta: e.delta }))),
      };
    }

    case 'cara_a_cara': {
      const f = findMatch(c.scope.matchId);
      if (!f) break;
      const { d, m } = f;
      const h = rowOf(d, m.homeId);
      const a = rowOf(d, m.awayId);
      // as mesmas perguntas do texto aprovado (linhas "❓ @Técnico, pergunta"); sem texto, gera na hora
      const fromBody = (c.body ?? '')
        .split('\n')
        .filter((l) => l.startsWith('❓ '))
        .map((l) => l.slice(2).trim())
        .map((l) => {
          const i = l.indexOf(', ');
          return i > 0 ? { to: l.slice(0, i), text: l.slice(i + 2) } : { to: '', text: l };
        });
      const gen = fromBody.length >= 2 ? null : generate(view, 'cara_a_cara', { matchId: m.smId, mode: (c.data?.mode as 'pre' | 'pos' | 'resposta' | undefined) ?? c.scope.mode });
      const qs = fromBody.length >= 2 ? fromBody : gen?.ok ? Object.entries(gen.questions ?? {}).map(([to, list]) => {
        const t = list[0] ?? '';
        return { to, text: t.toLocaleLowerCase('pt-BR').startsWith(`${to.toLocaleLowerCase('pt-BR')}, `) ? t.slice(to.length + 2) : t };
      }) : [];
      const quotes = qs.slice(0, 2).map((x) => ({ to: x.to.replace(/^técnico/, 'Técnico'), text: x.text.replace(/^./, (ch) => ch.toUpperCase()) }));
      return {
        kind: 'match',
        kicker: `Cara a Cara${{ pre: ' pré-jogo', pos: ' pós-jogo', resposta: ' · direito de resposta' }[((c.data?.mode as string) ?? c.scope.mode ?? (m.played ? 'pos' : 'pre')) as 'pre' | 'pos' | 'resposta'] ?? ''} · ${d.name}`,
        score: m.played ? `${m.homeGoals}×${m.awayGoals}` : null,
        footer: `${d.name} · Temporada ${season}`,
        when: [weekday(m.date), `Rodada ${m.round}`].filter(Boolean).join(' · '),
        home: { ...(await ref(m.home, m.homeId)), pos: h?.position, points: h?.points, form: h?.form, coach: coach(m.homeId) },
        away: { ...(await ref(m.away, m.awayId)), pos: a?.position, points: a?.points, form: a?.form, coach: coach(m.awayId) },
        quotes,
      };
    }

    case 'deu_zebra':
    case 'virou_passeio': {
      const ids = Array.isArray(c.data.matches) ? (c.data.matches as string[]) : [];
      const f = ids.length ? findMatch(ids[0]) : null;
      if (!f) break;
      const { d, m } = f;
      const h = rowOf(d, m.homeId);
      const a = rowOf(d, m.awayId);
      return {
        kind: 'match',
        kicker: `${c.programKey === 'deu_zebra' ? 'Deu Zebra' : 'Virou Passeio'} · ${d.name}`,
        footer,
        when: `Rodada ${m.round}${ids.length > 1 ? ` · +${ids.length - 1} ${ids.length - 1 === 1 ? 'jogo' : 'jogos'}` : ''}`,
        score: `${m.homeGoals}–${m.awayGoals}`,
        home: { ...(await ref(m.home, m.homeId)), pos: h?.position, points: h?.points, form: h?.form },
        away: { ...(await ref(m.away, m.awayId)), pos: a?.position, points: a?.points, form: a?.form },
        headline: c.programKey === 'deu_zebra' ? 'Favoritismo não entra em campo' : 'Virou passeio',
      };
    }

    case 'sem_filtro': {
      if (!div) break;
      const r = lastPlayedRound(div);
      const up = r !== null ? biggestUpset(div, r) : null;
      if (up) {
        const m = up.match;
        const h = rowOf(div, m.homeId);
        const a = rowOf(div, m.awayId);
        return {
          kind: 'match',
          kicker: `Sem Filtro · ${div.name}`,
          footer,
          when: `Rodada ${m.round}`,
          score: `${m.homeGoals}–${m.awayGoals}`,
          home: { ...(await ref(m.home, m.homeId)), pos: h?.position, points: h?.points, form: h?.form },
          away: { ...(await ref(m.away, m.awayId)), pos: a?.position, points: a?.points, form: a?.form },
          headline: c.title.replace(/^Sem Filtro:\s*/i, ''),
        };
      }
      break;
    }

    case 'previa':
    case 'bolao_insider': {
      if (!div) break;
      const nr = nextRound(div);
      if (nr === null) break;
      const games = roundMatches(div, nr);
      const when = weekday(games[0]?.date ?? null);
      return {
        kind: 'scoreboard',
        kicker: c.programKey === 'previa' ? 'Prévia da Rodada' : 'Bolão Insider',
        title: `Rodada ${nr}`,
        subtitle: `${games.length} jogos${when ? ` · ${when}` : ''}`,
        comp: div.name,
        compRight: when ?? undefined,
        footer,
        games: await Promise.all(games.map((m) => game(m, '', true))),
        cta: c.programKey === 'bolao_insider' ? 'Crave o placar no grupo' : undefined,
      };
    }

    case 'resultados': {
      if (!div) break;
      const r = lastPlayedRound(div);
      if (r === null) break;
      const games = roundMatches(div, r).filter((m) => m.played);
      const withPreds = games.some((m) => bolao[m.smId]?.n);
      return {
        kind: 'scoreboard',
        kicker: 'Resultados',
        title: `Rodada ${r}`,
        subtitle: `${games.reduce((t, m) => t + (m.homeGoals ?? 0) + (m.awayGoals ?? 0), 0)} gols em ${games.length} jogos`,
        comp: div.name,
        compRight: weekday(games[0]?.date ?? null) ?? undefined,
        footer,
        games: await Promise.all(games.map((m) => game(m, 'Fim', withPreds))),
      };
    }

    case 'setorista_fake': {
      type It = { club: string; tag: string; text: string; manchete: string; cred: number; homeId?: string; awayId?: string; home?: string; away?: string };
      const its = (Array.isArray(c.data.items) ? c.data.items : []) as It[];
      if (!its.length) break;
      // Plantão por confronto: capa de tabloide
      if (c.data.tabloid && its[0]!.homeId && its[0]!.awayId) {
        const L = its[0]!;
        const two = async (x: string | undefined) => { const k = x ? await crestColors(x) : []; return [k[0] ?? '', k[1] ?? k[0] ?? ''] as [string, string]; };
        return {
          kind: 'tabloid',
          division: typeof c.data.division === 'string' ? c.data.division : 'Liga',
          round: Number(c.data.round) || 0,
          lead: { home: L.home ?? '', away: L.away ?? '', homeCrest: await crestDataUri(L.homeId!), awayCrest: await crestDataUri(L.awayId!), homeColors: await two(L.homeId), awayColors: await two(L.awayId), manchete: L.manchete, boato: L.text, tag: L.tag, cred: L.cred },
          others: await Promise.all(its.slice(1, 5).map(async (o) => ({ home: o.home ?? '', away: o.away ?? '', homeCrest: o.homeId ? await crestDataUri(o.homeId) : null, awayCrest: o.awayId ? await crestDataUri(o.awayId) : null, manchete: o.manchete, tag: o.tag }))),
        } as ArtSpec;
      }
      const names = new Map(view.divisions.flatMap((d) => d.standings.map((r) => [r.smClubId, r.name] as const)));
      const title = typeof c.data.division === 'string' ? c.data.division : 'Liga';
      const m = its[0]!;
      return {
        kind: 'rumor',
        tier: Math.max(0, view.divisions.findIndex((d) => d.name === title)) === 1 ? 2 : 1,
        title,
        edition: `Rodada ${c.data.round ?? ''}`.trim(),
        footer: baseFooter,
        main: { tag: m.tag, manchete: m.manchete, text: m.text.replace(/@/g, ''), cred: m.cred, crest: await crestDataUri(m.club), name: names.get(m.club) ?? '', colors: await crestColors(m.club) },
        others: await Promise.all(its.slice(1, 4).map(async (o) => ({ tag: o.tag, manchete: o.manchete, crest: await crestDataUri(o.club), name: names.get(o.club) ?? '' }))),
      };
    }
    case 'classificados_da_bola': {
      type Ad = { tipo: string; club: string; produto?: string; detalhe?: string; preco?: string; aviso?: string; coach?: string | null; rating?: number };
      const adsData = (Array.isArray(c.data.ads) ? c.data.ads : []) as Ad[];
      const names = new Map(view.divisions.flatMap((d) => d.standings.map((r) => [r.smClubId, r.name] as const)));
      const title = typeof c.data.division === 'string' ? c.data.division : 'Liga';
      const edition = `Rodada ${c.data.round ?? ''}`.trim();
      // edição nova (com dados do "produto"): meme de marketplace
      if (adsData.length && adsData[0]!.produto) {
        const mi = Math.min(Number(c.data.main ?? 0) || 0, adsData.length - 1);
        const m = adsData[mi]!;
        const others = adsData.filter((_, i) => i !== mi).slice(0, 3);
        return {
          kind: 'classifiedMeme',
          tier: Math.max(0, view.divisions.findIndex((d) => d.name === title)) === 1 ? 2 : 1,
          title,
          edition,
          footer: baseFooter,
          main: { tipo: m.tipo, produto: m.produto!, detalhe: m.detalhe ?? '', preco: m.preco ?? '', aviso: m.aviso ?? '', coach: m.coach ?? null, rating: m.rating ?? 3, crest: await crestDataUri(m.club), name: names.get(m.club) ?? '', colors: await crestColors(m.club) },
          others: await Promise.all(others.map(async (o) => ({ tipo: o.tipo, produto: o.produto ?? '', crest: await crestDataUri(o.club), name: names.get(o.club) ?? '' }))),
        };
      }
      const texts = c.body.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('📌')).map((l) => clean(l).replace(/@/g, ''));
      const ads = await Promise.all(
        texts.map(async (t, i) => {
          const club = adsData[i]?.club;
          const mm = t.match(/^([A-ZÁÉÍÓÚÂÊÔÃÕÇ -]+?):\s*(.*)$/);
          return { tipo: mm ? mm[1]!.trim() : adsData[i]?.tipo ?? 'ANÚNCIO', text: (mm ? mm[2]! : t).replace(/^./, (x) => x.toLocaleUpperCase('pt-BR')), crest: club ? await crestDataUri(club) : null, name: club ? names.get(club) : undefined };
        }),
      );
      return { kind: 'classifieds', title, edition, ads, footer: baseFooter };
    }

    case 'jornal_da_rodada': {
      const sec = sections(c.body);
      const head = (sec['_'] ?? []).filter((l) => !/^(O INSIDER|A CORNETA|DIÁRIO DA BOLA)/i.test(l) && !/^_?O jornal/i.test(l));
      const tabloide = c.data.style === 'tabloide' || !!sec['CONFRONTO A CONFRONTO'];
      const editorial = !tabloide && (c.data.style === 'editorial' || !!sec['PLACAR DA RODADA']);
      const scoreLines = c.body.split('\n').map(clean).filter((l) => /^\S.* \d+×\d+ \S.*$/.test(l) && !l.includes('@'));
      const mainId = typeof c.data.main === 'string' ? c.data.main : undefined;
      const f = findMatch(mainId);
      const m = f?.m;
      const homeWon = m ? (m.homeGoals ?? 0) >= (m.awayGoals ?? 0) : true;
      const today = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
      return {
        kind: 'newspaper',
        edition: `Edição da rodada ${c.data.round ?? ''}`.trim(),
        date: today,
        headline: head[0] ?? c.title,
        sub: (head[1] ?? '').replace(/@/g, ''),
        win: m ? await ref(homeWon ? m.home : m.away, homeWon ? m.homeId : m.awayId) : undefined,
        lose: m ? await ref(homeWon ? m.away : m.home, homeWon ? m.awayId : m.homeId) : undefined,
        score: m && m.played ? `${Math.max(m.homeGoals ?? 0, m.awayGoals ?? 0)}×${Math.min(m.homeGoals ?? 0, m.awayGoals ?? 0)}` : undefined,
        notes: tabloide ? scoreLines : editorial ? [...(sec['PLACAR DA RODADA'] ?? []), ...(sec['NÚMEROS DA RODADA'] ?? []).slice(0, 2)] : (sec['GIRO DA RODADA'] ?? []),
        ads: sec['CLASSIFICADOS'] ?? [],
        question: tabloide ? (sec['PRÓXIMA RODADA'] ?? []).filter((l) => !l.includes('@')).slice(0, 3).join(' · ') || undefined : editorial ? (sec['AGENDA'] ?? []).slice(0, 3).join(' · ') || undefined : (sec['PERGUNTA DO DIA'] ?? [])[0],
        footer: baseFooter,
        ...(tabloide
          ? { masthead: 'DIÁRIO DA BOLA', tagline: 'O JORNAL QUE NINGUÉM QUER ESTAMPAR', notesTitle: 'CONFRONTO A CONFRONTO', questionTitle: 'PRÓXIMA RODADA' }
          : editorial
            ? { masthead: 'DIÁRIO DA BOLA', tagline: 'O JORNAL DA LIGA', notesTitle: 'PLACAR DA RODADA', questionTitle: 'PRÓXIMA RODADA' }
            : { masthead: 'A CORNETA', tagline: 'O JORNAL QUE O PERDEDOR NÃO QUER LER' }),
      };
    }

    case 'manchetes': {
      const blocks = c.body.split(/\n\s*\n/).map((b) => b.split('\n').map(clean).filter(Boolean)).filter((b) => b.length >= 1 && /^[A-ZÁÉÍÓÚÂÊÔÃÕÇ0-9 .,:×!?-]{8,}$/.test(b[0]!));
      const ids = Array.isArray(c.data.headlines) ? (c.data.headlines as string[]) : [];
      return {
        kind: 'headlines',
        kicker: 'Manchetes',
        title: `Rodada ${c.data.round ?? ''}`.trim(),
        footer: baseFooter,
        items: await Promise.all(
          blocks.map(async (b, i) => {
            const m = findMatch(ids[i])?.m;
            const w = m && ((m.homeGoals ?? 0) >= (m.awayGoals ?? 0) ? { n: m.home, id: m.homeId } : { n: m.away, id: m.awayId });
            return { text: b[0]!, sub: b.slice(1).join(' '), club: w ? await ref(w.n, w.id) : undefined };
          }),
        ),
      };
    }

    case 'memes': {
      const parts = c.body.split(/\n\s*— — —\s*\n/).map((t) => t.trim()).filter(Boolean);
      const list = Array.isArray(c.data.memes) ? (c.data.memes as Array<{ club?: string }>) : [];
      const first = parts[0] ?? c.body;
      const clubId = list[0]?.club;
      const clubName = clubId ? view.divisions.flatMap((d) => d.standings).find((r) => r.smClubId === clubId)?.name : undefined;
      return {
        kind: 'meme',
        kicker: 'Memes da Rodada',
        footer: baseFooter,
        text: first.split('\n').map((l) => l.replace(/\*/g, '').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').trim()).join('\n'),
        club: clubId && clubName ? await ref(clubName, clubId) : undefined,
        handle: clubId ? coach(clubId) ?? undefined : undefined,
        index: parts.length > 1 ? `1/${parts.length}` : undefined,
      };
    }

    case 'craques_bagres': {
      type P = { name: string; clubId: string; club: string; badge: string; line: string };
      const strip = (t: string) => t.replace(/\*/g, '').replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '').trim();
      const map = async (list: unknown) => Promise.all((Array.isArray(list) ? (list as P[]) : []).map(async (p) => ({ name: p.name, club: await ref(p.club, p.clubId), badge: p.badge, line: strip(p.line) })));
      return {
        kind: 'players',
        kicker: 'Craques e Bagres',
        title: `Rodada ${c.data.round ?? ''}`.trim(),
        footer: baseFooter,
        sections: [
          { label: 'Craques da rodada', tone: 'win', items: await map(c.data.craques) },
          { label: 'Bagres da rodada', tone: 'loss', items: await map(c.data.bagres) },
        ],
      };
    }

    case 'pos_jogo': {
      const f = findMatch(typeof c.data.match === 'string' ? c.data.match : c.scope.matchId);
      if (!f) break;
      const { d, m } = f;
      const h = rowOf(d, m.homeId);
      const a = rowOf(d, m.awayId);
      const lines = c.body.split('\n').map((l) => l.trim());
      const jab = lines.find((l) => l.startsWith('💬'))?.replace(/^💬\s*/, '');
      const quotes = lines
        .filter((l) => l.startsWith('❓'))
        .map((l) => l.replace(/^❓\s*/, ''))
        .map((l) => {
          const mm = l.match(/^@?(.+?), (.+)$/);
          return mm ? { to: mm[1]!, text: mm[2]!.replace(/^./, (ch) => ch.toUpperCase()) } : { to: 'Técnico', text: l };
        });
      return {
        kind: 'match',
        kicker: `Pós-jogo · ${d.name}`,
        footer: `${d.name} · Rodada ${m.round}`,
        when: `Rodada ${m.round} · Fim`,
        score: `${m.homeGoals}–${m.awayGoals}`,
        home: { ...(await ref(m.home, m.homeId)), pos: h?.position, points: h?.points, form: h?.form },
        away: { ...(await ref(m.away, m.awayId)), pos: a?.position, points: a?.points, form: a?.form },
        headline: jab && quotes.length < 2 ? jab : undefined,
        quotes,
      };
    }

    case 'reforcos': {
      const gr = c.data.gastosRank as { style: 'ucl' | 'uel'; comp: string; date: string; max: number; rows: Array<{ rank: number; club: string; name: string; coach: string | null; total: number; totalTxt: string; arrivals: number; top: string | null; pending: boolean }> } | undefined;
      if (gr) return { kind: 'gastos_rank', style: gr.style, comp: gr.comp, date: gr.date, max: gr.max, rows: await Promise.all(gr.rows.map(async (r) => ({ ...r, club: await ref(r.name, r.club) }))), footer: `Mercado · Temporada ${season}` } as ArtSpec;
      const rc = c.data.reforcoClube as { style: 'ucl' | 'uel'; club: string; name: string; coach: string | null; date: string; count: number; spent: string; departures: number; rows: Array<{ name: string; pos: string; rating: number | null; from: string; price: string; pending: boolean; announced?: boolean; star?: boolean }>; more: number; comp?: string } | undefined;
      if (!rc) break;
      return { kind: 'reforcos_clube', style: rc.style, club: await ref(rc.name, rc.club), coach: rc.coach, kicker: 'Reforços', date: rc.date, count: rc.count, spent: rc.spent, departures: rc.departures, rows: rc.rows, more: rc.more, footer: `${rc.comp ?? leagueName} · Temporada ${season}` } as ArtSpec;
    }
    case 'mercado_da_bola': {
      const ids = new Set(Array.isArray(c.data.transfers) ? (c.data.transfers as string[]) : []);
      const list = (view.transfers ?? []).filter((t) => ids.has(t.id));
      if (!list.length) break;
      const club = typeof c.data.club === 'string' ? c.data.club : null;
      const clubName = club ? list[0]!.toName : '';
      return {
        kind: 'reforcos',
        kicker: 'Mercado da Bola',
        title: club ? 'Novos reforços' : 'Maiores negócios',
        subtitle: club ? `${clubName} · ${list.length} contratação(ões)` : `${list.length} negócios da liga`,
        footer: baseFooter,
        club: club ? await ref(clubName, club) : undefined,
        players: await Promise.all(
          list.map(async (t) => ({
            name: t.player,
            line1: [t.rating ? `Rating ${t.rating}` : '', t.age ? `${t.age} anos` : ''].filter(Boolean).join(' · '),
            line2: `${t.fromId ? 'do' : 'de'} ${t.fromName}${t.offers.length ? ' · troca' : t.amount ? ` · ${money(t.amount)}` : ''}`,
            status: t.status,
            to: club || !t.toId ? undefined : await ref(t.toName, t.toId),
          })),
        ),
      };
    }

    case 'tomou_uma_facada': {
      const ids = Array.isArray(c.data.ranked) ? (c.data.ranked as string[]) : [];
      const byId = new Map((view.transfers ?? []).map((t) => [t.id, t]));
      const list = ids.map((i) => byId.get(i)).filter((t): t is NonNullable<typeof t> => !!t && premium(t) !== null);
      if (!list.length) break;
      return {
        kind: 'facada',
        kicker: 'Tomou uma Facada?',
        title: 'Valor pago × valor de mercado',
        footer: baseFooter,
        items: await Promise.all(list.map(async (t) => ({ player: t.player, to: t.toId ? await ref(t.toName, t.toId) : undefined, paid: money(t.amount), value: money(t.value), pct: premium(t)! }))),
      };
    }

    case 'coletiva': {
      const club = typeof c.data.club === 'string' ? c.data.club : null;
      const qs = Array.isArray(c.data.questions) ? (c.data.questions as string[]) : [];
      if (!club || !qs.length) break;
      const r = view.divisions.flatMap((d) => d.standings.map((x) => ({ ...x, div: d.name }))).find((x) => x.smClubId === club);
      if (!r) break;
      return {
        kind: 'coletiva',
        footer: `${r.div} · ${baseFooter}`,
        club: await ref(r.name, club),
        coach: coach(club) ?? `Técnico do ${r.name}`,
        subtitle: `${r.name} · ${r.position}º lugar · ${r.points} pts`,
        questions: qs,
      };
    }

    case 'raio_x': {
      if (!div) break;
      const s = div.standings;
      const att = [...s].sort((a, b) => b.gf - a.gf)[0]!;
      const def = [...s].sort((a, b) => a.ga - b.ga)[0]!;
      const games = s.reduce((t, r) => t + r.played, 0) / 2;
      const goals = s.reduce((t, r) => t + r.gf, 0);
      return {
        kind: 'table',
        kicker: 'Raio-X',
        title: div.name,
        footer,
        stats: [
          { value: games ? (goals / games).toFixed(2).replace('.', ',') : '0', label: 'gols por jogo' },
          { value: String(att.gf), label: `ataque · ${att.name}` },
          { value: String(def.ga), label: `defesa · ${def.name}` },
        ],
        rows: await Promise.all(s.map(async (r) => ({ ...(await ref(r.name, r.smClubId)), pos: r.position, p: r.points, j: r.played, v: r.won, e: r.drawn, d: r.lost, sg: goalDiff(r) }))),
      };
    }

    case 'craque': {
      if (!div || !div.players.length) break;
      const top = topScorers(div.players, 4);
      const p = top[0]!;
      const best = bestRated(div.players);
      return {
        kind: 'player',
        kicker: `Craque · ${div.name}`,
        footer,
        name: p.name,
        club: await refByName(p.clubName),
        stats: [
          { value: String(p.goals), label: 'gols' },
          { value: String(p.games), label: 'jogos' },
          { value: p.rating !== null ? p.rating.toFixed(2).replace('.', ',') : '—', label: 'nota média' },
        ],
        others: [
          ...top.slice(1, 3).map((o) => ({ name: `${o.name} · ${o.clubName}`, value: `${o.goals} gols` })),
          ...(best && best.smId !== p.smId ? [{ name: `Melhor nota: ${best.name}`, value: best.rating!.toFixed(2).replace('.', ',') }] : []),
        ],
      };
    }

    case 'cadeira_quente': {
      const clubId = typeof c.data.club === 'string' ? c.data.club : null;
      const d = clubId ? view.divisions.find((x) => x.standings.some((r) => r.smClubId === clubId)) : div;
      const r = d && clubId ? rowOf(d, clubId) : undefined;
      if (!d || !r) break;
      const dl = positionDelta(d, r.smClubId);
      return {
        kind: 'headline',
        kicker: 'Cadeira Quente',
        title: c.title.replace(/^Cadeira Quente:\s*/i, ''),
        footer: `${d.name} · ${baseFooter}`,
        club: await ref(r.name, r.smClubId),
        form: r.form,
        stats: [
          { value: `${r.position}º`, label: 'na tabela' },
          { value: `${formPoints(r.form)}/15`, label: 'últimos 5' },
          { value: dl === null ? `${Math.round(pct(r) * 100)}%` : dl > 0 ? `+${dl}` : String(dl), label: dl === null ? 'aproveitamento' : 'posições' },
        ],
      };
    }

    case 'resenha_da_rodada': {
      const qs = [...c.body.matchAll(/^(.+) \(([^()]*)\): “(.+)”$/gm)].map((m) => ({ who: m[1]!, club: m[2]!, text: m[3]! }));
      if (!qs.length) break;
      return {
        kind: 'quotes',
        kicker: 'A Resenha',
        title: 'O que rolou no grupo',
        footer: baseFooter,
        quotes: await Promise.all(qs.map(async (q) => ({ who: q.who, text: q.text, club: q.club ? await refByName(q.club) : undefined }))),
      };
    }

    case 'microfone_aberto': {
      const leaders = await Promise.all(
        view.divisions
          .filter((d) => d.standings.length)
          .map(async (d) => {
            const [a, b] = d.standings;
            return { d, a: a!, b: b! };
          }),
      );
      const l0 = leaders[0];
      return {
        kind: 'headline',
        kicker: 'Microfone Aberto',
        title: c.title.replace(/^Microfone Aberto:?\s*·?\s*/i, '') || 'A liga está decidida?',
        footer: baseFooter,
        club: l0 ? await ref(l0.a.name, l0.a.smClubId) : undefined,
        form: l0?.a.form,
        stats: leaders.slice(0, 3).map((x) => ({ value: `+${x.a.points - x.b.points}`, label: `${x.a.name} · ${x.d.name}` })),
        lines: ['Responda a esta mensagem no grupo. As melhores respostas entram na Resenha.'],
      };
    }
  }

  // Manchete genérica: título + primeiras frases do texto
  const firstLines = c.body
    .split(/\n+/)
    .map((l) => l.replace(/[*_]/g, '').trim())
    .filter((l) => l && !l.startsWith('•'))
    .slice(0, 2);
  return { kind: 'headline', kicker: c.programName, title: c.title, footer, lines: firstLines };
}

/** Foto de perfil do técnico no SM (a que ele mesmo escolheu), recortada em quadrado para o círculo da arte. */
async function coachPhoto(file: string): Promise<string | null> {
  const buf = await fetchRemoteImage(`https://smimgs.com/images/customerpics/${encodeURIComponent(file)}`, 8000);
  if (!buf) return null;
  try {
    const sq = await sharp(buf).resize(220, 220, { fit: 'cover', position: 'attention' }).jpeg({ quality: 88 }).toBuffer();
    return `data:image/jpeg;base64,${sq.toString('base64')}`;
  } catch {
    return null;
  }
}
