import { useMemo, useState } from 'react';
import { ago, api, go, useAsync } from '../lib';
import { Empty, ErrorBox, Loading, useApp } from '../ui';

type Link = { smClubId: string; club: string; coachId: string | null; coach: string | null; position: number; division: string };
type Item = { id: string; title: string; url: string | null; at: string; image: string | null; short: boolean; links: Link[] };
type CanalData = { configured: boolean; sources: Array<{ name: string; status: string | null; error: string | null; checkedAt: string | null }>; items: Item[] };

const CANAIS: Record<string, { name: string; x: string; ig: string; yt: string }> = {
  cazetv: { name: 'CazéTV', x: 'https://x.com/CazeTVOficial', ig: 'https://www.instagram.com/cazetv/', yt: 'https://www.youtube.com/@CazeTV' },
};

/** Seção de um canal parceiro de resenha (CazéTV): vídeos e cortes viram enquete com o técnico ou repost marcando. */
export function Canal({ slug = 'cazetv' }: { slug?: string }) {
  const { league } = useApp();
  const cfg = CANAIS[slug]!;
  const d = useAsync(() => api<CanalData>(`/leagues/${league.id}/canal/${encodeURIComponent(cfg.name)}`), [league.id, slug]);
  const [f, setF] = useState<'todos' | 'liga' | 'shorts'>('todos');
  const items = useMemo(() => (d.data?.items ?? []).filter((i) => (f === 'liga' ? i.links.length > 0 : f === 'shorts' ? i.short : true)), [d.data, f]);

  const enquete = (i: Item) => {
    try {
      sessionStorage.setItem('central:start', JSON.stringify({ key: `hubnews:${i.id}`, title: i.title }));
    } catch {
      /* sem storage: abre a Central normal */
    }
    go('criar/central');
  };
  const repassar = (i: Item) => {
    try {
      sessionStorage.setItem('repost:start', JSON.stringify({ url: i.url, text: i.title, who: cfg.name }));
    } catch {
      /* idem */
    }
    go('criar/repost');
  };

  if (d.error) return <ErrorBox error={d.error} retry={d.reload} />;
  if (d.loading && !d.data) return <Loading lines={5} />;
  const data = d.data!;
  const err = data.sources.find((s) => s.error)?.error;

  return (
    <div className="stack canal">
      <header className="cn-top">
        <div>
          <span className="cn-kicker">Canal de resenha</span>
          <h2 className="cn-title">{cfg.name}</h2>
          <p className="cn-sub">Cortes, memes e manchetes do canal. Cada vídeo vira enquete com o técnico do clube citado ou repost marcando ele.</p>
        </div>
        <div className="cn-links">
          <a className="btn sm" href={cfg.yt} target="_blank" rel="noreferrer">YouTube ↗</a>
          <a className="btn sm" href={cfg.x} target="_blank" rel="noreferrer">X ↗</a>
          <a className="btn sm" href={cfg.ig} target="_blank" rel="noreferrer">Instagram ↗</a>
        </div>
      </header>

      {!data.configured && (
        <div className="real-note"><b>Falta ligar o YouTube.</b> Cadastre a chave <code>YOUTUBE_API_KEY</code> no Render (grátis no Google Cloud) e os vídeos da {cfg.name} aparecem aqui sozinhos, a cada 3 horas.</div>
      )}
      {data.configured && err && <div className="real-note"><b>Não consegui ler o canal.</b> {err}</div>}

      <div className="chips">
        {(['todos', 'liga', 'shorts'] as const).map((k) => (
          <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{k === 'todos' ? 'Tudo' : k === 'liga' ? '👑 Cita clube da liga' : '⚡ Cortes curtos'}</button>
        ))}
        <button onClick={() => go('criar/repost')}>📲 Colar post do X</button>
      </div>

      {items.length === 0 ? (
        <Empty title="Nenhum vídeo ainda">{data.configured ? 'A leitura do canal roda a cada 3 horas.' : 'Os vídeos aparecem aqui depois da chave do YouTube.'}</Empty>
      ) : (
        <div className="cn-grid">
          {items.map((i, n) => (
            <article key={i.id} className={`cn-card${n === 0 && f === 'todos' ? ' cn-hero' : ''}`}>
              <a className="cn-thumb" href={i.url ?? undefined} target="_blank" rel="noreferrer">
                {i.image ? <img src={i.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span>▶</span>}
                {i.short && <em className="cn-badge">Corte</em>}
              </a>
              <div className="cn-body">
                <a className="cn-t" href={i.url ?? undefined} target="_blank" rel="noreferrer">{i.title}</a>
                <div className="cn-meta">
                  <span>{ago(i.at)}</span>
                  {i.links.map((l) => <span key={l.smClubId} className="cn-liga">👑 {l.coach ? `@${l.coach}` : l.club}</span>)}
                </div>
                <div className="cn-acts">
                  <button className="btn sm pri" onClick={() => enquete(i)}>📊 {i.links.length ? 'Enquete com o técnico' : 'Enquete'}</button>
                  <button className="btn sm" onClick={() => repassar(i)}>📲 Repassar{i.links.length ? ' marcando' : ''}</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
