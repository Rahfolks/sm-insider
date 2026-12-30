import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Cand = { name: string; label: string; pos: string; rating: number; isNew: boolean };
type Club = { smId: string; name: string; division: string; coach: { id: string; name: string } | null; candidates: Cand[] };
type Res = { id: string; title: string; body: string; art: string | null; poll: { question: string; options: string[] } };

/** "Quem vai brilhar?": um craque por clube da divisão, enquete com @todos, post e arte. */
export function Brilhar({ comp }: { comp: 'ucl' | 'uel' }) {
  const { league } = useApp();
  const toast = useToast();
  const division = comp === 'uel' ? '2' : '1';
  const name = comp === 'uel' ? 'Europa League' : 'Champions League';
  const data = useAsync(() => api<{ clubs: Club[] }>(`/leagues/${league.id}/brilhar`), [league.id]);
  const clubs = (data.data?.clubs ?? []).filter((c) => c.division === division && c.candidates.length);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [tags, setTags] = useState(true);
  const [mentionAll, setMentionAll] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const pickOf = (c: Club) => c.candidates.find((x) => x.name === picks[c.smId]) ?? c.candidates[0]!;

  const gerar = async () => {
    setBusy('gen');
    try {
      const r = await api<Res>(`/leagues/${league.id}/brilhar/post`, { method: 'POST', body: { division, picks: Object.fromEntries(clubs.map((c) => [c.smId, pickOf(c).name])), tags, mentionAll } });
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('br-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const enviar = async () => {
    if (!res) return;
    setBusy('send');
    try {
      if (body.trim() !== res.body.trim()) await api(`/content/${res.id}`, { method: 'PATCH', body: { title: res.title, body: body.trim() } });
      await api(`/content/${res.id}/approve`, { method: 'POST' });
      setPublishing({ id: res.id, status: 'approved', title: res.title, body: body.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'enquete', name: 'Enquete' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="wrap stack">
      <section className="card" style={{ borderTop: `6px solid ${comp === 'uel' ? '#FF6A13' : '#1238F0'}` }}>
        <h2 className="h2" style={{ margin: 0 }}>✨ Quem vai brilhar na {name}?</h2>
        <p className="sm muted">Um craque por clube da {division}ª divisão: são as opções da enquete do WhatsApp (máximo de 12). O app sugere o jogador de maior overall de cada elenco, já com os reforços; troque se quiser outro nome.</p>
        <div className="chips">
          <button className={tags ? 'on' : ''} onClick={() => { setTags(true); setRes(null); }}>Marcar técnicos</button>
          <button className={!tags ? 'on' : ''} onClick={() => { setTags(false); setRes(null); }}>Só o nome</button>
        </div>
        <label className="check sm" style={{ marginTop: 8 }}><input type="checkbox" checked={mentionAll} onChange={(e) => { setMentionAll(e.target.checked); setRes(null); }} /> 📣 Marcar todos do grupo (@todos) para votarem</label>
        {data.error ? <p className="sm" style={{ color: 'var(--red)' }}>{data.error}</p> : null}
      </section>

      <section className="card">
        {data.loading && <p className="sm faint">Carregando elencos…</p>}
        <div className="stack" style={{ gap: 0 }}>
          {clubs.map((c, i) => {
            const p = pickOf(c);
            return (
              <div key={c.smId} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 0', borderTop: i ? '1px solid var(--line)' : 'none', flexWrap: 'wrap' }}>
                <img src={`/crests/${c.smId}.png`} alt="" width={30} height={30} style={{ objectFit: 'contain' }} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
                <span style={{ flex: '1 1 160px', minWidth: 0 }}>
                  <b>{c.name}</b>
                  <div className="sm faint">{c.coach?.name ?? 'sem técnico'}</div>
                </span>
                <select className="in" style={{ flex: '1 1 220px', maxWidth: 320 }} value={p.name} onChange={(e) => { setPicks({ ...picks, [c.smId]: e.target.value }); setRes(null); }}>
                  {c.candidates.map((x) => <option key={x.name} value={x.name}>{x.label} · {x.pos} · {x.rating}{x.isNew ? ' · reforço' : ''}</option>)}
                </select>
              </div>
            );
          })}
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="btn pri" disabled={busy !== null || clubs.length < 2} onClick={gerar}>{busy === 'gen' ? <><span className="spin" /> Gerando…</> : '📣 Arte + enquete'}</button>
        </div>
        {res && (
          <div id="br-previa" style={{ marginTop: 16, paddingTop: 14, borderTop: '2px solid var(--line)' }}>
            <h3 style={{ margin: '0 0 8px' }}>Prévia · {res.title}</h3>
            {res.art ? <img src={res.art} alt="Arte quem vai brilhar" style={{ width: '100%', maxWidth: 480, borderRadius: 14, display: 'block', marginBottom: 10 }} /> : null}
            {mentionAll ? <div className="sm" style={{ fontWeight: 700, marginBottom: 4 }}>📣 @todos (todo o grupo é notificado)</div> : null}
            <label className="f">Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 260 }} value={body} maxLength={12000} onChange={(e) => setBody(e.target.value)} /></label>
            <div className="sm" style={{ margin: '0 0 10px' }}>
              <b>🗳️ {res.poll.question}</b>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{res.poll.options.map((o) => <li key={o}>{o}</li>)}</ul>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn pri" disabled={busy === 'send'} onClick={enviar}>{busy === 'send' ? <span className="spin" /> : 'Aprovar e enviar'}</button>
              <a className="btn" href="#fila">Deixar na Fila</a>
              <button className="btn" onClick={() => setRes(null)}>Fechar prévia</button>
            </div>
          </div>
        )}
      </section>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar enquete</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
