import { useEffect, useState, type FormEvent } from 'react';
import { api, configured, supabase, useAsync, useHash, useSession } from './lib';
import { AppCtx, atLeast, ErrorBox, Icon, Loading, Notice, setCrests, useToast, type Me, type Role, type ViewData } from './ui';
import { Ajustes, Criar, Fila, Grupo, Inicio, LEGACY, Liga } from './pages/Sections';
import { SorteioPublico } from './pages/SorteioPublico';
import { Palpite } from './pages/Palpite';
import { Emblem, type LeagueTheme } from './theme';

type Route = { key: string; label: string; icon: string; min: Role; page: () => JSX.Element | null };
const ROUTES: Route[] = [
  { key: 'inicio', label: 'Início', icon: 'home', min: 'coach', page: Inicio },
  { key: 'criar', label: 'Criar', icon: 'plus', min: 'editor', page: Criar },
  { key: 'fila', label: 'Fila', icon: 'inbox', min: 'editor', page: Fila },
  { key: 'liga', label: 'Liga', icon: 'trophy', min: 'coach', page: Liga },
  { key: 'grupo', label: 'Grupo', icon: 'chat', min: 'editor', page: Grupo },
  { key: 'ajustes', label: 'Ajustes', icon: 'cog', min: 'league_admin', page: Ajustes },
];

/** Marca da liga ativa (Donos da Bola por padrão; a Champions League tem a própria). */
let ACTIVE_BRAND: { theme?: string; line1?: string; line2?: string } | null = null;
const themeOf = (): LeagueTheme => (ACTIVE_BRAND?.theme === 'ucl' || ACTIVE_BRAND?.theme === 'uel' ? ACTIVE_BRAND.theme : 'donos');
const Logo = () => (
  <div className="logo">
    <Emblem theme={themeOf()} size={40} />
    <b>
      {ACTIVE_BRAND?.line1 ? <>{ACTIVE_BRAND.line1} <span>{ACTIVE_BRAND.line2}</span></> : <>DONOS <span>DA BOLA</span></>}
    </b>
  </div>
);

/** Claro/escuro: vale para qualquer liga e divisão (a identidade da divisão continua). */
function useMode(): ['light' | 'dark', () => void] {
  const [mode, setMode] = useState<'light' | 'dark'>(() => {
    try { return localStorage.getItem('sm-mode') === 'dark' ? 'dark' : 'light'; } catch { return 'light'; }
  });
  useEffect(() => {
    document.documentElement.dataset.mode = mode;
    try { localStorage.setItem('sm-mode', mode); } catch { /* ignore */ }
  }, [mode]);
  return [mode, () => setMode((m) => (m === 'dark' ? 'light' : 'dark'))];
}

/** Menu do perfil: e-mail, instalar app e sair (o sair saiu do topo, mas continua igual). */
function ProfileMenu({ email }: { email: string | null }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('.pm')) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('click', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="pm">
      <button className="icon-btn" aria-label="Perfil" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="pm-av">{(email ?? '?').slice(0, 1).toUpperCase()}</span>
      </button>
      {open && (
        <div className="pm-menu" role="menu">
          <div className="pm-mail">{email}</div>
          <InstallButton />
          <a className="pm-item" href="#ajustes" role="menuitem" onClick={() => setOpen(false)}>Ajustes</a>
          <button className="pm-item" role="menuitem" onClick={() => supabase.auth.signOut()}>Sair</button>
        </div>
      )}
    </div>
  );
}

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'password' | 'link'>('password');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const r =
      mode === 'password'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin, shouldCreateUser: false } });
    setBusy(false);
    if (r.error) setMsg({ kind: 'err', text: r.error.message === 'Invalid login credentials' ? 'E-mail ou senha incorretos.' : r.error.message });
    else if (mode === 'link') setMsg({ kind: 'ok', text: 'Link enviado. Abra o e-mail neste aparelho para entrar.' });
  };
  return (
    <div className="login">
      <form className="card stack" onSubmit={submit}>
        <Logo />
        <p className="muted" style={{ margin: 0 }}>
          A experiência profissional da sua liga do Soccer Manager.
        </p>
        <div className="tabs" style={{ margin: 0 }}>
          <button type="button" className={mode === 'password' ? 'on' : ''} onClick={() => setMode('password')}>
            E-mail e senha
          </button>
          <button type="button" className={mode === 'link' ? 'on' : ''} onClick={() => setMode('link')}>
            Link por e-mail
          </button>
        </div>
        <label className="f">
          E-mail
          <input className="in" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} id="login-email" />
        </label>
        {mode === 'password' && (
          <label className="f">
            Senha
            <input className="in" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} id="login-password" />
          </label>
        )}
        {msg && <Notice kind={msg.kind} title={msg.text} />}
        <button className="btn pri" disabled={busy}>
          {busy ? <span className="spin" /> : mode === 'password' ? 'Entrar' : 'Enviar link'}
        </button>
        <p className="sm faint" style={{ margin: 0 }}>
          Acesso por convite do administrador da liga.
        </p>
      </form>
    </div>
  );
}

/** Botão de instalar o app (Android/desktop); no iPhone mostra a instrução do Safari. */
function InstallButton() {
  const [evt, setEvt] = useState<Event & { prompt?: () => Promise<void> } | null>(null);
  const [ios, setIos] = useState(false);
  const toast = useToast();
  useEffect(() => {
    const standalone = matchMedia('(display-mode: standalone)').matches;
    setIos(!standalone && /iphone|ipad|ipod/i.test(navigator.userAgent));
    const on = (e: Event) => {
      e.preventDefault();
      setEvt(e as Event & { prompt: () => Promise<void> });
    };
    addEventListener('beforeinstallprompt', on);
    return () => removeEventListener('beforeinstallprompt', on);
  }, []);
  if (evt?.prompt)
    return (
      <button className="btn ghost" onClick={() => evt.prompt!().then(() => setEvt(null))}>
        <Icon k="dl" s={16} /> Instalar app
      </button>
    );
  if (ios)
    return (
      <button className="btn ghost" onClick={() => toast('No Safari: toque em Compartilhar e depois em "Adicionar à Tela de Início".')}>
        <Icon k="dl" s={16} /> Instalar app
      </button>
    );
  return null;
}

function Shell({ me }: { me: Me }) {
  const [leagueId, setLeagueId] = useState(() => {
    try {
      const saved = localStorage.getItem('sm-league');
      if (saved && me.leagues.some((l) => l.id === saved)) return saved;
    } catch {
      /* sem armazenamento */
    }
    return me.leagues[0]?.id ?? '';
  });
  const league = me.leagues.find((l) => l.id === leagueId);
  // ligas com identidade por divisão (Champions D1 / Europa D2): o visual do app segue a divisão escolhida
  const divKey = `sm-div-theme:${leagueId}`;
  const [divVis, setDivVis] = useState<string>(() => { try { return localStorage.getItem(divKey) ?? '1'; } catch { return '1'; } });
  useEffect(() => { try { setDivVis(localStorage.getItem(divKey) ?? '1'); } catch { setDivVis('1'); } }, [divKey]);
  const divBrand = league?.branding?.divisions?.[divVis];
  const brand = league?.branding?.theme ? { ...league.branding, ...(divBrand ?? {}) } : null;
  ACTIVE_BRAND = brand;
  // aplica o tema já na renderização (antes dos filhos), para emblema/banners nunca mostrarem a divisão anterior
  if (brand?.theme) document.documentElement.dataset.leagueTheme = brand.theme;
  else delete document.documentElement.dataset.leagueTheme;
  const [mode, toggleMode] = useMode();
  useEffect(() => {
    const on = () => document.body.classList.toggle('scrolled', window.scrollY > 8);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => {
    const t = brand?.theme ?? '';
    if (t) document.documentElement.dataset.leagueTheme = t;
    else delete document.documentElement.dataset.leagueTheme;
    document.title = league?.branding?.title ?? 'Donos da Bola';
  }, [brand?.theme, league?.branding?.title]);
  const role: Role = me.isSuperadmin ? 'superadmin' : (me.memberships.find((m) => m.league_id === leagueId)?.role ?? 'coach');
  const view = useAsync(() => (league ? api<ViewData>(`/leagues/${league.id}/view`) : Promise.resolve(null)), [leagueId]);
  const [route, arg] = useHash();
  // endereços antigos (#editorial/..., #memes, #competicoes...) viram os novos
  useEffect(() => {
    const to = LEGACY[route];
    if (to) location.replace(`#${to}${arg && !to.includes('/') ? `/${arg}` : ''}`);
  }, [route, arg]);
  setCrests(view.data?.crests);

  if (!league)
    return (
      <div className="login">
        <div className="card stack">
          <Logo />
          <Notice title="Você ainda não participa de nenhuma liga">Peça ao administrador da liga para vincular seu usuário ({me.email}).</Notice>
          <button className="btn" onClick={() => supabase.auth.signOut()}>
            Sair
          </button>
        </div>
      </div>
    );

  const allowed = ROUTES.filter((r) => atLeast(role, r.min));
  const current = allowed.find((r) => r.key === route) ?? allowed[0]!;
  const Page = current.page;
  // Ajustes fica na lista principal (antes ficava escondido no rodapé da barra lateral)
  const nav = allowed;
  const settings = allowed.find((r) => r.key === 'ajustes');

  return (
    <AppCtx.Provider value={{ me, league, role, view: view.data, viewError: view.error, viewLoading: view.loading, reloadView: view.reload, division: league.branding?.divisions ? divVis : undefined }}>
      <div className="app">
        <aside className="side" aria-label="Navegação principal">
          <Logo />
          <nav className="nav">
            {nav.map((r) => (
              <a key={r.key} href={`#${r.key}`} className={r.key === current.key ? 'on' : ''}>
                <Icon k={r.icon} />
                <span>{r.label}</span>
              </a>
            ))}
          </nav>
        </aside>
        <main>
          <header className="top">
            <div className="top-l">
              <span className="top-emb"><Emblem theme={themeOf()} size={32} /></span>
              <h1 className="top-h1">{current.label}</h1>
            </div>
            {me.leagues.length > 1 || league.branding?.divisions ? (
              <select
                className="in top-sel"
                value={`${leagueId}:${league.branding?.divisions ? divVis : ''}`}
                aria-label="Liga e divisão"
                onChange={(e) => {
                  const [lid, dv] = e.target.value.split(':');
                  setLeagueId(lid!);
                  try {
                    localStorage.setItem('sm-league', lid!);
                    if (dv) localStorage.setItem(`sm-div-theme:${lid}`, dv);
                  } catch {
                    /* ignore */
                  }
                  if (dv) setDivVis(dv);
                }}
              >
                {me.leagues.flatMap((l) =>
                  l.branding?.divisions
                    ? Object.entries(l.branding.divisions).map(([k, b]) => (
                        <option key={`${l.id}:${k}`} value={`${l.id}:${k}`}>{(b.title ?? l.name).replace(/\s+League$/i, '')} · D{k}</option>
                      ))
                    : [<option key={l.id} value={`${l.id}:`}>{l.name} · T{l.season}</option>],
                )}
              </select>
            ) : (
              <span className="tag top-tag">{league.name} · T{league.season}</span>
            )}
            <button className="icon-btn" onClick={toggleMode} aria-label={mode === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'} title={mode === 'dark' ? 'Tema claro' : 'Tema escuro'}>
              {mode === 'dark' ? (
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /></svg>
              )}
            </button>
            <ProfileMenu email={me.email} />
          </header>
          {view.error && !view.data && (
            <div className="wrap">
              <ErrorBox error={view.error} retry={view.reload} />
            </div>
          )}
          {view.loading && !view.data ? (
            <div className="wrap">
              <Loading lines={6} />
            </div>
          ) : (
            <>
              <Page />
            </>
          )}
        </main>
      </div>
      <nav className="bnav" aria-label="Navegação inferior" style={{ gridTemplateColumns: `repeat(${nav.length}, minmax(0, 1fr))` }}>
        {nav.map((r) => (
          <a key={r.key} href={`#${r.key}`} className={r.key === current.key ? 'on' : ''}>
            <Icon k={r.icon} />
            {r.label}
          </a>
        ))}
      </nav>
    </AppCtx.Provider>
  );
}

export default function App() {
  // link público de palpite do Bolão: abre sem login
  const [hk, hv] = useHash();
  if (hk === 'palpite' && hv) return <Palpite token={hv} />;
  if (hk === 'sorteio' && hv) return <SorteioPublico token={hv} />;
  return <AppAuth />;
}

function AppAuth() {
  const session = useSession();
  const me = useAsync(() => (session ? api<Me>('/me') : Promise.resolve(null)), [session?.user.id]);
  if (!configured)
    return (
      <div className="login">
        <div className="card stack">
          <Logo />
          <Notice kind="err" title="App sem configuração">
            Defina VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY e VITE_API_URL (veja .env.example).
          </Notice>
        </div>
      </div>
    );
  if (session === undefined) return <div className="login"><Loading /></div>;
  if (!session) return <Login />;
  if (me.loading && !me.data) return <div className="login"><Loading /></div>;
  if (me.error || !me.data)
    return (
      <div className="login">
        <div className="card stack">
          <Logo />
          <ErrorBox error={me.error ?? 'Sessão inválida.'} retry={me.reload} />
          <button className="btn" onClick={() => supabase.auth.signOut()}>
            Sair
          </button>
        </div>
      </div>
    );
  return <Shell me={me.data} />;
}

/** Aviso de versão nova (o service worker já baixou; falta recarregar). */
export function UpdateBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(true);
    window.addEventListener('app-updated', on);
    return () => window.removeEventListener('app-updated', on);
  }, []);
  if (!show) return null;
  return (
    <div className="update-banner" role="status">
      <span>Nova versão do app disponível.</span>
      <button className="btn pri auto" onClick={() => location.reload()}>Atualizar</button>
    </div>
  );
}
