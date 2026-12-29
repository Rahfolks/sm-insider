import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Row = { rank: number; smId: string; name: string; division: string; coach: { id: string; name: string } | null; total: number; pago: number; pendente: number; vendas: number; saldo: number; arrivals: number; top: { name: string; fee: number } | null };
type Data = { rows: Row[]; to: string | null };
type Res = { id: string; title: string; body: string; art: string | null; poll: { question: string; options: string[] } | null };

const money = (v: number) => (v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : String(v));
const signed = (v: number) => (v > 0 ? `+${money(v)}` : v < 0 ? `−${money(-v)}` : '0');

/** Ranking de quem mais gastou na janela (geral ou por divisão), com tela, post, arte e enquete. */
export function Gastos() {
  const { league } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<Data>(`/leagues/${league.id}/gastos`), [league.id]);
  const all = data.data?.rows ?? [];
  const themed = new Set(all.map((r) => r.division)).size >= 2;
  const [div, setDiv] = useState<'all' | '1' | '2'>('all');
  const [tags, setTags] = useState(true);
  const [poll, setPoll] = useState(true);
  const [mentionAll, setMentionAll] = useState(true);
  const [explain, setExplain] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const list = all.filter((r) => div === 'all' || r.division === div).sort((a, b) => b.total - a.total || b.arrivals - a.arrivals || a.name.localeCompare(b.name));
  const max = list[0]?.total || 1;
  const total = list.reduce((s, r) => s + r.total, 0);
  const label = (d: string) => (themed ? (d === '1' ? 'Champions' : 'Europa League') : `Divisão ${d}`);

  const gerar = async () => {
    setBusy('gen');
    try {
      const r = await api<Res>(`/leagues/${league.id}/gastos/post`, { method: 'POST', body: { division: div, tags, poll, mentionAll, explain } });
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('g-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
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
      setPublishing({ id: res.id, status: 'approved', title: res.title, body: body.trim(), tone: 'jornalistico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'reforcos', name: 'Reforços' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="wrap stack">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <h2 className="h2" style={{ margin: 0 }}>💰 Quem mais gastou</h2>
          <button className="btn sm" onClick={() => data.reload()} disabled={data.loading}>{data.loading ? <span className="spin" /> : '↻ Atualizar'}</button>
        </div>
        <p className="sm muted">Quanto cada clube investiu em transferências no jogo (pago + ofertas aceitas que faltam concluir), quanto arrecadou vendendo e o saldo. Atualiza a cada sincronização com o SM.</p>
        {data.error ? <p className="sm" style={{ color: 'var(--red)' }}>{data.error}</p> : null}
        <div className="row" style={{ gap: 14, flexWrap: 'wrap', marginTop: 6 }}>
          {themed && (
            <div>
              <div className="eyebrow">Ranking</div>
              <div className="chips">
                {(['all', '1', '2'] as const).map((d) => <button key={d} className={div === d ? 'on' : ''} onClick={() => { setDiv(d); setRes(null); }}>{d === 'all' ? 'Geral (20 clubes)' : label(d)}</button>)}
              </div>
            </div>
          )}
          <div>
            <div className="eyebrow">Técnicos</div>
            <div className="chips">
              <button className={tags ? 'on' : ''} onClick={() => { setTags(true); setRes(null); }}>Marcar no grupo</button>
              <button className={!tags ? 'on' : ''} onClick={() => { setTags(false); setRes(null); }}>Só o nome</button>
            </div>
          </div>
        </div>
        <label className="check sm" style={{ marginTop: 8 }}><input type="checkbox" checked={poll} onChange={(e) => { setPoll(e.target.checked); setRes(null); }} /> 🗳️ Enquete "Quem fez o melhor negócio na janela?"</label>
        <label className="check sm"><input type="checkbox" checked={mentionAll} onChange={(e) => { setMentionAll(e.target.checked); setRes(null); }} /> 📣 Marcar todos do grupo (@todos) para votarem na enquete</label>
        <label className="check sm"><input type="checkbox" checked={explain} onChange={(e) => { setExplain(e.target.checked); setRes(null); }} /> ℹ️ Incluir no post o bloco "Como ler o ranking"</label>
        {total > 0 && <p className="sm faint" style={{ margin: '8px 0 0' }}>Total movimentado: <b>{money(total)}</b></p>}
      </section>

      <section className="card" style={{ background: 'var(--soft, rgba(127,127,127,.06))' }}>
        <h3 style={{ margin: '0 0 6px' }}>ℹ️ Como ler o ranking</h3>
        <ul className="sm" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.55 }}>
          <li><b>💰 Gasto</b>: tudo o que o clube pagou em transferências no jogo, somando as já concluídas e as ofertas aceitas que ainda faltam concluir (⏳). Trocas sem dinheiro não entram no valor.</li>
          <li><b>📤 Vendas</b>: o que o clube recebeu vendendo jogadores para outros clubes da liga.</li>
          <li><b>⚖️ Saldo</b>: vendas menos gasto. Negativo = investiu mais do que arrecadou.</li>
          <li><b>🔎 Recorte</b>: {div === 'all' ? 'todos os 20 clubes da liga (as duas divisões juntas)' : `só os clubes da ${label(div)}`}, com os valores do jogo{data.data?.to ? ` até ${data.data.to.slice(8, 10)}/${data.data.to.slice(5, 7)}` : ''}.</li>
        </ul>
      </section>

      <section className="card">
        <div className="stack" style={{ gap: 0 }}>
          {list.map((r, i) => (
            <div key={r.smId} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 0', borderTop: i ? '1px solid var(--line)' : 'none' }}>
              <b style={{ width: 28, textAlign: 'center', fontSize: 20, color: i < 3 && r.total ? ['#C9A227', '#8A94A6', '#B87333'][i] : undefined }}>{i + 1}</b>
              <img src={`/crests/${r.smId}.png`} alt="" width={30} height={30} style={{ objectFit: 'contain' }} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{r.name}</b> <span className="sm faint">· {r.coach?.name ?? 'sem técnico'}{themed && div === 'all' ? ` · ${label(r.division)}` : ''}</span>
                <div className="sm muted">📥 {r.arrivals} reforço{r.arrivals === 1 ? '' : 's'}{r.top ? ` · 💸 mais caro: ${r.top.name} (${money(r.top.fee)})` : ''}</div>
                <div className="sm faint">📤 vendas {money(r.vendas)} · saldo {signed(r.saldo)}{r.pendente ? ` · ⏳ ${money(r.pendente)} em ofertas aceitas` : ''}</div>
                <div style={{ height: 6, background: 'var(--line)', borderRadius: 3, marginTop: 6 }}><div style={{ width: `${Math.max(1, (r.total / max) * 100)}%`, height: 6, background: '#C9A227', borderRadius: 3 }} /></div>
              </span>
              <b style={{ fontSize: 18, minWidth: 80, textAlign: 'right' }}>{r.total ? money(r.total) : '—'}</b>
            </div>
          ))}
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <button className="btn pri" disabled={busy !== null || !list.some((r) => r.total > 0)} onClick={gerar}>{busy === 'gen' ? <><span className="spin" /> Gerando…</> : '📣 Arte + post do ranking'}</button>
        </div>
        {res && (
          <div id="g-previa" style={{ marginTop: 16, paddingTop: 14, borderTop: '2px solid var(--line)' }}>
            <h3 style={{ margin: '0 0 8px' }}>Prévia · {res.title}</h3>
            {res.art ? <img src={res.art} alt="Arte do ranking de gastos" style={{ width: '100%', maxWidth: 480, borderRadius: 14, display: 'block', marginBottom: 10 }} /> : null}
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

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar ranking de gastos</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
