import { useState } from 'react';
import { api, useAsync } from '../lib';
import { atLeast, Empty, ErrorBox, Icon, Loading, Sheet, UTabs, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type PostRes = { id: string; title: string; body: string; art: string | null; poll: { question: string; options: string[] } | null };

type Match = { player: string; smClubId: string; club: string; by: 'nome' | 'sobrenome' };
type Source = { id: string; name: string; url: string; active: boolean; last_status: string | null; last_error: string | null; last_checked_at: string | null; last_count: number | null };
type News = { id: string; url: string; title: string; source_name: string | null; published_at: string | null; created_at: string; matches: Match[]; used: boolean; favorite: boolean };
type Ref = { id: string; url: string | null; title: string; source_name: string | null; format: string | null; note: string | null; favorite: boolean; image_url: string | null; created_at: string };
type Res = { sources: Source[]; news: News[]; refs: Ref[] };

const STATUS: Record<string, { cls: string; label: string }> = {
  ok: { cls: 'ok', label: 'Lendo normalmente' },
  bloqueado: { cls: 'err', label: 'Bloqueado pelo site' },
  robots: { cls: 'err', label: 'Proibido no robots.txt' },
  sem_itens: { cls: 'warn', label: 'Abre, mas sem manchetes legíveis' },
  erro: { cls: 'err', label: 'Erro ao ler' },
};
const FORMATS = [
  ['meme', 'Meme'],
  ['manchete', 'Manchete'],
  ['comparativo', 'Comparativo'],
  ['ranking', 'Ranking'],
  ['enquete', 'Enquete'],
  ['mercado', 'Mercado'],
  ['curiosidade', 'Curiosidade'],
  ['outro', 'Outro'],
] as const;
const when = (d: string | null) => (d ? new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');

/** Radar de Tendências: futebol real cruzado com os elencos, referências editoriais e fontes. */
export function Tendencias({ only = 'real' }: { only?: 'real' | 'fontes' }) {
  const { league, role } = useApp();
  const toast = useToast();
  const admin = atLeast(role, 'league_admin');
  const data = useAsync(() => api<Res>(`/leagues/${league.id}/trends`), [league.id]);
  const [tab, setTab] = useState<'real' | 'refs' | 'fontes'>(only === 'real' ? 'real' : 'fontes');
  const [onlyLeague, setOnlyLeague] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [ref, setRef] = useState({ url: '', title: '', note: '', format: 'meme' });
  const [shot, setShot] = useState<string | null>(null);
  const [src, setSrc] = useState({ name: '', url: '' });
  const [fmt, setFmt] = useState<string>('todos');
  // post da notícia: técnicos marcados, @todos, pergunta provocativa e enquete
  const [postFor, setPostFor] = useState<string | null>(null);
  const [opt, setOpt] = useState({ tags: true, all: true, questions: true, poll: true });
  const [post, setPost] = useState<PostRes | null>(null);
  const [postBody, setPostBody] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const gerarPost = (itemId: string) =>
    run('post:' + itemId, async () => {
      const r = await api<PostRes>(`/leagues/${league.id}/uefa-news/${itemId}/post`, { method: 'POST', body: { tags: opt.tags ? 'tecnicos' : 'nenhum', questions: opt.questions, mentionAll: opt.all, poll: opt.poll } });
      setPost(r);
      setPostBody(r.body);
    });
  const enviarPost = () =>
    run('send', async () => {
      if (!post) return;
      if (postBody.trim() !== post.body.trim()) await api(`/content/${post.id}`, { method: 'PATCH', body: { title: post.title, body: postBody.trim() } });
      await api(`/content/${post.id}/approve`, { method: 'POST' });
      setPublishing({ id: post.id, status: 'approved', title: post.title, body: postBody.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'giro_europeu', name: 'Futebol Real × Liga' }, publications: [] });
    });

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      if (ok) toast(ok);
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const refresh = () =>
    run('refresh', async () => {
      const r = await api<{ sources: number; added: number }>(`/leagues/${league.id}/trends/refresh`, { method: 'POST' });
      toast(`${r.sources} ${r.sources === 1 ? 'fonte lida' : 'fontes lidas'}, ${r.added} ${r.added === 1 ? 'manchete nova' : 'manchetes novas'}.`);
    });
  const pickShot = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 6 * 1024 * 1024) return toast('Imagem muito grande (máx. 6 MB).', true);
    const r = new FileReader();
    r.onload = () => setShot(String(r.result));
    r.readAsDataURL(f);
  };
  const addRef = () =>
    run('ref', async () => {
      const r = await api<{ title: string; read: string }>(`/leagues/${league.id}/trends/refs`, { method: 'POST', body: { url: ref.url || undefined, title: ref.title || undefined, note: ref.note || undefined, format: ref.format, dataUrl: shot ?? undefined } });
      toast(r.read === 'bloqueado' ? 'Referência salva. O site não deixou ler o título; edite a anotação se quiser.' : 'Referência salva.');
      setRef({ url: '', title: '', note: '', format: ref.format });
      setShot(null);
    });

  if (data.loading && !data.data) return <div className="wrap"><Loading lines={6} /></div>;
  if (data.error) return <div className="wrap"><ErrorBox error={data.error} retry={data.reload} /></div>;
  const d = data.data!;
  const news = d.news.filter((n) => !onlyLeague || n.matches.length);
  const refs = d.refs.filter((r) => fmt === 'todos' || (fmt === 'fav' ? r.favorite : r.format === fmt));
  const okSources = d.sources.filter((s) => s.last_status === 'ok').length;

  return (
    <div className="wrap stack">
      <section className="card radar-head">
        <div>
          <h2 className="h2" style={{ margin: 0 }}>{only === 'real' ? 'Futebol real' : 'Fontes de notícias'}</h2>
          <p className="sm muted" style={{ margin: '6px 0 0' }}>
            {only === 'real'
              ? 'Manchetes do futebol real que citam jogadores dos elencos da liga. Escolha uma para virar post, ou monte o resumo da semana.'
              : 'Sites lidos a cada 3 horas e referências de formato. O app guarda só título, link e data, e respeita o que cada site permite.'}
          </p>
        </div>
        <button className="btn" disabled={busy === 'refresh'} onClick={refresh}>{busy === 'refresh' ? <span className="spin" /> : 'Ler fontes agora'}</button>
      </section>
      {only === 'real' ? (
        <div className="row" style={{ alignItems: 'center' }}>
          <a className="btn auto" href="#criar/giro_europeu">Montar resumo da semana por clube</a>
        </div>
      ) : (
        <UTabs value={tab} onChange={setTab} items={[['fontes', `Fontes (${okSources}/${d.sources.length} ok)`], ['refs', `Referências (${d.refs.length})`]]} />
      )}

      {tab === 'real' && (
        <section className="stack">
          <label className="check sm">
            <input type="checkbox" checked={onlyLeague} onChange={(e) => setOnlyLeague(e.target.checked)} />
            Só notícias com jogador de um elenco da liga
          </label>
          {news.length ? (
            <div className="tr-list">
              {news.slice(0, 80).map((n) => (
                <article key={n.id} className="tr-item">
                  <a href={n.url} target="_blank" rel="noreferrer" className="tr-title">{n.title}</a>
                  <span className="sm faint">{n.source_name ?? 'Fonte'} · {when(n.published_at ?? n.created_at)}{n.used ? ' · já virou conteúdo' : ''}</span>
                  {n.matches.length > 0 && (
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      {n.matches.map((m) => (
                        <span key={m.player} className="tag br" title={m.by === 'nome' ? 'Nome completo na manchete' : 'Sobrenome único na liga: confira'}>
                          {m.player} · {m.club}{m.by === 'sobrenome' ? ' (confira)' : ''}
                        </span>
                      ))}
                    </div>
                  )}
                  {n.matches.length > 0 && (
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <button className="btn sm pri" onClick={() => { setPostFor(postFor === n.id ? null : n.id); setPost(null); }}>📣 Post pro grupo</button>
                      <button className="btn sm" onClick={() => { location.hash = `criar/giro_europeu:${n.id}`; }}>Gerar Futebol Real × Liga</button>
                    </div>
                  )}
                  {postFor === n.id && (
                    <div className="card" style={{ padding: 12, margin: '4px 0 0' }}>
                      <label className="check sm"><input type="checkbox" checked={opt.tags} onChange={(e) => setOpt({ ...opt, tags: e.target.checked })} /> Marcar o técnico de cada clube citado</label>
                      <label className="check sm"><input type="checkbox" checked={opt.all} onChange={(e) => setOpt({ ...opt, all: e.target.checked })} /> 📣 Marcar todos do grupo (@todos)</label>
                      <label className="check sm"><input type="checkbox" checked={opt.questions} onChange={(e) => setOpt({ ...opt, questions: e.target.checked })} /> 🎙️ Pergunta provocativa para cada técnico</label>
                      <label className="check sm"><input type="checkbox" checked={opt.poll} onChange={(e) => setOpt({ ...opt, poll: e.target.checked })} /> 🗳️ Enquete do WhatsApp sobre o assunto</label>
                      <div className="row" style={{ gap: 6, marginTop: 8 }}>
                        <button className="btn sm pri" disabled={busy === 'post:' + n.id} onClick={() => gerarPost(n.id)}>{busy === 'post:' + n.id ? <><span className="spin" /> Gerando…</> : post ? 'Gerar de novo' : 'Gerar post'}</button>
                      </div>
                      {post && (
                        <div style={{ marginTop: 10 }}>
                          {post.art ? <img src={post.art} alt="Arte da notícia" style={{ width: '100%', maxWidth: 420, borderRadius: 12, display: 'block', marginBottom: 8 }} /> : null}
                          {opt.all ? <div className="sm" style={{ fontWeight: 700, marginBottom: 4 }}>📣 @todos (todo o grupo é notificado)</div> : null}
                          <textarea className="in" style={{ minHeight: 220, width: '100%' }} value={postBody} maxLength={12000} onChange={(e) => setPostBody(e.target.value)} />
                          {post.poll ? (
                            <div className="sm" style={{ margin: '8px 0' }}>
                              <b>🗳️ {post.poll.question}</b>
                              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{post.poll.options.map((o) => <li key={o}>{o}</li>)}</ul>
                            </div>
                          ) : null}
                          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                            <button className="btn sm pri" disabled={busy === 'send'} onClick={enviarPost}>{busy === 'send' ? <span className="spin" /> : 'Aprovar e enviar'}</button>
                            <a className="btn sm" href="#fila">Deixar na Fila</a>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <Empty title={onlyLeague ? 'Nenhuma manchete cita jogador da liga ainda' : 'Nenhuma manchete coletada'}>
              {okSources ? 'As fontes são lidas a cada 3 horas. Quando um jogador dos elencos aparecer numa manchete, ele surge aqui.' : 'Nenhuma fonte está lendo normalmente. Veja a aba Fontes.'}
            </Empty>
          )}
        </section>
      )}

      {tab === 'refs' && (
        <section className="stack">
          <div className="card stack">
            <b>Importar referência</b>
            <span className="sm faint">Cole o link de um post ou matéria e/ou envie o print. Serve de inspiração de formato; nada é republicado.</span>
            <div className="frow">
              <label className="f">Link<input className="in" value={ref.url} onChange={(e) => setRef({ ...ref, url: e.target.value })} placeholder="https://www.instagram.com/p/..." inputMode="url" /></label>
              <label className="f">
                Formato
                <select className="in" value={ref.format} onChange={(e) => setRef({ ...ref, format: e.target.value })}>
                  {FORMATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </label>
            </div>
            <label className="f">Título (opcional: o app tenta ler do link)<input className="in" value={ref.title} maxLength={200} onChange={(e) => setRef({ ...ref, title: e.target.value })} /></label>
            <label className="f">Por que é uma boa referência? (opcional)<textarea className="in" style={{ minHeight: 64 }} value={ref.note} maxLength={600} onChange={(e) => setRef({ ...ref, note: e.target.value })} placeholder="ex.: comparativo de dois jogadores com números grandes; dá pra fazer com os artilheiros da liga" /></label>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <label className="btn" style={{ cursor: 'pointer' }}>
                {shot ? 'Print escolhido ✓' : 'Enviar print'}
                <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => pickShot(e.target.files?.[0])} />
              </label>
              <button className="btn pri" disabled={busy === 'ref' || (!ref.url.trim() && !shot)} onClick={addRef}>{busy === 'ref' ? <span className="spin" /> : 'Salvar referência'}</button>
            </div>
          </div>
          <div className="chips">
            {[['todos', 'Todas'], ['fav', '★ Favoritas'], ...FORMATS].map(([k, l]) => (
              <button key={k} className={fmt === k ? 'on' : ''} onClick={() => setFmt(k)}>{l}</button>
            ))}
          </div>
          {refs.length ? (
            <div className="tr-refs">
              {refs.map((r) => (
                <article key={r.id} className="tr-ref">
                  {r.image_url && <img src={r.image_url} alt="" />}
                  <div className="stack" style={{ gap: 6, padding: 10 }}>
                    <div className="row" style={{ gap: 6, alignItems: 'center', justifyContent: 'space-between' }}>
                      <span className="tag">{FORMATS.find(([k]) => k === r.format)?.[1] ?? 'Outro'}</span>
                      <button className={`linkish${r.favorite ? ' fav' : ''}`} title="Favorita" onClick={() => run(`fav:${r.id}`, () => api(`/leagues/${league.id}/trends/items/${r.id}`, { method: 'PATCH', body: { favorite: !r.favorite } }))}>{r.favorite ? '★' : '☆'}</button>
                    </div>
                    {r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="tr-title">{r.title}</a> : <b>{r.title}</b>}
                    {r.note && <span className="sm muted">{r.note}</span>}
                    <span className="sm faint">{r.source_name ?? ''} · {when(r.created_at)}</span>
                    <button className="linkish sm" style={{ color: 'var(--loss)' }} onClick={() => run(`del:${r.id}`, () => api(`/leagues/${league.id}/trends/items/${r.id}`, { method: 'DELETE' }), 'Referência removida.')}>Remover</button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="Nenhuma referência">Importe links ou prints de posts que você curtiu (Que Jogada, TNT, GOAL…) para guiar os formatos.</Empty>
          )}
        </section>
      )}

      {tab === 'fontes' && (
        <section className="stack">
          {d.sources.map((s) => {
            const st = s.last_status ? STATUS[s.last_status] ?? { cls: '', label: s.last_status } : { cls: '', label: 'Ainda não lida' };
            return (
              <div key={s.id} className="card stack" style={{ gap: 6, opacity: s.active ? 1 : 0.55 }}>
                <div className="row" style={{ gap: 8, justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                  <b>{s.name}</b>
                  <span className={`tag ${st.cls}`}>{st.label}{s.last_status === 'ok' && s.last_count !== null ? ` · ${s.last_count} manchetes` : ''}</span>
                </div>
                <a className="sm faint" href={s.url} target="_blank" rel="noreferrer" style={{ overflowWrap: 'anywhere' }}>{s.url}</a>
                {s.last_error && <span className="sm muted">{s.last_error}</span>}
                <span className="sm faint">Última leitura: {when(s.last_checked_at)}</span>
                {admin && (
                  <div className="row" style={{ gap: 8 }}>
                    <button className="btn sm" onClick={() => run(`src:${s.id}`, () => api(`/leagues/${league.id}/trends/sources/${s.id}`, { method: 'PATCH', body: { active: !s.active } }))}>{s.active ? 'Pausar' : 'Ativar'}</button>
                    <button className="btn sm" onClick={() => run(`srcdel:${s.id}`, () => api(`/leagues/${league.id}/trends/sources/${s.id}`, { method: 'DELETE' }), 'Fonte removida.')}>Remover</button>
                  </div>
                )}
              </div>
            );
          })}
          {admin && (
            <div className="card stack">
              <b>Adicionar fonte</b>
              <span className="sm faint">Página de notícias ou feed RSS. Sites que bloqueiam leitura automática aparecem como bloqueados; para eles, use a importação por link ou print.</span>
              <div className="frow">
                <label className="f">Nome<input className="in" value={src.name} maxLength={60} onChange={(e) => setSrc({ ...src, name: e.target.value })} placeholder="ex.: ge · Futebol" /></label>
                <label className="f">Endereço<input className="in" value={src.url} onChange={(e) => setSrc({ ...src, url: e.target.value })} placeholder="https://" inputMode="url" /></label>
              </div>
              <button className="btn pri" style={{ alignSelf: 'flex-start' }} disabled={busy === 'src' || src.name.trim().length < 2 || !/^https:\/\//.test(src.url)} onClick={() => run('src', async () => { await api(`/leagues/${league.id}/trends/sources`, { method: 'POST', body: src }); setSrc({ name: '', url: '' }); }, 'Fonte adicionada. Toque em "Ler fontes agora" para testar.')}>Adicionar</button>
            </div>
          )}
        </section>
      )}
      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar notícia</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setPost(null); setPostFor(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
