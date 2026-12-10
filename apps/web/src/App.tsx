import { useEffect, useState, type FormEvent } from 'react';
import { api, configured, supabase, useAsync, useHash, useSession } from './lib';
import { AppCtx, atLeast, ErrorBox, Icon, Loading, Notice, setCrests, useToast, type Me, type Role, type ViewData } from './ui';
import { Dashboard } from './pages/Dashboard';
import { Competicoes } from './pages/Competicoes';
import { Insider } from './pages/Insider';
import { Editorial } from './pages/Editorial';
import { Resenha } from './pages/Resenha';
import { Papo } from './pages/Papo';
import { Memes } from './pages/Memes';
import { Treinadores } from './pages/Treinadores';
import { Tendencias } from './pages/Tendencias';
import { WhatsApp } from './pages/WhatsApp';
import { Autopilot } from './pages/Autopilot';
import { Atividades, Publicacoes } from './pages/Logs';
import { Config } from './pages/Config';

type Route = { key: string; label: string; icon: string; min: Role; group?: string; page: () => JSX.Element | null };
const ROUTES: Route[] = [
  { key: 'dashboard', label: 'Dashboard', icon: 'dash', min: 'coach', page: Dashboard },
  { key: 'insider', label: 'Central Insider', icon: 'news', min: 'coach', page: Insider },
  { key: 'competicoes', label: 'Competições', icon: 'trophy', min: 'coach', page: Competicoes },
  { key: 'editorial', label: 'Central Editorial', icon: 'pen', min: 'editor', group: 'Produção', page: Editorial },
  { key: 'papo', label: 'Resenha do dia', icon: 'chat', min: 'editor', group: 'Produção', page: Papo },
  { key: 'tendencias', label: 'Radar de Tendências', icon: 'news', min: 'editor', group: 'Produção', page: Tendencias },
  { key: 'memes', label: 'Central de Memes', icon: 'bolt', min: 'editor', group: 'Produção', page: Memes },
  { key: 'resenha', label: 'Respostas do grupo', icon: 'chat', min: 'editor', group: 'Produção', page: Resenha },
  { key: 'publicacoes', label: 'Publicações', icon: 'send', min: 'editor', group: 'Produção', page: Publicacoes },
  { key: 'treinadores', label: 'Treinadores', icon: 'user', min: 'league_admin', group: 'Produção', page: Treinadores },
  { key: 'autopilot', label: 'Autopilot', icon: 'bolt', min: 'league_admin', group: 'Produção', page: Autopilot },
  { key: 'whatsapp', label: 'WhatsApp Connect', icon: 'wa', min: 'superadmin', group: 'Sistema', page: WhatsApp },
  { key: 'atividades', label: 'Histórico de atividades', icon: 'log', min: 'league_admin', group: 'Sistema', page: Atividades },
  { key: 'config', label: 'Configurações', icon: 'cog', min: 'league_admin', group: 'Sistema', page: Config },
];

const Logo = () => (
  <div className="logo">
    <svg width="28" height="28" viewBox="0 0 512 512" aria-hidden="true">
      <path d="M256 40 76 108v118c0 116 76 198 180 244 104-46 180-128 180-244V108z" fill="#FF4D2E" />
    </svg>
    <b>
      SM <span>INSIDER</span>
    </b>
  </div>
);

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
  const role: Role = me.isSuperadmin ? 'superadmin' : (me.memberships.find((m) => m.league_id === leagueId)?.role ?? 'coach');
  const view = useAsync(() => (league ? api<ViewData>(`/leagues/${league.id}/view`) : Promise.resolve(null)), [leagueId]);
  const [route] = useHash();
  const [more, setMore] = useState(false);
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
  const current = allowed.find((r) => r.key === route) ?? (route === 'jogo' ? allowed.find((r) => r.key === 'competicoes') : undefined) ?? allowed[0]!;
  const Page = current.page;
  const navLinks = (onClick?: () => void) => {
    let lastGroup: string | undefined;
    return allowed.map((r) => {
      const head = r.group && r.group !== lastGroup ? <div className="navgrp">{r.group}</div> : null;
      lastGroup = r.group;
      return (
        <div key={r.key}>
          {head}
          <a href={`#${r.key}`} className={r.key === current.key ? 'on' : ''} onClick={onClick}>
            <Icon k={r.icon} />
            <span>{r.label}</span>
          </a>
        </div>
      );
    });
  };

  return (
    <AppCtx.Provider value={{ me, league, role, view: view.data, viewError: view.error, viewLoading: view.loading, reloadView: view.reload }}>
      <div className="app">
        <aside className="side" aria-label="Navegação principal">
          <Logo />
          <nav className="nav">{navLinks()}</nav>
        </aside>
        <main>
          <header className="top">
            <h1>{current.label}</h1>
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
            <Page />
          )}
        </main>
      </div>
      <nav className="bnav" aria-label="Navegação inferior">
        {allowed.slice(0, 4).map((r) => (
          <a key={r.key} href={`#${r.key}`} className={r.key === current.key ? 'on' : ''}>
            <Icon k={r.icon} />
            {r.label.replace('Central ', '')}
          </a>
        ))}
        <button onClick={() => setMore(true)}>
          <Icon k="more" />
          Mais
        </button>
      </nav>
      {more && (
        <div className="modal" onClick={(e) => e.target === e.currentTarget && setMore(false)}>
          <div className="sheet">
            <div className="tabs">
              <button onClick={() => setMore(false)}>Fechar</button>
            </div>
            <nav className="nav">{navLinks(() => setMore(false))}</nav>
          </div>
        </div>
      )}
    </AppCtx.Provider>
  );
}

export default function App() {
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
