import type { FastifyRequest } from 'fastify';
import type { AppContext } from './context.js';

export type Role = 'superadmin' | 'league_admin' | 'editor' | 'coach';
const RANK: Record<Role, number> = { coach: 1, editor: 2, league_admin: 3, superadmin: 4 };

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

export interface AuthedUser {
  id: string;
  email: string | null;
  memberships: Array<{ league_id: string; role: Role }>;
  isSuperadmin: boolean;
}

/** Valida o JWT do Supabase enviado pelo PWA e carrega os vínculos do usuário. */
export async function authenticate(ctx: AppContext, req: FastifyRequest): Promise<AuthedUser> {
  const h = req.headers.authorization ?? '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) throw new HttpError(401, 'Faça login para continuar.', 'unauthenticated');
  const { data, error } = await ctx.db.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, 'Sessão expirada. Entre novamente.', 'unauthenticated');
  const m = await ctx.db.from('league_members').select('league_id,role').eq('profile_id', data.user.id);
  if (m.error) throw new HttpError(500, m.error.message);
  const memberships = (m.data ?? []) as Array<{ league_id: string; role: Role }>;
  return { id: data.user.id, email: data.user.email ?? null, memberships, isSuperadmin: memberships.some((x) => x.role === 'superadmin') };
}

/** Exige papel mínimo na liga. Superadmin passa em qualquer liga. */
export function requireRole(user: AuthedUser, leagueId: string, min: Role): Role {
  if (user.isSuperadmin) return 'superadmin';
  const mine = user.memberships.find((x) => x.league_id === leagueId);
  if (!mine) throw new HttpError(403, 'Você não participa desta liga.', 'forbidden');
  if (RANK[mine.role] < RANK[min]) throw new HttpError(403, 'Seu perfil não permite esta ação.', 'forbidden');
  return mine.role;
}

export function requireSuperadmin(user: AuthedUser) {
  if (!user.isSuperadmin) throw new HttpError(403, 'Apenas o superadministrador pode fazer isso.', 'forbidden');
}
