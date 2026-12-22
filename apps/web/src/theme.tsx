import type { ReactNode } from 'react';

/*
 * Sistema visual da liga: tokens por divisão (Champions League D1 / Europa League D2 / Donos da Bola),
 * cards de funcionalidade e banners. Cores ficam em CSS (styles.css, bloco "Design tokens da liga");
 * aqui ficam só estrutura e ilustrações vetoriais próprias (nada recortado de imagens).
 */

export type LeagueTheme = 'ucl' | 'uel' | 'donos';
export const currentTheme = (): LeagueTheme => {
  const t = document.documentElement.dataset.leagueTheme;
  return t === 'ucl' || t === 'uel' ? t : 'donos';
};

/* ---------------- ilustrações (64×64, traço prata + cores do tema) ---------------- */
const S = { fill: 'none', stroke: 'var(--ic-line)', strokeWidth: 2.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
const P = { fill: 'var(--ic-p)' };
const A = { fill: 'var(--ic-a)' };
const W = { fill: 'var(--ic-line)' };

const svg = (children: ReactNode) => (
  <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
    {children}
  </svg>
);

export const FEATURE_ART: Record<string, () => ReactNode> = {
  // Conversa
  mercadobola: () => svg(<>
    <path d="M14 14h12l4 5h4l4-5h12l6 9-7 5-3-3v25H20V25l-3 3-7-5z" {...P} />
    <path d="M14 14h12l4 5h4l4-5h12l6 9-7 5-3-3v25H20V25l-3 3-7-5z" {...S} />
    <path d="M6 44h18m-5-5 5 5-5 5M58 54H40m5-5-5 5 5 5" {...S} stroke="var(--ic-a)" />
  </>),
  mercado: () => svg(<>
    <circle cx="26" cy="30" r="17" {...P} />
    <circle cx="26" cy="30" r="17" {...S} />
    <path d="M26 20v10l7 5" {...S} />
    <rect x="38" y="36" width="20" height="22" rx="3" {...A} />
    <path d="M43 43h10M43 48h10M43 53h6" {...S} stroke="var(--ic-ink-dark)" />
  </>),
  central: () => svg(<>
    <rect x="10" y="30" width="44" height="26" rx="4" {...P} />
    <rect x="10" y="30" width="44" height="26" rx="4" {...S} />
    <path d="M22 30V12h20v18" {...S} />
    <path d="M27 21l4 4 7-8" {...S} stroke="var(--ic-a)" />
    <path d="M20 41h24" {...S} />
    <rect x="18" y="46" width="4" height="6" {...A} /><rect x="26" y="44" width="4" height="8" {...A} /><rect x="34" y="47" width="4" height="5" {...A} /><rect x="42" y="43" width="4" height="9" {...A} />
  </>),
  bolao: () => svg(<>
    <circle cx="28" cy="36" r="22" {...P} />
    <circle cx="28" cy="36" r="22" {...S} /><circle cx="28" cy="36" r="14" {...S} /><circle cx="28" cy="36" r="6" {...A} />
    <path d="M28 36 54 10" {...S} /><path d="M48 8l7-1-1 7M52 4l4 4" {...S} stroke="var(--ic-a)" />
  </>),
  tribunal: () => svg(<>
    <rect x="22" y="8" width="26" height="14" rx="3" transform="rotate(-35 35 15)" {...A} />
    <rect x="22" y="8" width="26" height="14" rx="3" transform="rotate(-35 35 15)" {...S} />
    <path d="M36 22 20 44" {...S} strokeWidth={4} />
    <rect x="8" y="50" width="36" height="8" rx="2" {...P} /><rect x="8" y="50" width="36" height="8" rx="2" {...S} />
  </>),
  cazetv: () => svg(<>
    <rect x="6" y="18" width="36" height="28" rx="5" {...P} /><rect x="6" y="18" width="36" height="28" rx="5" {...S} />
    <path d="M42 26 56 18v28l-14-8z" {...A} /><path d="M42 26 56 18v28l-14-8z" {...S} />
    <circle cx="16" cy="27" r="3" fill="#ff3b3b" />
    <path d="M18 54h12M24 46v8" {...S} />
  </>),
  repost: () => svg(<>
    <circle cx="16" cy="32" r="8" {...P} /><circle cx="48" cy="16" r="8" {...A} /><circle cx="48" cy="48" r="8" {...P} />
    <circle cx="16" cy="32" r="8" {...S} /><circle cx="48" cy="16" r="8" {...S} /><circle cx="48" cy="48" r="8" {...S} />
    <path d="M23 28 41 20M23 36l18 8" {...S} />
  </>),
  enquete: () => svg(<>
    <rect x="10" y="8" width="44" height="48" rx="5" {...P} /><rect x="10" y="8" width="44" height="48" rx="5" {...S} />
    <rect x="17" y="17" width="8" height="8" rx="2" {...S} /><path d="M18 21l2 2 4-5" {...S} stroke="var(--ic-a)" />
    <rect x="17" y="31" width="8" height="8" rx="2" {...S} /><rect x="17" y="45" width="8" height="5" rx="2" {...S} />
    <path d="M31 21h16M31 35h12M31 48h14" {...S} />
  </>),
  atualizacoes: () => svg(<>
    <rect x="6" y="12" width="26" height="40" rx="4" transform="rotate(-8 19 32)" {...P} />
    <rect x="6" y="12" width="26" height="40" rx="4" transform="rotate(-8 19 32)" {...S} />
    <rect x="28" y="10" width="26" height="40" rx="4" transform="rotate(6 41 30)" {...A} />
    <rect x="28" y="10" width="26" height="40" rx="4" transform="rotate(6 41 30)" {...S} />
    <text x="41" y="30" textAnchor="middle" fontSize="12" fontWeight="900" fill="var(--ic-ink-dark)" transform="rotate(6 41 30)">91</text>
    <path d="M38 40l4-5 4 5" {...S} stroke="var(--ic-ink-dark)" transform="rotate(6 41 30)" />
    <path d="M58 56l4-6" {...S} />
  </>),
  time: () => svg(<>
    <path d="M10 10h44l6 46H4z" fill="#1f8f4a" /><path d="M10 10h44l6 46H4z" {...S} />
    <path d="M7 33h50M32 10v46" {...S} strokeWidth={1.6} /><circle cx="32" cy="33" r="6" {...S} strokeWidth={1.6} />
    <circle cx="20" cy="22" r="3" {...A} /><circle cx="44" cy="22" r="3" {...A} /><circle cx="32" cy="42" r="3" {...A} /><circle cx="16" cy="46" r="3" {...A} /><circle cx="48" cy="46" r="3" {...A} />
  </>),
  craque: () => svg(<>
    <path d="M20 8h24v10a12 12 0 0 1-24 0z" {...A} /><path d="M20 8h24v10a12 12 0 0 1-24 0z" {...S} />
    <path d="M20 11h-7a7 7 0 0 0 9 9M44 11h7a7 7 0 0 1-9 9M32 30v8" {...S} />
    <rect x="22" y="38" width="20" height="6" rx="2" {...P} /><rect x="22" y="38" width="20" height="6" rx="2" {...S} />
    <path d="M32 48l3 6 6 1-4.5 4 1 6-5.5-3-5.5 3 1-6-4.5-4 6-1z" {...W} transform="translate(0 -6) scale(1)" />
  </>),
  enquetes: () => svg(<>
    <path d="M8 12h20l-4 12 4 12H8z" {...P} /><path d="M56 12H36l4 12-4 12h20z" {...A} />
    <path d="M8 12h20l-4 12 4 12H8zM56 12H36l4 12-4 12h20z" {...S} />
    <text x="32" y="29" textAnchor="middle" fontSize="11" fontWeight="900" fill="var(--ic-line)">VS</text>
    <rect x="12" y="44" width="40" height="12" rx="3" {...S} /><rect x="12" y="44" width="26" height="12" rx="3" {...A} />
  </>),
  sorteio: () => svg(<>
    <path d="M10 30h44l-6 26H16z" {...P} /><path d="M10 30h44l-6 26H16z" {...S} />
    <circle cx="22" cy="22" r="8" {...W} /><circle cx="38" cy="18" r="8" {...A} /><circle cx="30" cy="34" r="7" {...W} />
    <circle cx="22" cy="22" r="8" {...S} /><circle cx="38" cy="18" r="8" {...S} />
    <path d="M47 6l2 4 4 1-3 3 1 4-4-2-4 2 1-4-3-3 4-1z" {...A} />
  </>),
  tecnicos: () => svg(<>
    <rect x="6" y="36" width="16" height="20" {...P} /><rect x="24" y="24" width="16" height="32" {...A} /><rect x="42" y="42" width="16" height="14" {...P} />
    <path d="M6 36h16v20H6zM24 24h16v32H24zM42 42h16v14H42z" {...S} />
    <path d="M24 16l4-7 4 5 4-5 4 7z" {...A} /><path d="M24 16l4-7 4 5 4-5 4 7z" {...S} />
    <text x="32" y="45" textAnchor="middle" fontSize="12" fontWeight="900" fill="var(--ic-ink-dark)">1</text>
  </>),
  // Rodada
  arte: () => svg(<>
    <path d="M4 40c8-18 48-18 56 0v14H4z" {...P} /><path d="M4 40c8-18 48-18 56 0v14H4z" {...S} />
    <rect x="16" y="10" width="32" height="16" rx="3" {...A} /><rect x="16" y="10" width="32" height="16" rx="3" {...S} />
    <text x="32" y="22" textAnchor="middle" fontSize="11" fontWeight="900" fill="var(--ic-ink-dark)">2 – 1</text>
    <path d="M10 8l-2-4M54 8l2-4" {...S} />
  </>),
  cara_a_cara: () => svg(<>
    <rect x="10" y="10" width="14" height="24" rx="7" {...P} /><rect x="40" y="10" width="14" height="24" rx="7" {...A} />
    <rect x="10" y="10" width="14" height="24" rx="7" {...S} /><rect x="40" y="10" width="14" height="24" rx="7" {...S} />
    <path d="M6 28a11 11 0 0 0 22 0M36 28a11 11 0 0 0 22 0M17 39v10M47 39v10M10 52h14M40 52h14" {...S} />
  </>),
  setorista_fake: () => svg(<>
    <rect x="12" y="6" width="18" height="30" rx="9" {...P} /><rect x="12" y="6" width="18" height="30" rx="9" {...S} />
    <path d="M14 16h14M14 22h14" {...S} strokeWidth={1.6} />
    <path d="M6 28a15 15 0 0 0 30 0M21 43v12M13 56h16" {...S} />
    <path d="M44 14l12 22H32z" {...A} /><path d="M44 14l12 22H32z" {...S} /><path d="M44 22v6M44 32v.5" {...S} stroke="var(--ic-ink-dark)" />
  </>),
  classificados_da_bola: () => svg(<>
    <rect x="6" y="10" width="52" height="44" rx="4" {...P} /><rect x="6" y="10" width="52" height="44" rx="4" {...S} />
    <rect x="12" y="16" width="18" height="14" {...A} /><path d="M36 18h16M36 24h12M12 38h40M12 44h34M12 50h22" {...S} />
    <text x="21" y="27" textAnchor="middle" fontSize="7" fontWeight="900" fill="var(--ic-ink-dark)">VENDE</text>
  </>),
  jornal_da_rodada: () => svg(<>
    <path d="M10 10h40v44H14a4 4 0 0 1-4-4z" {...P} /><path d="M50 18h6v32a4 4 0 0 1-4 4" {...S} />
    <path d="M10 10h40v44H14a4 4 0 0 1-4-4z" {...S} />
    <rect x="16" y="16" width="28" height="8" {...A} />
    <path d="M16 30h12M16 36h12M16 42h12M16 48h28" {...S} strokeWidth={2} /><rect x="32" y="30" width="12" height="13" {...W} opacity={0.85} />
  </>),
  outros: () => svg(<>
    <rect x="6" y="8" width="34" height="22" rx="3" {...P} /><rect x="24" y="20" width="34" height="22" rx="3" {...A} /><rect x="12" y="34" width="34" height="22" rx="3" {...P} />
    <path d="M6 8h34v22H6zM24 20h34v22H24zM12 34h34v22H12z" {...S} />
    <path d="M18 44h20M18 49h12" {...S} />
  </>),
  // Conteúdo
  stats: () => svg(<>
    <path d="M8 56h50" {...S} />
    <rect x="12" y="36" width="8" height="18" {...P} /><rect x="26" y="26" width="8" height="28" {...A} /><rect x="40" y="16" width="8" height="38" {...P} />
    <path d="M12 36h8v18h-8zM26 26h8v28h-8zM40 16h8v38h-8z" {...S} />
    <path d="M10 26 24 16l10 6 18-14" {...S} stroke="var(--ic-a)" />
  </>),
  curiosidades: () => svg(<>
    <circle cx="26" cy="26" r="17" {...P} /><circle cx="26" cy="26" r="17" {...S} />
    <path d="M38 38l18 18" {...S} strokeWidth={6} /><path d="M38 38l18 18" stroke="var(--ic-a)" strokeWidth={3} strokeLinecap="round" />
    <path d="M21 21a5 5 0 1 1 6 5v3M26 33v.5" {...S} />
  </>),
  memes: () => svg(<>
    <circle cx="32" cy="32" r="24" {...A} /><circle cx="32" cy="32" r="24" {...S} />
    <path d="M20 26c2-3 6-3 8 0M36 26c2-3 6-3 8 0" {...S} stroke="var(--ic-ink-dark)" />
    <path d="M18 36h28a14 14 0 0 1-28 0z" fill="var(--ic-ink-dark)" /><path d="M24 44h16" stroke="#ff6b6b" strokeWidth={3} strokeLinecap="round" />
  </>),
  real: () => svg(<>
    <circle cx="22" cy="22" r="14" {...W} /><circle cx="22" cy="22" r="14" {...S} />
    <path d="M22 13l6 4-2 7h-8l-2-7z" fill="var(--ic-ink-dark)" />
    <rect x="30" y="32" width="28" height="24" rx="3" {...P} /><rect x="30" y="32" width="28" height="24" rx="3" {...S} />
    <rect x="35" y="37" width="18" height="5" {...A} /><path d="M35 47h18M35 52h12" {...S} strokeWidth={2} />
  </>),
  assunto: () => svg(<>
    <path d="M6 10h32a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H18l-8 7v-7H6a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4z" {...P} />
    <path d="M6 10h32a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H18l-8 7v-7H6a4 4 0 0 1-4-4V14a4 4 0 0 1 4-4z" {...S} />
    <path d="M26 30h32a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4h-4v7l-8-7H26a4 4 0 0 1-4-4" {...A} />
    <path d="M26 30h32a4 4 0 0 1 4 4v12a4 4 0 0 1-4 4h-4v7l-8-7H26a4 4 0 0 1-4-4" {...S} />
    <path d="M12 20h20M12 25h12M32 40h20" {...S} strokeWidth={2} />
  </>),
};
const FALLBACK_ART = FEATURE_ART.outros!;

/* ---------------- emblemas (marca de cada divisão) ---------------- */
export function Emblem({ theme, size = 36 }: { theme: LeagueTheme; size?: number }) {
  if (theme === 'ucl') return <img src="/brand/ucl-icon.png" width={size} height={size} alt="" className="emblem" />;
  if (theme === 'uel')
    return (
      <svg viewBox="0 0 64 64" width={size} height={size} className="emblem" aria-hidden="true">
        <circle cx="32" cy="32" r="30" fill="#0B0B0B" />
        <path d="M14 46a22 22 0 0 1 0-28M50 18a22 22 0 0 1 0 28" fill="none" stroke="#FF7900" strokeWidth="5" strokeLinecap="round" />
        <path d="M22 12h20l-4 22-3 6v8h5v4H24v-4h5v-8l-3-6z" fill="#E9E9E9" />
        <path d="M26 14h4l-2 18zM34 14h4l-4 18z" fill="#FF9A3D" />
      </svg>
    );
  return <img src="/logo-160.png" width={size} height={size} alt="" className="emblem" />;
}

/* ---------------- troféus para os banners (desenho próprio) ---------------- */
function Trophy({ theme }: { theme: LeagueTheme }) {
  if (theme === 'uel')
    return (
      <svg viewBox="0 0 120 160" className="bn-trophy" aria-hidden="true">
        <defs>
          <linearGradient id="uelSilver" x1="0" x2="1"><stop offset="0" stopColor="#9a9a9a" /><stop offset="0.45" stopColor="#ffffff" /><stop offset="1" stopColor="#7a7a7a" /></linearGradient>
        </defs>
        <path d="M18 8h84l-18 70-10 22v24h14v14H32v-14h14v-24L36 78z" fill="url(#uelSilver)" />
        <path d="M34 12h12l-6 64zM74 12h12l-12 64z" fill="#FF7900" opacity="0.55" />
        <path d="M18 8h84l-18 70-10 22v24h14v14H32v-14h14v-24L36 78z" fill="none" stroke="#FFC046" strokeOpacity="0.5" strokeWidth="2" />
      </svg>
    );
  return (
    <svg viewBox="0 0 120 160" className="bn-trophy" aria-hidden="true">
      <defs>
        <linearGradient id="uclSilver" x1="0" x2="1"><stop offset="0" stopColor="#8fa3c8" /><stop offset="0.5" stopColor="#ffffff" /><stop offset="1" stopColor="#6f84ad" /></linearGradient>
      </defs>
      <path d="M30 14h60v38a30 30 0 0 1-60 0z" fill="url(#uclSilver)" />
      <path d="M30 22C6 18 4 58 34 66M90 22c24-4 26 36-4 44" fill="none" stroke="url(#uclSilver)" strokeWidth="7" strokeLinecap="round" />
      <path d="M52 82h16v26H52z" fill="url(#uclSilver)" />
      <path d="M36 108h48l6 22H30z" fill="url(#uclSilver)" />
      <rect x="26" y="130" width="68" height="12" rx="3" fill="#c9d6ee" />
    </svg>
  );
}

/* ---------------- banners (texto em HTML, dados sempre dinâmicos) ---------------- */
export type BannerKind = 'institucional' | 'proxima' | 'prejogo' | 'posjogo' | 'mercado' | 'sorteio' | 'classificacao' | 'craque' | 'time' | 'campeao' | 'final' | 'janela';
const BANNER_EYEBROW: Record<BannerKind, string> = {
  institucional: '', proxima: 'Próxima rodada', prejogo: 'Pré-jogo', posjogo: 'Pós-jogo', mercado: 'Mercado da Bola', sorteio: 'Sorteio oficial',
  classificacao: 'Classificação', craque: 'Craque da rodada', time: 'Time da rodada', campeao: 'Campeão da temporada', final: 'A grande final', janela: 'Janela de transferências',
};

export function ThemeBanner({ kind = 'institucional', title, subtitle, eyebrow, right, onClick, active }: {
  kind?: BannerKind; title?: string; subtitle?: string; eyebrow?: string; right?: ReactNode; onClick?: () => void; active?: boolean;
}) {
  const t = currentTheme();
  const name = t === 'uel' ? 'Europa League' : t === 'ucl' ? 'Champions League' : 'Donos da Bola';
  const body = (
    <>
      <span className="bn-light l" /><span className="bn-light r" />
      <div className="bn-text">
        {kind === 'institucional' ? (
          <>
            <div className="bn-lockup"><Emblem theme={t} size={44} /><b>{title ?? name}</b></div>
            {subtitle && <span className="bn-sub">{subtitle}</span>}
          </>
        ) : (
          <>
            <em className="bn-eyebrow">{eyebrow ?? BANNER_EYEBROW[kind]}</em>
            {title && <b className="bn-title">{title}</b>}
            {subtitle && <span className="bn-sub">{subtitle}</span>}
          </>
        )}
      </div>
      <div className="bn-right">{right ?? (kind === 'institucional' || kind === 'campeao' || kind === 'final' ? <Trophy theme={t} /> : null)}</div>
    </>
  );
  const cls = `bn bn-${kind}${active ? ' on' : ''}`;
  return onClick ? (
    <button type="button" className={cls} onClick={onClick} aria-pressed={active}>{body}</button>
  ) : (
    <section className={cls}>{body}</section>
  );
}

/* ---------------- card de funcionalidade ---------------- */
export function LeagueFeatureCard({ k, title, text, href, hot, compact }: { k: string; title: string; text?: string; href: string; hot?: boolean; compact?: boolean }) {
  const Art = FEATURE_ART[k] ?? FALLBACK_ART;
  return (
    <a className={`lfc${compact ? ' compact' : ''}`} href={href}>
      <span className="lfc-text">
        <b className="lfc-title">{title}</b>
        {text && <span className="lfc-desc">{text}</span>}
      </span>
      <span className="lfc-art">{Art()}</span>
      {hot && !compact && <em className="lfc-new">Novo</em>}
      <svg className="lfc-go" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
    </a>
  );
}

/** Data da próxima rodada da divisão escolhida (só com dados reais; sem calendário, retorna null). */
export function nextRoundOf(view: { divisions?: Array<{ name: string; matches: Array<{ round: number; date: string | null; played: boolean }> }> } | null | undefined, div: string) {
  const d = view?.divisions?.find((x) => (x.name.match(/\d+/)?.[0] ?? '') === div) ?? view?.divisions?.[Number(div) - 1];
  const next = d?.matches.filter((m) => !m.played && m.date).sort((a, b) => String(a.date).localeCompare(String(b.date)))[0];
  return next ? { round: next.round, date: next.date! } : null;
}
