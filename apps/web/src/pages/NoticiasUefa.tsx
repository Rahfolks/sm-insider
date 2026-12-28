import { useEffect, useMemo, useState } from 'react';
import { ago, api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Link = { smClubId: string; club: string; coach: string | null; coachId: string | null; division: string | null; players: string[] };
type Item = { id: string; title: string; url: string | null; published: string; links: Link[] };
type CoachClub = { smClubId: string; club: string; crest: string | null; division: string | null; coach: string | null; coachId: string | null };
type Resp = { ready: boolean; me: string | null; source: { last_status: string | null; last_error: string | null; last_checked_at: string | null; last_count: number | null } | null; coaches: CoachClub[]; items: Item[] };
type Res = { id: string; title: string; body: string; art: string | null };

const NAME = { ucl: 'Champions League', uel: 'Europa League' } as const;
const divLabel = (d: string | null) => (d === '1' ? '1ª · Champions' : d === '2' ? '2ª · Europa' : '');

/** Notícias reais da UEFA (Champions ou Europa League) ligadas aos clubes da liga e aos técnicos do grupo. */
export function NoticiasUefa({ comp }: { comp: 'ucl' | 'uel' }) {
  const { league } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<Resp>(`/leagues/${league.id}/uefa-news?comp=${comp}`), [league.id, comp]);
  const d = data.data;
  const [filter, setFilter] = useState<'liga' | 'todas'>('liga');
  const [focus, setFocus] = useState<string>(''); // smClubId do técnico escolhido
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState<{ item: string; r: Res } | null>(null);
  const [body, setBody] = useState('');
  const [extra, setExtra] = useState<Record<string, string[]>>({}); // técnicos a mais por notícia
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  // personalizado: abre no clube do técnico logado, se houver
  useEffect(() => {
    if (!d?.me || focus) return;
    const mine = d.coaches.find((c) => c.coachId === d.me);
    if (mine) setFocus(mine.smClubId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d?.me]);

  const items = useMemo(() => {
    let list = d?.items ?? [];
    if (focus) list = list.filter((i) => i.links.some((l) => l.smClubId === focus));
    else if (filter === 'liga') list = list.filter((i) => i.links.length);
    return list;
  }, [d, filter, focus]);
  const crestOf = useMemo(() => new Map((d?.coaches ?? []).map((c) => [c.smClubId, c.crest])), [d]);
  const focusClub = d?.coaches.find((c) => c.smClubId === focus);

  const atualizar = async () => {
    setBusy('refresh');
    try {
      const r = await api<{ added: number }>(`/leagues/${league.id}/uefa-news/refresh`, { method: 'POST' });
      toast(r.added ? `${r.added} notícia${r.added === 1 ? '' : 's'} nova${r.added === 1 ? '' : 's'}.` : 'Nenhuma notícia nova na UEFA agora.');
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };

  const gerar = async (it: Item) => {
    setBusy(it.id);
    try {
      const chosen = [...new Set([...it.links.map((l) => l.smClubId), ...(extra[it.id] ?? [])])];
      const r = await api<Res>(`/leagues/${league.id}/uefa-news/${it.id}/post`, { method: 'POST', body: { coaches: chosen, tags: 'tecnicos', questions: true } });
      setRes({ item: it.id, r });
      setBody(r.body);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };

  const enviar = async () => {
    if (!res) return;
    setBusy('send');
    try {
      if (body.trim() !== res.r.body.trim()) await api(`/content/${res.r.id}`, { method: 'PATCH', body: { title: res.r.title, body: body.trim() } });
      await api(`/content/${res.r.id}/approve`, { method: 'POST' });
      setPublishing({ id: res.r.id, status: 'approved', title: res.r.title, body: body.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'giro_europeu', name: 'Futebol Real × Liga' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };

  const color = comp === 'ucl' ? '#1238F0' : '#FF6A13';
  return (
    <div className="wrap stack">
      <section className="card" style={{ borderTop: `6px solid ${color}` }}>
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <h2 className="h2" style={{ margin: 0 }}>🗞️ Notícias · {NAME[comp]}</h2>
          <button className="btn sm" onClick={atualizar} disabled={!!busy}>{busy === 'refresh' ? <span className="spin" /> : '↻ Buscar na UEFA'}</button>
        </div>
        <p className="sm muted">As notícias de verdade da UEFA {NAME[comp]} (pt.uefa.com), ligadas aos clubes da nossa liga e a quem comanda cada um. Escolha um técnico para ver só o que é do clube dele.</p>
        {d && !d.ready && <p className="sm" style={{ color: 'var(--loss)' }}>As notícias da UEFA ficam nas ligas com o tema Champions League.</p>}
        {d?.source?.last_status && d.source.last_status !== 'ok' && <p className="sm" style={{ color: 'var(--loss)', margin: 0 }}>Última leitura da UEFA: {d.source.last_error ?? d.source.last_status}</p>}
        {d?.source?.last_checked_at && <p className="sm faint" style={{ margin: 0 }}>Lido da UEFA {ago(d.source.last_checked_at)}. O app busca de novo a cada 3 horas.</p>}
        <div className="row" style={{ gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
          <div className="chips">
            <button className={!focus && filter === 'liga' ? 'on' : ''} onClick={() => { setFocus(''); setFilter('liga'); }}>🔗 Com clubes da liga</button>
            <button className={!focus && filter === 'todas' ? 'on' : ''} onClick={() => { setFocus(''); setFilter('todas'); }}>Todas</button>
          </div>
          <select className="in" style={{ maxWidth: 320 }} value={focus} onChange={(e) => setFocus(e.target.value)}>
            <option value="">👤 Personalizar por técnico…</option>
            {(d?.coaches ?? []).map((c) => <option key={c.smClubId} value={c.smClubId}>{c.coach ?? 'sem técnico'} · {c.club} ({divLabel(c.division)})</option>)}
          </select>
        </div>
        {focusClub && <p className="sm" style={{ margin: '8px 0 0' }}>Mostrando as notícias do <b>{focusClub.club}</b>, de <b>{focusClub.coach ?? 'sem técnico'}</b>.</p>}
      </section>

      {data.loading && <p className="sm faint">Carregando…</p>}
      {!data.loading && d && !items.length && (
        <section className="card"><p className="sm faint" style={{ margin: 0 }}>{d.items.length ? 'Nenhuma notícia recente com esse filtro.' : 'Ainda não chegou notícia da UEFA. Toque em "Buscar na UEFA".'}</p></section>
      )}

      {items.map((it) => (
        <section key={it.id} className="card">
          <div className="sm faint">{new Date(it.published).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · UEFA.com</div>
          <h3 style={{ margin: '4px 0 8px', fontSize: 19, lineHeight: 1.25 }}>{it.title}</h3>
          {it.links.length > 0 ? (
            <div className="stack" style={{ gap: 6 }}>
              {it.links.map((l) => (
                <div key={l.smClubId} className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  {crestOf.get(l.smClubId) && <img src={crestOf.get(l.smClubId)!} alt="" width={24} height={24} style={{ objectFit: 'contain' }} />}
                  <b>{l.club}</b>
                  <span className="muted">· {l.coach ?? 'sem técnico'}</span>
                  {l.division && <span className="tag">{divLabel(l.division)}</span>}
                  {l.players.length > 0 && <span className="sm faint">👤 {l.players.join(', ')}</span>}
                </div>
              ))}
            </div>
          ) : (
            <p className="sm faint" style={{ margin: 0 }}>Não cita clube da liga. Dá para marcar um técnico abaixo e provocar mesmo assim.</p>
          )}
          <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {it.url && <a className="btn sm" href={it.url} target="_blank" rel="noopener noreferrer">Ler na UEFA ↗</a>}
            <select className="in" style={{ maxWidth: 260 }} value="" onChange={(e) => e.target.value && setExtra((x) => ({ ...x, [it.id]: [...new Set([...(x[it.id] ?? []), e.target.value])] }))}>
              <option value="">+ Marcar mais um técnico</option>
              {(d?.coaches ?? []).filter((c) => c.coach && !it.links.some((l) => l.smClubId === c.smClubId) && !(extra[it.id] ?? []).includes(c.smClubId)).map((c) => <option key={c.smClubId} value={c.smClubId}>{c.coach} · {c.club}</option>)}
            </select>
            <button className="btn sm pri" disabled={!!busy || (!it.links.length && !(extra[it.id] ?? []).length)} onClick={() => gerar(it)}>{busy === it.id ? <><span className="spin" /> Gerando…</> : '📣 Post pro grupo'}</button>
          </div>
          {(extra[it.id] ?? []).length > 0 && <p className="sm muted" style={{ margin: '6px 0 0' }}>Também vai marcar: {(extra[it.id] ?? []).map((s) => d?.coaches.find((c) => c.smClubId === s)).filter(Boolean).map((c) => `${c!.coach} (${c!.club})`).join(', ')} <button className="btn sm" onClick={() => setExtra((x) => ({ ...x, [it.id]: [] }))}>limpar</button></p>}
          {res?.item === it.id && (
            <div style={{ marginTop: 14, paddingTop: 12, borderTop: '2px solid var(--line)' }}>
              {res.r.art && <img src={res.r.art} alt="Arte da notícia" style={{ width: '100%', maxWidth: 420, borderRadius: 14, display: 'block' }} />}
              <label className="f" style={{ marginTop: 10 }}>Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 240 }} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} /></label>
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button className="btn pri" disabled={!!busy} onClick={enviar}>{busy === 'send' ? <span className="spin" /> : 'Aprovar e enviar'}</button>
                <a className="btn" href="#fila">Deixar na Fila</a>
                <button className="btn" onClick={() => setRes(null)}>Fechar</button>
              </div>
            </div>
          )}
        </section>
      ))}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar notícia</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
