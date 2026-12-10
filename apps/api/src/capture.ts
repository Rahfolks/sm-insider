import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { authenticate, HttpError, requireRole } from './auth.js';
import { activity, must, type AppContext } from './context.js';
import { syncLeague, type LeagueRow } from './sync.js';

/*
 * Captura pelo celular: um favorito (bookmarklet) aberto na página da liga no Soccer Manager
 * relê as respostas de competition-ajax.php?action=league que a própria página já carregou
 * (só leitura, com a sessão do usuário) e envia para cá. A conversão abaixo é a mesma da
 * extensão Football Intelligence, então o resultado entra no mesmo snapshot.
 */

const SM_ORIGIN = 'https://pt-br.soccermanager.com';
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const val = (x: unknown, i: number) => arr(x)[i] ?? null;
const num = (x: unknown): number | null => (x == null || x === '' ? null : Number.isFinite(Number(x)) ? Number(x) : null);
const str = (x: unknown) => (typeof x === 'string' || typeof x === 'number' ? String(x) : '');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

interface ParsedDiv {
  rows: Any[];
  fixtures: Any[];
  results: Any[];
  players: Any[];
  currentRound: number | null;
}

export function parseLeagueResponse(d: Any): { world: string; divs: Record<string, ParsedDiv> } {
  const world = str(d?.gwData?.setupID);
  if (!world || !d.tables) throw new HttpError(400, 'Resposta sem gwData.setupID ou tables.');
  const t = d.tables;
  const p = d.playerTables || {};
  const divs: Record<string, ParsedDiv> = {};
  arr(t._leagueID).forEach((id: Any, i) => {
    const name = str(val(t._leagueName, i));
    if (!name) return;
    const rows = arr(t._clubId?.[id]).map((cid: Any, j) => ({
      id: str(cid),
      name: str(t._clubName?.[cid] ?? t._clubName?.[id]?.[j] ?? cid),
      pos: num(val(t._newPos?.[id], j)),
      pts: num(val(t._pts?.[id], j)),
      gf: num(val(t._goalsFor?.[id], j)),
      ga: num(val(t._goalsAgainst?.[id], j)),
      games: num(val(t._gamesPld?.[id], j)),
      wins: num(val(t._gamesWon?.[id], j)),
      draws: num(val(t._gamesDrawn?.[id], j)),
      losses: num(val(t._gamesLost?.[id], j)),
      form: arr(t._form?.[cid]).map(num),
    }));
    const currentRound = num(val(d.compInfo?._round, i));
    const games = rows.length && rows.every((r) => r.games === rows[0]!.games) ? rows[0]!.games : null;
    const matches = (obj: Any, isResult: boolean) =>
      arr(obj?._data?.[name]).map((m: Any, j) => ({
        id: str(m.fixID),
        round:
          num(m.turnNumber ?? m.round ?? obj.turnNum ?? obj.turnNumber ?? obj.round ?? obj.turn) ??
          (currentRound !== null && games === currentRound - 1 ? (isResult ? games : currentRound) : null),
        homeId: str(m.homeTeam),
        awayId: str(m.awayTeam),
        date: str(obj.turnDate),
        home: str(m.homeName),
        away: str(m.awayName),
        hs: num(m.homeScore),
        as: num(m.awayScore),
        played: String(m.played) === '1',
        goals: arr(obj.scorers?.[name]?.[j]).map((g: Any) => ({ name: `${str(g.forename)} ${str(g.surname)}`, minute: str(g.time), club: str(g.club) })),
      }));
    const players =
      String(p._selLeagueID) === String(id)
        ? arr(p._playerId).map((pid: Any, j) => ({
            id: str(pid),
            name: `${str(val(p._firstName, j))} ${str(val(p._surname, j))}`,
            club: str(val(p._clubName, j)),
            goals: num(val(p._numGoals, j)),
            rating: num(val(p._aveRating, j)),
            games: num(val(p._appearances, j)),
          }))
        : [];
    divs[name] = { rows, fixtures: matches(d.fixtures, false), results: matches(d.results, true), players, currentRound };
  });
  return { world, divs };
}

const merge = (a: Any[], b: Any[]) => {
  const map = new Map<string, Any>();
  for (const m of [...a, ...b]) if (m?.id) map.set(m.id, m);
  return [...map.values()];
};

/** Mesmo merge da extensão: guarda histórico, nunca troca dados novos por antigos. Retorna as divisões que mudaram. */
export function applyParsed(world: Record<string, Any>, divs: Record<string, ParsedDiv>, importedAt = new Date().toISOString()) {
  const changed: string[] = [];
  const maxGames = (rows: Any[]) => Math.max(-1, ...rows.map((r) => r.games ?? -1));
  for (const [n, d] of Object.entries(divs)) {
    const old = world[n] || { rows: [], fixtures: [], results: [], players: [], history: [] };
    const newer = maxGames(d.rows) >= maxGames(old.rows || []);
    const results = merge(old.results || [], d.results.map((m) => ({ ...m, capturedAt: importedAt })));
    const fixtures = merge(old.fixtures || [], d.fixtures.map((m) => ({ ...m, capturedAt: importedAt }))).filter((m) => !results.some((r) => r.id === m.id && r.played));
    const latestResult = results.filter((m) => m.played).map((m) => m.date).sort().at(-1);
    if (maxGames(d.rows) > maxGames(old.rows || [])) changed.push(n);
    world[n] = {
      ...old,
      rows: newer && d.rows.length ? d.rows : old.rows,
      players: newer && d.players.length ? d.players : old.players,
      fixtures,
      results,
      currentRound: newer ? (d.currentRound ?? old.currentRound) : old.currentRound,
      history: [...(old.history || []), { importedAt, rows: d.rows, players: d.players }].slice(-40),
      resultDate: latestResult,
    };
  }
  return changed;
}

const sha = (s: string) => createHash('sha256').update(s).digest();

export function bookmarklet(apiUrl: string, token: string) {
  const code = `(async()=>{const B=document.createElement('div');B.textContent='Donos da Bola: lendo a tabela…';B.style.cssText='position:fixed;z-index:2147483647;left:12px;right:12px;top:12px;padding:14px 16px;border-radius:12px;background:#FF4D2E;color:#fff;font:600 16px/1.3 sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)';document.body.appendChild(B);const alert=m=>{B.textContent=m;setTimeout(()=>B.remove(),8000)};try{const T='${token}',A='${apiUrl}/capture';const ok=u=>{try{const x=new URL(u);return x.origin===location.origin&&x.pathname.endsWith('/competition-ajax.php')&&x.searchParams.get('action')==='league'}catch(e){return false}};const urls=[...new Set(performance.getEntriesByType('resource').map(e=>e.name).filter(ok))];if(!urls.length){alert('SM Insider: abra a página da Liga (tabela) no Soccer Manager e toque no favorito de novo.');return}const got=[],seen=new Set();const get=async u=>{if(seen.has(u)||!ok(u))return null;seen.add(u);const r=await fetch(u,{credentials:'include'});if(!r.ok)return null;const d=await r.json().catch(()=>null);if(d&&d.gwData&&d.gwData.setupID&&d.tables){got.push({gwData:{setupID:d.gwData.setupID},tables:d.tables,fixtures:d.fixtures,results:d.results,playerTables:d.playerTables,compInfo:d.compInfo});return d}return null};for(const u of urls){const d=await get(u);if(!d)continue;const ids=(d.tables._leagueID||[]).map(String);const x=new URL(u);for(const [k,v] of [...x.searchParams]){if(!ids.includes(v))continue;for(const id of ids){if(id===v)continue;const y=new URL(x);y.searchParams.set(k,id);await get(y.href)}}}if(!got.length){alert('SM Insider: não achei os dados da liga nesta página. Abra a tabela da liga e tente de novo.');return}const r=await fetch(A,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({token:T,responses:got})});const j=await r.json().catch(()=>({}));alert('SM Insider: '+(j.message||j.error||('falha HTTP '+r.status)))}catch(e){alert('SM Insider: '+e.message)}})();`;
  return `javascript:${encodeURIComponent(code)}`;
}

export function registerCapture(app: FastifyInstance, ctx: AppContext) {
  /** Gera (ou troca) o atalho de captura da liga. O token só aparece aqui; no banco fica o hash. */
  app.post('/leagues/:id/capture-token', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const token = randomBytes(24).toString('base64url');
    must(await ctx.db.from('leagues').update({ capture_token_hash: sha(token).toString('hex') }).eq('id', id), 'token');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'capture.token', entity: 'leagues', entityId: id });
    const apiUrl = `${req.protocol}://${req.hostname}`;
    return { bookmarklet: bookmarklet(apiUrl, token) };
  });

  app.post('/capture', { bodyLimit: 4 * 1024 * 1024 }, async (req, reply) => {
    reply.header('access-control-allow-origin', SM_ORIGIN);
    let body: Any = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        throw new HttpError(400, 'Corpo inválido.');
      }
    }
    const token = typeof body?.token === 'string' ? body.token : '';
    const responses = arr(body?.responses).slice(0, 10);
    if (!token || !responses.length) throw new HttpError(400, 'Nada para gravar.');

    const hash = sha(token);
    const leagues = must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone,capture_token_hash').not('capture_token_hash', 'is', null), 'ligas') as Array<
      LeagueRow & { capture_token_hash: string }
    >;
    const league = leagues.find((l) => {
      const h = Buffer.from(l.capture_token_hash, 'hex');
      return h.length === hash.length && timingSafeEqual(h, hash);
    });
    if (!league) throw new HttpError(401, 'Atalho inválido. Gere um novo em Configurações.');
    const gw = String(league.game_world_id);

    // Snapshot que a liga já usa (o mais recente que tem este game world)
    const heads = must(await ctx.db.from('sm_snapshots').select('user_id,updated_at').order('updated_at', { ascending: false }), 'snapshots') as Array<{ user_id: string }>;
    let target: { user_id: string; payload: Any } | null = null;
    for (const h of heads) {
      const full = must(await ctx.db.from('sm_snapshots').select('user_id,payload').eq('user_id', h.user_id).single(), 'snapshot') as { user_id: string; payload: Any };
      if (full.payload?.db?.[gw]) {
        target = full;
        break;
      }
    }
    if (!target) throw new HttpError(409, 'Nenhum snapshot da liga para atualizar. Faça a primeira captura pela extensão no PC.');

    const world = target.payload.db[gw];
    const changed = new Set<string>();
    let used = 0;
    const importedAt = new Date().toISOString();
    for (const r of responses) {
      const p = parseLeagueResponse(r);
      if (p.world !== gw) continue;
      used++;
      for (const n of applyParsed(world, p.divs, importedAt)) changed.add(n);
    }
    if (!used) throw new HttpError(400, 'Os dados enviados são de outro game world.');

    must(await ctx.db.from('sm_snapshots').update({ payload: target.payload, updated_at: importedAt }).eq('user_id', target.user_id), 'gravar snapshot');
    const runs = await syncLeague(ctx, league);
    const ok = runs.some((x) => x.status === 'success');
    const rounds = Object.entries(world as Record<string, Any>)
      .map(([n, d]) => `${n}: ${Math.max(0, ...(d.rows || []).map((x: Any) => x.games ?? 0))} jogos`)
      .join(' · ');
    await activity(ctx, { leagueId: league.id, action: 'capture.mobile', entity: 'sm_snapshots', metadata: { responses: used, changed: [...changed] } });
    return {
      ok,
      message: ok ? `Tabela atualizada (${rounds}).${changed.size ? '' : ' Nenhuma rodada nova desde a última captura.'}` : 'Dados recebidos, mas a sincronização falhou. Veja em Configurações.',
    };
  });
}
