import { useEffect, useMemo, useState } from 'react';
import { ago, api, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, Sheet, UTabs, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import { Hub } from './Hub';
import type { ContentRow } from './Insider';

type Category = 'mercado' | 'futebol_real' | 'comparacao' | 'pre_rodada' | 'pos_rodada' | 'rivalidade' | 'tribunal' | 'real_pre' | 'real_pos' | 'geral';
type Audience = 'geral' | 'tecnicos';
type Coach = { id: string | null; name: string; tag: string };
type Suggestion = {
  key: string;
  category: Category;
  title: string;
  why: string;
  division: string | null;
  clubs: string[];
  coaches: Coach[];
  players: string[];
  source: { name: string; url: string | null; at: string | null; image?: string | null } | null;
  score: number;
  scoreWhy: string[];
  audience?: Audience;
  comp?: string | null;
};
type Draft = { title: string; message: string; question: string; options: string[]; warn: string[] };
type Hist = { id: string; title: string; status: string; created_at: string; program: string; category: Category | null; votes: number };
type CentralData = { real: { configured: boolean; fetchedAt: string | null; error: string | null; competitions: string[] }; items: Suggestion[]; history: Hist[]; categories: Record<Category, string>; performance: Array<{ key: string; label: string; polls: number; votes: number }> };

const CAT_ICON: Record<Category, string> = { mercado: '💰', futebol_real: '🌍', comparacao: '⚖️', pre_rodada: '⏳', pos_rodada: '📣', rivalidade: '🔥', tribunal: '🧑‍⚖️', real_pre: '🗓️', real_pos: '🏟️', geral: '👥' };
const STATUS: Record<string, string> = { draft: 'Rascunho', approved: 'Aprovada', scheduled: 'Agendada', published: 'Publicada', rejected: 'Descartada', in_review: 'Em revisão' };

function Meter({ v }: { v: number }) {
  const lvl = v >= 75 ? 'alto' : v >= 55 ? 'médio' : 'baixo';
  return (
    <span className={`meter m-${lvl === 'médio' ? 'medio' : lvl}`} title="Estimativa: frescor do assunto, técnico pouco citado, categoria e novidade. Não é previsão.">
      <span className="meter-bar"><span style={{ width: `${v}%` }} /></span>
      <span className="meter-n">{v}</span>
      <span className="meter-l">potencial {lvl}</span>
    </span>
  );
}

/** Prévia de como a mensagem e a enquete aparecem no WhatsApp. */
function WaPreview({ message, question, options, all, src, headline, photo }: { message: string; question: string; options: string[]; all?: boolean; src?: Suggestion['source']; headline?: string; photo?: boolean }) {
  const host = src?.url ? (() => { try { return new URL(src.url).hostname.replace(/^www\./, ''); } catch { return src.name; } })() : '';
  return (
    <div className="wp-prev" aria-label="Prévia no WhatsApp">
      <div className="wp-bubble">
        {photo && src?.image && <img className="wp-photo" src={src.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />}
        {!photo && src?.url && (
          <span className="wp-link">
            {src.image && <img src={src.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} />}
            <span className="wp-link-t"><b>{headline || src.name}</b><small>{host}</small></span>
          </span>
        )}
        {all && <><span className="wp-at">📣 @todos</span>{'\n\n'}</>}{message || <span className="faint">Mensagem de chamada</span>}
        {src?.url && <>{'\n\n'}📰 {src.name}: <span className="wp-url">{src.url}</span></>}
      </div>
      <div className="wp-bubble wp-poll">
        <b>{question || 'Pergunta da enquete'}</b>
        <small>Selecione uma opção</small>
        {options.filter(Boolean).map((o, i) => (
          <span key={i} className="wp-opt"><i />{o}</span>
        ))}
      </div>
    </div>
  );
}

/** Central de Enquetes Inteligentes: notícia real + liga → enquete pronta para aprovar. */
type Tab = 'campeonatos' | 'sugestoes' | 'tribunal' | 'historico';
const REAL_CATS: Category[] = ['real_pre', 'real_pos'];

export function Central({ initialTab = 'campeonatos' }: { initialTab?: Tab }) {
  const { league } = useApp();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [division, setDivision] = useState('');
  const [cat, setCat] = useState<Category | ''>('');
  const [aud, setAud] = useState<Audience | ''>('');
  const d = useAsync(() => api<CentralData>(`/leagues/${league.id}/central${division ? `?division=${encodeURIComponent(division)}` : ''}`), [league.id, division]);
  const view = useAsync(() => api<{ divisions: Array<{ name: string; standings: Array<{ smClubId: string; name: string }> }> }>(`/leagues/${league.id}/view`), [league.id]);
  const [working, setWorking] = useState<{ s: Suggestion; draft: Draft; tried: string[]; mentionAll?: boolean; withImage?: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const [caso, setCaso] = useState('');
  const [casoClubs, setCasoClubs] = useState<string[]>([]);

  const items = useMemo(() => (d.data?.items ?? []).filter((s) => !REAL_CATS.includes(s.category) && (!cat || s.category === cat) && (!aud || (s.audience ?? 'tecnicos') === aud)), [d.data, cat, aud]);
  const cats = useMemo(() => [...new Set((d.data?.items ?? []).filter((s) => !REAL_CATS.includes(s.category)).map((s) => s.category))], [d.data]);
  const pollFromHub = (key: string, title: string) => montar({ key, category: 'futebol_real', title, why: '', division: null, clubs: [], coaches: [], players: [], source: null, score: 0, scoreWhy: [] });
  // vindo de outra seção (ex.: CazéTV): abre direto a enquete daquele item
  useEffect(() => {
    let start: { key: string; title: string } | null = null;
    try {
      start = JSON.parse(sessionStorage.getItem('central:start') ?? 'null');
      sessionStorage.removeItem('central:start');
    } catch {
      start = null;
    }
    if (start?.key) pollFromHub(start.key, start.title);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const montar = async (s: Suggestion, tried: string[] = [], audience?: Audience) => {
    setBusy(s.key);
    try {
      const r = await api<{ suggestion: Suggestion; draft: Draft }>(`/leagues/${league.id}/central/draft`, { method: 'POST', body: s.key.startsWith('manual:') ? { manual: { category: s.category, context: caso.trim(), clubs: casoClubs }, avoid: tried, audience } : { key: s.key, avoid: tried, audience } });
      setWorking((w) => ({ s: r.suggestion, draft: r.draft, tried: [...tried, r.draft.question], mentionAll: r.suggestion.audience === 'geral' ? (w?.s.key === r.suggestion.key ? w.mentionAll : false) : false, withImage: w?.s.key === r.suggestion.key && w.withImage !== undefined ? w.withImage : !!r.suggestion.source?.image }));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const descartar = async (s: Suggestion) => {
    try {
      await api(`/leagues/${league.id}/central/dismiss`, { method: 'POST', body: { key: s.key } });
      toast('Sugestão descartada.');
      d.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const salvar = async (enviar: boolean) => {
    if (!working) return;
    const { s, draft } = working;
    setBusy('save');
    try {
      const r = await api<{ id: string }>(`/leagues/${league.id}/central/create`, {
        method: 'POST',
        body: { key: s.key, category: s.category, title: draft.title, message: draft.message, question: draft.question, options: draft.options.map((o) => o.trim()).filter(Boolean), coachIds: s.audience === 'geral' ? [] : s.coaches.map((c) => c.id).filter(Boolean), players: s.players, source: s.source ? { name: s.source.name, url: s.source.url, image: s.source.image ?? null } : null, mentionAll: !!working.mentionAll && s.audience === 'geral', withImage: !!working.withImage && !!s.source?.image },
      });
      setWorking(null);
      d.reload();
      if (enviar) {
        await api(`/content/${r.id}/approve`, { method: 'POST' });
        setPublishing({ id: r.id, status: 'approved', title: draft.title, body: draft.message, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: s.category === 'tribunal' ? 'tribunal' : 'central_enquete', name: s.category === 'tribunal' ? 'Tribunal da Bola' : 'Central de Enquetes' }, publications: [] });
      } else toast('Enquete salva na Fila.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const setDraft = (p: Partial<Draft>) => working && setWorking({ ...working, draft: { ...working.draft, ...p } });
  const clubs = (view.data?.divisions ?? []).flatMap((x) => x.standings).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  const divisions = (view.data?.divisions ?? []).map((x) => x.name);

  return (
    <div className="wrap stack central">
      <header className="hb-top">
        <div className="hb-brand">
          <img src="/logo-160.png" alt="Donos da Bola" />
          <div><b>Central</b><span>de Enquetes</span></div>
        </div>
        <nav className="hb-tabs" role="tablist">
          {([['campeonatos', 'Campeonatos'], ['sugestoes', 'Liga'], ['tribunal', 'Tribunal'], ['historico', 'Histórico']] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
          ))}
        </nav>
      </header>

      {tab === 'campeonatos' && <Hub onPoll={pollFromHub} busy={busy} />}

      {tab === 'sugestoes' && (
        <>
          <div className="filters">
            <div className="chips">
              <button className={`chip ${!aud ? 'on' : ''}`} onClick={() => setAud('')}>Tudo</button>
              <button className={`chip ${aud === 'geral' ? 'on' : ''}`} onClick={() => setAud('geral')}>👥 Para o grupo todo</button>
              <button className={`chip ${aud === 'tecnicos' ? 'on' : ''}`} onClick={() => setAud('tecnicos')}>🎯 Com técnicos marcados</button>
            </div>
            <div className="chips">
              <button className={`chip ${!division ? 'on' : ''}`} onClick={() => setDivision('')}>Todas as divisões</button>
              {divisions.map((x) => <button key={x} className={`chip ${division === x ? 'on' : ''}`} onClick={() => setDivision(x)}>{x}</button>)}
            </div>
            {cats.length > 1 && (
              <div className="chips">
                <button className={`chip ${!cat ? 'on' : ''}`} onClick={() => setCat('')}>Todas</button>
                {cats.map((c) => <button key={c} className={`chip ${cat === c ? 'on' : ''}`} onClick={() => setCat(c)}>{CAT_ICON[c]} {d.data?.categories[c]}</button>)}
              </div>
            )}
          </div>
          {d.error && <ErrorBox error={d.error} retry={d.reload} />}
          {d.loading && !d.data ? <Loading lines={4} /> : items.length ? (
            <div className="sg-grid">
              {items.map((s) => (
                <article key={s.key} className={`sg-card cat-${s.category}`}>
                  <div className="sg-top">
                    <span className="sg-cat">{CAT_ICON[s.category]} {d.data?.categories[s.category]}{s.audience === 'geral' && <em className="aud-badge">Para todos</em>}</span>
                    <Meter v={s.score} />
                  </div>
                  <h3 className="sg-title">{s.title}</h3>
                  <p className="sg-why">{s.why}</p>
                  <div className="sg-meta">
                    {s.coaches.filter((c) => c.id).map((c) => <span key={c.name} className="coach-chip">@{c.name}</span>)}
                    {s.division && <span className="faint">{s.division}</span>}
                  </div>
                  {s.source && (
                    <a className="sg-src" href={s.source.url ?? undefined} target="_blank" rel="noreferrer">
                      📰 {s.source.name}{s.source.at ? ` · ${ago(s.source.at)}` : ''}
                    </a>
                  )}
                  <div className="sg-why2">{s.scoreWhy.join(' · ')}</div>
                  <div className="sg-actions">
                    <button className="btn pri" disabled={!!busy} onClick={() => montar(s)}>{busy === s.key ? <><span className="spin" /> Escrevendo…</> : 'Montar enquete'}</button>
                    <button className="btn" onClick={() => descartar(s)} aria-label="Descartar sugestão">Descartar</button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="Nenhuma sugestão agora">
              As sugestões saem das manchetes dos últimos 3 dias e da rodada. Com os elencos completos capturados, mais notícias chegam aos técnicos. Você também pode abrir um caso no Tribunal.
            </Empty>
          )}
        </>
      )}

      {tab === 'tribunal' && (
        <section className="card stack">
          <h2 className="h2">⚖️ Abrir um julgamento</h2>
          <p className="sm muted" style={{ marginTop: 0 }}>Negócio polêmico, escalação estranha, derrota inexplicável. Descreva o caso com os fatos; o app escreve acusação, defesa e o veredito para o grupo votar.</p>
          <label className="f">O caso<textarea className="in" style={{ minHeight: 120 }} maxLength={1500} value={caso} onChange={(e) => setCaso(e.target.value)} placeholder="Ex.: o Leandro vendeu o Saka por 40 mi, e ele vale 90 mi no mercado do SM." /></label>
          <div className="eyebrow">Clubes envolvidos (até 4)</div>
          <div className="chips">
            {clubs.map((c) => (
              <button key={c.smClubId} className={`chip ${casoClubs.includes(c.smClubId) ? 'on' : ''}`} onClick={() => setCasoClubs(casoClubs.includes(c.smClubId) ? casoClubs.filter((x) => x !== c.smClubId) : casoClubs.length < 4 ? [...casoClubs, c.smClubId] : casoClubs)}>{c.name}</button>
            ))}
          </div>
          <button className="btn pri auto" disabled={caso.trim().length < 10 || !!busy} onClick={() => montar({ key: `manual:${Date.now()}`, category: 'tribunal', title: caso.slice(0, 80), why: '', division: null, clubs: casoClubs, coaches: [], players: [], source: null, score: 50, scoreWhy: [] })}>
            {busy.startsWith('manual:') ? <><span className="spin" /> Montando o julgamento…</> : 'Montar julgamento'}
          </button>
        </section>
      )}

      {tab === 'historico' && (
        <>
          {d.data?.performance.length ? (
            <section className="card">
              <h2 className="h2">O que rende votos</h2>
              <div className="perf">
                {d.data.performance.map((p) => (
                  <div key={p.key} className="perf-row"><b>{p.label}</b><span className="num">{p.polls} enquete{p.polls > 1 ? 's' : ''}</span><span className="num">{(p.votes / Math.max(1, p.polls)).toFixed(1).replace('.', ',')} votos por enquete</span></div>
                ))}
              </div>
            </section>
          ) : null}
          <section className="card">
            <h2 className="h2">Últimas enquetes</h2>
            {d.data?.history.length ? d.data.history.map((h) => (
              <div key={h.id} className="item">
                <span className={`tag ${h.status === 'published' ? 'ok' : 'warn'}`}>{STATUS[h.status] ?? h.status}</span>
                <div style={{ minWidth: 0 }}><b>{h.title}</b><div className="sm muted">{ago(h.created_at)}{h.status === 'published' ? ` · ${h.votes} voto${h.votes === 1 ? '' : 's'}` : ''}</div></div>
              </div>
            )) : <Empty title="Nenhuma enquete ainda" />}
          </section>
        </>
      )}

      <Sheet open={!!working} onClose={() => setWorking(null)}>
        {working && (
          <div className="stack">
            <p className="kicker" style={{ margin: 0 }}>{CAT_ICON[working.s.category]} {d.data?.categories[working.s.category] ?? 'Enquete'}</p>
            <h2 className="h2" style={{ fontSize: 26, margin: 0 }}>{working.s.title}</h2>
            <div className="aud-toggle chips" role="group" aria-label="Para quem é a enquete">
              <span className="sm muted">Para quem:</span>
              {([['geral', false, '👥 Grupo todo, sem marcar'], ['geral', true, '📣 Marcar o grupo todo'], ['tecnicos', false, '🎯 Marcar técnicos']] as const).map(([a, all, label]) => {
                const cur = working.s.audience ?? 'tecnicos';
                const on = cur === a && !!working.mentionAll === all;
                return (
                  <button key={label} className={`chip ${on ? 'on' : ''}`} disabled={!!busy || (a === 'tecnicos' && !working.s.coaches.some((c) => c.id))} onClick={() => {
                    if (on) return;
                    // trocar só "marcar todos" não precisa reescrever: o texto já é para o grupo todo
                    if (cur === a) setWorking({ ...working, mentionAll: all });
                    else montar({ ...working.s, audience: a }, working.tried, a).then(() => setWorking((w) => (w ? { ...w, mentionAll: all } : w)));
                  }}>
                    {label}
                  </button>
                );
              })}
            </div>
            {working.draft.warn.length > 0 && <p className="sm" style={{ color: 'var(--loss)', margin: 0 }}>Confira: {working.draft.warn.join('; ')}.</p>}
            <div className="pe-grid">
              <div className="stack">
                <label className="f">Título interno<input className="in" maxLength={120} value={working.draft.title} onChange={(e) => setDraft({ title: e.target.value })} /></label>
                <label className="f">Mensagem<textarea className="in" style={{ minHeight: 110 }} maxLength={2000} value={working.draft.message} onChange={(e) => setDraft({ message: e.target.value })} /></label>
                <label className="f">Pergunta da enquete<input className="in" maxLength={255} value={working.draft.question} onChange={(e) => setDraft({ question: e.target.value })} /></label>
                <div className="eyebrow">Opções</div>
                {working.draft.options.map((o, i) => (
                  <div key={i} className="row" style={{ gap: 6 }}>
                    <input className="in" maxLength={100} value={o} onChange={(e) => setDraft({ options: working.draft.options.map((x, j) => (j === i ? e.target.value : x)) })} aria-label={`Opção ${i + 1}`} />
                    {working.draft.options.length > 2 && <button className="btn auto" onClick={() => setDraft({ options: working.draft.options.filter((_, j) => j !== i) })} aria-label="Tirar opção">×</button>}
                  </div>
                ))}
                {working.draft.options.length < 6 && <button className="btn auto" onClick={() => setDraft({ options: [...working.draft.options, ''] })}>+ Opção</button>}
                {working.s.source?.image && (
                  <label className="check">
                    <input type="checkbox" checked={!!working.withImage} onChange={(e) => setWorking({ ...working, withImage: e.target.checked })} />
                    Enviar a imagem da notícia junto (vai como foto, com a mensagem de legenda)
                  </label>
                )}
                {working.s.audience !== 'geral' && working.s.coaches.filter((c) => c.id).length > 0 && <p className="sm muted" style={{ margin: 0 }}>Técnicos marcados: {working.s.coaches.filter((c) => c.id).map((c) => `@${c.name}`).join(', ')}. Para tirar alguém, apague a @marcação da mensagem.</p>}
              </div>
              <WaPreview message={working.draft.message} question={working.draft.question} options={working.draft.options} all={working.s.audience === 'geral' && !!working.mentionAll} src={working.s.source} headline={working.s.title} photo={!!working.withImage && !!working.s.source?.image} />
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn" disabled={!!busy} onClick={() => montar(working.s, working.tried, working.s.audience)}>{busy === working.s.key ? <span className="spin" /> : 'Gerar outra'}</button>
              <button className="btn" disabled={!!busy} onClick={() => salvar(false)}>Salvar na Fila</button>
              <button className="btn pri" disabled={!!busy} onClick={() => salvar(true)}>{busy === 'save' ? <span className="spin" /> : 'Aprovar e enviar'}</button>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar enquete</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); toast('Enviada. Os votos aparecem no Histórico.'); d.reload(); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
