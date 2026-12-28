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
  const [division, setDivision] = useState<'1' | '2'>('1');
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
  const gerarJogo = async (g: Game) => {
    setBusyFix(g.fix);
    try {
      const r = await api<Res>(`/leagues/${league.id}/friendlies/${g.fix}/post`, { method: 'POST', body: { tags, questions } });
      setRes(r);
      setBody(r.body);
      setTimeout(() => document.getElementById('amis-previa')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusyFix(null);
    }
  };
  const gerar = async () => {
    if (!day) return;
    setBusy(true);
    try {
      const r = await api<Res>(`/leagues/${league.id}/friendlies/post`, { method: 'POST', body: { date: day.date, mode, tags, division, questions } });
      setRes(r);
      setBody(r.body);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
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
          <div className="stack" style={{ gap: 0 }}>
            {day.games.map((g) => (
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
                  <button className="btn sm" disabled={busyFix !== null} onClick={() => gerarJogo(g)}>
                    {busyFix === g.fix ? <><span className="spin" /> Gerando…</> : `🎨 Arte deste jogo · ${(g.home.div ?? g.away.div) === '2' ? 'Europa League' : 'Champions League'}`}
                  </button>
                </div>
              </div>
            ))}
          </div>
          <div className="row" style={{ gap: 14, flexWrap: 'wrap', marginTop: 12 }}>
            <div>
              <div className="eyebrow">Post</div>
              <div className="chips">
                <button className={mode === 'agenda' ? 'on' : ''} onClick={() => { setMode('agenda'); setRes(null); }}>🗓️ Agenda do dia</button>
                <button className={mode === 'resultados' ? 'on' : ''} disabled={!hasResults} onClick={() => { setMode('resultados'); setRes(null); }}>🏁 Resultados</button>
              </div>
            </div>
            <div>
              <div className="eyebrow">Divisão</div>
              <div className="chips">
                <button className={division === '1' ? 'on' : ''} onClick={() => { setDivision('1'); setRes(null); }}>🔵 1ª · Champions League</button>
                <button className={division === '2' ? 'on' : ''} onClick={() => { setDivision('2'); setRes(null); }}>🟠 2ª · Europa League</button>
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
          <p className="sm faint" style={{ margin: '8px 0 0' }}>{(() => { const n = day.games.filter((g) => (g.home.div ?? g.away.div) === division).length; return `${n} ${n === 1 ? 'jogo' : 'jogos'} com mandante da ${division === '1' ? '1ª divisão (arte Champions League · Pré-temporada)' : '2ª divisão (arte Europa League · Pré-temporada)'}. Cada jogo sai uma vez, no post da divisão do mandante, com os dois técnicos marcados.`; })()}</p>
          <label className="check" style={{ marginTop: 10 }}><input type="checkbox" checked={questions} onChange={(e) => { setQuestions(e.target.checked); setRes(null); }} /> 🎙️ Uma pergunta provocativa para cada técnico do confronto (pré-temporada, times se ajustando)</label>
          <div className="row" style={{ gap: 8, marginTop: 14 }}>
            <button className="btn pri" disabled={busy || (mode === 'resultados' && !hasResults)} onClick={gerar}>{busy && !res ? <><span className="spin" /> Gerando…</> : res ? '🎨 Gerar de novo' : 'Gerar post e arte'}</button>
          </div>
        </section>
      )}

      {res && (
        <section className="card">
          <h2 className="h2" id="amis-previa">Prévia</h2>
          {res.art ? <img src={res.art} alt="Arte dos amistosos" style={{ width: '100%', maxWidth: res.title.startsWith('Amistoso ·') ? 720 : 480, borderRadius: 14, display: 'block' }} /> : <p className="sm faint">A arte não saiu; a mensagem vai sem imagem.</p>}
          <label className="f" style={{ marginTop: 12 }}>Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 300 }} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} /></label>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="btn pri" disabled={busy} onClick={enviar}>{busy ? <span className="spin" /> : 'Aprovar e enviar'}</button>
            <a className="btn" href="#fila">Deixar na Fila</a>
          </div>
        </section>
      )}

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
