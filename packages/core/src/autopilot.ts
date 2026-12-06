export type AutopilotMode = 'off' | 'paused' | 'test' | 'awaiting_approval' | 'active';

export const AUTOPILOT_LABEL: Record<AutopilotMode, string> = {
  off: 'Desativado',
  paused: 'Pausado',
  test: 'Modo de teste',
  awaiting_approval: 'Aguardando aprovação',
  active: 'Ativo',
};

/** O que cada estado permite fazer quando uma regra vence. */
export function autopilotAction(mode: AutopilotMode): 'skip' | 'draft' | 'simulate' | 'publish' {
  switch (mode) {
    case 'off':
    case 'paused':
      return 'skip';
    case 'awaiting_approval':
      return 'draft';
    case 'test':
      return 'simulate';
    case 'active':
      return 'publish';
  }
}

export interface RuleLike {
  weekday: number; // 0 = domingo
  run_at: string; // HH:MM[:SS]
}

/** Plano semanal padrão sugerido (todas as regras começam desligadas). */
export const DEFAULT_WEEK: Array<{ weekday: number; time: string; program: string }> = [
  { weekday: 1, time: '10:00', program: 'power_ranking' },
  { weekday: 2, time: '10:00', program: 'raio_x' },
  { weekday: 3, time: '10:00', program: 'craque' },
  { weekday: 4, time: '12:00', program: 'cara_a_cara' },
  { weekday: 5, time: '10:00', program: 'sem_filtro' },
  { weekday: 6, time: '11:00', program: 'microfone_aberto' },
  { weekday: 0, time: '10:00', program: 'previa' },
];

/** Partes de data/hora no fuso da liga, sem dependências externas. */
export function zonedParts(now: Date, timeZone: string): { date: string; weekday: number; minutes: number } {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday ?? 'Sun');
  return { date: `${p.year}-${p.month}-${p.day}`, weekday: wd, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** Regras que venceram hoje e ainda estão dentro da janela de execução (padrão 30 min). */
export function dueRules<T extends RuleLike>(rules: T[], now: Date, timeZone: string, windowMin = 30): T[] {
  const z = zonedParts(now, timeZone);
  return rules.filter((r) => {
    if (r.weekday !== z.weekday) return false;
    const [h, m] = r.run_at.split(':').map(Number);
    const at = (h ?? 0) * 60 + (m ?? 0);
    return z.minutes >= at && z.minutes < at + windowMin;
  });
}
