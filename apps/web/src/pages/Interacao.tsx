import { useMemo, useState } from 'react';
import { api, go, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Tier = 'fogo' | 'ativo' | 'morno' | 'sumido' | 'sem_numero';
type Row = { id: string; name: string; club: string | null; smClubId: string | null; linked: boolean; messages: number; replies: number; votes: number; picks: number; mentions: number; activeDays: number; lastSeen: string | null; score: number; tier: Tier };
type Msg = { coachId: string; name: string; club: string | null; group: string; dm: string; canDm: boolean; lastDm: string | null; facts: string[] };
type Data = { days: number; tracking: boolean; rows: Row[]; unknownMsgs: number; unknownPeople: number };

const TIER: Record<Tier, [string, string]> = {
  fogo: ['🔥', 'Pegando fogo'],
  ativo: ['👍', 'Participa'],
  morno: ['🥶', 'Morno'],
  sumido: ['👻', 'Sumido'],
  sem_numero: ['❔', 'Sem número vinculado'],
};
const since = (d: string | null) => {
  if (!d) return 'sem registro';
  const n = Math.round((Date.now() - new Date(`${d}T12:00:00-03:00`).getTime()) / 864e5);
  return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`;
};

/** Termômetro de interação: quem mais e quem menos participa, e um post para trazer os sumidos de volta. */
export function Interacao() {
  const { league } = useApp();
  const toast = useToast();
  const [days, setDays] = useState(14);
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/engagement?days=${days}`), [league.id, days]);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ id: string; body: string; edited?: boolean } | null>(null);
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [inc, setInc] = useState<string[]>([]);
  const [confirm, setConfirm] = useState('');
  const [sentDm, setSentDm] = useState<string[]>([]);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const rows = d.data?.rows ?? [];
  const low = useMemo(() => rows.filter((r) => r.tier === 'sumido' || r.tier === 'morno'), [rows]);
  const max = Math.max(1, ...rows.map((r) => r.score));
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : sel.length < 6 ? [...sel, id] : sel);

  const convocar = async (ids: string[]) => {
    if (!ids.length) return;
    setBusy(true);
    try {
      const r = await api<{ items: Msg[] }>(`/leagues/${league.id}/engagement/messages`, { method: 'POST', body: { coachIds: ids, days } });
      setMsgs(r.items);
      setInc(r.items.map((m) => m.coachId));
      setSentDm([]);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const edit = (id: string, k: 'group' | 'dm', v: string) => setMsgs((m) => (m ?? []).map((x) => (x.coachId === id ? { ...x, [k]: v } : x)));
  const outra = async (id: string) => {
    try {
      const r = await api<{ items: Msg[] }>(`/leagues/${league.id}/engagement/messages`, { method: 'POST', body: { coachIds: [id], days } });
      const n = r.items[0];
      if (n) setMsgs((m) => (m ?? []).map((x) => (x.coachId === id ? n : x)));
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const privado = async (m: Msg) => {
    if (confirm !== m.coachId) {
      setConfirm(m.coachId);
      return;
    }
    setConfirm('');
    try {
      await api(`/leagues/${league.id}/engagement/dm`, { method: 'POST', body: { coachId: m.coachId, text: m.dm } });
      setSentDm((s) => [...s, m.coachId]);
      toast(`Mensagem enviada no privado de ${m.name}.`);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const postGrupo = async () => {
    const items = (msgs ?? []).filter((m) => inc.includes(m.coachId) && m.group.trim()).map((m) => ({ coachId: m.coachId, text: m.group.trim() }));
    if (!items.length) return;
    try {
      const r = await api<{ id: string; body: string }>(`/leagues/${league.id}/engagement/group`, { method: 'POST', body: { items } });
      setMsgs(null);
      setDraft(r);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const enviar = async () => {
    if (!draft) return;
    try {
      await approveWithEdits(draft.id, 'Convocação', draft.body, !!draft.edited);
      setPublishing({ id: draft.id, status: 'approved', title: 'Convocação', body: draft.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'post_stat', name: 'Post' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap stack">
      <header className="sec-head">
        <div>
          <p className="kicker">Termômetro do grupo</p>
          <h1 className="sec-title">Quem faz a resenha andar</h1>
          <p className="sm muted" style={{ margin: 0 }}>Conta mensagens, respostas aos posts, votos nas enquetes e palpites do Bolão de cada técnico. Nunca o texto. Responder a post vale 3, votar e palpitar valem 2, mensagem comum vale 1.</p>
        </div>
        <div className="chips">
          {[7, 14, 30].map((n) => <button key={n} className={days === n ? 'on' : ''} onClick={() => setDays(n)}>{n} dias</button>)}
        </div>
      </header>

      {d.error && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data ? <Loading lines={6} /> : d.data && (
        <>
          {!d.data.tracking && <div className="real-note"><b>Ainda sem dados de conversa.</b> A contagem começa quando o grupo da liga está como "ouvir" em Ajustes › WhatsApp.</div>}

          <div className="ig-stats">
            {(['fogo', 'ativo', 'morno', 'sumido'] as Tier[]).map((t) => (
              <div key={t} className={`ig-stat it-${t}`}><b>{rows.filter((r) => r.tier === t).length}</b><span>{TIER[t][0]} {TIER[t][1]}</span></div>
            ))}
          </div>

          {low.length > 0 && (
            <section className="card it-call">
              <div style={{ minWidth: 0 }}>
                <h2 className="h2" style={{ margin: 0 }}>Traga de volta pro grupo</h2>
                <p className="sm muted" style={{ margin: '4px 0 0' }}>{low.slice(0, 6).map((r) => r.name).join(', ')}{low.length > 6 ? ` e mais ${low.length - 6}` : ''}. O app escreve um post provocando cada um pelo momento do clube dele.</p>
              </div>
              <button className="btn pri" disabled={busy} onClick={() => convocar(low.slice(0, 6).map((r) => r.id))}>{busy ? <span className="spin" /> : '📢 Convocar os sumidos'}</button>
            </section>
          )}

          {rows.length === 0 ? <Empty title="Sem técnicos ativos">Cadastre os técnicos em Liga › Treinadores.</Empty> : (
            <section className="card">
              <div className="it-head">
                <h2 className="h2" style={{ margin: 0 }}>Ranking de interação</h2>
                {sel.length > 0 && <button className="btn sm pri" disabled={busy} onClick={() => convocar(sel)}>📢 Convocar {sel.length} selecionado{sel.length > 1 ? 's' : ''}</button>}
              </div>
              <ol className="it-list">
                {rows.map((r, i) => (
                  <li key={r.id} className={`it-row it-${r.tier}`}>
                    <input type="checkbox" aria-label={`Selecionar ${r.name}`} checked={sel.includes(r.id)} onChange={() => toggle(r.id)} />
                    <span className="it-pos">{i + 1}</span>
                    {r.smClubId ? <img src={`/crests/${r.smClubId}.png`} alt="" /> : <span className="it-noimg" />}
                    <div className="it-who">
                      <b>{r.name}</b>
                      <small>{r.club ?? 'sem clube'} · {TIER[r.tier][0]} {TIER[r.tier][1]} · {r.lastSeen ? `falou ${since(r.lastSeen)}` : r.votes || r.picks ? 'só vota/palpita, não fala' : 'sem sinal no grupo'}</small>
                      <div className="it-bar"><span style={{ width: `${Math.round((r.score / max) * 100)}%` }} /></div>
                    </div>
                    <div className="it-nums">
                      <span title="Mensagens">💬 {r.messages}</span>
                      <span title="Respostas aos posts">↩️ {r.replies}</span>
                      <span title="Votos nas enquetes">🗳️ {r.votes}</span>
                      <span title="Palpites do Bolão">🎯 {r.picks}</span>
                      <span title="Vezes marcado nos posts">📣 {r.mentions}</span>
                    </div>
                    <b className="it-score num">{r.score}</b>
                  </li>
                ))}
              </ol>
              {rows.some((r) => !r.linked) && (
                <p className="sm muted" style={{ marginBottom: 0 }}>❔ Técnicos sem número vinculado não aparecem na contagem. <button className="linklike" onClick={() => go('liga/treinadores')}>Vincular em Liga › Treinadores</button>{d.data.unknownPeople > 0 ? ` · ${d.data.unknownPeople} pessoa(s) no grupo sem técnico vinculado mandaram ${d.data.unknownMsgs} mensagens.` : ''}</p>
              )}
            </section>
          )}
        </>
      )}

      <Sheet open={!!msgs} onClose={() => setMsgs(null)}>
        {msgs && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}>📢 Uma provocação para cada um</h2>
            <p className="sm muted" style={{ marginTop: 0 }}>Feitas com os números de cada técnico. Edite à vontade. Marque quem entra no post do grupo e, se quiser, mande a versão do privado.</p>
            <div className="stack">
              {msgs.map((m) => (
                <article key={m.coachId} className="cv-card">
                  <div className="cv-head">
                    <label className="check"><input type="checkbox" checked={inc.includes(m.coachId)} onChange={() => setInc(inc.includes(m.coachId) ? inc.filter((x) => x !== m.coachId) : [...inc, m.coachId])} /> <b>{m.name}</b> <span className="muted sm">{m.club ?? ''}</span></label>
                    <button className="btn sm ghost" onClick={() => outra(m.coachId)}>🎲 Outra</button>
                  </div>
                  <label className="f">No grupo<textarea className="in" style={{ minHeight: 72 }} value={m.group} maxLength={400} onChange={(e) => edit(m.coachId, 'group', e.target.value)} /></label>
                  <label className="f">No privado<textarea className="in" style={{ minHeight: 84 }} value={m.dm} maxLength={600} onChange={(e) => edit(m.coachId, 'dm', e.target.value)} /></label>
                  <div className="cv-foot">
                    <small className="faint">Base: {m.facts.slice(0, 2).join(' ')}</small>
                    {m.canDm ? (
                      sentDm.includes(m.coachId) ? <span className="tag">✅ Enviado no privado</span> : (
                        <button className={`btn sm ${confirm === m.coachId ? 'pri' : ''}`} disabled={!m.dm.trim()} onClick={() => privado(m)}>
                          {confirm === m.coachId ? `Confirmar envio para ${m.name}` : '📲 Mandar no privado'}
                        </button>
                      )
                    ) : <span className="sm faint">Sem número vinculado</span>}
                  </div>
                  {m.lastDm && <small className="faint">Último privado: {new Date(m.lastDm).toLocaleDateString('pt-BR')}</small>}
                </article>
              ))}
            </div>
            <button className="btn pri" style={{ marginTop: 12 }} disabled={!inc.length} onClick={postGrupo}>Montar post do grupo com {inc.length}</button>
          </>
        )}
      </Sheet>
      <Sheet open={!!draft && !publishing} onClose={() => setDraft(null)}>
        {draft && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}>📢 Convocação</h2>
            <EditBody value={draft.body} onChange={(v) => setDraft({ ...draft, body: v, edited: true })} />
            <p className="sm muted">Ficou salvo na Fila. A edição é salva quando você aprova.</p>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
              <button className="btn" onClick={() => go('fila/aprovar')}>Editar na Fila</button>
            </div>
          </>
        )}
      </Sheet>
      <Sheet open={!!publishing} onClose={() => { setPublishing(null); setDraft(null); }}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar convocação</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setDraft(null); setSel([]); toast('Convocação enviada.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
