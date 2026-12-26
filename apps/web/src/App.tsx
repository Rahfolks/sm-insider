import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { api, configured, supabase, useAsync, useHash, useSession } from './lib';
import { AppCtx, atLeast, ErrorBox, Icon, Loading, Notice, setCrests, useToast, type Me, type Role, type ViewData } from './ui';
import { Ajustes, Criar, Fila, Grupo, Inicio, LEGACY, Liga } from './pages/Sections';
import { SorteioPublico, SorteioVerificacao } from './pages/SorteioPublico';
import { Palpite } from './pages/Palpite';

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
const logoSrc = () => (ACTIVE_BRAND?.theme === 'ucl' ? '/brand/ucl-icon.png' : ACTIVE_BRAND?.theme === 'uel' ? '/brand/uel-icon.png' : '/logo-160.png');
const Logo = () => (
  <div className="logo">
    <img className="logo-img" src={logoSrc()} width="40" height="40" alt="" />
    <b>
      {ACTIVE_BRAND?.line1 ? <>{ACTIVE_BRAND.line1} <span>{ACTIVE_BRAND.line2}</span></> : <>DONOS <span>DA BOLA</span></>}
    </b>
  </div>
);

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [mode, setMode] = useState<'password' | 'link'>('password');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const autoTried = useRef(false);
  // Dados salvos (autopreenchimento do navegador/celular): entra sozinho, uma vez, sem precisar tocar em "Entrar".
  const typed = (e: ChangeEvent<HTMLInputElement>) => {
    const t = (e.nativeEvent as InputEvent).inputType ?? '';
    return t.startsWith('insertText') || t.startsWith('delete') || t === 'insertCompositionText' || t === 'insertFromPaste';
  };
  const onAutofill = (e: ChangeEvent<HTMLInputElement>) => {
    if (mode !== 'password' || autoTried.current || typed(e)) return;
    setTimeout(() => {
      const f = formRef.current;
      const em = (f?.querySelector('#login-email') as HTMLInputElement | null)?.value ?? '';
      const pw = (f?.querySelector('#login-password') as HTMLInputElement | null)?.value ?? '';
      if (!f || autoTried.current || !/.+@.+\..+/.test(em) || pw.length < 4) return;
      autoTried.current = true;
      setEmail(em);
      setPassword(pw);
      f.requestSubmit();
    }, 250);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = formRef.current;
    const em = ((f?.querySelector('#login-email') as HTMLInputElement | null)?.value ?? email).trim();
    const pw = (f?.querySelector('#login-password') as HTMLInputElement | null)?.value ?? password;
    const r =
      mode === 'password'
        ? await supabase.auth.signInWithPassword({ email: em, password: pw })
        : await supabase.auth.signInWithOtp({ email: em, options: { emailRedirectTo: location.origin, shouldCreateUser: false } });
    setBusy(false);
    if (r.error) setMsg({ kind: 'err', text: r.error.message === 'Invalid login credentials' ? 'E-mail ou senha incorretos.' : r.error.message });
    else if (mode === 'link') setMsg({ kind: 'ok', text: 'Link enviado. Abra o e-mail neste aparelho para entrar.' });
  };
  return (
    <div className="login">
      <form className="card stack" onSubmit={submit} ref={formRef}>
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
          <input className="in" type="email" autoComplete="email" required value={email} onChange={(e) => { setEmail(e.target.value); onAutofill(e); }} id="login-email" />
        </label>
        {mode === 'password' && (
          <label className="f">
            Senha
            <span className="pw">
              <input className="in" type={show ? 'text' : 'password'} autoComplete="current-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} required value={password} onChange={(e) => { setPassword(e.target.value); onAutofill(e); }} id="login-password" />
              <button type="button" className="pw-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Esconder senha' : 'Mostrar senha'} aria-pressed={show} title={show ? 'Esconder senha' : 'Mostrar senha'}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
                  <circle cx="12" cy="12" r="3" />
                  {show && <path d="M3 3l18 18" />}
                </svg>
              </button>
            </span>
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
  const pickDiv = (d: string) => { setDivVis(d); try { localStorage.setItem(divKey, d); } catch { /* ignore */ } };
  const divBrand = league?.branding?.divisions?.[divVis];
  const brand = league?.branding?.theme ? { ...league.branding, ...(divBrand ?? {}) } : null;
  ACTIVE_BRAND = brand;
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
    <AppCtx.Provider value={{ me, league, role, view: view.data, viewError: view.error, viewLoading: view.loading, reloadView: view.reload }}>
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
            <h1 className="top-h1"><img className="top-logo" src={logoSrc()} alt="" width="36" height="36" />{current.label}</h1>
            <InstallButton />
            {me.leagues.length > 1 ? (
              <select
                className="in"
                style={{ width: 'auto' }}
                value={leagueId}
                aria-label="Liga"
                onChange={(e) => {
                  setLeagueId(e.target.value);
                  try {
                    localStorage.setItem('sm-league', e.target.value);
                  } catch {
                    /* ignore */
                  }
                }}
              >
                {me.leagues.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} · T{l.season}
                  </option>
                ))}
              </select>
            ) : (
              <span className="tag">
                {league.name} · T{league.season}
              </span>
            )}
            {settings && (
              <a className="btn ghost show-m" href="#ajustes" aria-label="Ajustes">
                <Icon k="cog" />
              </a>
            )}
            <button className="btn ghost" onClick={() => supabase.auth.signOut()} title={me.email ?? ''}>
              Sair
            </button>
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
              {league?.branding?.divisions && current.key === 'inicio' && (
                <div className="wrap" style={{ paddingBottom: 0 }}>
                  <div className="div-switch" role="tablist" aria-label="Divisão">
                    {Object.entries(league.branding.divisions).map(([k, b]) => (
                      <button key={k} role="tab" aria-selected={divVis === k} className={`div-tab t-${b.theme} ${divVis === k ? 'on' : ''}`} onClick={() => pickDiv(k)}>
                        <img src={`/brand/${b.theme}-icon.png`} alt="" width="24" height="24" />
                        <span>{b.title}</span>
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const b = league.branding.divisions[divVis] ?? Object.values(league.branding.divisions)[0]!;
                    const t = b.theme;
                    const cards: Array<[string, string, string]> = [
                      ['mercado', 'mercadobola', 'Mercado da Bola'], ['tribunal', 'tribunal', 'Tribunal da Bola'], ['setorista', 'setorista_fake', 'Plantão do Setorista'],
                      ['diario', 'jornal_da_rodada', 'Diário da Bola'], ['bolao', 'bolao', 'Bolão da Rodada'], ['tecnicos', 'tecnicos', 'Ranking dos Técnicos'], ['time', 'time', 'Time da Rodada'],
                    ];
                    return (
                      <>
                        <img className="div-banner" src={`/brand/theme/${t}-banner.jpg`} alt={b.title ?? ''} />
                        <h2 className={`destaque-h t-${t}`}>Em destaque</h2>
                        <div className={`destaque g-${t}`}>
                          {cards.map(([img, route, label]) => (
                            <a key={img} className={`dq dq-${img}`} href={`#criar/${route}`} aria-label={label}>
                              <img src={`/brand/theme/${t}-${img}.jpg`} alt={label} loading="lazy" />
                            </a>
                          ))}
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}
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
  if (hk === 'sorteio' && hv) {
    const [tok, sub] = hv.split('/');
    return sub === 'verificar' ? <SorteioVerificacao token={tok!} /> : <SorteioPublico token={tok!} />;
  }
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
