import { ingestAllTransfers } from './reforcos.js';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { authenticate, HttpError, requireRole } from './auth.js';
import { activity, must, type AppContext } from './context.js';
import { ingestCups } from './cups.js';
import { ingestHistory } from './coachRank.js';
import { autoSyncBookmarklet, autoSyncCode } from './autoSync.js';
import { notify } from './push.js';
import { ingestReports, type Report } from './rodada.js';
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

export function bookmarklet(apiUrl: string, token: string, clubs: string[] = []) {
  const code = `(async()=>{const B=document.createElement('div');B.textContent='Donos da Bola: lendo a tabela…';B.style.cssText='position:fixed;z-index:2147483647;left:12px;right:12px;top:12px;padding:14px 16px;border-radius:12px;background:#FF4D2E;color:#fff;font:600 16px/1.3 sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.4)';document.body.appendChild(B);const alert=m=>{B.textContent=m;setTimeout(()=>B.remove(),8000)};try{const T='${token}',A='${apiUrl}/capture';const ok=u=>{try{const x=new URL(u);return x.origin===location.origin&&x.pathname.endsWith('/competition-ajax.php')&&x.searchParams.get('action')==='league'}catch(e){return false}};const all=[...new Set(performance.getEntriesByType('resource').map(e=>e.name))];const urls=all.filter(ok);const other=all.filter(u=>{try{const x=new URL(u);return x.origin===location.origin&&/-ajax\\.php$/.test(x.pathname)&&!ok(u)}catch(e){return false}}).slice(0,25);if(/soccermanager\\.com$/.test(location.hostname))for(const a of ['leaguecup&div=2&country=CUS','smfacup&country=ENG','supercup&country=ENG','smfashield&country=ENG']){const u=location.origin+'/competition-ajax.php?action='+a+'&donav=true&tabletype=goals&isXGW=false&gettemplate=0';if(!other.some(x=>x.includes('action='+a.split('&')[0]+'&')))other.push(u)}const raw=[];for(const u of other){try{const r=await fetch(u,{credentials:'include'});if(!r.ok)continue;const d=await r.json().catch(()=>null);if(d&&typeof d==='object')raw.push({url:u,data:d})}catch(e){}}const C=${JSON.stringify(clubs)};const squads=[];const grab=(h,n)=>{let i=h.indexOf(n+' = ');if(i<0)return null;i=h.indexOf('{',i);let d=0,q=false,e=false;for(let j=i;j<h.length;j++){const c=h[j];if(q){if(e)e=false;else if(c==='\\\\')e=true;else if(c==='"')q=false;continue}if(c==='"')q=true;else if(c==='{')d++;else if(c==='}'){d--;if(!d){try{return JSON.parse(h.slice(i,j+1))}catch(x){return null}}}}return null};if(/soccermanager\\.com$/.test(location.hostname)){for(let k=0;k<C.length;k++){B.textContent='Donos da Bola: lendo elencos '+(k+1)+'/'+C.length+'…';try{const r=await fetch('/multiplayer.php?action=oppclub&clubid='+C[k]+'&xgw=0',{credentials:'include'});if(!r.ok)continue;const o=grab(await r.text(),'g_oppclubinitdata');const L=o&&o.SquadList&&o.SquadList.Players&&o.SquadList.Players.Full;if(!Array.isArray(L))continue;squads.push({club:String(o.clubID||C[k]),players:L.filter(p=>!p.youth).map(p=>({id:String(p.playerdataid),name:String(p.playername||''),surname:String(p.playersurname||''),rating:Number(p.rating)||null,value:Number(p.valueraw)||null,age:Number(p.age)||null,pos:String(p.playerpositionmainpos||'').replace(/<[^>]+>/g,''),apps:Number(p.app)||0,goals:Number(p.gs)||0,loaned:!!p.loaned}))})}catch(x){}}}if(!urls.length&&!raw.length&&!squads.length){alert('SM Insider: abra o Soccer Manager logado e toque no favorito de novo.');return}const got=[],seen=new Set();const get=async u=>{if(seen.has(u)||!ok(u))return null;seen.add(u);const r=await fetch(u,{credentials:'include'});if(!r.ok)return null;const d=await r.json().catch(()=>null);if(d&&d.gwData&&d.gwData.setupID&&d.tables){got.push({gwData:{setupID:d.gwData.setupID},tables:d.tables,fixtures:d.fixtures,results:d.results,playerTables:d.playerTables,compInfo:d.compInfo});return d}return null};for(const u of urls){const d=await get(u);if(!d)continue;const ids=(d.tables._leagueID||[]).map(String);const x=new URL(u);for(const [k,v] of [...x.searchParams]){if(!ids.includes(v))continue;for(const id of ids){if(id===v)continue;const y=new URL(x);y.searchParams.set(k,id);await get(y.href)}}}if(!got.length&&!raw.length&&!squads.length){alert('SM Insider: não achei dados nesta página. Abra a tabela da liga e tente de novo.');return}const fixes=[...new Set(got.flatMap(g=>Object.values((g.results&&g.results._data)||{}).flat().filter(m=>m&&String(m.played)==='1').map(m=>String(m.fixID))))].concat(raw.filter(x=>/action=(leaguecup|smfacup|supercup|smfashield)/.test(x.url)).flatMap(x=>[x.data&&x.data.results].filter(Boolean).flatMap(b=>Object.values(b._data||{}).flat())).filter(m=>m&&String(m.played)==='1'&&(C.map(String).includes(String(m.homeTeam))||C.map(String).includes(String(m.awayTeam)))).map(m=>String(m.fixID))).filter((v,i,a)=>a.indexOf(v)===i).slice(0,40);const reports=[];const MR=(typeof MATCH_REPORT_SET_URL!=='undefined'&&MATCH_REPORT_SET_URL)||'matchreport-ajax-mobile.php';const side=(d,p)=>(d[p+'_playerid']||[]).map((mid,i)=>({mid:String(mid),pid:String((d[p+'_playerdataid']||[])[i]??''),name:String((d[p+'_playerSurname']||{})[i]||''),pos:Number((d[p+'_playerPos']||{})[i])||0,rating:Number((d[p+'_rating']||[])[i]),min:Number((d[p+'_timefinished']||[])[i])||0,img:String((d[(p==='h'?'Home':'Away')+'PlayerImage']||{})[i]||'')}));for(let k=0;k<fixes.length;k++){B.textContent='Donos da Bola: lendo notas '+(k+1)+'/'+fixes.length+'…';try{const r=await fetch('/'+MR.replace(/^\\//,'')+'?fixtureid='+fixes[k]+'&action=mr&ajx=y&scorecentre=1&as=0&cc=0&gettemplate=0',{credentials:'include'});if(!r.ok)continue;const d=await r.json().catch(()=>null);if(!d||!d.fixtureID)continue;reports.push({fix:String(d.fixtureID),date:d.TurnDate||null,comp:d.CompType||null,home:{club:String(d.HomeClubID),score:Number(d.HomeTeamScore)},away:{club:String(d.AwayClubID),score:Number(d.AwayTeamScore)},mom:String(d.ManOfMatch||''),goals:d.GoalScorers||{},assists:d.Assists||{},yc:d.YellowCards||{},rc:d.RedCards||{},subsOn:(d.SubsOn||[]).map(String),inj:(d.Injuries||[]).map(String),h:side(d,'h'),a:side(d,'a'),tm:{poss:[d.HomePoss,d.AwayPoss],shots:[d.HomeShotsOnGoal,d.AwayShotsOnGoal],onT:[d.HomeShotsOnTarget,d.AwayShotsOnTarget],corners:[d.HomeCorners,d.AwayCorners],yc:[d.HomeYellowCards,d.AwayYellowCards],rc:[d.HomeRedCards,d.AwayRedCards],pens:Number(d.bPenalties)?[d.HomeTeamPenalties,d.AwayTeamPenalties]:null,form:[(d.h_formationNames||[])[0]||null,(d.a_formationNames||[])[0]||null],attack:[(d.h_attackingStyleName||[])[0]||null,(d.a_attackingStyleName||[])[0]||null],tempo:[(d.h_tempoName||[])[0]||null,(d.a_tempoName||[])[0]||null],press:[(d.h_pressingName||[])[0]||null,(d.a_pressingName||[])[0]||null],gt:{h:[d.HomeGS_PlayerID||[],d.HomeGS_GoalTimes||[]],a:[d.AwayGS_PlayerID||[],d.AwayGS_GoalTimes||[]]},stadium:d.StadiumName||null,crowd:d.Attendance||null,ref:d.RefName||null,round:d.TurnName||null}})}catch(x){}}B.textContent='Donos da Bola: enviando…';const r=await fetch(A,{method:'POST',headers:{'Content-Type':'text/plain'},body:JSON.stringify({token:T,responses:got,raw,squads,reports})});const j=await r.json().catch(()=>({}));alert('SM Insider: '+(j.message||j.error||('falha HTTP '+r.status)))}catch(e){alert('SM Insider: '+e.message)}})();`;
  return `javascript:${encodeURIComponent(code)}`;
}

/* ---------- elencos: as páginas do SM usam listas paralelas (_playerId, _firstName, _surname…) ---------- */
export interface SquadPlayer { smId: string; name: string; smClubId: string | null; rating: number | null; value: number | null; age: number | null; position: string | null }

/** Procura, em qualquer nível da resposta, blocos com listas paralelas de jogadores e devolve um por jogador. */
export function parseSquadLike(data: Any, url = ''): SquadPlayer[] {
  const urlClub = (() => {
    try {
      const u = new URL(url);
      for (const k of ['clubID', 'clubId', 'club_id', 'teamID', 'teamId', 'id']) {
        const v = u.searchParams.get(k);
        if (v && /^\d{5,}$/.test(v)) return v;
      }
    } catch {
      /* sem url */
    }
    return null;
  })();
  const out = new Map<string, SquadPlayer>();
  const pick = (o: Record<string, Any>, re: RegExp, not?: RegExp) => Object.keys(o).find((k) => re.test(k) && (!not || !not.test(k)) && Array.isArray(o[k]));
  const visit = (o: Any, depth: number) => {
    if (!o || typeof o !== 'object' || depth > 6) return;
    if (Array.isArray(o)) {
      // lista de objetos {playerID, forename, surname, ...}
      if (o.length && o.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        for (const x of o as Array<Record<string, Any>>) {
          const idKey = Object.keys(x).find((k) => /^_?player_?id$/i.test(k));
          const sur = Object.keys(x).find((k) => /^_?(surname|lastname)$/i.test(k));
          if (!idKey || !sur) continue;
          const first = Object.keys(x).find((k) => /^_?(forename|firstname|first_name)$/i.test(k));
          const get = (re: RegExp, not?: RegExp) => { const k = Object.keys(x).find((kk) => re.test(kk) && (!not || !not.test(kk))); return k ? x[k] : null; };
          const id = str(x[idKey]);
          if (!/^\d+$/.test(id)) continue;
          out.set(id, {
            smId: id,
            name: `${first ? str(x[first]) : ''} ${str(x[sur])}`.trim(),
            smClubId: str(get(/^_?club_?id$/i)) || urlClub,
            rating: num(get(/^_?(rating|skill|overall|ovr)$/i)),
            value: num(get(/value/i)),
            age: num(get(/^_?age$/i)),
            position: str(get(/^_?(pos|position|positions)$/i)) || null,
          });
        }
      }
      for (const x of o) visit(x, depth + 1);
      return;
    }
    const rec = o as Record<string, Any>;
    const idK = pick(rec, /^_?player_?id$/i);
    const surK = pick(rec, /^_?(surname|lastname)$/i);
    if (idK && surK) {
      const firstK = pick(rec, /^_?(forename|firstname|first_name)$/i);
      const clubK = pick(rec, /^_?club_?id$/i);
      const ratK = pick(rec, /^_?(rating|skill|overall|ovr)$/i, /ave|avg|average|match/i);
      const valK = pick(rec, /value/i);
      const ageK = pick(rec, /^_?age$/i);
      const posK = pick(rec, /^_?(pos|position|positions)$/i);
      arr(rec[idK]).forEach((pid: Any, j) => {
        const id = str(pid);
        if (!/^\d+$/.test(id)) return;
        out.set(id, {
          smId: id,
          name: `${firstK ? str(val(rec[firstK], j)) : ''} ${str(val(rec[surK], j))}`.trim(),
          smClubId: (clubK && str(val(rec[clubK], j))) || urlClub,
          rating: ratK ? num(val(rec[ratK], j)) : null,
          value: valK ? num(val(rec[valK], j)) : null,
          age: ageK ? num(val(rec[ageK], j)) : null,
          position: posK ? str(val(rec[posK], j)) || null : null,
        });
      });
    }
    for (const v of Object.values(rec)) visit(v, depth + 1);
  };
  visit(data, 0);
  return [...out.values()].filter((p) => p.name.length > 1);
}

/** Guarda as respostas brutas (para ajustar o leitor) e grava os jogadores dos clubes da liga. */
async function ingestRaw(ctx: AppContext, leagueId: string, raw: Array<{ url?: unknown; data?: unknown }>) {
  const clubs = must(await ctx.db.from('clubs').select('id,sm_club_id').eq('league_id', leagueId), 'clubes') as Array<{ id: string; sm_club_id: number }>;
  const clubId = new Map(clubs.map((c) => [String(c.sm_club_id), c.id]));
  const now = new Date().toISOString();
  let players = 0;
  const touched = new Set<string>();
  for (const r of raw) {
    const url = typeof r.url === 'string' ? r.url.slice(0, 500) : '';
    const action = (() => { try { const u = new URL(url); return `${u.pathname.split('/').pop()}?${u.searchParams.get('action') ?? ''}`; } catch { return ''; } })();
    const json = JSON.stringify(r.data ?? null);
    await ctx.db.from('sm_raw_captures').insert({ league_id: leagueId, url, action, payload: json.length < 1_500_000 ? r.data : null, size: json.length });
    const ps = parseSquadLike(r.data, url).filter((p) => p.smClubId && clubId.has(p.smClubId));
    if (!ps.length) continue;
    const rows = ps.map((p) => ({ league_id: leagueId, sm_player_id: Number(p.smId), name: p.name, club_id: clubId.get(p.smClubId!)!, sm_rating: p.rating, value: p.value, age: p.age, position: p.position, squad_synced_at: now }));
    for (let i = 0; i < rows.length; i += 200) must(await ctx.db.from('players').upsert(rows.slice(i, i + 200), { onConflict: 'league_id,sm_player_id' }), 'elenco');
    players += rows.length;
    for (const p of ps) touched.add(p.smClubId!);
  }
  // guarda só as 60 capturas brutas mais recentes
  const old = await ctx.db.from('sm_raw_captures').select('id').eq('league_id', leagueId).order('created_at', { ascending: false }).range(60, 500);
  if (old.data?.length) await ctx.db.from('sm_raw_captures').delete().in('id', old.data.map((x: { id: number }) => x.id));
  await activity(ctx, { leagueId, action: 'capture.squad', entity: 'players', metadata: { pages: raw.length, players, clubs: touched.size } });
  return { players, clubs: touched.size };
}

/** Elencos lidos das páginas de clube (g_oppclubinitdata.SquadList): id = playerdataid, o mesmo da artilharia. */
/** Compara a captura nova com a anterior: nota mudou, valor mudou 10%+ (e 500 mil+), ou trocou de clube dentro da liga. */
export function detectChanges(rows: Array<Record<string, unknown>>, before: Map<number, { rating: number | null; value: number | null; club: string | null }>, names: Map<number, string>) {
  const out: Array<{ sm_player_id: number; name: string; club_id: string; kind: 'rating' | 'value' | 'club'; old_value: number | null; new_value: number | null; old_club_id: string | null }> = [];
  const seen = new Set<number>();
  for (const r of rows) {
    const id = r.sm_player_id as number;
    if (seen.has(id)) continue;
    seen.add(id);
    const b = before.get(id);
    if (!b) continue;
    const name = names.get(id) || String(r.name);
    const club = r.club_id as string;
    const nr = r.sm_rating as number | null, nv = r.value as number | null;
    if (b.rating !== null && nr !== null && nr !== b.rating) out.push({ sm_player_id: id, name, club_id: club, kind: 'rating', old_value: b.rating, new_value: nr, old_club_id: null });
    if (b.value && nv && Math.abs(nv - b.value) >= Math.max(500_000, b.value * 0.1)) out.push({ sm_player_id: id, name, club_id: club, kind: 'value', old_value: b.value, new_value: nv, old_club_id: null });
    if (b.club && club && b.club !== club) out.push({ sm_player_id: id, name, club_id: club, kind: 'club', old_value: null, new_value: null, old_club_id: b.club });
  }
  return out;
}

export async function ingestSquads(ctx: AppContext, leagueId: string, squads: Array<{ club?: unknown; players?: unknown }>) {
  const clubs = must(await ctx.db.from('clubs').select('id,sm_club_id').eq('league_id', leagueId), 'clubes') as Array<{ id: string; sm_club_id: number }>;
  const clubId = new Map(clubs.map((c) => [String(c.sm_club_id), c.id]));
  const now = new Date().toISOString();
  const rows: Array<Record<string, unknown>> = [];
  let nClubs = 0;
  for (const sq of squads) {
    const cid = clubId.get(str(sq.club));
    const ps = arr(sq.players);
    if (!cid || !ps.length) continue;
    nClubs++;
    for (const p of ps as Array<Record<string, unknown>>) {
      const id = str(p.id);
      if (!/^\d+$/.test(id)) continue;
      const surname = str(p.surname).trim();
      const short = str(p.name).trim();
      rows.push({ league_id: leagueId, sm_player_id: Number(id), club_id: cid, name: short || surname, sm_rating: num(p.rating), value: num(p.value), age: num(p.age), position: str(p.pos).slice(0, 40) || null, squad_synced_at: now });
    }
  }
  if (!rows.length) return { clubs: 0, players: 0, changes: 0 };
  // quem já existe (artilheiros) mantém o nome completo; só os novos entram com o nome curto do elenco
  const ids = rows.map((r) => r.sm_player_id as number);
  const existing = new Map<number, string>();
  const before = new Map<number, { rating: number | null; value: number | null; club: string | null }>();
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await ctx.db.from('players').select('sm_player_id,name,sm_rating,value,club_id').eq('league_id', leagueId).in('sm_player_id', ids.slice(i, i + 300));
    for (const d of data ?? []) {
      existing.set(Number(d.sm_player_id), String(d.name ?? ''));
      before.set(Number(d.sm_player_id), { rating: d.sm_rating === null ? null : Number(d.sm_rating), value: d.value === null ? null : Number(d.value), club: (d.club_id as string | null) ?? null });
    }
  }
  // o que mudou desde a última captura vira "atualização do jogador" (nota, valor de mercado, troca de clube na liga)
  const changes = detectChanges(rows, before, existing);
  for (let i = 0; i < changes.length; i += 300) must(await ctx.db.from('player_updates').insert(changes.slice(i, i + 300).map((c) => ({ ...c, league_id: leagueId }))), 'atualizações');
  if (changes.length) {
    const up = changes.filter((c) => c.kind === 'rating' && (c.new_value ?? 0) > (c.old_value ?? 0)).length;
    const down = changes.filter((c) => c.kind === 'rating' && (c.new_value ?? 0) < (c.old_value ?? 0)).length;
    const moves = changes.filter((c) => c.kind === 'club').length;
    const top = changes.filter((c) => c.kind === 'rating').sort((a, b) => Math.abs((b.new_value ?? 0) - (b.old_value ?? 0)) - Math.abs((a.new_value ?? 0) - (a.old_value ?? 0)))[0];
    const parts = [up ? `${up} subiram` : '', down ? `${down} caíram` : '', moves ? `${moves} trocaram de clube` : ''].filter(Boolean).join(', ');
    // aviso no celular de quem ativou; não segura a captura se o push falhar
    void notify(ctx, leagueId, 'atualizacoes', {
      title: '📊 Atualização dos jogadores',
      body: `${parts || `${changes.length} mudanças`}${top ? `. Destaque: ${top.name} ${top.old_value} → ${top.new_value}` : ''}. Toque para montar o post.`,
      url: '/#criar/atualizacoes',
      tag: 'atualizacoes',
    });
  }
  const fresh = [...new Map(rows.filter((r) => !existing.has(r.sm_player_id as number)).map((r) => [r.sm_player_id, r])).values()];
  // o upsert precisa do nome (coluna obrigatória): quem já existe mantém o nome que tinha
  const old = [...new Map(rows.filter((r) => existing.has(r.sm_player_id as number)).map((r) => [r.sm_player_id, { ...r, name: existing.get(r.sm_player_id as number) || r.name }])).values()];
  for (let i = 0; i < fresh.length; i += 300) must(await ctx.db.from('players').insert(fresh.slice(i, i + 300)), 'elenco novo');
  for (let i = 0; i < old.length; i += 300) must(await ctx.db.from('players').upsert(old.slice(i, i + 300), { onConflict: 'league_id,sm_player_id' }), 'elenco');
  // quem saiu do clube: o vínculo passa para o novo elenco na próxima leitura; os que não aparecem em nenhum elenco ficam sem clube
  const seenIds = new Set(ids);
  const capturedClubs = [...new Set(rows.map((r) => r.club_id as string))];
  const { data: stale } = await ctx.db.from('players').select('sm_player_id').eq('league_id', leagueId).in('club_id', capturedClubs).not('squad_synced_at', 'is', null);
  const gone = (stale ?? []).map((x) => Number(x.sm_player_id)).filter((x) => !seenIds.has(x));
  if (gone.length && nClubs === clubs.length) await ctx.db.from('players').update({ club_id: null }).eq('league_id', leagueId).in('sm_player_id', gone);
  await activity(ctx, { leagueId, action: 'capture.squads', entity: 'players', metadata: { clubs: nClubs, players: rows.length } });
  return { clubs: nClubs, players: rows.length, changes: changes.length };
}


/** Grava uma captura (tabelas, outras páginas, elencos). Usado pelo favorito e pela caixa de entrada. */
export async function ingestCapture(ctx: AppContext, league: LeagueRow, responses: Any[], raw: Array<{ url?: unknown; data?: unknown }>, squads: Array<{ club?: unknown; players?: unknown }>, reports: Report[] = []) {
    const gw = String(league.game_world_id);

  // Outras páginas do SM (elenco de clube etc.): guarda o bruto e tenta extrair jogadores
  let squadNote = '';
  if (squads.length) {
    const r = await ingestSquads(ctx, league.id, squads);
    squadNote = ` Elencos: ${r.clubs} clubes, ${r.players} jogadores${r.changes ? `, ${r.changes} atualizações de jogador` : ""}.`;
  }
  if (raw.length) {
    const r = await ingestRaw(ctx, league.id, raw);
    if (r.players) squadNote += ` Outras páginas: ${r.players} jogadores.`;
    const c = await ingestCups(ctx, league.id, raw);
    if (c.matches) squadNote += ` Copas: ${c.matches} jogos (${c.comps.join(', ')}).`;
    const hi = await ingestHistory(ctx, league.id, String(league.game_world_id), raw).catch(() => null);
    const tf = await ingestAllTransfers(ctx, league.id, raw).catch((e) => {
      ctx.log.warn({ err: (e as Error).message }, 'transferências falharam');
      return null;
    });
    if (tf?.saved) squadNote += ` Transferências: ${tf.saved}.`;
    if (hi) squadNote += ` Técnicos: ${hi.managers} no ranking, ${hi.seasons} temporadas de títulos.`;
  }
  if (!responses.length) {
    if (reports.length) {
      const rp = await ingestReports(ctx, league.id, reports);
      squadNote += ` Notas: ${rp.players} jogadores em ${rp.matches} partidas.`;
    }
    return { ok: true, message: `Recebido.${squadNote}` };
  }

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
  if (reports.length) {
    const rp = await ingestReports(ctx, league.id, reports);
    squadNote += ` Notas: ${rp.players} jogadores em ${rp.matches} partidas.`;
  }
  const rounds = Object.entries(world as Record<string, Any>)
    .map(([n, d]) => `${n}: ${Math.max(0, ...(d.rows || []).map((x: Any) => x.games ?? 0))} jogos`)
    .join(' · ');
  await activity(ctx, { leagueId: league.id, action: 'capture.mobile', entity: 'sm_snapshots', metadata: { responses: used, changed: [...changed] } });
  return {
    ok,
    message: ok ? `Tabela atualizada (${rounds}).${changed.size ? '' : ' Nenhuma rodada nova desde a última captura.'}${squadNote}` : 'Dados recebidos, mas a sincronização falhou. Veja em Configurações.',
  };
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
    const cl = must(await ctx.db.from('clubs').select('sm_club_id').eq('league_id', id), 'clubes') as Array<{ sm_club_id: number }>;
    const lg = must(await ctx.db.from('leagues').select('game_world_id').eq('id', id).single(), 'liga') as { game_world_id: number };
    const { count: ndiv } = await ctx.db.from('competitions').select('id', { count: 'exact', head: true }).eq('league_id', id);
    const every = Math.max(10, Math.min(240, Number((req.query as { every?: string })?.every) || 30));
    const clubs = cl.map((c) => String(c.sm_club_id));
    // os dois atalhos usam o mesmo token (gerar de novo invalida os anteriores)
    return { bookmarklet: bookmarklet(apiUrl, token, clubs), autoSync: autoSyncBookmarklet(apiUrl, token, String(lg.game_world_id), clubs, every, ndiv || 2), every };
  });

  /**
   * Script de uma leitura só, sem token: manda tudo para a caixa "Dados recebidos" (um admin aplica no app).
   * Usado pela tarefa agendada no navegador do Rafael. Não carrega segredo nenhum.
   */
  app.get('/capture/sync-script', async (req, reply) => {
    const gw = String((req.query as { gw?: string })?.gw ?? '').replace(/\D/g, '');
    if (!gw) return reply.code(400).send({ error: 'Informe o game world (gw).' });
    const lg = (await ctx.db.from('leagues').select('id').eq('game_world_id', Number(gw)).limit(1).maybeSingle()).data as { id: string } | null;
    if (!lg) return reply.code(404).send({ error: 'Liga não encontrada.' });
    const cl = must(await ctx.db.from('clubs').select('sm_club_id').eq('league_id', lg.id), 'clubes') as Array<{ sm_club_id: number }>;
    const { count: ndiv } = await ctx.db.from('competitions').select('id', { count: 'exact', head: true }).eq('league_id', lg.id);
    const apiUrl = `${req.protocol}://${req.hostname}`;
    reply.header('access-control-allow-origin', '*').header('cache-control', 'no-store').type('text/javascript; charset=utf-8');
    return autoSyncCode(apiUrl, '', gw, cl.map((c) => String(c.sm_club_id)), 0, ndiv || 2);
  });

  app.post('/capture', { bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => {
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
    const raw = arr(body?.raw).slice(0, 40) as Array<{ url?: unknown; data?: unknown }>;
    const squads = arr(body?.squads).slice(0, 40) as Array<{ club?: unknown; players?: unknown }>;
    const reports = arr(body?.reports).slice(0, 40) as Report[];
    if (!token || (!responses.length && !raw.length && !squads.length && !reports.length)) throw new HttpError(400, 'Nada para gravar.');

    const hash = sha(token);
    const leagues = must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone,capture_token_hash').not('capture_token_hash', 'is', null), 'ligas') as Array<
      LeagueRow & { capture_token_hash: string }
    >;
    const league = leagues.find((l) => {
      const h = Buffer.from(l.capture_token_hash, 'hex');
      return h.length === hash.length && timingSafeEqual(h, hash);
    });
    if (!league) throw new HttpError(401, 'Atalho inválido. Gere um novo em Configurações.');
    return ingestCapture(ctx, league, responses, raw, squads, reports);
  });

  /*
   * Caixa de entrada (sem token): o SM aberto e logado manda os dados; nada é aplicado até um admin conferir
   * o resumo no app e tocar em "Aplicar". Serve para sincronizar pelo navegador do app sem copiar atalho.
   */
  app.post('/capture/inbox', { bodyLimit: 12 * 1024 * 1024 }, async (req, reply) => {
    reply.header('access-control-allow-origin', SM_ORIGIN);
    let body: Any = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        throw new HttpError(400, 'Corpo inválido.');
      }
    }
    const responses = arr(body?.responses).slice(0, 10);
    const raw = arr(body?.raw).slice(0, 40);
    const squads = arr(body?.squads).slice(0, 40);
    const reports = arr(body?.reports).slice(0, 40);
    const gw = String(body?.gw ?? responses.map((r: Any) => r?.gwData?.setupID).find(Boolean) ?? '');
    if (!/^\d{3,12}$/.test(gw) || (!responses.length && !raw.length && !squads.length && !reports.length)) throw new HttpError(400, 'Nada para gravar.');
    const { data: league } = await ctx.db.from('leagues').select('id').eq('game_world_id', Number(gw)).maybeSingle();
    if (!league) throw new HttpError(404, 'Nenhuma liga do app com esse game world.');
    const divs: Array<[string, Any]> = [];
    for (const r of responses) {
      try {
        const p = parseLeagueResponse(r);
        if (p.world === gw) divs.push(...Object.entries(p.divs));
      } catch {
        /* resposta que não é tabela */
      }
    }
    const summary = {
      divisions: divs.map(([name, d]) => ({ name, rows: (d.rows ?? []).length, played: Math.max(0, ...(d.rows ?? []).map((x: Any) => x.games ?? 0)) })),
      raw: raw.length,
      rawUrls: (raw as Array<{ url?: unknown }>).map((x) => String(x.url ?? '').replace(/sid=[^&]+/, 'sid=…').slice(0, 160)).slice(0, 30),
      squads: squads.length,
      reports: reports.length,
    };
    must(await ctx.db.from('sm_capture_inbox').insert({ league_id: league.id, payload: { responses, raw, squads, reports }, summary }), 'caixa');
    // guarda só as 5 mais recentes
    const { data: old } = await ctx.db.from('sm_capture_inbox').select('id').eq('league_id', league.id).order('created_at', { ascending: false }).range(5, 50);
    if (old?.length) await ctx.db.from('sm_capture_inbox').delete().in('id', old.map((o) => o.id));
    return { ok: true, message: 'Recebido. Abra o app e toque em Aplicar em Ajustes › Liga.' };
  });

  app.get('/leagues/:id/capture/inbox', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'league_admin');
    const { data } = await ctx.db.from('sm_capture_inbox').select('id,summary,status,created_at,applied_at').eq('league_id', id).order('created_at', { ascending: false }).limit(5);
    return { items: data ?? [] };
  });

  app.post('/leagues/:id/capture/inbox/:iid/apply', async (req) => {
    const { id, iid } = req.params as { id: string; iid: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const row = must(await ctx.db.from('sm_capture_inbox').select('payload,status').eq('id', iid).eq('league_id', id).single(), 'captura') as { payload: Any; status: string };
    const league = must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone').eq('id', id).single(), 'liga') as LeagueRow;
    const r = await ingestCapture(ctx, league, arr(row.payload.responses), arr(row.payload.raw) as Array<{ url?: unknown; data?: unknown }>, arr(row.payload.squads) as Array<{ club?: unknown; players?: unknown }>, arr(row.payload.reports) as Report[]);
    must(await ctx.db.from('sm_capture_inbox').update({ status: 'applied', applied_at: new Date().toISOString() }).eq('id', iid), 'marcar');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'capture.inbox_apply', entity: 'sm_capture_inbox', entityId: iid });
    return r;
  });
}
