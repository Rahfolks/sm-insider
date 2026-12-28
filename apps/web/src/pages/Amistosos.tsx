import { useEffect, useMemo, useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Side = { id: string; name: string; coach: string | null; div?: string | null };
type Game = { fix: number; date: string | null; played: boolean; home: Side; away: Side; hs: number | null; as: number | null; goals: Array<{ name: string; minute: number | null; club: string }>; mom: { name: string; rating: number | null; club: string } | null };
type Day = { date: string; played: boolean; games: Game[] };
type Res = { id: string; title: string; body: string; art: string | null };

const WEEK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const label = (d: string) => `${WEEK[new Date(`${d}T12:00:00`).getDay()]} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const surname = (n: string) => {
  const caps = n.replace(/^\p{L}{1,2}\.\s*/u, '').split(/\s+/).filter((p) => p === p.toUpperCase() && /\p{L}/u.test(p)).join(' ');
  return (caps || n.replace(/^\p{L}{1,2}\.\s*/u, '')).toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
};
const goalsOf = (g: Game, id: string) => {
  const by = new Map<string, number[]>();
  for (const x of g.goals.filter((x) => x.club === id)) by.set(surname(x.name), [...(by.get(surname(x.name)) ?? []), ...(x.minute !== null ? [x.minute] : [])]);
  return [...by].map(([n, m]) => `${n}${m.length ? ' ' + m.map((x) => `${x}'`).join(' ') : ''}`).join(', ');
};

/** Amistosos da pré-temporada: agenda e resultados que vêm do SM, com post para o grupo e arte de placares. */
export function Amistosos() {
  const { league } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<{ updatedAt: string | null; days: Day[] }>(`/leagues/${league.id}/friendlies`), [league.id]);
  const days = data.data?.days ?? [];
  const [date, setDate] = useState('');
  const [mode, setMode] = useState<'agenda' | 'resultados'>('resultados');
  const [tags, setTags] = useState<'tecnicos' | 'nenhum'>('tecnicos');
  const [resDiv, setResDiv] = useState<'1' | '2'>('1');
  const [busyDiv, setBusyDiv] = useState<'1' | '2' | null>(null);
  const [questions, setQuestions] = useState(true);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  // abre no dia mais útil: o último com resultado, ou o próximo com jogo
  useEffect(() => {
    if (!days.length || days.some((d) => d.date === date)) return;
    const t = today();
    const lastPlayed = [...days].reverse().find((d) => d.games.some((g) => g.played));
    const next = days.find((d) => d.date >= t && !d.played);
    const pick = lastPlayed && (lastPlayed.date === t || !next) ? lastPlayed : next ?? lastPlayed ?? days[0]!;
    setDate(pick.date);
    setMode(pick.games.some((g) => g.played) ? 'resultados' : 'agenda');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [days]);

  const day = useMemo(() => days.find((d) => d.date === date) ?? null, [days, date]);
  const hasResults = !!day?.games.some((g) => g.played);
  const choose = (d: Day) => {
    setDate(d.date);
    setMode(d.games.some((g) => g.played) ? 'resultados' : 'agenda');
    setRes(null);
  };

  const [busyFix, setBusyFix] = useState<number | null>(null);
  const gerarJogo = async (g: Game, dv: '1' | '2') => {
    setBusyFix(g.fix);
    try {
      const r = await api<Res>(`/leagues/${league.id}/friendlies/${g.fix}/post`, { method: 'POST', body: { tags, questions } });
      setResDiv(dv);
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('amis-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusyFix(null);
    }
  };
  const gerar = async (dv: '1' | '2') => {
    if (!day) return;
    setBusy(true);
    setBusyDiv(dv);
    try {
      const r = await api<Res>(`/leagues/${league.id}/friendlies/post`, { method: 'POST', body: { date: day.date, mode, tags, division: dv, questions } });
      setResDiv(dv);
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('amis-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
      setBusyDiv(null);
    }
  };

  const enviar = async () => {
    if (!res) return;
    setBusy(true);
    try {
      if (body.trim() !== res.body.trim()) await api(`/content/${res.id}`, { method: 'PATCH', body: { title: res.title, body: body.trim() } });
      await api(`/content/${res.id}/approve`, { method: 'POST' });
      setPublishing({ id: res.id, status: 'approved', title: res.title, body: body.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'amistosos', name: 'Amistosos' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wrap stack">
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <h2 className="h2" style={{ margin: 0 }}>🤝 Amistosos</h2>
          <button className="btn sm" onClick={() => data.reload()} disabled={data.loading}>{data.loading ? <span className="spin" /> : '↻ Atualizar'}</button>
        </div>
        <p className="sm muted">Agenda e resultados dos amistosos da pré-temporada, puxados do Soccer Manager pela sincronização. Escolha o dia, gere o post e envie ao grupo com a arte.</p>
        {data.error ? <p className="sm" style={{ color: 'var(--red)' }}>{data.error}</p> : null}
        {!data.loading && !days.length && <p className="sm faint">Nenhum amistoso sincronizado ainda. Rode a sincronização com o SM aberto no clube desta liga.</p>}
        {days.length > 0 && (
          <div className="chips" style={{ marginTop: 6 }}>
            {days.map((d) => (
              <button key={d.date} className={d.date === date ? 'on' : ''} onClick={() => choose(d)}>
                {label(d.date)} {d.played ? '✅' : d.games.some((g) => g.played) ? '◐' : '🗓️'}
              </button>
            ))}
          </div>
        )}
        {data.data?.updatedAt && <p className="sm faint" style={{ marginBottom: 0 }}>Atualizado em {new Date(data.data.updatedAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</p>}
      </section>

      {day && (
        <section className="card">
          <h2 className="h2">{label(day.date)} · {day.games.length} jogos</h2>
          <div className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
            <div>
              <div className="eyebrow">Post da divisão</div>
              <div className="chips">
                <button className={mode === 'agenda' ? 'on' : ''} onClick={() => { setMode('agenda'); setRes(null); }}>🗓️ Agenda do dia</button>
                <button className={mode === 'resultados' ? 'on' : ''} disabled={!hasResults} onClick={() => { setMode('resultados'); setRes(null); }}>🏁 Resultados</button>
              </div>
            </div>
            <div>
              <div className="eyebrow">Técnicos</div>
              <div className="chips">
                <button className={tags === 'tecnicos' ? 'on' : ''} onClick={() => { setTags('tecnicos'); setRes(null); }}>Marcar no grupo</button>
                <button className={tags === 'nenhum' ? 'on' : ''} onClick={() => { setTags('nenhum'); setRes(null); }}>Só o nome</button>
              </div>
            </div>
          </div>
          <label className="check" style={{ marginTop: 10 }}><input type="checkbox" checked={questions} onChange={(e) => { setQuestions(e.target.checked); setRes(null); }} /> 🎙️ Uma pergunta provocativa para cada técnico do confronto (pré-temporada, times se ajustando)</label>
          <p className="sm faint" style={{ margin: '8px 0 0' }}>Cada jogo fica na divisão do clube mandante, com os dois técnicos marcados.</p>
        </section>
      )}

      {day && (['1', '2'] as const).map((dv) => {
        const games = day.games.filter((g) => (g.home.div ?? g.away.div ?? '1') === dv);
        const name = dv === '1' ? 'Champions League' : 'Europa League';
        const color = dv === '1' ? '#1238F0' : '#FF6A13';
        const played = games.some((g) => g.played);
        return (
          <section key={dv} className="card" style={{ borderTop: `6px solid ${color}` }}>
            <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <h2 className="h2" style={{ margin: 0 }}>{dv === '1' ? '🔵' : '🟠'} {dv}ª Divisão · {name}</h2>
              <span className="tag">{games.length} {games.length === 1 ? 'jogo' : 'jogos'} · Pré-temporada</span>
            </div>
            {!games.length ? (
              <p className="sm faint">Nenhum jogo com mandante desta divisão neste dia.</p>
            ) : (
              <>
                <div className="stack" style={{ gap: 0, marginTop: 8 }}>
                  {games.map((g) => (
                    <div key={g.fix} style={{ padding: '10px 0', borderTop: '1px solid var(--line)' }}>
                      <div className="row" style={{ gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ flex: 1, minWidth: 0, textAlign: 'right', fontWeight: g.played && (g.hs ?? 0) > (g.as ?? 0) ? 800 : 500 }}>{g.home.name}</span>
                        <b style={{ minWidth: 64, textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>{g.played ? `${g.hs} × ${g.as}` : '×'}</b>
                        <span style={{ flex: 1, minWidth: 0, fontWeight: g.played && (g.as ?? 0) > (g.hs ?? 0) ? 800 : 500 }}>{g.away.name}</span>
                      </div>
                      <div className="sm faint" style={{ textAlign: 'center' }}>{g.home.coach ?? 'sem técnico'} × {g.away.coach ?? 'sem técnico'}</div>
                      {g.played && (goalsOf(g, g.home.id) || goalsOf(g, g.away.id)) && <div className="sm muted" style={{ textAlign: 'center' }}>⚽ {[goalsOf(g, g.home.id), goalsOf(g, g.away.id)].filter(Boolean).join(' · ')}</div>}
                      {g.mom && <div className="sm muted" style={{ textAlign: 'center' }}>⭐ {surname(g.mom.name)}{g.mom.rating ? ` (${String(g.mom.rating).replace('.', ',')})` : ''}</div>}
                      <div style={{ textAlign: 'center', marginTop: 6 }}>
                        <button className="btn sm" disabled={busyFix !== null || busy} onClick={() => gerarJogo(g, dv)}>
                          {busyFix === g.fix ? <><span className="spin" /> Gerando…</> : '🎨 Arte deste jogo'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <button className="btn pri" disabled={busy || busyFix !== null || (mode === 'resultados' && !played)} onClick={() => gerar(dv)}>
                    {busy && busyDiv === dv ? <><span className="spin" /> Gerando…</> : mode === 'agenda' ? `🗓️ Post da agenda · ${name}` : `🏁 Post dos resultados · ${name}`}
                  </button>
                </div>
              </>
            )}
            {res && resDiv === dv && (
              <div id="amis-previa" style={{ marginTop: 16, paddingTop: 14, borderTop: '2px solid var(--line)' }}>
                <h3 style={{ margin: '0 0 8px' }}>Prévia · {res.title}</h3>
                {res.art ? <img src={res.art} alt="Arte dos amistosos" style={{ width: '100%', maxWidth: res.title.startsWith('Amistoso ·') ? 720 : 480, borderRadius: 14, display: 'block' }} /> : <p className="sm faint">A arte não saiu; a mensagem vai sem imagem.</p>}
                <label className="f" style={{ marginTop: 12 }}>Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 260 }} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} /></label>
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
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar amistosos</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Enviado ao grupo.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
