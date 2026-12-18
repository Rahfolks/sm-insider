import { useState } from 'react';
import { api, useAsync } from '../lib';
import { ErrorBox, Icon, Loading, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Row = { custId: string; coach: string; clubId: string; club: string; points: number; avg: number; games: number; rank: number; titles: Array<{ comp: string; season: string; club: string }> };
type Data = { rows: Row[]; top: Row[]; bottom: Row[]; updatedAt: string; seasons: number };
type Mode = 'ranking' | 'top' | 'bottom';

const avg = (n: number) => n.toFixed(2).replace('.', ',');
const crestSrc = (id: string) => `/crests/${id}.png`;
const titlesTxt = (r: Row) => r.titles.map((t) => `${t.comp} (${t.season.replace(/temporada\s*/i, 'T')})`).join(' · ');

/** Técnicos: ranking oficial do SM, os 3 com mais títulos e a fila do título, cada um virando post com arte. */
export function Tecnicos() {
  const { league } = useApp();
  const toast = useToast();
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/tecnicos`), [league.id]);
  const [aud, setAud] = useState<'tecnicos' | 'nenhum'>('tecnicos');
  const [busy, setBusy] = useState<Mode | null>(null);
  const [out, setOut] = useState<{ id: string; body: string; art: string | null; edited?: boolean; mode: Mode } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const label: Record<Mode, string> = { ranking: 'Ranking dos técnicos', top: 'Os donos das taças', bottom: 'A fila do título' };

  const gerar = async (mode: Mode) => {
    setBusy(mode);
    try {
      const r = await api<{ id: string; body: string; art: string | null }>(`/leagues/${league.id}/tecnicos/post`, { method: 'POST', body: { mode, audience: aud } });
      setOut({ ...r, mode });
      setTimeout(() => document.querySelector('.bl-out')?.scrollIntoView({ behavior: 'smooth' }), 50);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, label[out.mode], out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: label[out.mode], body: '', tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'tecnicos_ranking', name: 'Ranking dos Técnicos' }, publications: [] });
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
  if (d.error) return <div className="wrap"><ErrorBox error={d.error} retry={d.reload} /></div>;
  if (d.loading && !d.data) return <div className="wrap"><Loading lines={8} /></div>;
  const data = d.data!;
  const btn = (m: Mode, txt: string) => <button className={`btn ${m === 'ranking' ? 'pri' : ''}`} disabled={!!busy} onClick={() => gerar(m)}>{busy === m ? <span className="spin" /> : txt}</button>;
  const card = (r: Row, i: number, kind: 'top' | 'bottom') => (
    <div key={r.custId} className={`tc-card ${kind}`}>
      <span className="tc-pos">{kind === 'top' ? `${i + 1}º` : i + 1}</span>
      <img src={crestSrc(r.clubId)} alt="" />
      <div className="tc-main"><b>{r.coach}</b><small>{r.club} · {r.points} pts em {r.games} jogos</small>{r.titles.length > 0 && <small className="tc-tl">{titlesTxt(r)}</small>}</div>
      <span className="tc-n">{r.titles.length}<small>{r.titles.length === 1 ? 'título' : 'títulos'}</small></span>
    </div>
  );

  return (
    <div className="wrap stack">
      <div>
        <span className="bl-kick">🧠 Técnicos</span>
        <h2 className="h2" style={{ margin: '6px 0 0' }}>Quem manda e quem só assiste</h2>
        <div className="sm muted">Ranking oficial de técnicos do Soccer Manager neste game world (pontos somados de todas as temporadas) e as taças de cada um, lidas do histórico da liga. Atualizado {new Date(data.updatedAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · {data.seasons} temporadas.</div>
      </div>
      <div className="chips">
        {([['tecnicos', '🎯 Marcar os técnicos'], ['nenhum', '👥 Sem marcar']] as const).map(([k, l]) => <button key={k} className={aud === k ? 'on' : ''} onClick={() => setAud(k)}>{l}</button>)}
      </div>
      <div className="grid">
        <section className="card c7 stack">
          <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h2 className="h2" style={{ margin: 0 }}>Ranking dos técnicos</h2>
            {btn('ranking', '🧠 Post com arte (top 10)')}
          </div>
          <div className="tc-table">
            {data.rows.map((r) => (
              <div key={r.custId} className={`tc-row ${r.rank <= 3 ? 'm' + r.rank : ''}`}>
                <span className="tc-r">{r.rank}</span>
                <img src={crestSrc(r.clubId)} alt="" />
                <span className="tc-name"><b>{r.coach}</b><small>{r.club}{r.titles.length > 0 && <span className="tc-cup" title={titlesTxt(r)}> · 🏆 {r.titles.length}</span>}</small></span>
                <span className="tc-pts"><b>{r.points}</b><small>{avg(r.avg)}/j · {r.games} j</small></span>
              </div>
            ))}
          </div>
        </section>
        <section className="card c5 stack">
          <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h2 className="h2" style={{ margin: 0 }}>🏆 3 melhores com títulos</h2>
            {btn('top', '🏆 Arte dos 3 campeões')}
          </div>
          {data.top.map((r, i) => card(r, i, 'top'))}
          <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
            <h2 className="h2" style={{ margin: 0 }}>🪦 3 piores sem título</h2>
            {btn('bottom', '🪦 Arte dos 3 sem taça')}
          </div>
          {data.bottom.map((r, i) => card(r, i, 'bottom'))}
          <div className="sm muted">Mais títulos: desempate pelo peso da taça (liga vale mais que supercopa) e depois pelos pontos. Fila do título: menos taças e menos pontos.</div>
        </section>
      </div>
      {out && (
        <div className="bl-out stack">
          <h2 className="h2">{label[out.mode]}</h2>
          {out.art && <img className="bl-art" src={out.art} alt={`Arte: ${label[out.mode]}`} />}
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
    </div>
  );
}
