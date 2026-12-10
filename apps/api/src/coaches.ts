import { zonedParts } from '@sm/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { activity, must, type AppContext } from './context.js';
import { decrypt, encrypt } from './crypto.js';
import { leagueContacts, mentionReport } from './mentions.js';

/*
 * Treinadores: troca de técnico pelo painel, com histórico.
 * - Trocar: encerra o vínculo atual (ended_at = hoje), desliga o técnico anterior (sem marcações),
 *   abre o vínculo do novo (origem "manual", que a sincronização nunca sobrescreve).
 * - Número: o WhatsApp confirma o número antes de qualquer marcação. Para números brasileiros
 *   testamos as duas grafias (com e sem o 9 depois do DDD) e guardamos só a que o WhatsApp confirmou,
 *   de preferência o participante real do grupo (é o identificador que a menção usa).
 */

const userPart = (jid: string) => jid.split('@')[0]!.split(':')[0]!;

/** Grafias possíveis de um número. Só monta candidatos; quem decide é o WhatsApp. */
export function phoneCandidates(input: string): string[] {
  const d = input.replace(/\D/g, '');
  let br: string | null = null;
  if (d.length === 10 || d.length === 11) br = d; // DDD + número
  else if ((d.length === 12 || d.length === 13) && d.startsWith('55')) br = d.slice(2);
  if (!br) return d.length >= 8 && d.length <= 15 ? [d] : [];
  const ddd = br.slice(0, 2);
  const num = br.slice(2);
  const out = [`55${br}`];
  if (num.length === 8) out.push(`55${ddd}9${num}`);
  if (num.length === 9 && num.startsWith('9')) out.push(`55${ddd}${num.slice(1)}`);
  return out;
}

export const maskPhone = (digits: string | null) => {
  if (!digits) return null;
  if (digits.startsWith('55') && digits.length >= 12) return `+55 ${digits.slice(2, 4)} •••• ${digits.slice(-4)}`;
  return `+${digits.slice(0, 2)} •••• ${digits.slice(-4)}`;
};

type Validation = 'grupo' | 'ok' | 'nao_encontrado' | 'pendente';

/** Resolve o número com o WhatsApp e grava o contato (criptografado). */
async function resolvePhone(ctx: AppContext, leagueId: string, coachId: string, phone: string): Promise<{ validation: Validation; phone: string | null; group: string | null }> {
  const cands = phoneCandidates(phone);
  if (!cands.length) throw new HttpError(400, 'Número inválido. Informe com DDD (ex.: 55 9678-7571).');
  const key = ctx.env.APP_ENCRYPTION_KEY;
  const save = async (row: { jid: string | null; alt: string | null; validation: Validation; pending: string | null }) => {
    if (row.jid) {
      // um número só pode estar ligado a um técnico
      for (const [other, c] of await leagueContacts(ctx, leagueId))
        if (other !== coachId && (userPart(c.jid) === userPart(row.jid) || (row.alt && c.alt && userPart(c.alt) === userPart(row.alt))))
          must(await ctx.db.from('coach_contacts').update({ whatsapp_jid: null, whatsapp_alt: null, validation: null }).eq('coach_id', other), 'limpar vínculo anterior');
    }
    must(
      await ctx.db.from('coach_contacts').upsert(
        {
          coach_id: coachId,
          league_id: leagueId,
          whatsapp_jid: row.jid ? encrypt(row.jid, key) : null,
          whatsapp_alt: row.alt && row.alt !== row.jid ? encrypt(row.alt, key) : null,
          pending_phone: row.pending ? encrypt(row.pending, key) : null,
          validation: row.validation,
          validated_at: row.jid ? new Date().toISOString() : null,
          consent_at: new Date().toISOString(),
          opt_out: false,
        },
        { onConflict: 'coach_id' },
      ),
      'contato',
    );
  };

  if (ctx.wa.status().state !== 'connected') {
    await save({ jid: null, alt: null, validation: 'pendente', pending: cands[0]! });
    return { validation: 'pendente', phone: maskPhone(cands[0]!), group: null };
  }
  // 1) participante de um grupo da liga com esse número (identificador real da menção)
  const groups = must(await ctx.db.from('wa_groups').select('name,jid,kind').eq('league_id', leagueId).not('jid', 'is', null), 'grupos') as Array<{ name: string; jid: string; kind: string }>;
  groups.sort((a, b) => Number(b.kind === 'official') - Number(a.kind === 'official'));
  for (const g of groups) {
    let parts: Awaited<ReturnType<typeof ctx.wa.groupParticipants>> = [];
    try {
      parts = await ctx.wa.groupParticipants(g.jid);
    } catch {
      continue;
    }
    const hit = parts.find((p) => cands.includes(userPart(p.jid)) || (p.phoneJid && cands.includes(userPart(p.phoneJid))));
    if (hit) {
      const digits = userPart(hit.phoneJid ?? hit.jid);
      await save({ jid: hit.jid, alt: hit.phoneJid, validation: 'grupo', pending: null });
      return { validation: 'grupo', phone: maskPhone(digits), group: g.name };
    }
  }
  // 2) número com WhatsApp, mas fora dos grupos
  const checked = await ctx.wa.checkNumbers(cands);
  const ok = checked.find((c) => c.exists && c.jid);
  if (ok) {
    await save({ jid: ok.jid, alt: null, validation: 'ok', pending: null });
    return { validation: 'ok', phone: maskPhone(userPart(ok.jid!)), group: null };
  }
  await save({ jid: null, alt: null, validation: 'nao_encontrado', pending: cands[0]! });
  return { validation: 'nao_encontrado', phone: maskPhone(cands[0]!), group: null };
}

export function registerCoaches(app: FastifyInstance, ctx: AppContext) {
  const league = async (id: string) => must(await ctx.db.from('leagues').select('id,season,timezone').eq('id', id).single(), 'liga') as { id: string; season: number; timezone: string };

  /** Clubes com o técnico atual, situação do número e histórico de vínculos. */
  app.get('/leagues/:id/coaches', async (req) => {
    const { id } = req.params as { id: string };
    requireRole(await authenticate(ctx, req), id, 'league_admin');
    const l = await league(id);
    const [clubs, coaches, tenures, contacts] = await Promise.all([
      ctx.db.from('clubs').select('id,sm_club_id,name,division').eq('league_id', id).order('division').order('name'),
      ctx.db.from('coaches').select('id,name,nickname,active').eq('league_id', id),
      ctx.db.from('club_tenures').select('id,coach_id,club_id,season,started_at,ended_at,source').eq('league_id', id).order('started_at', { ascending: false, nullsFirst: false }),
      ctx.db.from('coach_contacts').select('coach_id,whatsapp_jid,whatsapp_alt,pending_phone,validation,validated_at,opt_out').eq('league_id', id),
    ]);
    const CL = must(clubs, 'clubes') as Array<{ id: string; sm_club_id: number; name: string; division: string }>;
    const CO = new Map((must(coaches, 'técnicos') as Array<{ id: string; name: string; nickname: string | null; active: boolean }>).map((c) => [c.id, c]));
    const T = must(tenures, 'vínculos') as Array<{ id: string; coach_id: string; club_id: string; season: number; started_at: string | null; ended_at: string | null; source: string }>;
    const key = ctx.env.APP_ENCRYPTION_KEY;
    const dec = (v: string | null) => {
      if (!v) return null;
      try {
        return decrypt(v, key);
      } catch {
        return null;
      }
    };
    const CT = new Map(
      (must(contacts, 'contatos') as Array<{ coach_id: string; whatsapp_jid: string | null; whatsapp_alt: string | null; pending_phone: string | null; validation: string | null; validated_at: string | null; opt_out: boolean }>).map((c) => {
        const jid = dec(c.whatsapp_jid);
        const alt = dec(c.whatsapp_alt);
        const phoneJid = [alt, jid].find((x) => x?.endsWith('@s.whatsapp.net')) ?? null;
        const pending = dec(c.pending_phone);
        // contatos antigos (ligados pela lista do grupo) não têm "validation": ligados a um participante = grupo
        const validation = c.validation ?? (jid ? (jid.endsWith('@lid') || alt ? 'grupo' : 'ok') : null);
        return [c.coach_id, { linked: !!jid, validation, validatedAt: c.validated_at, optOut: c.opt_out, phone: maskPhone(phoneJid ? userPart(phoneJid) : pending) }];
      }),
    );
    const contactOf = (coachId: string) => CT.get(coachId) ?? { linked: false, validation: null, validatedAt: null, optOut: false, phone: null };
    return {
      season: l.season,
      clubs: CL.map((c) => {
        const open = T.find((t) => t.club_id === c.id && t.season === l.season && !t.ended_at);
        const coach = open ? CO.get(open.coach_id) : undefined;
        return {
          id: c.id,
          smClubId: String(c.sm_club_id),
          name: c.name,
          division: c.division,
          coach: coach ? { id: coach.id, name: coach.name, nickname: coach.nickname, since: open!.started_at, source: open!.source, contact: contactOf(coach.id) } : null,
          history: T.filter((t) => t.club_id === c.id && t !== open).map((t) => ({ coach: CO.get(t.coach_id)?.name ?? '?', season: t.season, from: t.started_at, to: t.ended_at })),
        };
      }),
      inactive: [...CO.values()].filter((c) => !c.active).map((c) => ({ id: c.id, name: c.name, nickname: c.nickname })),
    };
  });

  /** Troca o técnico de um clube, preservando o histórico. */
  app.post('/leagues/:id/clubs/:clubId/coach', async (req) => {
    const { id, clubId } = req.params as { id: string; clubId: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ name: z.string().trim().min(2).max(60), nickname: z.string().trim().max(40).optional(), phone: z.string().trim().max(30).optional() }).parse(req.body);
    const l = await league(id);
    const today = zonedParts(new Date(), l.timezone || 'America/Sao_Paulo').date;
    const club = must(await ctx.db.from('clubs').select('id,name').eq('id', clubId).eq('league_id', id).maybeSingle(), 'clube') as { id: string; name: string } | null;
    if (!club) throw new HttpError(404, 'Clube não encontrado.');
    const all = must(await ctx.db.from('coaches').select('id,name,active').eq('league_id', id), 'técnicos') as Array<{ id: string; name: string; active: boolean }>;
    const same = all.find((c) => c.name.trim().toLocaleLowerCase('pt-BR') === b.name.toLocaleLowerCase('pt-BR'));
    const opens = must(await ctx.db.from('club_tenures').select('id,coach_id,club_id').eq('league_id', id).eq('season', l.season).is('ended_at', null), 'vínculos') as Array<{ id: string; coach_id: string; club_id: string }>;
    const current = opens.find((t) => t.club_id === clubId);
    if (same && current?.coach_id === same.id) throw new HttpError(409, `${same.name} já é o técnico do ${club.name}.`);
    if (same && opens.some((t) => t.coach_id === same.id)) throw new HttpError(409, `${same.name} já comanda outro clube da liga. Troque o técnico daquele clube primeiro.`);

    // 1) encerra o vínculo atual e desliga o técnico anterior (sem marcações a partir de agora)
    let previous: string | null = null;
    if (current) {
      must(await ctx.db.from('club_tenures').update({ ended_at: today }).eq('id', current.id), 'encerrar vínculo');
      must(await ctx.db.from('coaches').update({ active: false }).eq('id', current.coach_id), 'desligar técnico');
      previous = all.find((c) => c.id === current.coach_id)?.name ?? null;
    }
    // 2) técnico novo (ou um ex-técnico que volta: mesmo cadastro, histórico preservado)
    let coachId: string;
    if (same) {
      coachId = same.id;
      must(await ctx.db.from('coaches').update({ active: true, ...(b.nickname !== undefined ? { nickname: b.nickname || null } : {}) }).eq('id', same.id), 'reativar técnico');
    } else {
      coachId = (must(await ctx.db.from('coaches').insert({ league_id: id, name: b.name, nickname: b.nickname || null, active: true }).select('id').single(), 'novo técnico') as { id: string }).id;
    }
    const ins = await ctx.db.from('club_tenures').insert({ league_id: id, coach_id: coachId, club_id: clubId, season: l.season, started_at: today, source: 'manual' });
    if (ins.error) {
      // desfaz o passo 1 para não deixar o clube sem técnico
      if (current) {
        await ctx.db.from('club_tenures').update({ ended_at: null }).eq('id', current.id);
        await ctx.db.from('coaches').update({ active: true }).eq('id', current.coach_id);
      }
      throw new Error(`vincular técnico: ${ins.error.message}`);
    }
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'coach.replaced', entity: 'clubs', entityId: clubId, metadata: { club: club.name, from: previous, to: b.name, since: today } });
    const contact = b.phone ? await resolvePhone(ctx, id, coachId, b.phone) : null;
    return { coachId, previous, since: today, contact };
  });

  /** Informa ou revalida o número de um técnico (o WhatsApp confirma antes de qualquer marcação). */
  app.post('/leagues/:id/coaches/:cid/phone', async (req) => {
    const { id, cid } = req.params as { id: string; cid: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ phone: z.string().trim().max(30).optional() }).parse(req.body ?? {});
    const coach = must(await ctx.db.from('coaches').select('id,name,active').eq('id', cid).eq('league_id', id).maybeSingle(), 'técnico') as { id: string; name: string; active: boolean } | null;
    if (!coach) throw new HttpError(404, 'Técnico não encontrado.');
    if (!coach.active) throw new HttpError(409, 'Este técnico está desligado. Marcações ficam desativadas.');
    let phone = b.phone;
    if (!phone) {
      const row = must(await ctx.db.from('coach_contacts').select('pending_phone').eq('coach_id', cid).maybeSingle(), 'contato') as { pending_phone: string | null } | null;
      phone = row?.pending_phone ? decrypt(row.pending_phone, ctx.env.APP_ENCRYPTION_KEY) : undefined;
      if (!phone) throw new HttpError(400, 'Informe o número com DDD.');
    }
    const r = await resolvePhone(ctx, id, cid, phone);
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'coach.phone', entity: 'coaches', entityId: cid, metadata: { validation: r.validation } });
    return r;
  });

  app.patch('/leagues/:id/coaches/:cid', async (req) => {
    const { id, cid } = req.params as { id: string; cid: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ nickname: z.string().trim().max(40).nullable().optional() }).parse(req.body);
    must(await ctx.db.from('coaches').update({ nickname: b.nickname || null }).eq('id', cid).eq('league_id', id), 'apelido');
    await activity(ctx, { leagueId: id, actorId: u.id, action: 'coach.updated', entity: 'coaches', entityId: cid });
    return { ok: true };
  });

  /** Prévia das marcações de um conteúdo (quem será marcado, quem fica como texto, quem bloqueia). */
  app.get('/content/:cid/mentions', async (req) => {
    const { cid } = req.params as { cid: string };
    const u = await authenticate(ctx, req);
    const c = must(await ctx.db.from('content_items').select('league_id,title,body,data_snapshot').eq('id', cid).single(), 'conteúdo') as { league_id: string; title: string; body: string; data_snapshot: { plain?: boolean } | null };
    requireRole(u, c.league_id, 'editor');
    return { items: await mentionReport(ctx, c.league_id, c.data_snapshot?.plain ? c.body : `${c.title}\n${c.body}`) };
  });
}
