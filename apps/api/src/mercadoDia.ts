import { createHash, randomUUID } from 'node:crypto';
import { zonedParts } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { createArtwork, saveContent } from './content.js';
import { loadLeagueView } from './leagueView.js';
import { must, type AppContext } from './context.js';
import { gptJson, gptTextReady, strayNumbers } from './gptText.js';
import type { LeagueRow } from './sync.js';
import type { IncomingMessage } from './whatsapp/types.js';

/*
 * Mercado do Dia: no Donos da Bola o mercado anda no grupo antes de fechar no jogo.
 * Com a opção ligada na liga, o app guarda só as mensagens com cara de negociação
 * (vendo, procuro, troco, proposta…), ignora quem pediu para não participar e apaga
 * tudo com mais de 7 dias. No fim do dia, vira um resumo que passa pela Fila.
 */

const KEEP_DAYS = 7;

/** Palavras de negociação. Conversa comum (resultado, zoeira) não entra. */
/** Palavras de negociação (o texto é comparado sem acento). Conversa comum (resultado, zoeira) não entra. */
export const MARKET_TALK =
  /\b(vend[oaei]\w*|compr[oaei]\w*|procur\w*|busc[oa]\w*|troc[oa]\w*|trocar|troquei|negoci\w*|propost\w*|ofert\w*|aceit\w*|interess\w*|libero|liberad[oa]|emprest\w*|leilao|disponive(l|is)|a venda|mercado|contrat\w*|fech(ei|ou|ado|amos|ar)|acert\w*|quem quer|alguem quer|pago|paga|recus\w*|sondag\w*|clausula|multa|reforc\w*|precis[oa] de|chega(ndo|m|ram|ou)?|chegou|saiu|sairam|oficial|e do|pra negocios|para negocios|elenco)\b/i;

const plain = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function looksLikeMarket(text: string): boolean {
  const t = text.trim();
  if (t.length < 8 || t.length > 1500) return false;
  return MARKET_TALK.test(plain(t));
}

const leagueFlag = new Map<string, { at: number; on: boolean }>();
async function talkEnabled(ctx: AppContext, leagueId: string): Promise<boolean> {
  const c = leagueFlag.get(leagueId);
  if (c && Date.now() - c.at < 60_000) return c.on;
  const { data } = await ctx.db.from('leagues').select('market_talk').eq('id', leagueId).maybeSingle();
  const on = Boolean(data?.market_talk);
  leagueFlag.set(leagueId, { at: Date.now(), on });
  return on;
}

/** Texto das artes de anúncio (reforço, troca, lista de venda) lido pelo GPT. Meme, figurinha e print de jogo voltam vazios. */
export async function readMarketImage(ctx: AppContext, leagueId: string, img: NonNullable<IncomingMessage['image']>, caption: string): Promise<string> {
  if (!gptTextReady().ok || (img.size && img.size > 6_000_000)) return '';
  const buf = await img.download();
  if (!buf || buf.length > 6_000_000) return '';
  const { data } = await gptJson<{ mercado?: boolean; texto?: string }>(ctx, leagueId, {
    purpose: 'mercado-imagem',
    maxTokens: 500,
    instructions:
      'Você lê imagens enviadas num grupo de WhatsApp de uma liga de Soccer Manager. Diga se a imagem é um anúncio de mercado (novo reforço, contratação, troca, pré-contrato, renovação, lista de jogadores à venda ou negociáveis) e transcreva só os fatos escritos nela, em português, numa ou duas frases: clube, jogadores (nome como está escrito), tipo do negócio, valores e datas que aparecem. Não invente nada que não esteja escrito na imagem. Se não for anúncio de mercado (meme, figurinha, print de resultado, foto qualquer), devolva mercado false e texto vazio. Formato: {"mercado": true|false, "texto": "..."}',
    input: caption ? `Legenda da mensagem: ${caption.slice(0, 400)}` : 'Mensagem sem legenda.',
    images: [`data:${img.mime.split(';')[0] || 'image/jpeg'};base64,${buf.toString('base64')}`],
  });
  return data.mercado && data.texto ? String(data.texto).replace(/\s+/g, ' ').trim().slice(0, 700) : '';
}

/** Chamado pela captura do grupo (resenha.ts) para cada mensagem de um grupo que o app escuta. */
export async function captureMarketTalk(ctx: AppContext, group: { id: string; league_id: string }, m: IncomingMessage, who: { coachId: string; optOut: boolean } | undefined) {
  if (who?.optOut || !m.messageId) return;
  // arte de anúncio: só de técnico vinculado (é o anúncio oficial do clube) e em segundo plano, para não segurar o resto da captura
  if (m.image && who?.coachId) {
    if (!(await talkEnabled(ctx, group.league_id))) return;
    void readMarketImage(ctx, group.league_id, m.image, m.text)
      .then((t) => {
        const full = t ? `${m.text ? `${m.text}\n\n` : ''}[texto da imagem] ${t}` : m.text;
        return looksLikeMarket(full) ? saveTalk(ctx, group, m, who, full) : undefined;
      })
      .catch(async (e) => {
        ctx.log.warn({ err: (e as Error).message }, 'falha ao ler imagem de anúncio');
        if (looksLikeMarket(m.text)) await saveTalk(ctx, group, m, who, m.text);
      });
    return;
  }
  if (!looksLikeMarket(m.text)) return;
  if (!(await talkEnabled(ctx, group.league_id))) return;
  await saveTalk(ctx, group, m, who, m.text);
}

async function saveTalk(ctx: AppContext, group: { id: string; league_id: string }, m: IncomingMessage, who: { coachId: string; optOut: boolean } | undefined, text: string) {
  const jid = m.senderJid.replace(/:\d+@/, '@');
  const { error } = await ctx.db.from('wa_market_talk').upsert(
    {
      league_id: group.league_id,
      group_id: group.id,
      coach_id: who?.coachId ?? null,
      sender_hash: createHash('sha256').update(jid).digest('hex').slice(0, 24),
      sender_name: (m.senderName ?? '').trim().slice(0, 60) || null,
      wa_message_id: m.messageId,
      text: text.slice(0, 2200),
      received_at: m.at.toISOString(),
    },
    { onConflict: 'group_id,wa_message_id', ignoreDuplicates: true },
  );
  if (error) ctx.log.warn({ err: error.message }, 'falha ao guardar anúncio de mercado');
  await ctx.db.from('wa_market_talk').delete().eq('league_id', group.league_id).lt('received_at', new Date(Date.now() - KEEP_DAYS * 86400_000).toISOString());
}

type TalkRow = { coach_id: string | null; sender_hash: string; sender_name: string | null; text: string; received_at: string };
type Person = { key: string; name: string; club: string | null; clubId?: string | null; tag: string | null };

/** Anúncios do dia (no fuso da liga) e quem falou. */
async function loadDay(ctx: AppContext, league: LeagueRow, date?: string) {
  const day = date ?? zonedParts(new Date(), league.timezone).date;
  const since = new Date(new Date(`${day}T00:00:00Z`).getTime() - 30 * 3600_000).toISOString();
  const rows = (must(await ctx.db.from('wa_market_talk').select('coach_id,sender_hash,sender_name,text,received_at').eq('league_id', league.id).gte('received_at', since).order('received_at').limit(600), 'anúncios') as TalkRow[]).filter(
    (r) => zonedParts(new Date(r.received_at), league.timezone).date === day,
  );
  const coachIds = [...new Set(rows.map((r) => r.coach_id).filter(Boolean))] as string[];
  const coaches = coachIds.length ? (must(await ctx.db.from('coaches').select('id,name,active').in('id', coachIds), 'técnicos') as Array<{ id: string; name: string; active: boolean | null }>) : [];
  const tenures = coachIds.length ? (must(await ctx.db.from('club_tenures').select('coach_id,clubs(name,sm_club_id)').eq('league_id', league.id).is('ended_at', null).in('coach_id', coachIds), 'clubes') as unknown as Array<{ coach_id: string; clubs: { name: string; sm_club_id: string | null } | null }>) : [];
  const people = new Map<string, Person>();
  for (const r of rows) {
    const key = r.coach_id ?? r.sender_hash;
    if (people.has(key)) continue;
    const c = r.coach_id ? coaches.find((x) => x.id === r.coach_id) : undefined;
    const t = r.coach_id ? tenures.find((x) => x.coach_id === r.coach_id)?.clubs : null;
    people.set(key, { key: `P${people.size + 1}`, name: c?.name ?? r.sender_name ?? 'Alguém do grupo', club: t?.name ?? null, clubId: t?.sm_club_id ? String(t.sm_club_id) : null, tag: c && c.active !== false ? `@${c.name}` : null });
  }
  return { day, rows, people };
}

const KINDS = ['vende', 'procura', 'troca', 'negociando', 'fechado', 'recusa'] as const;
type Kind = (typeof KINDS)[number];
const KIND_HEAD: Record<Kind, string> = {
  vende: '📤 *NA VITRINE*',
  procura: '🔎 *PROCURANDO REFORÇO*',
  troca: '🔄 *TROCA NA MESA*',
  negociando: '🤝 *NEGOCIANDO*',
  fechado: '✅ *ACERTADO NO GRUPO* _(falta sair no jogo)_',
  recusa: '🚫 *PROPOSTA RECUSADA*',
};
type Item = { p: string; kind: Kind; text: string };

const dayLabel = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!, 12)).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
};

/** Monta a mensagem a partir dos itens (o texto final é sempre do app, nunca solto do GPT). */
export function composeMarketDay(day: string, items: Item[], people: Person[], closer: string | null, leagueName = 'Donos da Bola'): string {
  const byKey = new Map(people.map((p) => [p.key, p]));
  const who = (k: string) => {
    const p = byKey.get(k);
    if (!p) return 'Alguém do grupo';
    return `${p.tag ?? `*${p.name}*`}${p.club ? ` (${p.club})` : ''}`;
  };
  const parts = [`💰 *MERCADO DO DIA | ${leagueName.toUpperCase()}*\n_${dayLabel(day)} · o que rolou de negociação no grupo_`];
  for (const k of KINDS) {
    const list = items.filter((i) => i.kind === k);
    if (list.length) parts.push(`${KIND_HEAD[k]}\n${list.map((i) => `• ${who(i.p)}: ${i.text}`).join('\n')}`);
  }
  parts.push(`💬 ${closer || `E aí, quem vai fechar primeiro? O mercado não dorme no ${leagueName}.`}`);
  return parts.join('\n\n');
}

export type MarketPoll = { question: string; options: string[] };

/** Enquete sugerida: os clubes que mais mexeram no mercado do dia (fechados primeiro), até 12. */
export function suggestMarketPoll(items: Item[], people: Person[]): MarketPoll | null {
  const byKey = new Map(people.map((p) => [p.key, p]));
  const label = (k: string) => {
    const p = byKey.get(k);
    return p ? (p.club ?? p.name) : null;
  };
  const order = [...items].sort((a, b) => Number(b.kind === 'fechado') - Number(a.kind === 'fechado'));
  const options: string[] = [];
  for (const i of order) {
    const l = label(i.p)?.slice(0, 100);
    if (l && !options.some((o) => o.toLowerCase() === l.toLowerCase())) options.push(l);
  }
  if (options.length < 2) return null;
  return { question: 'Quem fez o melhor mercado do dia?', options: options.slice(0, 12) };
}

/** Sem GPT: um item por pessoa, com o primeiro anúncio dela (encurtado). */
function fallbackItems(rows: TalkRow[], people: Map<string, Person>): Item[] {
  const seen = new Map<string, Item>();
  for (const r of rows) {
    const p = people.get(r.coach_id ?? r.sender_hash)!;
    if (seen.has(p.key)) continue;
    const t = r.text.replace(/\s+/g, ' ').trim();
    seen.set(p.key, { p: p.key, kind: 'negociando', text: t.length > 140 ? `${t.slice(0, 137)}…` : t });
  }
  return [...seen.values()].slice(0, 15);
}

export function registerMercadoDia(app: FastifyInstance, ctx: AppContext) {
  const leagueOf = async (id: string) => must(await ctx.db.from('leagues').select('*').eq('id', id).single(), 'liga') as LeagueRow & { market_talk?: boolean };

  /** Situação: opção ligada, grupo escutado e os anúncios de hoje. */
  app.get('/leagues/:id/mercado-do-dia', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const league = await leagueOf(id);
    const groups = must(await ctx.db.from('wa_groups').select('name,listen,kind').eq('league_id', id), 'grupos') as Array<{ name: string; listen: boolean | null; kind: string }>;
    const { day, rows, people } = await loadDay(ctx, league);
    const byKey = new Map([...people.entries()]);
    return {
      enabled: Boolean(league.market_talk),
      listening: groups.filter((g) => g.listen).map((g) => g.name),
      day,
      count: rows.length,
      people: people.size,
      senders: [...people.entries()].map(([k, p]) => ({ k, name: p.name, club: p.club, clubId: p.clubId ?? null, linked: !rows.find((r) => (r.coach_id ?? r.sender_hash) === k)?.coach_id ? false : true, count: rows.filter((r) => (r.coach_id ?? r.sender_hash) === k).length })),
      items: rows.slice(-40).reverse().map((r) => {
        const p = byKey.get(r.coach_id ?? r.sender_hash)!;
        return { at: r.received_at, name: p.name, club: p.club, text: r.text };
      }),
    };
  });

  app.patch('/leagues/:id/mercado-do-dia', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'league_admin');
    const b = z.object({ enabled: z.boolean() }).parse(req.body);
    must(await ctx.db.from('leagues').update({ market_talk: b.enabled }).eq('id', id).select('id'), 'liga');
    leagueFlag.delete(id);
    if (!b.enabled) await ctx.db.from('wa_market_talk').delete().eq('league_id', id);
    return { enabled: b.enabled };
  });

  /** Monta o resumo do dia e salva como rascunho na Fila. */
  app.post('/leagues/:id/mercado-do-dia', async (req) => {
    const { id } = req.params as { id: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'editor');
    const b = z
      .object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        /** quem entra no resumo (chave do remetente: id do técnico ou hash do número) */
        include: z.array(z.string().max(64)).max(60).optional(),
        /** remetente cujo clube vai em destaque na arte */
        highlight: z.string().max(64).nullable().optional(),
        /** remetente → técnico da liga (corrige quem anunciou e o clube vinculado) */
        links: z.record(z.string().max(64), z.string().uuid()).optional(),
      })
      .parse(req.body ?? {});
    const league = await leagueOf(id);
    const loaded = await loadDay(ctx, league, b.date);
    const { day, people } = loaded;
    let rows = loaded.rows;
    for (const [k, coachId] of Object.entries(b.links ?? {})) {
      const p = people.get(k);
      if (!p) continue;
      const c = (await ctx.db.from('coaches').select('id,name,active,league_id').eq('id', coachId).maybeSingle()).data as { id: string; name: string; active: boolean | null; league_id: string } | null;
      if (!c || c.league_id !== id) throw new HttpError(400, 'Técnico não é desta liga.');
      const t = (await ctx.db.from('club_tenures').select('clubs(name,sm_club_id)').eq('league_id', id).eq('coach_id', coachId).is('ended_at', null).maybeSingle()).data as unknown as { clubs: { name: string; sm_club_id: string | null } | null } | null;
      people.set(k, { key: p.key, name: c.name, club: t?.clubs?.name ?? null, clubId: t?.clubs?.sm_club_id ? String(t.clubs.sm_club_id) : null, tag: c.active !== false ? `@${c.name}` : null });
      // grava o vínculo nos anúncios desse remetente, para os próximos resumos já saírem certos
      const senderRows = rows.filter((r) => (r.coach_id ?? r.sender_hash) === k);
      const hashes = [...new Set(senderRows.map((r) => r.sender_hash))];
      if (hashes.length) await ctx.db.from('wa_market_talk').update({ coach_id: coachId }).eq('league_id', id).in('sender_hash', hashes);
    }
    if (b.include) {
      const keep = new Set(b.include);
      rows = rows.filter((r) => keep.has(r.coach_id ?? r.sender_hash));
      for (const k of [...people.keys()]) if (!keep.has(k)) people.delete(k);
    }
    if (!rows.length) throw new HttpError(400, league.market_talk ? 'Ainda não teve anúncio de mercado no grupo hoje.' : 'Ligue "Ler anúncios de mercado do grupo" para o app começar a juntar as negociações.');

    const list = [...people.values()];
    const facts = rows.map((r) => `${people.get(r.coach_id ?? r.sender_hash)!.key}: ${r.text.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
    let items: Item[] = [];
    let closer: string | null = null;
    let headline: string | null = null;
    let via = 'regras';
    if (gptTextReady().ok) {
      try {
        const r = await gptJson<{ itens?: Array<{ p?: string; tipo?: string; texto?: string }>; fechamento?: string; manchete?: string }>(ctx, id, {
          purpose: 'mercado_do_dia',
          maxTokens: 1400,
          instructions:
            'Você é o setorista de mercado de uma liga de Soccer Manager num grupo de WhatsApp. Recebe os anúncios de negociação que os técnicos fizeram hoje (cada linha começa com o código da pessoa, ex.: P3). ' +
            'Resuma o mercado do dia em itens curtos, em português do Brasil, tom de bastidor com leve zoeira. Regras: use SOMENTE o que está nas mensagens; não invente jogador, valor, clube nem acordo; ' +
            'junte mensagens da mesma pessoa sobre o mesmo assunto; ignore o que não for negociação; cada item com no máximo 140 caracteres e sem @; ' +
            `tipo é um de: ${KINDS.join(', ')} ("fechado" só se a mensagem disser que fechou/aceitou). ` +
            'Responda só JSON: {"manchete":"manchete de capa de jornal esportivo sobre o assunto mais quente do dia, até 70 caracteres, sem @","itens":[{"p":"P1","tipo":"vende","texto":"..."}],"fechamento":"uma frase provocando o grupo, sem @ e sem números"}. No máximo 15 itens.',
          input: `Pessoas: ${list.map((p) => `${p.key} = ${p.name}${p.club ? ` (${p.club})` : ''}`).join('; ')}\n\nAnúncios de hoje:\n${facts}`,
        });
        const keys = new Set(list.map((p) => p.key));
        items = (r.data.itens ?? [])
          .filter((i): i is { p: string; tipo: string; texto: string } => !!i.p && keys.has(i.p) && typeof i.texto === 'string' && i.texto.trim().length > 3)
          .map((i) => ({ p: i.p, kind: (KINDS as readonly string[]).includes(i.tipo) ? (i.tipo as Kind) : 'negociando', text: i.texto.replace(/@/g, '').trim().slice(0, 160) }))
          // número que não está nos anúncios = inventado: fica fora
          .filter((i) => strayNumbers(facts, i.text).length === 0)
          .slice(0, 15);
        const fc = (r.data.fechamento ?? '').replace(/@/g, '').trim();
        closer = fc && !strayNumbers(facts, fc).length ? fc.slice(0, 200) : null;
        const mh = (r.data.manchete ?? '').replace(/[@*_]/g, '').trim();
        headline = mh && mh.length <= 90 && !strayNumbers(facts, mh).length ? mh : null;
        if (items.length) via = r.model;
      } catch (e) {
        ctx.log.warn({ err: (e as Error).message }, 'GPT não montou o Mercado do Dia; usando o resumo simples');
      }
    }
    if (!items.length) items = fallbackItems(rows, people);

    const body = composeMarketDay(day, items, list, closer, league.name);
    const poll = suggestMarketPoll(items, list);
    // clubes por número de anúncios: o mais ativo vira o destaque da capa
    // conta pelo que entrou no resumo (itens); conversa que ficou de fora não decide o destaque
    const count = new Map<string, number>();
    const byCode = new Map(list.map((p) => [p.key, p]));
    for (const it of items) {
      const id = byCode.get(it.p)?.clubId;
      if (id) count.set(id, (count.get(id) ?? 0) + 10);
    }
    for (const r of rows) {
      const id = people.get(r.coach_id ?? r.sender_hash)?.clubId;
      if (id) count.set(id, (count.get(id) ?? 0) + 1);
    }
    let clubs = [...count.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const hl = b.highlight ? people.get(b.highlight)?.clubId : null;
    if (hl) clubs = [hl, ...clubs.filter((c) => c !== hl)];
    const saved = await saveContent(ctx, league, {
      program: 'mercado_do_dia',
      scope: {},
      tone: 'provocativo',
      title: `Mercado do Dia · ${day.split('-').reverse().join('/')}`,
      body,
      data: { plain: true, headline: headline ?? undefined, marketDay: { day, messages: rows.length, people: list.length, via, clubs, pollSuggestion: poll } },
      missing: [],
      actorId: u.id,
    });
    // capa do dia (cores e escudo do clube mais ativo); se falhar, o resumo segue sem imagem
    let art: string | null = null;
    try {
      art = (await createArtwork(ctx, league, saved.id, await loadLeagueView(ctx, league), { ai: false })).signedUrl;
    } catch (e) {
      ctx.log.warn({ err: (e as Error).message }, 'capa do Mercado do Dia falhou');
    }
    return { id: saved.id, title: `Mercado do Dia · ${day.split('-').reverse().join('/')}`, body, messages: rows.length, people: list.length, via, art, poll };
  });

  /** Anúncio que não chegou como texto (arte, print, figurinha): o editor registra à mão e ele entra no resumo do dia. */
  app.post('/leagues/:id/mercado-do-dia/anuncios', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ coachId: z.string().uuid().nullable().default(null), name: z.string().trim().max(60).optional(), text: z.string().trim().min(3).max(1500) }).parse(req.body);
    const groups = must(await ctx.db.from('wa_groups').select('id,listen,kind').eq('league_id', id), 'grupos') as Array<{ id: string; listen: boolean | null; kind: string }>;
    const group = groups.find((g) => g.listen) ?? groups.find((g) => g.kind === 'official') ?? groups[0];
    if (!group) throw new HttpError(400, 'A liga ainda não tem grupo de WhatsApp cadastrado.');
    let name = b.name ?? null;
    if (b.coachId) {
      const c = (await ctx.db.from('coaches').select('name').eq('id', b.coachId).maybeSingle()).data as { name: string } | null;
      if (!c) throw new HttpError(400, 'Técnico não encontrado.');
      name = c.name;
    }
    if (!b.coachId && !name) throw new HttpError(400, 'Escolha o técnico ou escreva o nome de quem anunciou.');
    must(
      await ctx.db
        .from('wa_market_talk')
        .insert({ league_id: id, group_id: group.id, coach_id: b.coachId, sender_hash: createHash('sha256').update(`manual:${b.coachId ?? name}`).digest('hex').slice(0, 24), sender_name: name, wa_message_id: `manual-${randomUUID()}`, text: b.text })
        .select('id'),
      'anúncio',
    );
    return { ok: true };
  });

  /** Enquete que vai junto com o resumo (ou null para mandar sem enquete). */
  app.put('/leagues/:id/mercado-do-dia/:contentId/enquete', async (req) => {
    const { id, contentId } = req.params as { id: string; contentId: string };
    requireRole(await authenticate(ctx, req), id, 'editor');
    const b = z.object({ poll: z.object({ question: z.string().trim().min(2).max(255), options: z.array(z.string().trim().min(1).max(100)).min(2).max(12) }).nullable() }).parse(req.body);
    if (b.poll && new Set(b.poll.options.map((o) => o.toLowerCase())).size !== b.poll.options.length) throw new HttpError(400, 'Tem opção repetida na enquete.');
    const row = must(await ctx.db.from('content_items').select('data_snapshot,programs(key)').eq('id', contentId).eq('league_id', id).single(), 'conteúdo') as unknown as { data_snapshot: Record<string, unknown> | null; programs: { key: string } | null };
    if (row.programs?.key !== 'mercado_do_dia') throw new HttpError(400, 'Esse conteúdo não é um Mercado do Dia.');
    const snap = { ...(row.data_snapshot ?? {}) };
    const day = (snap.marketDay as { day?: string } | undefined)?.day ?? null;
    if (b.poll) snap.poll = { question: b.poll.question, options: b.poll.options, meta: { kind: 'mercado_do_dia', day } };
    else delete snap.poll;
    must(await ctx.db.from('content_items').update({ data_snapshot: snap }).eq('id', contentId).eq('league_id', id).select('id'), 'enquete');
    return { ok: true, poll: snap.poll ?? null };
  });
}
