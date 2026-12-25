import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { must, type AppContext } from './context.js';
import { createArtwork, saveContent } from './content.js';
import { loadLeagueView } from './leagueView.js';
import type { LeagueRow } from './sync.js';

/** Sorteio no estilo Champions: potes por força de elenco, 2 clubes de cada pote por divisão, resultado lacrado com hash antes de abrir as bolinhas. */

export interface DrawClub { name: string; smClubId: string }
export interface DrawCoach { id: string; name: string }
export interface ExclusiveGroup { label: string; coachIds: string[]; clubIds: string[] }
export interface DrawPick { n: number; pot: number; coachId: string; coach: string; club: string; smClubId: string; division: 1 | 2 }

/** Potes padrão pela força dos elencos originais (dá para trocar no app antes de lacrar). */
/** IDs dos escudos já guardados no app, para a liga nova enquanto ela não sincroniza com o SM. */
const KNOWN_IDS: Record<string, string> = {
  'Real Madrid': '92072178', 'Manchester City': '92072062', Bayern: '92072406', 'Paris Saint-Germain': '92072353', Liverpool: '92072059', Barcelona: '92072155',
  Arsenal: '92072016', Internazionale: '92072124', Chelsea: '92072036', 'Atlético Madrid': '92072154', Dortmund: '92072407', 'AC Milan': '92072130', Juventus: '92072125',
  'SSC Napoli': '92072749', 'Newcastle United': '92072067', 'Aston Villa': '92072017', 'Tottenham Hotspur': '92072095', 'Manchester United': '92072064', 'AS Roma': '92072138', 'FC Porto': '92072239',
  // sem clube no SM ainda: selo neutro do app
  Como: '900001', Brighton: '900002',
};

export const DEFAULT_POTS: string[][] = [
  ['Real Madrid', 'Manchester City', 'Bayern', 'Paris Saint-Germain'],
  ['Liverpool', 'Barcelona', 'Arsenal', 'Internazionale'],
  ['Chelsea', 'Atlético Madrid', 'Dortmund', 'AC Milan'],
  ['Juventus', 'SSC Napoli', 'Newcastle United', 'Aston Villa'],
  ['Tottenham Hotspur', 'Manchester United', 'AS Roma', 'FC Porto'],
];

/** Gerador determinístico a partir da semente: quem tiver a semente refaz o sorteio igualzinho. */
export function seeded(seed: string): () => number {
  let counter = 0;
  let buf = Buffer.alloc(0);
  let pos = 0;
  return () => {
    if (pos + 4 > buf.length) {
      buf = createHash('sha256').update(`${seed}:${counter++}`).digest();
      pos = 0;
    }
    const v = buf.readUInt32BE(pos);
    pos += 4;
    return v / 2 ** 32;
  };
}

function shuffle<T>(arr: T[], rnd: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/**
 * Monta a ordem completa do sorteio. Pote a pote: sai a bolinha do técnico e depois a do clube.
 * Em cada pote, metade dos clubes vai para a Divisão 1 e metade para a Divisão 2.
 * `forbid` impede que um técnico reassuma clube proibido (ex.: o que o demitiu).
 */
export function drawPlan(pots: DrawClub[][], coaches: DrawCoach[], forbid: Record<string, string[]>, rnd: () => number, exclusive: ExclusiveGroup[] = []): DrawPick[] {
  const total = pots.reduce((s, p) => s + p.length, 0);
  if (total !== coaches.length) throw new HttpError(400, `São ${total} clubes nos potes e ${coaches.length} técnicos. Precisa ser o mesmo número.`);
  const allClubs = new Set(pots.flat().map((c) => c.smClubId));
  const byId = new Map(coaches.map((c) => [c.id, c]));
  const inExclusive = new Set<string>();
  for (const g of exclusive) {
    if (g.coachIds.length > g.clubIds.length) throw new HttpError(400, `O pote exclusivo "${g.label}" tem mais técnicos que clubes.`);
    for (const cid of g.coachIds) {
      if (!byId.has(cid)) throw new HttpError(400, `Técnico do pote exclusivo "${g.label}" não está na urna.`);
      if (inExclusive.has(cid)) throw new HttpError(400, 'Um técnico só pode estar em um pote exclusivo.');
      inExclusive.add(cid);
    }
    for (const k of g.clubIds) if (!allClubs.has(k)) throw new HttpError(400, `Clube do pote exclusivo "${g.label}" não está nos potes.`);
  }
  for (let attempt = 0; attempt < 2000; attempt++) {
    // 1) potes exclusivos: cada técnico vinculado sai aleatoriamente entre os clubes elegíveis do grupo
    const pre = new Map<string, DrawCoach>();
    let ok = true;
    for (const g of exclusive) {
      const clubs = shuffle(g.clubIds.filter((k) => !pre.has(k)), rnd);
      for (const cid of shuffle(g.coachIds, rnd)) {
        const bad = new Set(forbid[cid] ?? []);
        const i = clubs.findIndex((k) => !bad.has(k));
        if (i < 0) { ok = false; break; }
        pre.set(clubs.splice(i, 1)[0]!, byId.get(cid)!);
      }
      if (!ok) break;
    }
    if (!ok) continue;
    // 2) os demais técnicos vão para a urna normal, pote a pote
    const order = shuffle(coaches.filter((c) => !inExclusive.has(c.id)), rnd);
    const picks: DrawPick[] = [];
    let k = 0;
    pots.forEach((pot, pi) => {
      if (!ok) return;
      const clubs = shuffle(pot, rnd);
      const divs = shuffle(pot.map((_, i) => (i < Math.ceil(pot.length / 2) ? 1 : 2) as 1 | 2), rnd);
      const slots = clubs.map((c, i) => ({ c, d: divs[i]! }));
      for (const s of [...slots]) {
        const coach = pre.get(s.c.smClubId);
        if (!coach) continue;
        slots.splice(slots.indexOf(s), 1);
        picks.push({ n: 0, pot: pi + 1, coachId: coach.id, coach: coach.name, club: s.c.name, smClubId: s.c.smClubId, division: s.d });
      }
      const who = order.slice(k, k + slots.length);
      k += slots.length;
      for (const coach of who) {
        const bad = new Set(forbid[coach.id] ?? []);
        const idx = slots.findIndex((s) => !bad.has(s.c.smClubId));
        if (idx < 0) { ok = false; return; }
        const [s] = slots.splice(idx, 1);
        picks.push({ n: picks.length + 1, pot: pi + 1, coachId: coach.id, coach: coach.name, club: s!.c.name, smClubId: s!.c.smClubId, division: s!.d });
      }
    });
    // cerimônia: primeiro a Champions League (Divisão 1) pote a pote, depois a Europa League (Divisão 2)
    if (ok) return shuffle(picks, rnd).sort((a, b) => a.division - b.division || a.pot - b.pot).map((p, i) => ({ ...p, n: i + 1 }));
  }
  throw new HttpError(400, 'Não foi possível fazer um sorteio que respeite as proibições. Revise os potes.');
}

/** Código lacrado: publicado antes, confere depois com a semente revelada. */
export function commitOf(result: DrawPick[], seed: string, configHash?: string | null): string {
  const core = result.map((p) => [p.n, p.coachId, p.smClubId, p.division]);
  return createHash('sha256').update(`${JSON.stringify(core)}|${seed}${configHash ? `|${configHash}` : ''}`).digest('hex');
}

/** Configuração registrada antes do sorteio (participantes, clubes, potes e regras), em ordem fixa para o hash. */
export function drawConfig(d: Pick<DrawRow, 'title' | 'coaches' | 'pots' | 'forbid' | 'exclusive'>) {
  return {
    title: d.title,
    coaches: d.coaches.map((c) => ({ id: c.id, name: c.name })),
    pots: d.pots.map((p) => p.map((c) => ({ name: c.name, smClubId: c.smClubId }))),
    exclusive: (d.exclusive ?? []).map((g) => ({ label: g.label, coachIds: [...g.coachIds].sort(), clubIds: [...g.clubIds].sort() })),
    forbid: Object.keys(d.forbid ?? {}).sort().map((k) => [k, [...(d.forbid[k] ?? [])].sort()]),
  };
}
export const configHashOf = (d: Pick<DrawRow, 'title' | 'coaches' | 'pots' | 'forbid' | 'exclusive'>) => createHash('sha256').update(JSON.stringify(drawConfig(d))).digest('hex');

type DrawRow = {
  id: string; league_id: string; title: string; status: 'draft' | 'locked' | 'done'; pots: DrawClub[][]; coaches: DrawCoach[]; forbid: Record<string, string[]>;
  exclusive: ExclusiveGroup[]; config_hash: string | null; published_at: string | null;
  result: DrawPick[] | null; seed: string | null; commit: string | null; revealed: number; auto_every: number | null; revealed_at: string | null; public_token: string | null; content_id: string | null; created_at: string;
};

/** Quantas bolinhas já abriram, contando o modo automático. */
export function effectiveRevealed(d: Pick<DrawRow, 'status' | 'result' | 'revealed' | 'auto_every' | 'revealed_at'>, now = Date.now()): number {
  const total = d.result?.length ?? 0;
  if (d.status === 'done') return total;
  if (d.status !== 'locked') return 0;
  let n = d.revealed;
  if (d.auto_every && d.revealed_at) n += Math.floor((now - Date.parse(d.revealed_at)) / (d.auto_every * 1000));
  return Math.max(0, Math.min(total, n));
}

/** Regras anunciadas (cabeças de chave): técnico que só pode sair em alguns clubes, em texto para mostrar a todos. */
export function drawRules(d: Pick<DrawRow, 'pots' | 'coaches' | 'forbid' | 'exclusive'>): string[] {
  const clubs = d.pots.flat();
  const out: string[] = [];
  const nameOf = new Map(clubs.map((c) => [c.smClubId, c.name]));
  const coachOf = new Map(d.coaches.map((c) => [c.id, c.name]));
  for (const g of d.exclusive ?? []) {
    out.push(`Pote exclusivo "${g.label}": ${g.coachIds.map((x) => coachOf.get(x) ?? x).join(', ')} ${g.coachIds.length === 1 ? 'é sorteado' : 'são sorteados'} entre ${g.clubIds.map((x) => nameOf.get(x) ?? x).join(', ')}`);
  }
  for (const c of d.coaches) {
    const bad = new Set(d.forbid?.[c.id] ?? []);
    if (!bad.size) continue;
    const ok = clubs.filter((k) => !bad.has(k.smClubId)).map((k) => k.name);
    out.push(ok.length <= clubs.length / 2 ? `${c.name} só pode sair em: ${ok.join(', ')}` : `${c.name} não pode sair em: ${clubs.filter((k) => bad.has(k.smClubId)).map((k) => k.name).join(', ')}`);
  }
  return out;
}

/** Texto da chamada do sorteio para o grupo (o link de cada um vai no privado). */
export function ctaBody(title: string, total: number, when: string | undefined, publicLink: string | null, test: boolean, rules: string[] = []) {
  return [
    ...(test ? ['🧪 *TESTE* (não vale)', ''] : []),
    `🎰 *${title.toUpperCase()}*`,
    '',
    `${total} técnicos, ${total} clubes e um link para cada um. ${when ? `*${when}*` : 'Está chegando a hora'}.`,
    '',
    '📩 *Seu link chegou no privado.* Abre ele: é lá que você acompanha o sorteio ao vivo e descobre *o seu clube* quando a sua bolinha sair.',
    '',
    ...(rules.length ? ['📋 *Condições do sorteio:*', ...rules.map((r) => `• ${r}`), ''] : []),
    rules.length ? '🔐 Fora essas condições, tudo é sorteado ao acaso. Potes, técnicos e condições ficam registrados e lacrados antes de começar. Ninguém mexe, nem o ADM.' : '🔐 O resultado é lacrado antes de começar. Ninguém mexe, nem o ADM.',
    ...(publicLink ? ['', `👀 Só quer assistir? ${publicLink}`] : []),
    '',
    'Não recebeu o link? Chama o ADM aqui.',
  ].join('\n');
}

const token = () => randomBytes(12).toString('base64url');
const webLink = (t: string) => `${(process.env.WEB_ORIGIN ?? '').split(',')[0]!.trim().replace(/\/$/, '')}/#sorteio/${t}`;

export function registerSorteio(app: FastifyInstance, ctx: AppContext) {
  const leagueOf = async (id: string) => must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow;
  const load = async (leagueId: string, drawId: string) => {
    const d = (await ctx.db.from('draws').select('*').eq('id', drawId).eq('league_id', leagueId).maybeSingle()).data as DrawRow | null;
    if (!d) throw new HttpError(404, 'Sorteio não encontrado.');
    return d;
  };
  const settle = async (d: DrawRow) => {
    const n = effectiveRevealed(d);
    if (d.status === 'locked' && d.result && n >= d.result.length) {
      await ctx.db.from('draws').update({ status: 'done', revealed: n, auto_every: null }).eq('id', d.id);
      return { ...d, status: 'done' as const, revealed: n, auto_every: null };
    }
    return d;
  };
  const adminView = async (d: DrawRow) => {
    d = await settle(d);
    const { data: links } = await ctx.db.from('draw_links').select('token,coach_id,coach_name,opened_at').eq('draw_id', d.id).order('coach_name');
    const n = effectiveRevealed(d);
    return {
      id: d.id, title: d.title, status: d.status, pots: d.pots, coaches: d.coaches, commit: d.commit, total: d.result?.length ?? d.coaches.length,
      revealed: n, autoEvery: d.auto_every, picks: d.result ?? [], createdAt: d.created_at, contentId: d.content_id,
      publicLink: d.public_token ? webLink(d.public_token) : null,
      rules: drawRules(d),
      exclusive: d.exclusive ?? [],
      configHash: d.config_hash,
      published: !!d.published_at,
      links: (links ?? []).map((l) => ({ coachId: l.coach_id, coach: l.coach_name, link: webLink(l.token as string), opened: !!l.opened_at })),
    };
  };

  app.get('/leagues/:id/draws', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const { data } = await ctx.db.from('draws').select('*').eq('league_id', id).order('created_at', { ascending: false }).limit(1);
    const d = (data?.[0] as DrawRow | undefined) ?? null;
    return { draw: d ? await adminView(d) : null };
  });

  app.post('/leagues/:id/draws', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ title: z.string().trim().min(3).max(80).default('Sorteio da Champions League') }).parse(req.body ?? {});
    const { data: clubs } = await ctx.db.from('clubs').select('sm_club_id,name').eq('league_id', id);
    const { data: coaches } = await ctx.db.from('coaches').select('id,name').eq('league_id', id).eq('active', true).order('name');
    const byName = new Map((clubs?.length ? clubs : Object.entries(KNOWN_IDS).map(([name, sm_club_id]) => ({ name, sm_club_id }))).map((c) => [String(c.name), String(c.sm_club_id)]));
    const used = new Set<string>();
    const pots: DrawClub[][] = DEFAULT_POTS.map((p) => p.filter((n) => byName.has(n)).map((n) => (used.add(n), { name: n, smClubId: byName.get(n)! })));
    // clubes da liga que não estão na lista padrão vão para os potes com menos clubes
    for (const c of clubs?.length ? clubs : []) {
      if (used.has(String(c.name))) continue;
      const pot = pots.reduce((a, p) => (p.length < a.length ? p : a), pots[0]!);
      pot.push({ name: String(c.name), smClubId: String(c.sm_club_id) });
    }
    const row = must(await ctx.db.from('draws').insert({
      league_id: id, title: b.title, pots, coaches: (coaches ?? []).map((c) => ({ id: String(c.id), name: String(c.name) })), public_token: token(),
    }).select('*').single(), 'sorteio') as DrawRow;
    return { draw: await adminView(row) };
  });

  app.patch('/leagues/:id/draws/:did', async (req) => {
    const { id, did } = req.params as { id: string; did: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const d = await load(id, did);
    if (d.status !== 'draft') throw new HttpError(409, 'O sorteio já foi lacrado. Reinicie para mexer nos potes.');
    const b = z.object({
      title: z.string().trim().min(3).max(80).optional(),
      swap: z.tuple([z.string(), z.string()]).optional(),
      participants: z.array(z.string().trim().min(1).max(60)).max(64).optional(),
      exclusive: z.array(z.object({ label: z.string().trim().min(1).max(40), coachIds: z.array(z.string()).min(1).max(20), clubIds: z.array(z.string()).min(1).max(40) })).max(10).optional(),
    }).parse(req.body ?? {});
    const patch: Record<string, unknown> = {};
    if (b.title) patch.title = b.title;
    if (b.exclusive) {
      const coachIds = new Set(d.coaches.map((c) => c.id));
      const clubIds = new Set(d.pots.flat().map((c) => c.smClubId));
      const seen = new Set<string>();
      for (const g of b.exclusive) {
        if (g.coachIds.length > g.clubIds.length) throw new HttpError(400, `O pote "${g.label}" tem mais técnicos que clubes.`);
        for (const c of g.coachIds) { if (!coachIds.has(c)) throw new HttpError(400, 'Técnico não está na urna.'); if (seen.has(c)) throw new HttpError(400, 'Um técnico só pode estar em um pote exclusivo.'); seen.add(c); }
        for (const k of g.clubIds) if (!clubIds.has(k)) throw new HttpError(400, 'Clube não está nos potes.');
      }
      patch.exclusive = b.exclusive;
    }
    if (b.participants) {
      // técnicos digitados à mão (liga nova ainda sem técnicos sincronizados); mantém o id de quem já existia
      const known = new Map(d.coaches.map((c) => [c.name.toLowerCase(), c.id]));
      const seen = new Set<string>();
      patch.coaches = b.participants.filter((n) => { const k = n.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
        .map((name) => ({ id: known.get(name.toLowerCase()) ?? `n:${createHash('sha1').update(name.toLowerCase()).digest('hex').slice(0, 12)}`, name }));
    }
    if (b.swap) {
      const pots = d.pots.map((p) => [...p]);
      const find = (cid: string) => { for (let i = 0; i < pots.length; i++) { const j = pots[i]!.findIndex((c) => c.smClubId === cid); if (j >= 0) return [i, j] as const; } return null; };
      const a = find(b.swap[0]), c = find(b.swap[1]);
      if (!a || !c) throw new HttpError(400, 'Clube não está nos potes.');
      const tmp = pots[a[0]]![a[1]]!;
      pots[a[0]]![a[1]] = pots[c[0]]![c[1]]!;
      pots[c[0]]![c[1]] = tmp;
      patch.pots = pots;
    }
    const row = must(await ctx.db.from('draws').update(patch).eq('id', did).select('*').single(), 'sorteio') as DrawRow;
    return { draw: await adminView(row) };
  });

  app.post('/leagues/:id/draws/:did/action', async (req) => {
    const { id, did } = req.params as { id: string; did: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ action: z.enum(['lock', 'publish', 'reveal', 'auto', 'pause', 'all', 'reset']), every: z.number().int().min(3).max(120).default(8) }).parse(req.body ?? {});
    let d = await settle(await load(id, did));
    const now = new Date().toISOString();
    const n = effectiveRevealed(d);
    let patch: Record<string, unknown> = {};
    if (b.action === 'lock') {
      if (d.status !== 'draft') throw new HttpError(409, 'Esse sorteio já foi lacrado.');
      const seed = randomBytes(16).toString('hex');
      const result = drawPlan(d.pots, d.coaches, d.forbid ?? {}, seeded(seed), d.exclusive ?? []);
      const configHash = configHashOf(d);
      patch = { status: 'locked', result, seed, config_hash: configHash, commit: commitOf(result, seed, configHash), revealed: 0, auto_every: null, revealed_at: now, published_at: null };
      const { data: have } = await ctx.db.from('draw_links').select('coach_id').eq('draw_id', did);
      const exists = new Set((have ?? []).map((l) => String(l.coach_id)));
      const fresh = d.coaches.filter((c) => !exists.has(c.id)).map((c) => ({ token: token(), draw_id: did, coach_id: c.id, coach_name: c.name }));
      if (fresh.length) must(await ctx.db.from('draw_links').insert(fresh).select('token'), 'links');
    } else {
      if (d.status === 'draft' && b.action !== 'reset') throw new HttpError(409, 'Lacre o sorteio antes de abrir as bolinhas.');
      if (b.action === 'reset' && d.published_at) throw new HttpError(409, 'O código já foi publicado para os técnicos. Depois disso o sorteio não pode ser refeito nem alterado.');
      if (b.action === 'publish') patch = { published_at: d.published_at ?? now };
      if (b.action === 'reveal') patch = { revealed: Math.min(n + 1, d.result?.length ?? 0), revealed_at: now };
      if (b.action === 'auto') patch = { revealed: n, auto_every: b.every, revealed_at: now };
      if (b.action === 'pause') patch = { revealed: n, auto_every: null, revealed_at: now };
      if (b.action === 'all') patch = { revealed: d.result?.length ?? 0, auto_every: null, revealed_at: now, status: 'done' };
      if (b.action === 'reset') patch = { status: 'draft', result: null, seed: null, commit: null, config_hash: null, revealed: 0, auto_every: null, revealed_at: null, content_id: null };
    }
    d = must(await ctx.db.from('draws').update(patch).eq('id', did).select('*').single(), 'sorteio') as DrawRow;
    return { draw: await adminView(d) };
  });

  /** Post final para a Fila: texto com as duas divisões e arte. */
  app.post('/leagues/:id/draws/:did/post', async (req) => {
    const { id, did } = req.params as { id: string; did: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const d = await settle(await load(id, did));
    if (d.status !== 'done' || !d.result) throw new HttpError(409, 'Abra todas as bolinhas antes de gerar o post.');
    const league = await leagueOf(id);
    const line = (p: DrawPick) => `• ${p.club} — @${p.coach}`;
    const div = (k: 1 | 2) => d.result!.filter((p) => p.division === k).sort((a, b) => a.pot - b.pot);
    const body = [
      `🎰 *${d.title.toUpperCase()}*`,
      '',
      'As bolinhas abriram. Agora não tem choro: cada um com o clube que o destino deu.',
      '',
      '🥇 *DIVISÃO 1 · CHAMPIONS LEAGUE*',
      ...div(1).map(line),
      '',
      '🥈 *DIVISÃO 2 · EUROPA LEAGUE*',
      ...div(2).map(line),
      '',
      `🔐 Código lacrado antes do sorteio: ${d.commit!.slice(0, 12)}… (confere no link)`,
      '',
      'Quem saiu no lucro e quem já está pedindo música no Fantástico? 👇',
    ].join('\n');
    const saved = await saveContent(ctx, league, {
      program: 'sorteio', scope: {}, tone: 'provocativo', title: d.title, body,
      data: { plain: true, sorteio: { title: d.title, picks: d.result }, topic: { key: `sorteio:${d.id}`, title: d.title, kind: 'sorteio', coachIds: [] } },
      missing: [], actorId: u.id,
    });
    await ctx.db.from('draws').update({ content_id: saved.id }).eq('id', did);
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league)).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });

  /** Chamada para o grupo: avisa que cada técnico recebeu o próprio link e precisa abrir para ver o sorteio e o seu clube. */
  app.post('/leagues/:id/draws/:did/cta', async (req) => {
    const { id, did } = req.params as { id: string; did: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z.object({ when: z.string().trim().max(60).optional(), test: z.boolean().default(false) }).parse(req.body ?? {});
    const d = await load(id, did);
    const league = await leagueOf(id);
    const total = d.coaches.length || d.pots.reduce((n, p) => n + p.length, 0);
    const body = ctaBody(d.title, total, b.when, d.public_token ? webLink(d.public_token) : null, b.test, drawRules(d));
    const saved = await saveContent(ctx, league, {
      program: 'sorteio', scope: {}, tone: 'provocativo', title: `${b.test ? 'TESTE · ' : ''}Chamada · ${d.title}`, body,
      data: { plain: true, mentionAll: true, division: '1', sorteioCta: { title: d.title, total, when: b.when ?? null, test: b.test } },
      missing: [], actorId: u.id,
    });
    const art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false }).catch(() => null))?.signedUrl ?? null;
    return { id: saved.id, body, art };
  });

  // ——— página pública (link de cada técnico ou link geral) ———
  app.get('/public/sorteio/:token', async (req) => {
    const { token: t } = req.params as { token: string };
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(t)) throw new HttpError(404, 'Link de sorteio inválido.');
    const link = (await ctx.db.from('draw_links').select('token,draw_id,coach_id,coach_name,opened_at').eq('token', t).maybeSingle()).data as { draw_id: string; coach_id: string; coach_name: string; opened_at: string | null } | null;
    const drawId = link?.draw_id ?? ((await ctx.db.from('draws').select('id').eq('public_token', t).maybeSingle()).data?.id as string | undefined);
    if (!drawId) throw new HttpError(404, 'Esse sorteio não existe mais.');
    let d = (await ctx.db.from('draws').select('*').eq('id', drawId).single()).data as DrawRow;
    d = await settle(d);
    if (link && !link.opened_at) await ctx.db.from('draw_links').update({ opened_at: new Date().toISOString() }).eq('token', t);
    const n = effectiveRevealed(d);
    const picks = (d.result ?? []).slice(0, n);
    const drawn = new Set(picks.map((p) => p.smClubId));
    const drawnCoach = new Set(picks.map((p) => p.coachId));
    const mine = link ? picks.find((p) => p.coachId === link.coach_id) ?? null : null;
    const nextIn = d.status === 'locked' && d.auto_every && d.revealed_at
      ? Math.max(0, d.auto_every * 1000 - ((Date.now() - Date.parse(d.revealed_at)) % (d.auto_every * 1000)))
      : null;
    const done = d.status === 'done';
    const branding = ((await ctx.db.from('leagues').select('branding').eq('id', d.league_id).maybeSingle()).data?.branding ?? null) as { theme?: string } | null;
    return {
      theme: branding?.theme ?? null,
      title: d.title, status: d.status, total: d.result?.length ?? d.coaches.length, revealed: n, nextIn,
      pots: d.pots.map((p) => p.map((c) => ({ ...c, drawn: drawn.has(c.smClubId) }))),
      coaches: d.coaches.map((c) => ({ name: c.name, drawn: drawnCoach.has(c.id), me: link?.coach_id === c.id })),
      picks,
      me: link ? { name: link.coach_name, pick: mine } : null,
      commit: d.commit,
      configHash: d.config_hash,
      published: !!d.published_at,
      rules: drawRules(d),
      seed: done ? d.seed : null,
      // confere as duas coisas: a configuração registrada não mudou e o resultado é o que foi lacrado
      verified: done && d.result && d.seed ? (!d.config_hash || configHashOf(d) === d.config_hash) && commitOf(d.result, d.seed, d.config_hash) === d.commit : null,
      // dados para qualquer um refazer a conta fora do app
      verify: done ? { config: drawConfig(d), result: (d.result ?? []).map((p) => [p.n, p.coachId, p.smClubId, p.division]), seed: d.seed, configHash: d.config_hash, commit: d.commit } : null,
    };
  });
}
