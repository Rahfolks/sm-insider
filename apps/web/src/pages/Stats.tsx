import { useMemo, useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Idea = { id: string; kind: string; label: string; text: string; closing: string; clubs: string[]; tags: string[] };

const KINDS: Array<{ k: string; t: string }> = [
  { k: '', t: 'Todos' },
  { k: 'ultimos', t: 'Fase' },
  { k: 'rodada', t: 'Rodada' },
  { k: 'fim', t: 'No fim' },
  { k: 'artilharia', t: 'Artilharia' },
  { k: 'notas', t: 'Notas' },
  { k: 'tabela', t: 'Tabela' },
  { k: 'mercado', t: 'Mercado' },
  { k: 'fala', t: 'Falas' },
];

type IgPost = { id: string; caption: string; type: string; mediaUrl: string | null; permalink: string; timestamp: string; likes: number | null; comments: number | null };
type IgProfile = { username: string; name: string; followers: number | null; posts: IgPost[] };

/** Lê uma imagem do aparelho e devolve JPEG reduzido (data URL). */
async function toJpeg(f: File | null | undefined, max: number): Promise<string | null> {
  if (!f || !f.type.startsWith('image/')) return null;
  try {
    const url = URL.createObjectURL(f);
    const img = new Image();
    await new Promise<void>((ok, err) => { img.onload = () => ok(); img.onerror = () => err(new Error('imagem inválida')); img.src = url; });
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * k);
    c.height = Math.round(img.height * k);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    return c.toDataURL('image/jpeg', 0.85);
  } catch {
    return null;
  }
}

const PROFILES_KEY = 'ddb.igProfiles';
const loadProfiles = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(PROFILES_KEY) ?? 'null');
    if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v.slice(0, 8);
  } catch { /* sem armazenamento */ }
  return ['aupseven', 'fut_sevenn'];
};
const saveProfiles = (xs: string[]) => {
  try { localStorage.setItem(PROFILES_KEY, JSON.stringify(xs.slice(0, 8))); } catch { /* sem armazenamento */ }
};
const fmtN = (n: number | null) => (n === null ? '' : n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1).replace('.', ',')} mil` : String(n));

/**
 * Posts no estilo das páginas de futebol: card branco, lista com emoji e escudos.
 * mode "liga": ideias tiradas dos dados da liga. mode "curiosidades": posts de perfis do Instagram e "Colar post".
 */
export function Stats({ mode = 'liga' }: { mode?: 'liga' | 'curiosidades' }) {
  const { league } = useApp();
  const toast = useToast();
  const d = useAsync(() => (mode === 'liga' ? api<{ ideas: Idea[] }>(`/leagues/${league.id}/stats`) : Promise.resolve({ ideas: [] as Idea[] })), [league.id, mode]);
  const ig = useAsync(() => (mode === 'curiosidades' ? api<{ configured: boolean }>(`/leagues/${league.id}/instagram/status`) : Promise.resolve({ configured: false })), [league.id, mode]);
  const [profiles, setProfiles] = useState<string[]>(loadProfiles);
  const [profileIn, setProfileIn] = useState('');
  const [feed, setFeed] = useState<IgProfile | null>(null);
  const [loadingFeed, setLoadingFeed] = useState('');
  const [postBusy, setPostBusy] = useState('');
  const [repost, setRepost] = useState<{ post: IgPost; comment: string } | null>(null);

  const verPerfil = async (p: string) => {
    setLoadingFeed(p);
    try {
      const r = await api<IgProfile>(`/leagues/${league.id}/instagram/posts`, { method: 'POST', body: { profile: p, limit: 12 } });
      setFeed(r);
      setProfileIn('');
      const next = [r.username, ...profiles.filter((x) => x !== r.username)];
      setProfiles(next);
      saveProfiles(next);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setLoadingFeed('');
    }
  };
  const tirarPerfil = (p: string) => {
    const next = profiles.filter((x) => x !== p);
    setProfiles(next);
    saveProfiles(next);
  };
  const copiar = async (t: string) => {
    try {
      await navigator.clipboard.writeText(t);
      toast('Legenda copiada.');
    } catch {
      toast('Não deu para copiar aqui; selecione o texto na mão.', true);
    }
  };
  const transformar = async (p: IgPost) => {
    if (!feed) return;
    setPostBusy(p.id);
    try {
      const r = await api<{ idea: Idea; note: string | null }>(`/leagues/${league.id}/stats/from-post`, { method: 'POST', body: { caption: p.caption, source: feed.username } });
      escolher(r.idea);
      if (r.note) toast(r.note, true);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setPostBusy('');
    }
  };
  const repassar = async () => {
    if (!repost || !feed) return;
    setPostBusy(repost.post.id);
    try {
      const r = await api<{ id: string; body: string }>(`/leagues/${league.id}/instagram/repost`, { method: 'POST', body: { username: feed.username, permalink: repost.post.permalink, comment: repost.comment.trim() } });
      await api(`/content/${r.id}/approve`, { method: 'POST' });
      setRepost(null);
      setPublishing({ id: r.id, status: 'approved', title: `Repost · @${feed.username}`, body: r.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'post_stat', name: 'Post de estatística' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setPostBusy('');
    }
  };
  const [kind, setKind] = useState('');
  const [sel, setSel] = useState<Idea | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'' | 'gpt' | 'art'>('');
  const [made, setMade] = useState<{ id: string; url: string | null; caption: string; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const [tried, setTried] = useState<string[]>([]);
  const [paste, setPaste] = useState('');
  const [source, setSource] = useState('');
  const [pasting, setPasting] = useState(false);
  const [shot, setShot] = useState<string | null>(null);

  /** Reduz o print no aparelho (máx. 1600 px, JPEG) antes de mandar. */
  const lerPrint = async (f: File | null | undefined) => {
    const u = await toJpeg(f, 1600);
    if (u) setShot(u);
    else if (f) toast('Não consegui abrir essa imagem.', true);
  };
  const [photos, setPhotos] = useState<Array<string | null>>([null, null]);
  const [photoBusy, setPhotoBusy] = useState(-1);
  const setPhoto = (i: number, u: string | null) => { setPhotos((xs) => xs.map((x, j) => (j === i ? u : x))); setMade(null); };
  const enviarFoto = async (i: number, f: File | null | undefined) => {
    const u = await toJpeg(f, 1200);
    if (u) setPhoto(i, u);
    else if (f) toast('Não consegui abrir essa imagem.', true);
  };
  const gerarFoto = async (i: number) => {
    if (!sel) return;
    setPhotoBusy(i);
    try {
      const r = await api<{ photo: string }>(`/leagues/${league.id}/stats/photo`, { method: 'POST', body: { clubId: sel.clubs[i] ?? sel.clubs[0], hint: sel.label } });
      setPhoto(i, r.photo);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setPhotoBusy(-1);
    }
  };
  const isLink = /^\s*https?:\/\/\S+\s*$/.test(paste);

  const colar = async () => {
    setPasting(true);
    try {
      const r = await api<{ idea: Idea; note: string | null }>(`/leagues/${league.id}/stats/from-post`, { method: 'POST', body: { caption: paste.trim(), source: source.trim(), ...(shot ? { image: shot } : {}) } });
      escolher(r.idea);
      setShot(null);
      if (r.note) toast(r.note, true);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setPasting(false);
    }
  };

  const ideas = useMemo(() => (d.data?.ideas ?? []).filter((i) => !kind || i.kind === kind), [d.data, kind]);

  const escolher = (i: Idea) => {
    setSel(i);
    setText(i.text);
    setPhotos([null, null]);
    setMade(null);
    setTried([i.closing]);
    setTimeout(() => document.getElementById('st-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  const outroFechamento = async () => {
    if (!sel) return;
    setBusy('gpt');
    try {
      const r = await api<{ closing: string | null; note?: string }>(`/leagues/${league.id}/stats/closing`, { method: 'POST', body: { ideaId: sel.id, avoid: tried.slice(-8) } });
      if (!r.closing) return toast(r.note ?? 'Sem sugestão agora.', true);
      const lines = text.split('\n');
      let last = lines.length - 1;
      while (last > 0 && !lines[last]!.trim()) last--;
      lines[last] = r.closing;
      setText(lines.join('\n'));
      setTried((t) => [...t, r.closing!]);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };

  const gerar = async () => {
    if (!sel) return;
    setBusy('art');
    try {
      const r = await api<{ id: string; url: string | null; caption: string }>(`/leagues/${league.id}/stats`, { method: 'POST', body: { ideaId: sel.id, label: sel.label, text: text.trim(), clubs: sel.clubs, photos: photos.filter((x): x is string => !!x) } });
      setMade(r);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };

  const enviar = async () => {
    if (!made || !sel) return;
    try {
      await approveWithEdits(made.id, sel.label, made.caption, !!made.edited);
      setPublishing({ id: made.id, status: 'approved', title: sel.label, body: made.caption, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'post_stat', name: 'Post de estatística' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap stack">
      {mode === 'curiosidades' && (
      <>
      <section className="card">
        <h2 className="h2">Perfis do Instagram</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>Cole o link de um perfil (ex.: instagram.com/aupseven). O app traz os últimos posts; em cada um você copia a legenda, transforma em post nosso ou repassa com crédito.</p>
        {ig.data && !ig.data.configured && (
          <p className="sm" style={{ margin: '0 0 10px', padding: 10, border: '1px solid var(--line)', background: 'var(--surface)' }}>
            <b>Ainda não conectado.</b> Buscar posts pelo link do perfil só funciona depois da conexão com a Meta (passo a passo que te mandei). Até lá, use o <b>Colar post</b> abaixo com o print do post.
          </p>
        )}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label className="f" style={{ flex: '1 1 240px', margin: 0 }}>Link do perfil<input className="in" value={profileIn} maxLength={300} onChange={(e) => setProfileIn(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && profileIn.trim()) verPerfil(profileIn); }} placeholder="https://www.instagram.com/fut_sevenn" /></label>
          <button className="btn pri" disabled={!profileIn.trim() || !!loadingFeed || ig.data?.configured === false} onClick={() => verPerfil(profileIn)}>{loadingFeed && loadingFeed === profileIn ? <span className="spin" /> : 'Ver posts'}</button>
        </div>
        {profiles.length > 0 && (
          <div className="chips" style={{ marginTop: 10 }}>
            {profiles.map((p) => (
              <span key={p} className="ig-chip">
                <button className={feed?.username === p ? 'on' : ''} disabled={!!loadingFeed || ig.data?.configured === false} onClick={() => verPerfil(p)}>{loadingFeed === p ? <span className="spin" /> : `@${p}`}</button>
                <button className="ig-x" aria-label={`Tirar @${p}`} onClick={() => tirarPerfil(p)}>×</button>
              </span>
            ))}
          </div>
        )}
      </section>

      {feed && (
        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h2 className="h2" style={{ margin: 0 }}>@{feed.username}</h2>
            <span className="sm muted">{feed.name}{feed.followers !== null ? ` · ${fmtN(feed.followers)} seguidores` : ''}</span>
          </div>
          {feed.posts.length ? (
            <div className="ig-grid">
              {feed.posts.map((p) => (
                <article key={p.id} className="ig-post">
                  <a href={p.permalink} target="_blank" rel="noreferrer" className="ig-media">
                    {p.mediaUrl && p.type !== 'VIDEO' ? <img src={p.mediaUrl} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span>{p.type === 'VIDEO' ? '▶ Vídeo' : 'Abrir no Instagram'}</span>}
                  </a>
                  <div className="ig-meta">{p.timestamp ? new Date(p.timestamp).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }) : ''}{p.likes !== null ? ` · ♥ ${fmtN(p.likes)}` : ''}{p.comments !== null ? ` · 💬 ${fmtN(p.comments)}` : ''}</div>
                  <p className="ig-cap">{p.caption || 'Sem legenda.'}</p>
                  <div className="ig-actions">
                    <button className="btn sm pri" disabled={!p.caption || postBusy === p.id} onClick={() => transformar(p)}>{postBusy === p.id ? <span className="spin" /> : 'Transformar em post'}</button>
                    <button className="btn sm" onClick={() => setRepost({ post: p, comment: '' })}>Repassar com crédito</button>
                    <button className="btn sm" disabled={!p.caption} onClick={() => copiar(p.caption)}>Copiar legenda</button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="sm faint">Nenhum post público encontrado.</p>
          )}
        </section>
      )}

      <section className="card">
        <h2 className="h2">Colar post</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>Mande o print do post (ou a imagem salva do Instagram) ou cole o texto da legenda. O GPT reescreve no nosso formato, liga aos clubes da liga quando o jogador citado está num elenco e põe o crédito "via @perfil".</p>
        <div className="cp-shot">
          <label className="cp-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); lerPrint(e.dataTransfer.files[0]); }}>
            <input type="file" accept="image/*" hidden onChange={(e) => { lerPrint(e.target.files?.[0]); e.target.value = ''; }} />
            {shot ? <img src={shot} alt="Print do post" /> : <span><b>Print do post</b><br />Toque para escolher a foto ou o print (o app lê o texto da imagem)</span>}
          </label>
          {shot && <button className="btn sm" onClick={() => setShot(null)}>Tirar print</button>}
        </div>
        <label className="f">Legenda do post (opcional se mandar o print)<textarea className="in" style={{ minHeight: 120 }} value={paste} maxLength={4000} onChange={(e) => setPaste(e.target.value)} onPaste={(e) => { const f = [...e.clipboardData.files].find((x) => x.type.startsWith('image/')); if (f) { e.preventDefault(); lerPrint(f); } }} placeholder={'Cole aqui o texto do post, ou mande o print acima'} /></label>
        {isLink && !shot && <p className="sm" style={{ margin: '0 0 8px', color: 'var(--loss)' }}>Isso é um link. Sem a conexão da Meta o app não consegue abrir o Instagram: mande o print do post acima ou cole o texto da legenda.</p>}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label className="f" style={{ flex: '1 1 180px', margin: 0 }}>Página de origem<input className="in" value={source} maxLength={40} onChange={(e) => setSource(e.target.value)} placeholder="@aupseven" /></label>
          <button className="btn pri" disabled={pasting || (!shot && (paste.trim().length < 10 || isLink))} onClick={colar}>{pasting ? <><span className="spin" /> {shot ? 'Lendo o print…' : 'Reescrevendo…'}</> : 'Transformar em post'}</button>
        </div>
      </section>
      </>
      )}

      {mode === 'liga' && (
      <section className="card">
        <h2 className="h2">Posts de estatística</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>No estilo das páginas de futebol: card branco com a lista de números e uma provocação no fim. Tudo sai dos dados da liga. Escolha um, ajuste o texto e gere o card.</p>
        <div className="chips" style={{ marginBottom: 10 }}>
          {KINDS.map((x) => (
            <button key={x.k} className={`chip ${kind === x.k ? 'on' : ''}`} onClick={() => setKind(x.k)}>{x.t}</button>
          ))}
        </div>
        {d.loading && !d.data ? (
          <p className="sm faint"><span className="spin" /> Lendo os dados da liga…</p>
        ) : ideas.length ? (
          <div className="st-list">
            {ideas.map((i) => (
              <button key={i.id} className={`st-idea ${sel?.id === i.id ? 'on' : ''}`} onClick={() => escolher(i)}>
                <b>{i.label}</b>
                <span>{i.text.split('\n').filter(Boolean).slice(1, 3).join(' · ')}</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="sm faint">Nada desse tipo com os dados atuais.</p>
        )}
      </section>
      )}

      {sel && (
        <section className="card st-editor" id="st-editor">
          <div className="stack">
            <h2 className="h2" style={{ fontSize: 24 }}>{sel.label}</h2>
            <textarea className="in st-text" value={text} maxLength={1500} onChange={(e) => { setText(e.target.value); setMade(null); }} />
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {sel.kind !== 'colado' && <button className="btn" disabled={!!busy} onClick={outroFechamento}>{busy === 'gpt' ? <><span className="spin" /> Pensando…</> : 'Outra provocação (GPT)'}</button>}
              <button className="btn pri" disabled={!!busy || text.trim().length < 5} onClick={gerar}>{busy === 'art' ? <><span className="spin" /> Montando o card…</> : made ? 'Refazer card' : 'Gerar card'}</button>
            </div>
            <p className="sm faint" style={{ margin: 0 }}>A lista vai na imagem. A legenda no grupo é a última linha, com as @marcações. Linha entre **asteriscos** sai em negrito.</p>
            <div className="eyebrow" style={{ marginTop: 6 }}>Imagens do card</div>
            <p className="sm faint" style={{ margin: 0 }}>Duas fotos lado a lado, como nas páginas. Sem foto, vão os escudos dos clubes.</p>
            <div className="ph-slots">
              {photos.map((u, i) => (
                <div key={i} className="ph-slot">
                  <label className="ph-box">
                    <input type="file" accept="image/*" hidden onChange={(e) => { enviarFoto(i, e.target.files?.[0]); e.target.value = ''; }} />
                    {photoBusy === i ? <span><span className="spin" /> Gerando… (uns 20 s)</span> : u ? <img src={u} alt={`Foto ${i + 1}`} /> : <span>Foto {i + 1}<br /><small>toque para enviar</small></span>}
                  </label>
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <button className="btn sm" disabled={photoBusy >= 0} onClick={() => gerarFoto(i)}>Gerar com IA</button>
                    {u && <button className="btn sm" onClick={() => setPhoto(i, null)}>Tirar</button>}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="stack">
            {made ? (
              <>
                {made.url ? <img className="st-img" src={made.url} alt={sel.label} /> : <div className="meme-ph">Sem prévia</div>}
                <EditBody value={made.caption} onChange={(v) => setMade({ ...made, caption: v, edited: true })} label="Legenda" />
                <button className="btn pri" onClick={enviar}>Aprovar e enviar</button>
              </>
            ) : (
              <div className="meme-ph">O card aparece aqui.</div>
            )}
          </div>
        </section>
      )}

      <Sheet open={!!repost} onClose={() => setRepost(null)}>
        {repost && feed && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}>Repassar com crédito</h2>
            <p className="sm muted" style={{ marginTop: 0 }}>Vai só texto: seu comentário, "📲 via @{feed.username}" e o link do post (o WhatsApp abre o post original).</p>
            <label className="f">Seu comentário (opcional)<textarea className="in" style={{ minHeight: 110 }} value={repost.comment} maxLength={600} onChange={(e) => setRepost({ ...repost, comment: e.target.value })} placeholder="ex.: Olha isso, @Leandro Souza 👀" /></label>
            <pre className="cq-body">{[repost.comment.trim(), `📲 via @${feed.username}`, repost.post.permalink].filter(Boolean).join('\n\n')}</pre>
            <button className="btn pri" style={{ marginTop: 10 }} disabled={postBusy === repost.post.id} onClick={repassar}>{postBusy === repost.post.id ? <span className="spin" /> : 'Aprovar e escolher o grupo'}</button>
          </>
        )}
      </Sheet>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar post</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setMade(null); setSel(null); toast('Enviado. Acompanhe em Fila › Publicados.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
