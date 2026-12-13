import { useEffect, useState } from 'react';
import { api } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Link = { smClubId: string; club: string; coachId: string | null; coach: string | null; position: number; division: string };
type Prep = { platform: 'x' | 'instagram'; username: string | null; url: string; links: Link[]; comment: string };

const QUICK = [
  { user: 'CazeTVOficial', label: 'CazéTV no X', href: 'https://x.com/CazeTVOficial' },
  { user: 'tntsportsbr', label: 'TNT Sports no Instagram', href: 'https://www.instagram.com/tntsportsbr/' },
];

/** Repassar post do X ou do Instagram no grupo, com crédito e marcando os técnicos dos clubes citados. */
export function Repost() {
  const { league } = useApp();
  const toast = useToast();
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [prep, setPrep] = useState<Prep | null>(null);
  const [comment, setComment] = useState('');
  const [who, setWho] = useState('');
  const [busy, setBusy] = useState<'' | 'prep' | 'save'>('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const preparar = async (u = url, t = text, credit = '') => {
    setBusy('prep');
    try {
      const r = await api<Prep>(`/leagues/${league.id}/social/prepare`, { method: 'POST', body: { url: u.trim(), text: t.trim(), username: credit } });
      setPrep(r);
      setComment(r.comment);
      setWho(credit || r.username || '');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const credit = prep ? (who ? `📲 via @${who.replace(/^@/, '')}${prep.platform === 'x' ? ' no X' : ''}` : `📲 via ${prep.platform === 'x' ? 'X' : 'Instagram'}`) : '';
  const enviar = async () => {
    if (!prep) return;
    setBusy('save');
    try {
      const coachIds = prep.links.map((l) => l.coachId).filter((c): c is string => !!c && comment.includes('@'));
      const r = await api<{ id: string; body: string }>(`/leagues/${league.id}/social/repost`, { method: 'POST', body: { url: prep.url, username: who, comment: comment.trim(), coachIds } });
      await api(`/content/${r.id}/approve`, { method: 'POST' });
      setPublishing({ id: r.id, status: 'approved', title: `Repost${who ? ` · @${who}` : ''}`, body: r.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'post_stat', name: 'Post de estatística' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  // vindo de outra seção (ex.: CazéTV): já chega com link, texto e crédito
  useEffect(() => {
    try {
      const st = JSON.parse(sessionStorage.getItem('repost:start') ?? 'null') as { url: string; text: string; who?: string } | null;
      sessionStorage.removeItem('repost:start');
      if (st?.url) {
        setUrl(st.url);
        setText(st.text);
        void preparar(st.url, st.text, st.who ?? '');
      }
    } catch {
      /* nada */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const limpar = () => {
    setUrl('');
    setText('');
    setPrep(null);
    setComment('');
  };

  return (
    <div className="stack">
      <section className="card">
        <h2 className="h2">Repassar do X, Instagram ou YouTube</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>Abra o post, copie o link e o texto e cole aqui. O app acha os clubes da liga citados, marca os técnicos e manda com crédito e o link (o WhatsApp mostra a prévia).</p>
        <div className="chips" style={{ marginBottom: 10 }}>
          {QUICK.map((q) => (
            <a key={q.user} className="btn sm" href={q.href} target="_blank" rel="noreferrer">Abrir {q.label} ↗</a>
          ))}
        </div>
        <label className="f">Link do post<input className="in" value={url} maxLength={400} inputMode="url" onChange={(e) => { setUrl(e.target.value); setPrep(null); }} placeholder="Link do X, Instagram ou YouTube" /></label>
        <label className="f">Texto do post<textarea className="in" style={{ minHeight: 90 }} value={text} maxLength={2000} onChange={(e) => { setText(e.target.value); setPrep(null); }} placeholder="Cole aqui a legenda ou o texto do post (é por ele que o app acha os clubes e os técnicos)" /></label>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn pri" disabled={url.trim().length < 8 || !!busy} onClick={() => preparar()}>{busy === 'prep' ? <span className="spin" /> : 'Preparar repost'}</button>
          {(url || text) && <button className="btn ghost" onClick={limpar}>Limpar</button>}
        </div>
      </section>

      {prep && (
        <section className="card">
          <h2 className="h2">Post para o grupo</h2>
          {prep.links.length ? (
            <div className="chips" style={{ marginBottom: 10 }}>
              {prep.links.map((l) => (
                <span key={l.smClubId} className="tag">{l.club} · {l.coach ? `👑 @${l.coach}` : 'sem técnico'} · {l.position}º {l.division}</span>
              ))}
            </div>
          ) : (
            <p className="sm muted" style={{ marginTop: 0 }}>{text.trim() ? 'Nenhum clube da liga citado no texto: vai sem marcar técnico.' : 'Sem o texto do post, o app não acha os clubes. Cole o texto para marcar os técnicos.'}</p>
          )}
          <label className="f">Comentário<textarea className="in" style={{ minHeight: 90 }} value={comment} maxLength={600} onChange={(e) => setComment(e.target.value)} placeholder="ex.: @Leandro Souza, isso aqui é contigo 👀" /></label>
          <label className="f">Crédito (perfil)<input className="in" value={who} maxLength={40} onChange={(e) => setWho(e.target.value)} placeholder="ex.: tntsportsbr" /></label>
          <pre className="cq-body">{[comment.trim(), credit, prep.url].filter(Boolean).join('\n\n')}</pre>
          <button className="btn pri" style={{ marginTop: 10 }} disabled={!!busy} onClick={enviar}>{busy === 'save' ? <span className="spin" /> : 'Aprovar e escolher o grupo'}</button>
        </section>
      )}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar post</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); limpar(); toast('Enviado. Acompanhe em Fila › Publicados.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
