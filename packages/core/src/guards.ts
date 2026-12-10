export type GroupKind = 'official' | 'test';
export type PubMode = 'simulation' | 'live';
export type ContentStatus = 'draft' | 'in_review' | 'approved' | 'scheduled' | 'published' | 'rejected';

export interface GuardInput {
  group: { leagueId: string; kind: GroupKind; allowed: boolean; jid: string | null; name: string };
  content: { leagueId: string; status: ContentStatus };
  mode: PubMode;
  /** ALLOW_OFFICIAL_SEND do servidor. Falso durante a homologação. */
  allowOfficialSend: boolean;
  /** Envios já feitos para o grupo hoje (fuso da liga). */
  sentToday: number;
  maxPerDay: number;
  /** Autopilot com interrupção emergencial acionada. */
  killSwitch: boolean;
}

export type GuardResult = { ok: true } | { ok: false; code: string; reason: string };

/**
 * Regras de envio. Repetidas no banco (trigger guard_publication) para que
 * nem a interface nem um bug da API consigam furar a homologação.
 */
export function canPublish(i: GuardInput): GuardResult {
  if (i.killSwitch) return { ok: false, code: 'kill_switch', reason: 'Interrupção emergencial ativa.' };
  if (i.group.leagueId !== i.content.leagueId) return { ok: false, code: 'league_mismatch', reason: 'Grupo e conteúdo são de ligas diferentes.' };
  if (!i.group.allowed) return { ok: false, code: 'group_blocked', reason: `O grupo ${i.group.name} não está liberado para envio.` };
  if (!['approved', 'scheduled', 'published'].includes(i.content.status)) return { ok: false, code: 'not_approved', reason: 'O conteúdo precisa ser aprovado antes do envio.' };
  if (i.group.kind === 'official' && i.mode === 'live' && !i.allowOfficialSend) return { ok: false, code: 'official_locked', reason: 'Envio real a grupo oficial bloqueado durante a homologação.' };
  if (i.mode === 'live' && !i.group.jid) return { ok: false, code: 'no_jid', reason: `O número do Donos da Bola ainda não está no grupo ${i.group.name}.` };
  if (i.sentToday >= i.maxPerDay) return { ok: false, code: 'rate_limit', reason: `Limite de ${i.maxPerDay} envios por dia para este grupo atingido.` };
  return { ok: true };
}

/** Chave única de envio: o mesmo conteúdo (na mesma versão) nunca vai duas vezes ao mesmo grupo. */
export const dedupeKey = (contentId: string, groupId: string, version: number): string => `${contentId}:${groupId}:v${version}`;

/** Chave de geração automática (Autopilot): um programa por escopo por dia. */
export const externalKey = (gameWorldId: string | number, date: string, program: string, scope: string): string =>
  `${gameWorldId}|${date}|${program}|${scope}`;
