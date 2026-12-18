import { useEffect, useState } from 'react';
import { api, useAsync } from '../lib';
import { ErrorBox, Icon, Loading, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Trecho = { kind: string; context: string; question: string; options: string[] };
type Item = { matchId: string; home: string; away: string; hg: number; ag: number; homeId: string; awayId: string; homeCoach: string | null; awayCoach: string | null; trechos: Trecho[] };
type Data = { division: string; round: number; items: Item[] };
const DIVS = ['Divisão 1', 'Divisão 2'];

/** Enquetes com trechos reais dos jogos da rodada anterior: um lance por jogo, técnico contra técnico. */
export function EnquetesRodada() {
  const { league } = useApp();
  const toast = useToast();
  const [div, setDiv] = useState(DIVS[0]!);
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/trechos?division=${encodeURIComponent(div)}`), [league.id, div]);
  const [idx, setIdx] = useState<Record<string, number>>({});
  const [sel, setSel] = useState<string[]>([]);
  const [aud, setAud] = useState<'tecnicos' | 'nenhum'>('tecnicos');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ id: string; body: string; edited?: boolean; label: string } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  useEffect(() => {
    if (d.data) {
      setSel(d.data.items.map((i) => i.matchId));
      setIdx({});
    }
  }, [d.data]);

  const gerar = async () => {
    if (!d.data) return;
    setBusy(true);
    try {
      const r = await api<{ id: string; body: string }>(`/leagues/${league.id}/trechos/post`, { method: 'POST', body: { division: div, round: d.data.round, audience: aud, picks: sel.map((m) => ({ matchId: m, idx: idx[m] ?? 0 })) } });
      setOut({ ...r, label: `Enquetes da Rodada ${d.data.round} · ${div}` });
      setTimeout(() => document.querySelector('.bl-out')?.scrollIntoView({ behavior: 'smooth' }), 50);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, out.label, out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: out.label, body: out.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'enquete_trechos', name: 'Enquetes da Rodada' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  if (publishing)
    return (
      <div className="wrap">
        <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar · {publishing.title}</h2>
        <PublishPanel item={publishing} onDone={() => { toast('Enviado.'); setPublishing(null); setOut(null); }} />
      </div>
    );

  return (
    <div className="wrap stack">
      <div>
        <span className="bl-kick">🗳️ Enquetes da Rodada</span>
        <h2 className="h2" style={{ margin: '6px 0 0' }}>Os lances que deram o que falar</h2>
        <div className="sm muted">Uma enquete por jogo da rodada anterior, sobre um momento real: virada, gol no fim, posse sem resultado, goleada, zebra, expulsão ou artilheiro. Os números vêm do relatório oficial do SM. Toque em 🎲 para trocar o lance.</div>
      </div>
      <div className="chips">
        {DIVS.map((x) => <button key={x} className={div === x ? 'on' : ''} onClick={() => setDiv(x)}>{x}</button>)}
        {([['tecnicos', '🎯 Marcar os técnicos'], ['nenhum', '👥 Sem marcar']] as const).map(([k, l]) => <button key={k} className={aud === k ? 'on' : ''} onClick={() => setAud(k)}>{l}</button>)}
      </div>
      {d.error && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data ? <Loading lines={5} /> : d.data && (
        <>
          <div className="sm faint">Rodada {d.data.round} · {sel.length} de {d.data.items.length} jogos selecionados</div>
          <div className="stack">
            {d.data.items.map((it) => {
              const i = idx[it.matchId] ?? 0, tr = it.trechos[i]!;
              const on = sel.includes(it.matchId);
              return (
                <div key={it.matchId} className={`card en-card ${on ? 'on' : ''}`}>
                  <label className="row" style={{ gap: 10, alignItems: 'center' }}>
                    <input type="checkbox" checked={on} onChange={() => setSel(on ? sel.filter((x) => x !== it.matchId) : [...sel, it.matchId])} />
                    <img src={`/crests/${it.homeId}.png`} alt="" width={26} height={26} />
                    <b>{it.home} {it.hg}×{it.ag} {it.away}</b>
                    <img src={`/crests/${it.awayId}.png`} alt="" width={26} height={26} />
                  </label>
                  <div className="sm muted">{it.homeCoach ?? '—'} × {it.awayCoach ?? '—'} · {tr.context}</div>
                  <div className="en-q">📊 {tr.question}</div>
                  <ul className="en-opts">{tr.options.map((o) => <li key={o}>○ {o}</li>)}</ul>
                  {it.trechos.length > 1 && <button className="btn sm" onClick={() => setIdx({ ...idx, [it.matchId]: (i + 1) % it.trechos.length })}>🎲 Outro lance ({i + 1}/{it.trechos.length})</button>}
                </div>
              );
            })}
          </div>
          <button className="btn pri" disabled={busy || !sel.length} onClick={gerar}>{busy ? <span className="spin" /> : `🗳️ Gerar post com ${sel.length} enquete${sel.length === 1 ? '' : 's'}`}</button>
        </>
      )}
      {out && (
        <div className="bl-out stack">
          <h2 className="h2">{out.label}</h2>
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <div className="sm faint">As enquetes vão logo depois do texto, uma por jogo.</div>
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
    </div>
  );
}
