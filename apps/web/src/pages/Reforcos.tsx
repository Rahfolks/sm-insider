import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Reforco = { id: string; player: string; label: string; pos: string; rating: number | null; age: number | null; from: string; fromLeague: boolean; fee: number | null; offers: string[]; status: 'concluida' | 'aceita'; disputed: boolean };
type Club = { smId: string; name: string; division: string; coach: { id: string; name: string } | null; arrivals: Reforco[]; departures: number; spent: number };
type Anunciado = { player: string; label: string; pos: string; rating: number | null; from: string; at: string; by: string };
type Data = { clubs: Club[]; total: number; from: string | null; to: string | null; anunciados?: Record<string, Anunciado[]> };
type Poll = { question: string; options: string[] } | null;
type Res = { id: string; title: string; body: string; art: string | null; poll?: Poll };

const money = (v: number) => (v >= 1e6 ? `${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi` : v >= 1e3 ? `${Math.round(v / 1e3)} mil` : String(v));
const ddmm = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : '');
const price = (r: Reforco) => (r.from === 'Passe livre' ? 'passe livre' : !r.fee && r.offers.length ? `troca por ${r.offers.join(' + ')}` : `${money(r.fee ?? 0)}${r.offers.length ? ` + ${r.offers.join(' + ')}` : ''}`);

/** Reforços de cada clube: lista "Todas as transferências" do SM, por divisão, para o grupo votar no melhor mercado. */
export function Reforcos() {
  const { league } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<Data>(`/leagues/${league.id}/reforcos`), [league.id]);
  const clubs = data.data?.clubs ?? [];
  const divs = [...new Set(clubs.map((c) => c.division))].sort();
  const themed = divs.length >= 2;
  const [mode, setMode] = useState<'completo' | 'resumo'>('completo');
  const [tags, setTags] = useState(true);
  const [vote, setVote] = useState(true);
  const [divPoll, setDivPoll] = useState(true);
  const [annOn, setAnnOn] = useState(true);
  const [star, setStar] = useState<Record<string, string>>({});
  const annOf = (c: Club) => (annOn ? data.data?.anunciados?.[c.smId] ?? [] : []);
  const [pollKind, setPollKind] = useState<'nota' | 'melhor'>('nota');
  const [busyClub, setBusyClub] = useState<string | null>(null);
  const [resClub, setResClub] = useState<string | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [busyDiv, setBusyDiv] = useState<string | null>(null);
  const [resDiv, setResDiv] = useState<string | null>(null);
  const [res, setRes] = useState<Res | null>(null);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const gerar = async (dv: string) => {
    setBusyDiv(dv);
    try {
      const r = await api<Res>(`/leagues/${league.id}/reforcos/post`, { method: 'POST', body: { division: dv, mode, tags, vote, poll: divPoll, anunciados: annOn } });
      setResClub(null);
      setResDiv(dv);
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('ref-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusyDiv(null);
    }
  };
  const gerarClube = async (c: Club, poll: 'nenhuma' | 'nota' | 'melhor') => {
    setBusyClub(c.smId + poll);
    try {
      const r = await api<Res>(`/leagues/${league.id}/reforcos/club/${c.smId}/post`, { method: 'POST', body: { tags, art: true, poll, anunciados: annOn, destaque: star[c.smId] } });
      setResDiv(null);
      setResClub(c.smId);
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('ref-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusyClub(null);
    }
  };
  const enviar = async () => {
    if (!res) return;
    setBusy(true);
    try {
      if (body.trim() !== res.body.trim()) await api(`/content/${res.id}`, { method: 'PATCH', body: { title: res.title, body: body.trim() } });
      await api(`/content/${res.id}/approve`, { method: 'POST' });
      setPublishing({ id: res.id, status: 'approved', title: res.title, body: body.trim(), tone: 'jornalistico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'reforcos', name: 'Reforços' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const previa = res ? (<div id="ref-previa" style={{ marginTop: 16, paddingTop: 14, borderTop: '2px solid var(--line)' }}>
                <h3 style={{ margin: '0 0 8px' }}>Prévia · {res.title}</h3>
                {res.art ? <img src={res.art} alt="Arte dos reforços" style={{ width: '100%', maxWidth: 480, borderRadius: 14, display: 'block', marginBottom: 10 }} /> : null}
                {res.poll ? (
                  <div className="card" style={{ padding: 12, margin: '0 0 10px' }}>
                    <div className="eyebrow">🗳️ Enquete que vai junto</div>
                    <b>{res.poll.question}</b>
                    <ul className="sm" style={{ margin: '6px 0 0', paddingLeft: 18 }}>{res.poll.options.map((o) => <li key={o}>{o}</li>)}</ul>
                  </div>
                ) : null}
                <label className="f">Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 320 }} value={body} maxLength={12000} onChange={(e) => setBody(e.target.value)} /></label>
                <p className="sm faint" style={{ margin: '0 0 8px' }}>{body.length.toLocaleString('pt-BR')} caracteres</p>
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn pri" disabled={busy} onClick={enviar}>{busy ? <span className="spin" /> : 'Aprovar e enviar'}</button>
                  <a className="btn" href="#fila">Deixar na Fila</a>
                  <button className="btn" onClick={() => { void navigator.clipboard?.writeText(body).then(() => toast('Mensagem copiada.')).catch(() => toast('Não deu para copiar.', true)); }}>Copiar</button>
                  <button className="btn" onClick={() => { setRes(null); setResClub(null); }}>Fechar prévia</button>
                </div>
              </div>) : null;

  const top = [...clubs].sort((a, b) => b.arrivals.length - a.arrivals.length)[0];
  const spender = [...clubs].sort((a, b) => b.spent - a.spent)[0];
  const none = clubs.filter((c) => !c.arrivals.length);

  return (
    <div className="wrap stack">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <h2 className="h2" style={{ margin: 0 }}>🔄 Reforços dos clubes</h2>
          <button className="btn sm" onClick={() => data.reload()} disabled={data.loading}>{data.loading ? <span className="spin" /> : '↻ Atualizar'}</button>
        </div>
        <p className="sm muted">Quem chegou em cada time, puxado da lista "Todas as transferências" do Soccer Manager pela sincronização. Gere o post de cada divisão e mande pro grupo antes da votação do melhor mercado.</p>
        {data.error ? <p className="sm" style={{ color: 'var(--red)' }}>{data.error}</p> : null}
        {!data.loading && !data.data?.total && <p className="sm faint">Nenhuma transferência sincronizada ainda. Rode a sincronização com o SM aberto no clube desta liga.</p>}
        {!!data.data?.total && (
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            <span className="tag">{data.data.total} negociações · {data.data.from && data.data.to ? `${ddmm(data.data.from)} a ${ddmm(data.data.to)}` : ''}</span>
            {top?.arrivals.length ? <span className="tag">🏆 Mais reforços: {top.name} ({top.arrivals.length})</span> : null}
            {spender?.spent ? <span className="tag">💰 Mais gastou: {spender.name} ({money(spender.spent)})</span> : null}
            {none.length ? <span className="tag">😴 Sem reforço: {none.length}</span> : null}
          </div>
        )}
      </section>

      {!!data.data?.total && (
        <section className="card">
          <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
            <div>
              <div className="eyebrow">Lista</div>
              <div className="chips">
                <button className={mode === 'completo' ? 'on' : ''} onClick={() => { setMode('completo'); setRes(null); }}>Todos os reforços</button>
                <button className={mode === 'resumo' ? 'on' : ''} onClick={() => { setMode('resumo'); setRes(null); }}>Top 5 por clube</button>
              </div>
            </div>
            <div>
              <div className="eyebrow">Técnicos</div>
              <div className="chips">
                <button className={tags ? 'on' : ''} onClick={() => { setTags(true); setRes(null); }}>Marcar no grupo</button>
                <button className={!tags ? 'on' : ''} onClick={() => { setTags(false); setRes(null); }}>Só o nome</button>
              </div>
            </div>
          </div>
          <label className="check" style={{ marginTop: 10 }}><input type="checkbox" checked={vote} onChange={(e) => { setVote(e.target.checked); setRes(null); }} /> Fechar o post da divisão com "quem fez o melhor mercado até agora?"</label>
          <label className="check" style={{ marginTop: 6 }}><input type="checkbox" checked={annOn} onChange={(e) => { setAnnOn(e.target.checked); setRes(null); }} /> ✅ Somar os reforços fechados que os técnicos anunciaram no grupo (ainda fora do jogo)</label>
          <label className="check" style={{ marginTop: 6 }}><input type="checkbox" checked={divPoll} onChange={(e) => { setDivPoll(e.target.checked); setRes(null); }} /> 🗳️ Mandar junto a enquete do WhatsApp com os clubes da divisão</label>
          <div style={{ marginTop: 10 }}>
            <div className="eyebrow">Enquete de cada clube</div>
            <div className="chips">
              <button className={pollKind === 'nota' ? 'on' : ''} onClick={() => setPollKind('nota')}>Nota do mercado</button>
              <button className={pollKind === 'melhor' ? 'on' : ''} onClick={() => setPollKind('melhor')}>Melhor reforço</button>
            </div>
          </div>
          <p className="sm faint" style={{ margin: '8px 0 0' }}>⏳ = oferta aceita que ainda não foi concluída no jogo. "Em disputa" = dois clubes com oferta aceita pelo mesmo jogador.</p>
        </section>
      )}

      {divs.map((dv) => {
        const list = clubs.filter((c) => c.division === dv);
        const name = themed ? (dv === '1' ? 'Champions League' : dv === '2' ? 'Europa League' : `Divisão ${dv}`) : `Divisão ${dv}`;
        const color = themed ? (dv === '1' ? '#1238F0' : '#FF6A13') : 'var(--line)';
        const n = list.reduce((s, c) => s + c.arrivals.length + annOf(c).length, 0);
        return (
          <section key={dv} className="card" style={{ borderTop: `6px solid ${color}` }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <h2 className="h2" style={{ margin: 0 }}>{themed ? (dv === '1' ? '🔵 ' : '🟠 ') : ''}{dv}ª Divisão · {name}</h2>
              <span className="tag">{n} reforços</span>
            </div>
            <div className="stack" style={{ gap: 0, marginTop: 8 }}>
              {list.map((c) => {
                const isOpen = open[c.smId] ?? false;
                const ann = annOf(c);
                const has = c.arrivals.length > 0 || ann.length > 0;
                return (
                  <div key={c.smId} style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
                    <button onClick={() => setOpen({ ...open, [c.smId]: !isOpen })} style={{ all: 'unset', cursor: 'pointer', display: 'flex', width: '100%', gap: 10, alignItems: 'center' }}>
                      <img src={`/crests/${c.smId}.png`} alt="" width={28} height={28} style={{ objectFit: 'contain' }} onError={(e) => ((e.target as HTMLImageElement).style.visibility = 'hidden')} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <b>{c.name}</b> <span className="sm faint">· {c.coach?.name ?? 'sem técnico'}</span>
                        <div className="sm muted">{c.arrivals.length ? `${c.arrivals.length} reforço${c.arrivals.length > 1 ? 's' : ''}${c.spent ? ` · ${money(c.spent)} gastos` : ''}${c.departures ? ` · ${c.departures} saída${c.departures > 1 ? 's' : ''}` : ''}` : ann.length ? '' : 'nenhum reforço ainda'}{ann.length ? <span style={{ color: '#B8860B', fontWeight: 600 }}>{c.arrivals.length ? ' · ' : ''}✅ {ann.length} fechado{ann.length > 1 ? 's' : ''} no grupo</span> : null}</div>
                      </span>
                      {has ? <span className="sm faint">{isOpen ? '▲' : '▼'}</span> : null}
                    </button>
                    {has && (
                      <div className="row" style={{ gap: 6, marginTop: 8, paddingLeft: 38, flexWrap: 'wrap' }}>
                        {star[c.smId] ? <span className="tag" style={{ alignSelf: 'center' }}>⭐ {star[c.smId]}</span> : <span className="sm faint" style={{ alignSelf: 'center' }}>Abra o clube e toque na ☆ para escolher a principal contratação</span>}
                        <button className="btn sm" disabled={busyClub !== null} onClick={() => gerarClube(c, 'nenhuma')}>{busyClub === c.smId + 'nenhuma' ? <><span className="spin" /> Gerando…</> : '🎨 Arte do clube'}</button>
                        <button className="btn sm" disabled={busyClub !== null} onClick={() => gerarClube(c, pollKind)}>{busyClub === c.smId + pollKind ? <><span className="spin" /> Gerando…</> : `🗳️ Arte + enquete (${pollKind === 'nota' ? 'nota' : 'melhor reforço'})`}</button>
                      </div>
                    )}
                    {res && resClub === c.smId && <div style={{ paddingLeft: 38 }}>{previa}</div>}
                    {isOpen && has && (
                      <div className="stack" style={{ gap: 4, marginTop: 8, paddingLeft: 38 }}>
                        {ann.map((a) => (
                          <div key={'a' + a.player} className="sm">
                            <button className="linkbtn" title="Principal contratação" onClick={() => setStar({ ...star, [c.smId]: star[c.smId] === a.player ? '' : a.player })} style={{ marginRight: 6 }}>{star[c.smId] === a.player ? '⭐' : '☆'}</button>
                            <b>{a.label}</b> <span className="faint">{[a.pos, a.rating].filter(Boolean).join(' · ')}</span>
                            <div style={{ color: '#1E8E3E' }}>✅ fechado · anunciado por {a.by} no grupo em {new Date(a.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}{a.from ? ` · vem do ${a.from}` : ''}</div>
                          </div>
                        ))}
                        {c.arrivals.map((r) => (
                          <div key={r.id} className="sm">
                            <button className="linkbtn" title="Principal contratação" onClick={() => setStar({ ...star, [c.smId]: star[c.smId] === r.player ? '' : r.player })} style={{ marginRight: 6 }}>{star[c.smId] === r.player ? '⭐' : '☆'}</button>
                            <b>{r.label}</b> <span className="faint">{[r.pos, r.rating, r.age ? `${r.age} anos` : null].filter(Boolean).join(' · ')}</span>
                            <div className="muted">{r.from && r.from !== 'Passe livre' ? `${r.from} · ` : ''}{price(r)}{r.status === 'aceita' ? (r.disputed ? ' · ⏳ em disputa' : ' · ⏳ falta concluir') : ''}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <button className="btn pri" disabled={busyDiv !== null || !n} onClick={() => gerar(dv)}>
                {busyDiv === dv ? <><span className="spin" /> Gerando…</> : `📣 Post dos reforços · ${name}`}
              </button>
            </div>
            {res && resDiv === dv && previa}
          </section>
        );
      })}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar reforços</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
