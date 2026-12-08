import { createHash } from 'node:crypto';
import { extractContacts, parseSnapshot, SnapshotError, type DivisionView, type LeagueView, parseMarket } from '@sm/core';
import { activity, must, type AppContext } from './context.js';
import { encrypt, phoneToJid } from './crypto.js';

export interface LeagueRow {
  id: string;
  name: string;
  game_world_id: number;
  season: number;
  timezone: string;
}

const chunk = <T,>(arr: T[], n = 500): T[][] => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

async function upsert<T extends Record<string, unknown>>(ctx: AppContext, table: string, rows: T[], onConflict: string, select = 'id'): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (const part of chunk(rows)) {
    if (!part.length) continue;
    const res = await ctx.db.from(table).upsert(part as never, { onConflict }).select(select);
    out.push(...must(res as { data: Array<Record<string, unknown>> | null; error: { message: string } | null }, `upsert ${table}`));
  }
  return out;
}

/** Grava uma divisão normalizada. Idempotente: pode rodar a cada captura sem duplicar nada. */
async function writeDivision(ctx: AppContext, league: LeagueRow, div: DivisionView, clubIds: Map<string, string>, now: string) {
  const [comp] = await upsert(
    ctx,
    'competitions',
    [{ league_id: league.id, type: 'league', name: div.name, division: div.name, season: league.season, source: 'extension', synced_at: now }],
    'league_id,name,season',
  );
  const competitionId = comp!.id as string;

  // Rodadas
  const roundNums = [...new Set(div.matches.map((m) => m.round))].filter((r) => r > 0);
  const roundRows = roundNums.map((n) => {
    const ms = div.matches.filter((m) => m.round === n);
    const date = ms.map((m) => m.date).filter(Boolean).sort()[0] ?? null;
    return {
      league_id: league.id,
      competition_id: competitionId,
      number: n,
      scheduled_at: date ? `${date}T12:00:00Z` : null,
      status: ms.every((m) => m.played) ? 'finished' : 'scheduled',
    };
  });
  const rounds = await upsert(ctx, 'rounds', roundRows, 'competition_id,number', 'id,number');
  const roundId = new Map(rounds.map((r) => [r.number as number, r.id as string]));

  // Jogos
  const matchRows = div.matches
    .filter((m) => roundId.has(m.round) && clubIds.has(m.homeId) && clubIds.has(m.awayId))
    .map((m) => ({
      league_id: league.id,
      round_id: roundId.get(m.round)!,
      sm_match_id: Number(m.smId),
      round_number: m.round,
      match_date: m.date,
      home_club_id: clubIds.get(m.homeId)!,
      away_club_id: clubIds.get(m.awayId)!,
      home_goals: m.homeGoals,
      away_goals: m.awayGoals,
      status: m.played ? 'finished' : 'scheduled',
      played_at: m.played && m.date ? `${m.date}T12:00:00Z` : null,
    }));
  const matches = await upsert(ctx, 'matches', matchRows, 'league_id,sm_match_id', 'id,sm_match_id');
  const matchId = new Map(matches.map((r) => [String(r.sm_match_id), r.id as string]));

  // Jogadores
  const playerRows = div.players.map((p) => ({
    league_id: league.id,
    club_id: p.smClubId ? clubIds.get(p.smClubId) ?? null : null,
    sm_player_id: Number(p.smId),
    name: p.name,
    games: p.games,
    goals: p.goals,
    rating: p.rating,
    synced_at: now,
  }));
  await upsert(ctx, 'players', playerRows, 'league_id,sm_player_id');

  // Gols (substitui os eventos dos jogos disputados)
  const played = div.matches.filter((m) => m.played && matchId.has(m.smId));
  const ids = played.map((m) => matchId.get(m.smId)!);
  for (const part of chunk(ids, 100)) {
    must(await ctx.db.from('match_events').delete().in('match_id', part).eq('type', 'goal'), 'limpar gols');
  }
  const goals = played.flatMap((m) =>
    m.goals.map((g) => ({
      league_id: league.id,
      match_id: matchId.get(m.smId)!,
      type: 'goal',
      minute: g.minute,
      player_name: g.player,
      club_id: clubIds.get(g.smClubId) ?? null,
    })),
  );
  for (const part of chunk(goals)) if (part.length) must(await ctx.db.from('match_events').insert(part), 'inserir gols');

  // Classificação atual + histórico (uma linha por clube por rodada)
  const snaps = [...div.history.map((h) => ({ round: h.round, rows: h.standings })), { round: Math.max(0, ...div.standings.map((r) => r.played)), rows: div.standings }];
  const standingRows = snaps.flatMap((s) =>
    s.rows
      .filter((r) => clubIds.has(r.smClubId))
      .map((r) => ({
        league_id: league.id,
        competition_id: competitionId,
        round_number: s.round,
        club_id: clubIds.get(r.smClubId)!,
        position: r.position,
        played: r.played,
        won: r.won,
        drawn: r.drawn,
        lost: r.lost,
        gf: r.gf,
        ga: r.ga,
        points: r.points,
        form: r.form.join(''),
      })),
  );
  // a última versão de cada (rodada, clube) vence
  const dedup = new Map(standingRows.map((r) => [`${r.round_number}:${r.club_id}`, r]));
  await upsert(ctx, 'standings', [...dedup.values()], 'competition_id,round_number,club_id');

  return { matches: matchRows.length, players: playerRows.length, goals: goals.length, standings: dedup.size };
}

async function writeCoaches(ctx: AppContext, league: LeagueRow, view: LeagueView, payload: unknown, clubIds: Map<string, string>) {
  if (!view.coaches.length) return 0;
  const coaches = await upsert(
    ctx,
    'coaches',
    view.coaches.map((c) => ({ league_id: league.id, name: c.name })),
    'league_id,name',
    'id,name',
  );
  const coachId = new Map(coaches.map((c) => [c.name as string, c.id as string]));
  const tenures = view.coaches
    .filter((c) => c.smClubId && clubIds.has(c.smClubId))
    .map((c) => ({ league_id: league.id, coach_id: coachId.get(c.name)!, club_id: clubIds.get(c.smClubId!)!, season: league.season }));
  await upsert(ctx, 'club_tenures', tenures, 'coach_id,season');

  const contacts = extractContacts(payload)
    .map((c) => ({ coach: coachId.get(c.name), jid: phoneToJid(c.contact) }))
    .filter((c): c is { coach: string; jid: string } => !!c.coach && !!c.jid);
  if (contacts.length) {
    // insere só contatos novos; não sobrescreve consentimento/opt-out já registrados
    const existing = must(await ctx.db.from('coach_contacts').select('coach_id').in('coach_id', contacts.map((c) => c.coach)), 'contatos');
    const have = new Set((existing as Array<{ coach_id: string }>).map((r) => r.coach_id));
    const fresh = contacts.filter((c) => !have.has(c.coach)).map((c) => ({ coach_id: c.coach, league_id: league.id, whatsapp_jid: encrypt(c.jid, ctx.env.APP_ENCRYPTION_KEY) }));
    if (fresh.length) must(await ctx.db.from('coach_contacts').insert(fresh), 'inserir contatos');
  }
  return coaches.length;
}

/**
 * Lê os snapshots que a extensão grava em sm_snapshots e normaliza nas tabelas do SM Insider.
 * Só processa snapshots mais novos que o cursor, então pode rodar a cada poucos minutos.
 */
export async function syncLeague(ctx: AppContext, league: LeagueRow, opts: { force?: boolean; actorId?: string } = {}) {
  const gw = String(league.game_world_id);
  const cursors = must(await ctx.db.from('sync_cursors').select('source_user_id,last_snapshot_at').eq('league_id', league.id), 'cursores') as Array<{ source_user_id: string; last_snapshot_at: string | null }>;
  const cursorOf = new Map(cursors.map((c) => [c.source_user_id, c.last_snapshot_at]));

  // Lista leve (sem payload). O filtro pela chave numérica do game world é feito aqui no código:
  // no PostgREST, "payload->db->468069" seria lido como índice de array.
  const heads = must(await ctx.db.from('sm_snapshots').select('user_id,updated_at').order('updated_at', { ascending: true }), 'snapshots') as Array<{
    user_id: string;
    updated_at: string;
  }>;

  const results: Array<Record<string, unknown>> = [];
  for (const h of heads) {
    const last = cursorOf.get(h.user_id);
    if (!opts.force && last && new Date(last) >= new Date(h.updated_at)) continue;
    const full = must(await ctx.db.from('sm_snapshots').select('user_id,updated_at,payload').eq('user_id', h.user_id).single(), 'snapshot') as {
      user_id: string;
      updated_at: string;
      payload: { db?: Record<string, unknown> } | null;
    };
    if (!full.payload?.db?.[gw]) continue;
    const s = full;

    const hash = createHash('sha256').update(JSON.stringify((s.payload as { db?: Record<string, unknown> })?.db?.[gw] ?? null)).digest('hex').slice(0, 16);
    const run = must(await ctx.db.from('sync_runs').insert({ league_id: league.id, source: 'extension', entity: 'snapshot', payload_hash: hash, status: 'running' }).select('id').single(), 'sync_run') as { id: string };
    try {
      const view = parseSnapshot(s.payload, gw);
      const now = new Date().toISOString();
      const clubRows = view.divisions.flatMap((d) => d.standings.map((r) => ({ league_id: league.id, sm_club_id: Number(r.smClubId), name: r.name, division: d.name, source: 'extension', synced_at: now })));
      const clubs = await upsert(ctx, 'clubs', clubRows, 'league_id,sm_club_id', 'id,sm_club_id');
      const clubIds = new Map(clubs.map((c) => [String(c.sm_club_id), c.id as string]));

      const counts: Record<string, number> = { clubs: clubs.length, divisions: view.divisions.length };
      for (const d of view.divisions) {
        const c = await writeDivision(ctx, league, d, clubIds, now);
        for (const [k, v] of Object.entries(c)) counts[k] = (counts[k] ?? 0) + v;
      }
      counts.coaches = await writeCoaches(ctx, league, view, s.payload, clubIds);
      // mercado: transferências que envolvem clubes da liga
      const market = parseMarket(s.payload, gw, view);
      if (market.length) {
        await upsert(
          ctx,
          'transfers',
          market.map((t) => ({
            league_id: league.id,
            sm_ref: t.id,
            player_name: t.player,
            from_club_id: t.fromId ? clubIds.get(t.fromId) ?? null : null,
            to_club_id: t.toId ? clubIds.get(t.toId) ?? null : null,
            from_name: t.fromName,
            to_name: t.toName,
            fee: t.amount,
            market_value: t.value,
            rating_at: t.rating,
            age_at: t.age,
            offers: t.offers,
            status: t.status,
            deal_date: t.date,
          })),
          'league_id,sm_ref',
        );
        counts.transfers = market.length;
      }

      must(await ctx.db.from('sync_runs').update({ status: 'success', counts, finished_at: new Date().toISOString() }).eq('id', run.id), 'sync_run ok');
      must(await ctx.db.from('sync_cursors').upsert({ league_id: league.id, source_user_id: s.user_id, last_snapshot_at: s.updated_at }, { onConflict: 'league_id,source_user_id' }), 'cursor');
      await activity(ctx, { leagueId: league.id, actorId: opts.actorId, action: 'sync.success', entity: 'sync_runs', entityId: run.id, metadata: counts });
      results.push({ run: run.id, status: 'success', counts });
    } catch (e) {
      const msg = e instanceof SnapshotError ? e.message : `Erro ao normalizar: ${(e as Error).message}`;
      await ctx.db.from('sync_runs').update({ status: 'error', error: msg, finished_at: new Date().toISOString() }).eq('id', run.id);
      await activity(ctx, { leagueId: league.id, actorId: opts.actorId, action: 'sync.error', entity: 'sync_runs', entityId: run.id, metadata: { error: msg } });
      ctx.log.error({ league: league.name, err: msg }, 'sincronização falhou');
      results.push({ run: run.id, status: 'error', error: msg });
    }
  }
  if (results.some((r) => r.status === 'success')) {
    try {
      const { autoPosJogo } = await import('./posJogo.js');
      await autoPosJogo(ctx, league);
    } catch (e) {
      ctx.log.error({ err: (e as Error).message }, 'pós-jogo automático falhou');
    }
    try {
      const { autoMemes } = await import('./memefab.js');
      await autoMemes(ctx, league);
    } catch (e) {
      ctx.log.error({ err: (e as Error).message }, 'memes automáticos falharam');
    }
  }
  return results;
}

export async function syncAll(ctx: AppContext) {
  const leagues = must(await ctx.db.from('leagues').select('id,name,game_world_id,season,timezone'), 'ligas') as LeagueRow[];
  for (const l of leagues) await syncLeague(ctx, l);
}
