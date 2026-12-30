import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Row = { smId: string; name: string; division: string; coach: { id: string; name: string } | null; j: number; v: number; e: number; d: number; pts: number; tier: number; next: { n: number; short: string; pts: number; falta: number } | null };
type Tier = { n: number; name: string; short: string; pts: number; holders: number; share: number; rarity: string };
type Pending = { smId: string; name: string; coach: string | null; tier: number; tierName: string; rarity: string; pts: number; unlockedAt: string };
type Data = { rows: Row[]; tiers: Tier[]; pending: Pending[]; lastDate: string | null };
type Res = { id: string; title: string; body: string; art: string | null; poll: { question: string; options: string[] } | null };

const COL = ['#5B6478', '#B87333', '#AEB6C2', '#D4AF37', '#3E8BFF', '#9B5CFF', '#FF4D6D'];
function Badge({ tier, label }: { tier: number; label?: string }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 10px 2px 4px', borderRadius: 999, background: tier ? COL[tier] : 'var(--line)', color: '#fff', fontWeight: 700, fontSize: 12 }}>
      <span style={{ width: 20, height: 20, borderRadius: 999, background: 'rgba(0,0,0,.25)', display: 'grid', placeItems: 'center' }}>♞</span>
      {label}
    </span>
  );
}

/** Gênio Tático: selos por pontos somados (pré-temporada = amistosos), desbloqueios e mural por divisão. */
export function Genio() {
  const { league } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<Data>(`/leagues/${league.id}/genio`), [league.id]);
  const rows = data.data?.rows ?? [];
  const tiers = data.data?.tiers ?? [];
  const pending = data.data?.pending ?? [];
  const divs = [...new Set(rows.map((r) => r.division))].sort();
  const themed = divs.length >= 2;
  const [tags, setTags] = useState(true);
  const [mentionAll, setMentionAll] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [where, setWhere] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const gerar = async (key: string, path: string, payload: Record<string, unknown>) => {
    setBusy(key);
    try {
      const r = await api<Res>(`/leagues/${league.id}/genio/${path}`, { method: 'POST', body: payload });
      setWhere(key);
      setRes(r);
      setBody(r.body);
      if (path.startsWith('unlocks')) data.reload();
      setTimeout(() => document.getElementById('gn-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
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
      setPublishing({ id: res.id, status: 'approved', title: res.title, body: body.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'genio_tatico', name: 'Gênio Tático' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const previa = res ? (
    <div id="gn-previa" style={{ marginTop: 16, paddingTop: 14, borderTop: '2px solid var(--line)' }}>
      <h3 style={{ margin: '0 0 8px' }}>Prévia · {res.title}</h3>
      {res.art ? <img src={res.art} alt="Arte do Gênio Tático" style={{ width: '100%', maxWidth: 480, borderRadius: 14, display: 'block', marginBottom: 10 }} /> : null}
      {mentionAll ? <div className="sm" style={{ fontWeight: 700, marginBottom: 4 }}>📣 @todos (todo o grupo é notificado)</div> : null}
      <label className="f">Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 240 }} value={body} maxLength={12000} onChange={(e) => setBody(e.target.value)} /></label>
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
  ) : null;

  return (
    <div className="wrap stack">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <h2 className="h2" style={{ margin: 0 }}>♞ Gênio Tático</h2>
          <button className="btn sm" onClick={() => data.reload()} disabled={data.loading}>{data.loading ? <span className="spin" /> : '↻ Atualizar'}</button>
        </div>
        <p className="sm muted">Selos inspirados nas conquistas táticas do SM, medidos pelos pontos que cada técnico soma (vitória 3, empate 1). Na pré-temporada contam os amistosos. A raridade vem de quantos técnicos da liga já têm o selo.</p>
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {tiers.map((t) => (
            <span key={t.n} className="sm" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
              <Badge tier={t.n} label={`${t.short} · ${t.pts}`} /> <span className="faint">{t.rarity} ({t.holders})</span>
            </span>
          ))}
        </div>
        <div className="chips" style={{ marginTop: 10 }}>
          <button className={tags ? 'on' : ''} onClick={() => setTags(true)}>Marcar técnicos</button>
          <button className={!tags ? 'on' : ''} onClick={() => setTags(false)}>Só o nome</button>
        </div>
        <label className="check sm" style={{ marginTop: 8 }}><input type="checkbox" checked={mentionAll} onChange={(e) => setMentionAll(e.target.checked)} /> 📣 Marcar todos do grupo (@todos)</label>
        {data.error ? <p className="sm" style={{ color: 'var(--red)' }}>{data.error}</p> : null}
      </section>

      <section className="card" style={{ borderTop: '6px solid #2FCB45' }}>
        <h2 className="h2" style={{ margin: 0 }}>🔓 Selos novos para anunciar</h2>
        {!pending.length ? (
          <p className="sm faint">Nenhum selo novo desde o último anúncio. Depois de cada rodada de amistosos (com a sincronização), quem subir de nível aparece aqui.</p>
        ) : (
          <>
            <div className="stack" style={{ gap: 6, marginTop: 8 }}>
              {pending.map((p) => (
                <div key={p.smId} className="row" style={{ gap: 8, alignItems: 'center' }}>
                  <img src={`/crests/${p.smId}.png`} alt="" width={24} height={24} style={{ objectFit: 'contain' }} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
                  <span style={{ flex: 1 }}><b>{p.coach ?? p.name}</b> <span className="sm faint">· {p.name} · {p.pts} pts</span></span>
                  <Badge tier={p.tier} label={p.tierName.replace(/^Táticas (de |da )?/, '')} />
                  <span className="sm faint">{p.rarity}</span>
                </div>
              ))}
            </div>
            <div className="row" style={{ gap: 8, marginTop: 12 }}>
              <button className="btn pri" disabled={busy !== null} onClick={() => gerar('unlock', 'unlocks/post', { tags, mentionAll })}>{busy === 'unlock' ? <><span className="spin" /> Gerando…</> : `📣 Anunciar ${pending.length} selo${pending.length > 1 ? 's' : ''}`}</button>
            </div>
          </>
        )}
        {where === 'unlock' && previa}
      </section>

      {divs.map((dv) => {
        const list = rows.filter((r) => r.division === dv);
        const name = themed ? (dv === '1' ? 'Champions League' : 'Europa League') : `Divisão ${dv}`;
        return (
          <section key={dv} className="card" style={{ borderTop: `6px solid ${themed ? (dv === '1' ? '#1238F0' : '#FF6A13') : 'var(--line)'}` }}>
            <h2 className="h2" style={{ margin: 0 }}>{themed ? (dv === '1' ? '🔵 ' : '🟠 ') : ''}{dv}ª Divisão · {name}</h2>
            <div className="stack" style={{ gap: 0, marginTop: 8 }}>
              {list.map((r, i) => (
                <div key={r.smId} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '8px 0', borderTop: i ? '1px solid var(--line)' : 'none', flexWrap: 'wrap' }}>
                  <b style={{ width: 22, textAlign: 'center' }}>{i + 1}</b>
                  <img src={`/crests/${r.smId}.png`} alt="" width={26} height={26} style={{ objectFit: 'contain' }} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
                  <span style={{ flex: '1 1 150px', minWidth: 0 }}>
                    <b>{r.name}</b> <span className="sm faint">· {r.coach?.name ?? 'sem técnico'}</span>
                    <div className="sm faint">{r.j} jogos · {r.v}V {r.e}E {r.d}D{r.next ? ` · falta${r.next.falta > 1 ? 'm' : ''} ${r.next.falta} para ${r.next.short}` : ' · nível máximo'}</div>
                  </span>
                  <Badge tier={r.tier} label={r.tier ? tiers[r.tier - 1]?.short : 'Sem selo'} />
                  <b style={{ minWidth: 48, textAlign: 'right' }}>{r.pts} pts</b>
                </div>
              ))}
            </div>
            <div className="row" style={{ gap: 8, marginTop: 12 }}>
              <button className="btn pri" disabled={busy !== null} onClick={() => gerar('mural' + dv, 'mural/post', { division: dv, tags, mentionAll, poll: true })}>{busy === 'mural' + dv ? <><span className="spin" /> Gerando…</> : '🗳️ Mural + enquete "quem chega ao Lendário?"'}</button>
            </div>
            {where === 'mural' + dv && previa}
          </section>
        );
      })}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar Gênio Tático</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
