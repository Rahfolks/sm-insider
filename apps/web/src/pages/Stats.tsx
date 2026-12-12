import { useMemo, useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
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

/** Posts de estatística no estilo das páginas de futebol: card branco, lista com emoji e escudos. */
export function Stats() {
  const { league } = useApp();
  const toast = useToast();
  const d = useAsync(() => api<{ ideas: Idea[] }>(`/leagues/${league.id}/stats`), [league.id]);
  const [kind, setKind] = useState('');
  const [sel, setSel] = useState<Idea | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'' | 'gpt' | 'art'>('');
  const [made, setMade] = useState<{ id: string; url: string | null; caption: string } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const [tried, setTried] = useState<string[]>([]);
  const [paste, setPaste] = useState('');
  const [source, setSource] = useState('');
  const [pasting, setPasting] = useState(false);

  const colar = async () => {
    setPasting(true);
    try {
      const r = await api<{ idea: Idea; note: string | null }>(`/leagues/${league.id}/stats/from-post`, { method: 'POST', body: { caption: paste.trim(), source: source.trim() } });
      escolher(r.idea);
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
      const r = await api<{ id: string; url: string | null; caption: string }>(`/leagues/${league.id}/stats`, { method: 'POST', body: { ideaId: sel.id, label: sel.label, text: text.trim(), clubs: sel.clubs } });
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
      await api(`/content/${made.id}/approve`, { method: 'POST' });
      setPublishing({ id: made.id, status: 'approved', title: sel.label, body: made.caption, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'post_stat', name: 'Post de estatística' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap stack">
      <section className="card">
        <h2 className="h2">Colar post</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>Copie a legenda de um post de outra página (ex.: @aupseven, @fut_sevenn) e cole aqui. O GPT reescreve no nosso formato, liga aos clubes da liga quando o jogador citado está num elenco e põe o crédito "via @perfil".</p>
        <label className="f">Legenda do post<textarea className="in" style={{ minHeight: 140 }} value={paste} maxLength={4000} onChange={(e) => setPaste(e.target.value)} placeholder={'Últimos 10 jogos do Manchester City:\n2 Vitórias ✅\n…'} /></label>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label className="f" style={{ flex: '1 1 180px', margin: 0 }}>Página de origem<input className="in" value={source} maxLength={40} onChange={(e) => setSource(e.target.value)} placeholder="@aupseven" /></label>
          <button className="btn pri" disabled={pasting || paste.trim().length < 10} onClick={colar}>{pasting ? <><span className="spin" /> Reescrevendo…</> : 'Transformar em post'}</button>
        </div>
      </section>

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

      {sel && (
        <section className="card st-editor" id="st-editor">
          <div className="stack">
            <h2 className="h2" style={{ fontSize: 24 }}>{sel.label}</h2>
            <textarea className="in st-text" value={text} maxLength={1500} onChange={(e) => { setText(e.target.value); setMade(null); }} />
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {sel.kind !== 'colado' && <button className="btn" disabled={!!busy} onClick={outroFechamento}>{busy === 'gpt' ? <><span className="spin" /> Pensando…</> : 'Outra provocação (GPT)'}</button>}
              <button className="btn pri" disabled={!!busy || text.trim().length < 5} onClick={gerar}>{busy === 'art' ? <><span className="spin" /> Montando o card…</> : made ? 'Refazer card' : 'Gerar card'}</button>
            </div>
            <p className="sm faint" style={{ margin: 0 }}>A lista vai na imagem. A legenda no grupo é a última linha, com as @marcações.</p>
          </div>
          <div className="stack">
            {made ? (
              <>
                {made.url ? <img className="st-img" src={made.url} alt={sel.label} /> : <div className="meme-ph">Sem prévia</div>}
                <pre className="cq-body">{made.caption}</pre>
                <button className="btn pri" onClick={enviar}>Aprovar e enviar</button>
              </>
            ) : (
              <div className="meme-ph">O card aparece aqui.</div>
            )}
          </div>
        </section>
      )}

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
