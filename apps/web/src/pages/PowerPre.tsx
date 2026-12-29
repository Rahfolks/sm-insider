import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type P = { name: string; rating: number };
type Row = { rank: number; smId: string; name: string; division: string; coach: { id: string; name: string } | null; score: number; elenco: number; destaques: P[]; arrivals: number; spent: number; topArrival: P | null; parts: { elenco: number; destaques: number; reforcos: number; gasto: number }; note: string };
type Data = { rows: Row[]; to: string | null; pesos: { elenco: number; destaques: number; reforcos: number; gasto: number } };
type Res = { id: string; title: string; body: string; art: string | null };

const money = (v: number) => (v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : String(v));
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Power Ranking da pré-temporada, separado por divisão: elenco, destaques e mercado. */
export function PowerPre() {
  const { league } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<Data>(`/leagues/${league.id}/power-pre`), [league.id]);
  const rows = data.data?.rows ?? [];
  const divs = [...new Set(rows.map((r) => r.division))].sort();
  const themed = divs.length >= 2;
  const [tags, setTags] = useState(true);
  const [busyDiv, setBusyDiv] = useState<string | null>(null);
  const [resDiv, setResDiv] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const gerar = async (dv: string) => {
    setBusyDiv(dv);
    try {
      const r = await api<Res>(`/leagues/${league.id}/power-pre/post`, { method: 'POST', body: { division: dv, tags, art: true } });
      setResDiv(dv);
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('pp-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusyDiv(null);
    }
  };
  const enviar = async () => {
    if (!res) return;
    setBusy(true);
    try {
      if (body.trim() !== res.body.trim()) await api(`/content/${res.id}`, { method: 'PATCH', body: { title: res.title, body: body.trim() } });
      await api(`/content/${res.id}/approve`, { method: 'POST' });
      setPublishing({ id: res.id, status: 'approved', title: res.title, body: body.trim(), tone: 'analitico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'power_ranking', name: 'Power Ranking' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const p = data.data?.pesos;

  return (
    <div className="wrap stack">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <h2 className="h2" style={{ margin: 0 }}>🏆 Power Ranking da pré-temporada</h2>
          <button className="btn sm" onClick={() => data.reload()} disabled={data.loading}>{data.loading ? <span className="spin" /> : '↻ Atualizar'}</button>
        </div>
        <p className="sm muted">Antes de a bola rolar: força do elenco (já com reforços pendentes e os fechados no grupo, sem quem está de saída), os destaques e o que cada clube fez na janela. Nota de 0 a 100, separada por divisão.</p>
        {p && <p className="sm faint" style={{ margin: 0 }}>Pesos: elenco (11 melhores) {pct(p.elenco)} · destaques (3 melhores) {pct(p.destaques)} · qualidade dos reforços {pct(p.reforcos)} · dinheiro investido {pct(p.gasto)}.</p>}
        {data.error ? <p className="sm" style={{ color: 'var(--red)' }}>{data.error}</p> : null}
        <div className="chips" style={{ marginTop: 10 }}>
          <button className={tags ? 'on' : ''} onClick={() => { setTags(true); setRes(null); }}>Marcar técnicos no post</button>
          <button className={!tags ? 'on' : ''} onClick={() => { setTags(false); setRes(null); }}>Só o nome</button>
        </div>
      </section>

      {divs.map((dv) => {
        const list = rows.filter((r) => r.division === dv).sort((a, b) => a.rank - b.rank);
        const name = themed ? (dv === '1' ? 'Champions League' : 'Europa League') : `Divisão ${dv}`;
        const color = themed ? (dv === '1' ? '#1238F0' : '#FF6A13') : 'var(--line)';
        return (
          <section key={dv} className="card" style={{ borderTop: `6px solid ${color}` }}>
            <h2 className="h2" style={{ margin: 0 }}>{themed ? (dv === '1' ? '🔵 ' : '🟠 ') : ''}{dv}ª Divisão · {name}</h2>
            <div className="stack" style={{ gap: 0, marginTop: 8 }}>
              {list.map((r) => (
                <div key={r.smId} style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
                  <button onClick={() => setOpen({ ...open, [r.smId]: !open[r.smId] })} style={{ all: 'unset', cursor: 'pointer', display: 'flex', width: '100%', gap: 10, alignItems: 'center' }}>
                    <b style={{ width: 28, textAlign: 'center', fontSize: 22, color: r.rank <= 3 ? ['#C9A227', '#8A94A6', '#B87333'][r.rank - 1] : undefined }}>{r.rank}</b>
                    <img src={`/crests/${r.smId}.png`} alt="" width={30} height={30} style={{ objectFit: 'contain' }} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <b>{r.name}</b> <span className="sm faint">· {r.coach?.name ?? 'sem técnico'}</span>
                      <div className="sm muted">⭐ {r.destaques.map((d) => `${d.name} ${d.rating}`).join(' · ')}</div>
                      <div className="sm faint">📥 {r.arrivals} reforço{r.arrivals === 1 ? '' : 's'}{r.spent ? ` · 💰 ${money(r.spent)}` : ''} · {r.note}</div>
                    </span>
                    <span style={{ textAlign: 'right', minWidth: 64 }}>
                      <b style={{ fontSize: 24 }}>{r.score}</b>
                      <div style={{ height: 6, background: 'var(--line)', borderRadius: 3, marginTop: 4 }}><div style={{ width: `${Math.max(3, r.score)}%`, height: 6, background: color, borderRadius: 3 }} /></div>
                    </span>
                  </button>
                  {open[r.smId] && (
                    <div className="sm muted" style={{ paddingLeft: 38, marginTop: 6 }}>
                      Elenco (média dos 11 melhores): <b>{r.elenco}</b> · Partes da nota: elenco {Math.round(r.parts.elenco)} · destaques {Math.round(r.parts.destaques)} · reforços {Math.round(r.parts.reforcos)} · gasto {Math.round(r.parts.gasto)}
                      {r.topArrival && r.arrivals ? <> · Maior reforço: <b>{r.topArrival.name} ({r.topArrival.rating})</b></> : null}
                    </div>
                  )}
                </div>
              ))}
            </div>
            <div className="row" style={{ gap: 8, marginTop: 12 }}>
              <button className="btn pri" disabled={busyDiv !== null || !list.length} onClick={() => gerar(dv)}>{busyDiv === dv ? <><span className="spin" /> Gerando…</> : `📣 Arte + post · ${name}`}</button>
            </div>
            {res && resDiv === dv && (
              <div id="pp-previa" style={{ marginTop: 16, paddingTop: 14, borderTop: '2px solid var(--line)' }}>
                <h3 style={{ margin: '0 0 8px' }}>Prévia · {res.title}</h3>
                {res.art ? <img src={res.art} alt="Arte do power ranking" style={{ width: '100%', maxWidth: 480, borderRadius: 14, display: 'block', marginBottom: 10 }} /> : null}
                <label className="f">Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 300 }} value={body} maxLength={12000} onChange={(e) => setBody(e.target.value)} /></label>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn pri" disabled={busy} onClick={enviar}>{busy ? <span className="spin" /> : 'Aprovar e enviar'}</button>
                  <a className="btn" href="#fila">Deixar na Fila</a>
                  <button className="btn" onClick={() => setRes(null)}>Fechar prévia</button>
                </div>
              </div>
            )}
          </section>
        );
      })}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar power ranking</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
