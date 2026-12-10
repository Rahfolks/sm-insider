import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { authenticate, HttpError, requireRole } from './auth.js';
import { activity, must, type AppContext } from './context.js';
import { decrypt, encrypt } from './crypto.js';

/*
 * Marcações (@) dos técnicos. O admin liga cada participante do grupo a um técnico, uma vez.
 * O JID fica criptografado em coach_contacts. No envio, "@Nome do Técnico" no texto vira
 * a menção real do WhatsApp (o técnico recebe a notificação).
 */

const userPart = (jid: string) => jid.split('@')[0]!.split(':')[0]!;
const fmtPhone = (jid: string | null) => {
  if (!jid) return null;
  const d = userPart(jid);
  if (d.startsWith('55') && d.length >= 12) return `+55 ${d.slice(2, 4)} ${d.slice(4, d.length - 4)}-${d.slice(-4)}`;
  return `+${d}`;
};

/** Contatos da liga: coachId → { jid, alt }. */
export async function leagueContacts(ctx: AppContext, leagueId: string) {
  const rows = must(await ctx.db.from('coach_contacts').select('coach_id,whatsapp_jid,whatsapp_alt,opt_out').eq('league_id', leagueId), 'contatos') as Array<{
    coach_id: string;
    whatsapp_jid: string | null;
    whatsapp_alt: string | null;
    opt_out: boolean;
  }>;
  const out = new Map<string, { jid: string; alt: string | null; optOut: boolean }>();
  for (const r of rows) {
    if (!r.whatsapp_jid) continue;
    try {
      out.set(r.coach_id, { jid: decrypt(r.whatsapp_jid, ctx.env.APP_ENCRYPTION_KEY), alt: r.whatsapp_alt ? decrypt(r.whatsapp_alt, ctx.env.APP_ENCRYPTION_KEY) : null, optOut: r.opt_out });
    } catch {
      /* gravado com outra chave */
    }
  }
  return out;
}

/** Troca "@Nome" pelo número de quem tem vínculo e devolve as menções. Função pura (testada). */
export function tagMentions(text: string, linked: Array<{ name: string; jid: string }>): { text: string; mentions: string[] } {
  const mentions = new Set<string>();
  let out = text;
  for (const c of [...linked].sort((a, b) => b.name.length - a.name.length)) {
    const tag = `@${c.name}`;
    if (!out.includes(tag)) continue;
    out = out.split(tag).join(`@${userPart(c.jid)}`);
    mentions.add(c.jid);
  }
  return { text: out, mentions: [...mentions] };
}

/** Aplica as marcações da liga ao texto que vai para o grupo. Técnicos sem vínculo ficam como texto. */
export async function applyMentions(ctx: AppContext, leagueId: string, text: string): Promise<{ text: string; mentions: string[] }> {
  if (!text.includes('@')) return { text, mentions: [] };
  const coaches = must(await ctx.db.from('coaches').select('id,name').eq('league_id', leagueId).eq('active', true), 'técnicos') as Array<{ id: string; name: string }>;
  const contacts = await leagueContacts(ctx, leagueId);
  const linked = coaches.flatMap((c) => {
    const ct = contacts.get(c.id);
    return ct && !ct.optOut ? [{ name: c.name, jid: ct.jid }] : [];
  });
  return tagMentions(text, linked);
}

/** Nomes de técnicos desligados que aparecem marcados no texto ("@Nome"). Bloqueiam a publicação. */
export function inactiveTags(text: string, inactive: string[]): string[] {
  return inactive.filter((n) => n && text.includes(`@${n}`));
}

/**
 * Prévia das marcações de um texto: quem será marcado de verdade, quem fica só como texto
 * (sem número validado) e quem bloqueia o envio (técnico desligado).
 */
export async function mentionReport(ctx: AppContext, leagueId: string, text: string) {
  const coaches = must(await ctx.db.from('coaches').select('id,name,active,club_tenures(ended_at,clubs(name))').eq('league_id', leagueId), 'técnicos') as unknown as Array<{ id: string; name: string; active: boolean; club_tenures: Array<{ ended_at: string | null; clubs: { name: string } | null }> }>;
  const contacts = await leagueContacts(ctx, leagueId);
  const out: Array<{ name: string; club: string; status: 'marca' | 'sem_numero' | 'opt_out' | 'inativo' }> = [];
  for (const c of [...coaches].sort((a, b) => b.name.length - a.name.length)) {
    if (!text.includes(`@${c.name}`)) continue;
    const club = c.club_tenures?.find((t) => !t.ended_at)?.clubs?.name ?? c.club_tenures?.[0]?.clubs?.name ?? '';
    const ct = contacts.get(c.id);
    out.push({ name: c.name, club, status: !c.active ? 'inativo' : !ct ? 'sem_numero' : ct.optOut ? 'opt_out' : 'marca' });
  }
  return out;
}

export function registerMentions(app: FastifyInstance, ctx: AppContext) {
  /** Participantes do grupo + técnicos da liga, para o admin ligar uns aos outros. */
  app.get('/leagues/:id/groups/:gid/participants', async (req) => {
    const { id, gid } = req.params as { id: string; gid: string };
    requireRole(await authenticate(ctx, req), id, 'league_admin');
    const g = must(await ctx.db.from('wa_groups').select('id,jid,name').eq('id', gid).eq('league_id', id).maybeSingle(), 'grupo') as { jid: string | null; name: string } | null;
    if (!g?.jid) throw new HttpError(409, 'O número do Insider ainda não está neste grupo.');
    if (ctx.wa.status().state !== 'connected') throw new HttpError(409, 'WhatsApp não está conectado no servidor.');
    const parts = await ctx.wa.groupParticipants(g.jid);
    const me = ctx.wa.status().me;
    const contacts = await leagueContacts(ctx, id);
    const byJid = new Map<string, string>();
    for (const [coachId, c] of contacts) {
      byJid.set(userPart(c.jid), coachId);
      if (c.alt) byJid.set(userPart(c.alt), coachId);
    }
    const coaches = must(await ctx.db.from('coaches').select('id,name,club_tenures(ended_at,clubs(name))').eq('league_id', id).eq('active', true).order('name'), 'técnicos') as unknown as Array<{ id: string; name: string; club_tenures: Array<{ ended_at: string | null; clubs: { name: string } | null }> }>;
    return {
      group: g.name,
      participants: parts
        .filter((p) => !me || (userPart(p.jid) !== userPart(me) && (!p.phoneJid || userPart(p.phoneJid) !== userPart(me))))
        .map((p) => ({ jid: p.jid, phone: fmtPhone(p.phoneJid ?? (p.jid.endsWith('@s.whatsapp.net') ? p.jid : null)), admin: p.admin, coachId: byJid.get(userPart(p.jid)) ?? (p.phoneJid ? byJid.get(userPart(p.phoneJid)) : undefined) ?? null, phoneJid: p.phoneJid })),
      coaches: coaches.map((c) => ({ id: c.id, name: c.name, club: c.club_tenures?.find((t) => !t.ended_at)?.clubs?.name ?? '' })),
    };
  });

  /** Liga (ou desliga) um participante a um técnico. */
  app.put('/leagues/:id/coach-contacts/:coachId', async (req) => {
    const { id, coachId } = req.params as { id: string; coachId: string };
    const u = await authenticate(ctx, req);
    requireRole(u, id, 'league_admin');
    const b = z.object({ jid: z.string().regex(/@(s\.whatsapp\.net|lid)$/).nullable(), phoneJid: z.string().regex(/@s\.whatsapp\.net$/).nullable().optional() }).parse(req.body);
    const coach = must(await ctx.db.from('coaches').select('id').eq('id', coachId).eq('league_id', id).maybeSingle(), 'técnico');
    if (!coach) throw new HttpError(404, 'Técnico não encontrado.');
    if (!b.jid) {
      must(await ctx.db.from('coach_contacts').delete().eq('coach_id', coachId), 'desvincular');
    } else {
      // um participante só pode estar ligado a um técnico
      const contacts = await leagueContacts(ctx, id);
      for (const [other, c] of contacts) if (other !== coachId && userPart(c.jid) === userPart(b.jid)) must(await ctx.db.from('coach_contacts').delete().eq('coach_id', other), 'limpar vínculo anterior');
      must(
        await ctx.db.from('coach_contacts').upsert(
          {
            coach_id: coachId,
            league_id: id,
            whatsapp_jid: encrypt(b.jid, ctx.env.APP_ENCRYPTION_KEY),
            whatsapp_alt: b.phoneJid && b.phoneJid !== b.jid ? encrypt(b.phoneJid, ctx.env.APP_ENCRYPTION_KEY) : null,
            consent_at: new Date().toISOString(),
          },
          { onConflict: 'coach_id' },
        ),
        'vincular',
      );
    }
    await activity(ctx, { leagueId: id, actorId: u.id, action: b.jid ? 'coach.contact.linked' : 'coach.contact.unlinked', entity: 'coaches', entityId: coachId });
    return { ok: true };
  });
}
