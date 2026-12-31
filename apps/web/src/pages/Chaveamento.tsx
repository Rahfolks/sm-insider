import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Side = { id: string; name: string; coach: string | null };
type Tie = { fix: number; home: Side; away: Side; hs: number | null; as: number | null; hp: number | null; ap: number | null; played: boolean; winner: 'home' | 'away' | null; date: string | null };
type Phase = { key: string; label: string; date: string | null; ties: Tie[]; kind: string };
type Comp = { comp: string; clubs: number; phases: Phase[]; byes: Side[]; updatedAt: string | null };
type Res = { id: string; title: string; body: string; art: string | null; poll: { question: string; options: string[] } | null };

const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const Crest = ({ id, s = 28 }: { id: string; s?: number }) => <img src={`/crests/${id}.png`} alt="" width={s} height={s} style={{ objectFit: 'contain' }} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />;

/** Copa interna da liga: leitura dos confrontos de cada fase, quem já está classificado e o chaveamento em arte. */
export function Chaveamento() {
  const { league } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<{ comps: Comp[] }>(`/leagues/${league.id}/chaveamento`), [league.id]);
  const comps = data.data?.comps ?? [];
  const [ci, setCi] = useState(0);
  const c = comps[ci] ?? comps[0];
  const [tags, setTags] = useState(true);
  const [poll, setPoll] = useState(true);
  const [mentionAll, setMentionAll] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const gerar = async () => {
    if (!c) return;
    setBusy('gen');
    try {
      const r = await api<Res>(`/leagues/${league.id}/chaveamento/post`, { method: 'POST', body: { comp: c.comp, tags, poll, mentionAll } });
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('ch-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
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
      setPublishing({ id: res.id, status: 'approved', title: res.title, body: body.trim(), tone: 'jornalistico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'central_das_copas', name: 'Central das Copas' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const side = (s: Side, lost: boolean) => (
    <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1, opacity: lost ? 0.45 : 1 }}>
      <Crest id={s.id} />
      <span style={{ minWidth: 0 }}><b>{s.name}</b><div className="sm faint">{s.coach ? `@${s.coach}` : 'sem técnico'}</div></span>
    </span>
  );

  return (
    <div className="wrap stack">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <h2 className="h2" style={{ margin: 0 }}>🏆 Chaveamento da copa</h2>
          <button className="btn sm" onClick={() => data.reload()} disabled={data.loading}>{data.loading ? <span className="spin" /> : '↻ Atualizar'}</button>
        </div>
        <p className="sm muted">A copa interna da liga, puxada do SM: os confrontos de cada fase com os técnicos, quem já está classificado e a arte do chaveamento. Cada fase é sorteada pelo jogo; o app só mostra cruzamentos que o SM já definiu.</p>
        {data.error ? <p className="sm" style={{ color: 'var(--red)' }}>{data.error}</p> : null}
        {!data.loading && !comps.length ? <p className="sm">Nenhum jogo de copa sincronizado ainda. Rode a sincronização com o SM aberto.</p> : null}
        {comps.length > 1 && (
          <div className="chips" style={{ marginTop: 6 }}>
            {comps.map((x, i) => <button key={x.comp} className={ci === i ? 'on' : ''} onClick={() => { setCi(i); setRes(null); }}>{x.comp}</button>)}
          </div>
        )}
        {c?.updatedAt ? <p className="sm faint" style={{ margin: '6px 0 0' }}>Atualizado em {new Date(c.updatedAt).toLocaleString('pt-BR')}</p> : null}
      </section>

      {c && [...c.phases].reverse().map((p) => (
        <section className="card" key={p.key}>
          <h3 style={{ margin: '0 0 6px' }}>{p.label}{p.date ? ` · ${ddmm(p.date)}` : ''} <span className="sm faint">({p.ties.length} jogo{p.ties.length === 1 ? '' : 's'})</span></h3>
          {p.ties.map((t, i) => (
            <div key={t.fix} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
              {side(t.home, t.played && t.winner === 'away')}
              <b style={{ minWidth: 70, textAlign: 'center', fontSize: 18 }}>{t.played ? `${t.hs} × ${t.as}` : 'OU'}{t.played && t.hp !== null && t.ap !== null ? <div className="sm faint">pên. {t.hp}-{t.ap}</div> : null}</b>
              <span style={{ display: 'flex', justifyContent: 'flex-end', flex: 1, minWidth: 0 }}>{side(t.away, t.played && t.winner === 'home')}</span>
            </div>
          ))}
          {p.kind === 'pre' && c.byes.length ? (
            <div style={{ marginTop: 10 }}>
              <div className="eyebrow">Já nas oitavas sem jogar ({c.byes.length})</div>
              <div className="row" style={{ gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
                {c.byes.map((s) => <span key={s.id} className="sm" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Crest id={s.id} s={22} /> {s.name}</span>)}
              </div>
            </div>
          ) : null}
        </section>
      ))}

      {c && (
        <section className="card">
          <h3 style={{ margin: '0 0 6px' }}>📣 Post do chaveamento</h3>
          <div className="chips">
            <button className={tags ? 'on' : ''} onClick={() => { setTags(true); setRes(null); }}>Marcar os técnicos</button>
            <button className={!tags ? 'on' : ''} onClick={() => { setTags(false); setRes(null); }}>Só o nome</button>
          </div>
          <label className="check sm" style={{ marginTop: 8 }}><input type="checkbox" checked={poll} onChange={(e) => { setPoll(e.target.checked); setRes(null); }} /> 🗳️ Enquete "Quem leva a {c.comp}?"</label>
          <label className="check sm"><input type="checkbox" checked={mentionAll} onChange={(e) => { setMentionAll(e.target.checked); setRes(null); }} /> 📣 Marcar todos do grupo (@todos)</label>
          <div className="row" style={{ gap: 8, marginTop: 12 }}>
            <button className="btn pri" disabled={busy !== null} onClick={gerar}>{busy === 'gen' ? <><span className="spin" /> Gerando…</> : '🏆 Arte do chaveamento + leitura dos confrontos'}</button>
          </div>
          {res && (
            <div id="ch-previa" style={{ marginTop: 16, paddingTop: 14, borderTop: '2px solid var(--line)' }}>
              <h3 style={{ margin: '0 0 8px' }}>Prévia · {res.title}</h3>
              {res.art ? <img src={res.art} alt="Arte do chaveamento" style={{ width: '100%', maxWidth: 480, borderRadius: 14, display: 'block', marginBottom: 10 }} /> : null}
              {mentionAll ? <div className="sm" style={{ fontWeight: 700, marginBottom: 4 }}>📣 @todos (todo o grupo é notificado)</div> : null}
              <label className="f">Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 300 }} value={body} maxLength={12000} onChange={(e) => setBody(e.target.value)} /></label>
              {res.poll ? (
                <div className="sm" style={{ margin: '0 0 10px' }}>
                  <b>🗳️ {res.poll.question}</b>
                  <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{res.poll.options.map((o) => <li key={o}>{o}</li>)}</ul>
                </div>
              ) : null}
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button className="btn pri" disabled={busy === 'send'} onClick={enviar}>{busy === 'send' ? <span className="spin" /> : 'Aprovar e enviar'}</button>
                <a className="btn" href="#fila">Deixar na Fila</a>
                <button className="btn" onClick={() => setRes(null)}>Fechar prévia</button>
              </div>
            </div>
          )}
        </section>
      )}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar chaveamento</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
