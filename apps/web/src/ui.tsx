import { createPortal } from 'react-dom';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { FormResult, LeagueView, Match, StandingRow } from '@sm/core';

/* ---------- ícones ---------- */
const P: Record<string, ReactNode> = {
  home: <path d="M3 11 12 4l9 7M6 9.5V20h12V9.5" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  plus: <path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" strokeWidth="2" />,
  inbox: <path d="M4 4h16v16H4zM4 14h5l1 2h4l1-2h5" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  dash: <path d="M3 13h8V3H3zm10 8h8V11h-8zM3 21h8v-6H3zm10-18v6h8V3z" fill="currentColor" />,
  news: <path d="M4 4h13v16H6a2 2 0 0 1-2-2zm13 4h3v10a2 2 0 0 1-2 2M7 8h7M7 12h7M7 16h4" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  chat: <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  trophy: <path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3m10-4h3v1a3 3 0 0 1-3 3M12 14v4m-4 3h8" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  pen: <path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  send: <path d="M21 3 3 10l7 3 3 7z" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  wa: <path d="M4 20l1.3-4A8 8 0 1 1 8 19z" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  bolt: <path d="M13 3 5 14h6l-1 7 8-11h-6z" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  log: <path d="M12 7v5l3 2M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  cog: (
    <>
      <circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2" stroke="currentColor" strokeWidth="1.8" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="2" fill="currentColor" />
      <circle cx="12" cy="12" r="2" fill="currentColor" />
      <circle cx="19" cy="12" r="2" fill="currentColor" />
    </>
  ),
  dl: <path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14" fill="none" stroke="currentColor" strokeWidth="1.8" />,
  warn: <path d="M12 3 2 21h20zM12 10v5m0 3v.5" fill="none" stroke="currentColor" strokeWidth="2" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M4 21c1-4 4-6 8-6s7 2 8 6" fill="none" stroke="currentColor" strokeWidth="1.8" />
    </>
  ),
};
export const Icon = ({ k, s = 18 }: { k: keyof typeof P | string; s?: number }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true">
    {P[k]}
  </svg>
);

/* ---------- escudo (monograma até haver fonte autorizada de escudos) ---------- */
const hue = (name: string) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0);
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((w) => w.length > 2 || /^[A-Z]/.test(w))
    .map((w) => w[0])
    .join('')
    .slice(0, 3)
    .toUpperCase() || name.slice(0, 3).toUpperCase();

/** nome do clube → URL do escudo, preenchido quando a visão da liga carrega */
let CRESTS: Record<string, string> = {};
export const setCrests = (m: Record<string, string> | undefined) => {
  CRESTS = m ?? {};
};

export function Crest({ name, size = 24 }: { name: string; size?: number }) {
  const url = CRESTS[name];
  if (url)
    return <img src={url} alt="" width={size} height={Math.round(size * 1.1)} loading="lazy" decoding="async" style={{ flex: 'none', objectFit: 'contain' }} />;
  return (
    <svg width={size} height={size * 1.1} viewBox="0 0 40 44" aria-hidden="true" style={{ flex: 'none' }}>
      <path d="M20 1 3 6v13c0 11 7 19 17 24 10-5 17-13 17-24V6z" fill={`hsl(${hue(name)} 55% 38%)`} stroke="#EDF0F3" strokeWidth="1.4" />
      <text x="20" y="27" textAnchor="middle" fontFamily="Barlow Condensed, Arial Narrow, sans-serif" fontWeight="800" fontSize="12" fill="#fff">
        {initials(name)}
      </text>
    </svg>
  );
}

export const Club = ({ name, size = 20 }: { name: string; size?: number }) => (
  <span className="club">
    <Crest name={name} size={size} />
    <span>{name}</span>
  </span>
);

export const Form = ({ form }: { form: FormResult[] }) =>
  form.length ? (
    <span className="form" aria-label={`Últimos jogos: ${form.join(' ')}`}>
      {form.slice(-5).map((x, i) => (
        <i key={i} className={`f${x}`}>
          {x}
        </i>
      ))}
    </span>
  ) : (
    <span className="faint sm">sem jogos</span>
  );

/* ---------- estados ---------- */
export const Loading = ({ lines = 3 }: { lines?: number }) => (
  <div aria-busy="true">
    {Array.from({ length: lines }, (_, i) => (
      <div key={i} className="skel" style={{ width: `${90 - i * 12}%` }} />
    ))}
  </div>
);
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="empty">
    <b>{title}</b>
    {children}
  </div>
);
export const Notice = ({ kind = 'warn', title, children }: { kind?: 'warn' | 'err' | 'ok'; title: string; children?: ReactNode }) => (
  <div className={`notice ${kind === 'warn' ? '' : kind}`} role={kind === 'err' ? 'alert' : undefined}>
    <Icon k="warn" />
    <div>
      <b>{title}</b>
      {children && <div className="sm muted">{children}</div>}
    </div>
  </div>
);
export const ErrorBox = ({ error, retry }: { error: string; retry?: () => void }) => (
  <Notice kind="err" title="Não foi possível carregar">
    {error}{' '}
    {retry && (
      <button className="mini" onClick={retry} style={{ marginLeft: 6 }}>
        Tentar de novo
      </button>
    )}
  </Notice>
);

/* ---------- toasts ---------- */
type Toast = { id: number; msg: string; err?: boolean };

/** Confirmação dentro do app. O navegador embutido do Claude (e alguns apps) bloqueia o confirm() do navegador, e o clique não fazia nada. */
type ConfirmReq = { msg: string; ok: string; res: (v: boolean) => void };
let openConfirm: ((r: ConfirmReq) => void) | null = null;
export function askConfirm(msg: string, ok = 'Confirmar'): Promise<boolean> {
  if (!openConfirm) return Promise.resolve(false);
  return new Promise((res) => openConfirm!({ msg, ok, res }));
}
function ConfirmHost() {
  const [req, setReq] = useState<ConfirmReq | null>(null);
  useEffect(() => {
    openConfirm = (r) => setReq(r);
    return () => {
      openConfirm = null;
    };
  }, []);
  if (!req) return null;
  const done = (v: boolean) => {
    req.res(v);
    setReq(null);
  };
  return (
    <div role="dialog" aria-modal="true" onClick={() => done(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.55)', display: 'grid', placeItems: 'center', zIndex: 1000, padding: 16 }}>
      <div className="card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440, width: '100%' }}>
        <p style={{ margin: '0 0 16px', fontSize: 16, lineHeight: 1.45 }}>{req.msg}</p>
        <div className="row" style={{ gap: 8, justifyContent: 'flex-end' }}>
          <button className="btn" onClick={() => done(false)}>Cancelar</button>
          <button className="btn pri" autoFocus onClick={() => done(true)}>{req.ok}</button>
        </div>
      </div>
    </div>
  );
}

const ToastCtx = createContext<(msg: string, err?: boolean) => void>(() => undefined);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = (msg: string, err?: boolean) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg, err }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), 4500);
  };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <ConfirmHost />
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.err ? 'err' : ''}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ---------- painel lateral ---------- */
export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  if (!open) return null;
  // no body: dentro de um cartão com animação/transform o fixed ficaria preso ao cartão
  return createPortal(
    <div className="modal" onClick={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="sheet" role="dialog" aria-modal="true">
        <div className="tabs">
          <button onClick={onClose}>← Voltar</button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/* ---------- blocos esportivos ---------- */
export function StandingsTable({ rows, compact, promote = 0, relegate = 0 }: { rows: StandingRow[]; compact?: boolean; promote?: number; relegate?: number }) {
  if (!rows.length) return <Empty title="Classificação ainda não sincronizada">Abra a tabela no Soccer Manager com a extensão ativa.</Empty>;
  const list = compact ? rows.slice(0, 6) : rows;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Clube</th>
            <th>P</th>
            <th>J</th>
            {!compact && (
              <>
                <th>V</th>
                <th>E</th>
                <th>D</th>
                <th className="hide-m">GP</th>
                <th className="hide-m">GC</th>
              </>
            )}
            <th>SG</th>
            <th className="l hide-m">Forma</th>
          </tr>
        </thead>
        <tbody>
          {list.map((r) => (
            <tr key={r.smClubId} className={r.position <= promote ? 'zone-up' : relegate && r.position > rows.length - relegate ? 'zone-dn' : ''}>
              <td>
                <span className="club">
                  <span className="pos">{r.position}</span>
                  <Crest name={r.name} size={20} />
                  <span>{r.name}</span>
                </span>
              </td>
              <td>
                <b>{r.points}</b>
              </td>
              <td>{r.played}</td>
              {!compact && (
                <>
                  <td>{r.won}</td>
                  <td>{r.drawn}</td>
                  <td>{r.lost}</td>
                  <td className="hide-m">{r.gf}</td>
                  <td className="hide-m">{r.ga}</td>
                </>
              )}
              <td>{r.gf - r.ga > 0 ? `+${r.gf - r.ga}` : r.gf - r.ga}</td>
              <td className="l hide-m">
                <Form form={r.form} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export type BolaoPct = { h: number; d: number; a: number; n: number };

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const matchStatus = (m: Match) =>
  m.played
    ? 'Fim'
    : !m.date
      ? `Rodada ${m.round}`
      : m.date === todayIso()
        ? 'Hoje'
        : new Date(`${m.date}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');

/** Pastilhas do Bolão: % de palpites em casa / empate / fora. No jogo encerrado, acende o resultado. */
export function BolaoPills({ m, b }: { m: Match; b?: BolaoPct }) {
  const has = !!b?.n;
  const pcts = b ? [b.h, b.d, b.a] : [0, 0, 0];
  const on = m.played ? (m.homeGoals! > m.awayGoals! ? 0 : m.homeGoals! < m.awayGoals! ? 2 : 1) : has ? pcts.indexOf(Math.max(...pcts)) : -1;
  return (
    <div className="mc-pills" aria-label={has ? `Palpites do Bolão: casa ${b!.h}%, empate ${b!.d}%, fora ${b!.a}% (${b!.n} palpites)` : 'Sem palpites do Bolão ainda'}>
      {['1', 'X', '2'].map((l, i) => (
        <span key={l} className={`pill ${i === on ? 'on' : ''}`}>
          <b>{l}</b>
          {has ? `${pcts[i]}%` : '–'}
        </span>
      ))}
    </div>
  );
}

/** Card de jogo no estilo placar ao vivo: mandante à direita, placar/status no centro, visitante à esquerda. */
export function MatchCard({ m, onOpen, pills = true }: { m: Match; onOpen?: (m: Match) => void; pills?: boolean }) {
  const ctx = useContext(AppCtx);
  const b = ctx?.view?.bolao?.[m.smId];
  const hw = m.played && m.homeGoals! > m.awayGoals!;
  const aw = m.played && m.awayGoals! > m.homeGoals!;
  const showPills = pills && (!m.played || !!b?.n);
  return (
    <button className="mc" onClick={() => onOpen?.(m)} aria-label={`${m.home} ${m.played ? `${m.homeGoals} a ${m.awayGoals}` : 'contra'} ${m.away}`}>
      <span className="mc-row">
        <span className={`mc-team h ${hw ? 'win' : m.played ? 'lose' : ''}`}>{m.home}</span>
        <Crest name={m.home} size={28} />
        <span className="mc-mid">
          <small>{matchStatus(m)}</small>
          <b>{m.played ? `${m.homeGoals} - ${m.awayGoals}` : '×'}</b>
        </span>
        <Crest name={m.away} size={28} />
        <span className={`mc-team ${aw ? 'win' : m.played ? 'lose' : ''}`}>{m.away}</span>
      </span>
      {showPills && <BolaoPills m={m} b={b} />}
    </button>
  );
}

/** Grupo de jogos com cabeçalho da competição (troféu + nome + complemento à direita). */
export function MatchGroup({ title, right, matches, onOpen, pills, children }: { title: string; right?: ReactNode; matches: Match[]; onOpen?: (m: Match) => void; pills?: boolean; children?: ReactNode }) {
  return (
    <div className="mgroup">
      <div className="mgroup-h">
        <span className="ico"><Icon k="trophy" s={16} /></span>
        <b>{title}</b>
        {right && <span className="r">{right}</span>}
      </div>
      {children}
      {matches.length ? matches.map((m) => <MatchCard key={m.smId} m={m} onOpen={onOpen} pills={pills} />) : <div style={{ padding: 16 }}><Empty title="Nenhum jogo capturado" /></div>}
    </div>
  );
}

/** Abas sublinhadas (estilo "Meus jogos / Todos os jogos"). */
export function UTabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: Array<[T, string]> }) {
  return (
    <div className="utabs" role="tablist">
      {items.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

export const MatchRow = MatchCard;

/* ---------- contexto da liga ---------- */
export type Role = 'superadmin' | 'league_admin' | 'editor' | 'coach';
export interface LeagueInfo {
  id: string;
  name: string;
  slug: string;
  game_world_id: number;
  season: number;
  timezone: string;
  branding?: { theme?: string; line1?: string; line2?: string; title?: string; divisions?: Record<string, { theme?: string; line1?: string; line2?: string; title?: string }> } | null;
}
export interface Me {
  id: string;
  email: string | null;
  isSuperadmin: boolean;
  memberships: Array<{ league_id: string; role: Role }>;
  leagues: LeagueInfo[];
}
export type ViewData = LeagueView & { lastSync: string | null; crests?: Record<string, string>; bolao?: Record<string, BolaoPct> };
export interface Ctx {
  me: Me;
  league: LeagueInfo;
  role: Role;
  view: ViewData | null;
  viewError: string | null;
  viewLoading: boolean;
  reloadView: () => void;
}
export const AppCtx = createContext<Ctx | null>(null);
export const useApp = () => {
  const c = useContext(AppCtx);
  if (!c) throw new Error('AppCtx ausente');
  return c;
};
const RANK: Record<Role, number> = { coach: 1, editor: 2, league_admin: 3, superadmin: 4 };
export const atLeast = (role: Role, min: Role) => RANK[role] >= RANK[min];
