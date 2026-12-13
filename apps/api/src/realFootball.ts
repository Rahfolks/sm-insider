import type { AppContext } from './context.js';

/*
 * Campeonatos reais pela football-data.org (API oficial; plano grátis: 10 requisições por minuto,
 * 12 competições). Chave grátis em FOOTBALL_DATA_TOKEN. Jogos a cada 30 min, tabelas a cada 6 h,
 * guardados no banco para sobreviver a reinícios.
 */

export const COMPETITIONS = [
  { code: 'PL', name: 'Premier League', short: 'Premier' },
  { code: 'PD', name: 'La Liga', short: 'La Liga' },
  { code: 'SA', name: 'Serie A', short: 'Serie A' },
  { code: 'BL1', name: 'Bundesliga', short: 'Bundesliga' },
  { code: 'FL1', name: 'Ligue 1', short: 'Ligue 1' },
  { code: 'CL', name: 'Champions League', short: 'Champions' },
  { code: 'BSA', name: 'Brasileirão', short: 'Brasileirão' },
] as const;
export type CompCode = (typeof COMPETITIONS)[number]['code'];

export interface RealMatch {
  id: number;
  comp: CompCode;
  utcDate: string;
  status: string;
  matchday: number | null;
  stage: string | null;
  home: string;
  away: string;
  homeGoals: number | null;
  awayGoals: number | null;
  homeCrest?: string | null;
  awayCrest?: string | null;
}
export interface RealRow { position: number; team: string; points: number; played: number; won?: number; draw?: number; lost?: number; gd?: number; crest?: string | null }
export interface RealData { matches: RealMatch[]; tables: Partial<Record<CompCode, RealRow[]>>; emblems?: Partial<Record<CompCode, string>>; fetchedAt: string | null; error: string | null }

const token = () => process.env.FOOTBALL_DATA_TOKEN?.trim() ?? '';
export const realConfigured = () => !!token();

/** "Arsenal FC" → "Arsenal"; "FC Bayern München" → "Bayern München". */
export const teamName = (t: { shortName?: string | null; name?: string | null }) => {
  const clean = (x: string) => {
    const c = x.replace(/\b(FC|CF|AFC|SC|AC|SSC|SS|SV|VfL|VfB|OGC|RC|CA|EC|SE|CR|AS|Club|de Fútbol|Futebol Clube)\b\.?/g, '').replace(/\b(18|19|20)\d{2}\b/g, '').replace(/\s{2,}/g, ' ').trim();
    // "Paris FC" não vira só "Paris" (confunde com o PSG)
    return c === 'Paris' ? 'Paris FC' : c;
  };
  const full = clean(String(t.name ?? ''));
  return (full && full.length <= 20 ? full : clean(String(t.shortName ?? ''))) || full || '?';
};

/** Chave para casar o time real com o clube do SM ("Man City" = "Manchester City"). */
const ALIAS: Record<string, string> = { psg: 'parissaintgermain', mancity: 'manchestercity', manunited: 'manchesterunited', manutd: 'manchesterunited', barca: 'barcelona', atleti: 'atleticomadrid', atleticodemadrid: 'atleticomadrid', inter: 'internazionale', internazionalemilano: 'internazionale', napoli: 'napoli', milan: 'milan', roma: 'roma', porto: 'porto', newcastle: 'newcastleunited', tottenham: 'tottenhamhotspur', spurs: 'tottenhamhotspur', bayernmunchen: 'bayern', bayernmunich: 'bayern', borussiadortmund: 'dortmund', astonvilla: 'astonvilla', realmadrid: 'realmadrid' };
const DROP = new Set(['fc', 'cf', 'afc', 'ssc', 'ac', 'as', 'sc', 'cd', 'rc', 'club', 'de', 'futbol', 'calcio']);
export const teamKey = (name: string) => {
  const k = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !DROP.has(w)).join('');
  return ALIAS[k] ?? k;
};

let mem: RealData = { matches: [], tables: {}, fetchedAt: null, error: null };
let tablesAt = 0;

async function call(path: string) {
  const r = await fetch(`https://api.football-data.org/v4${path}`, { headers: { 'X-Auth-Token': token() }, signal: AbortSignal.timeout(20_000) });
  if (r.status === 429) throw new Error('limite de requisições da football-data.org; tenta de novo no próximo ciclo');
  if (r.status === 403 || r.status === 401) throw new Error('a chave da football-data.org foi recusada (FOOTBALL_DATA_TOKEN)');
  if (!r.ok) throw new Error(`football-data.org respondeu ${r.status}`);
  return r.json() as Promise<Record<string, unknown>>;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const day = (d: Date) => d.toISOString().slice(0, 10);

export async function loadReal(ctx: AppContext): Promise<RealData> {
  if (mem.fetchedAt) return mem;
  const { data } = await ctx.db.from('real_football_cache').select('payload').eq('key', 'all').maybeSingle();
  if (data?.payload) mem = data.payload as RealData;
  return mem;
}

/** Atualiza jogos (−3 a +5 dias) e, a cada 6 h, as tabelas. Respeita 10 req/min com pausa entre chamadas. */
export async function refreshReal(ctx: AppContext, force = false) {
  if (!realConfigured()) return;
  await loadReal(ctx);
  if (!force && mem.fetchedAt && Date.now() - Date.parse(mem.fetchedAt) < 25 * 60_000) return;
  const now = new Date();
  const from = day(new Date(now.getTime() - 3 * 864e5));
  const to = day(new Date(now.getTime() + 5 * 864e5));
  const matches: RealMatch[] = [];
  const tables = { ...mem.tables };
  const emblems = { ...(mem.emblems ?? {}) };
  let error: string | null = null;
  const doTables = force || Date.now() - tablesAt > 6 * 3600_000 || !Object.keys(tables).length;
  for (const c of COMPETITIONS) {
    try {
      const j = await call(`/competitions/${c.code}/matches?dateFrom=${from}&dateTo=${to}`);
      for (const m of (j.matches as Array<Record<string, any>>) ?? []) {
        matches.push({
          id: Number(m.id),
          comp: c.code,
          utcDate: String(m.utcDate),
          status: String(m.status),
          matchday: m.matchday == null ? null : Number(m.matchday),
          stage: m.stage ? String(m.stage) : null,
          home: teamName(m.homeTeam ?? {}),
          away: teamName(m.awayTeam ?? {}),
          homeGoals: m.score?.fullTime?.home ?? null,
          awayGoals: m.score?.fullTime?.away ?? null,
          homeCrest: m.homeTeam?.crest ?? null,
          awayCrest: m.awayTeam?.crest ?? null,
        });
      }
      const em = (j.competition as { emblem?: string } | undefined)?.emblem;
      if (em) emblems[c.code] = em;
      await sleep(6_500);
      if (doTables && c.code !== 'CL') {
        const s = await call(`/competitions/${c.code}/standings`);
        const total = ((s.standings as Array<Record<string, any>>) ?? []).find((x) => x.type === 'TOTAL');
        if (total) tables[c.code] = (total.table as Array<Record<string, any>>).map((r) => ({ position: Number(r.position), team: teamName(r.team ?? {}), points: Number(r.points), played: Number(r.playedGames), won: Number(r.won), draw: Number(r.draw), lost: Number(r.lost), gd: Number(r.goalDifference), crest: r.team?.crest ?? null }));
        const em2 = (s.competition as { emblem?: string } | undefined)?.emblem;
        if (em2) emblems[c.code] = em2;
        await sleep(6_500);
      }
    } catch (e) {
      error = (e as Error).message;
      ctx.log.warn({ comp: c.code, err: error }, 'futebol real: falha');
      if (/limite|recusada/.test(error)) break;
    }
  }
  if (doTables && !error) tablesAt = Date.now();
  if (matches.length || !mem.matches.length) mem = { matches, tables, emblems, fetchedAt: new Date().toISOString(), error };
  else mem = { ...mem, emblems, error };
  await ctx.db.from('real_football_cache').upsert({ key: 'all', payload: mem, updated_at: new Date().toISOString() }, { onConflict: 'key' });
}

const hiCrestCache = new Map<string, string | null>();
/** Escudo em alta (football-data.org) do clube real com o mesmo nome do clube da liga; PNG 640px em data URI. */
export async function hiResCrest(ctx: AppContext, clubName: string): Promise<string | null> {
  const k = teamKey(clubName);
  if (hiCrestCache.has(k)) return hiCrestCache.get(k)!;
  let out: string | null = null;
  try {
    const real = await loadReal(ctx);
    const url = Object.values(real.tables ?? {}).flat().find((r) => teamKey(r.team) === k)?.crest;
    if (url && /^https:\/\//.test(url)) {
      const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const { default: sharp } = await import('sharp');
        const png = await sharp(Buffer.from(await r.arrayBuffer()), { density: 300 }).resize(640, 640, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
        out = `data:image/png;base64,${png.toString('base64')}`;
      }
    }
  } catch {
    out = null;
  }
  hiCrestCache.set(k, out);
  return out;
}
