import { useMemo, useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Group = { country: string; clubs: string[] };
type Item = { id: string; title: string; status: string; created_at: string; pick: number; sent: boolean; voters: number; results: Array<{ club: string; votes: number }> };
type Res = { id: string; body: string; art: string | null; polls: number; pollList?: Array<{ question: string; options: string[]; selectable: number }> };

const EXEMPLO = `🇮🇹 *Itália*
1. Milan
2. Roma
3. Atalanta
4. Lazio
5. Como

🇪🇸 *Espanha*
6. Athletic Bilbao
7. Real Betis
8. Real Sociedad

🏴 *Inglaterra*
9. Newcastle
10. Brighton
11. Crystal Palace
12. Bournemouth

🇩🇪 *Alemanha*
13. Borussia Dortmund
14. Bayer Leverkusen
15. RB Leipzig`;

/** Mesmo formato da mensagem do grupo: linha de país e clubes numerados. */
function parse(text: string): Group[] {
  const out: Group[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\\/g, '').trim();
    if (!line) continue;
    const m = line.match(/^\d+\s*[.)\-–]\s*(.+)$/);
    if (m) {
      if (!out.length) out.push({ country: 'Clubes', clubs: [] });
      const name = m[1]!.replace(/\*/g, '').trim();
      if (name) out[out.length - 1]!.clubs.push(name);
      continue;
    }
    const country = line.replace(/\*/g, '').replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{E0020}-\u{E007F}\uFE0F\u200D]/gu, '').replace(/[:–-]+$/, '').trim();
    if (country) out.push({ country, clubs: [] });
  }
  return out.filter((g) => g.clubs.length);
}

/** Enquete dos clubes: os técnicos escolhem quais clubes entram na liga. Arte no tema + enquetes do WhatsApp. */
export function EnqueteClubes() {
  const { league } = useApp();
  const toast = useToast();
  const list = useAsync(() => api<{ items: Item[] }>(`/leagues/${league.id}/enquete-clubes`), [league.id]);
  const [title, setTitle] = useState('Escolha dos clubes');
  const [text, setText] = useState(EXEMPLO);
  const [pick, setPick] = useState(5);
  const [division, setDivision] = useState<'1' | '2'>('1');
  const [style, setStyle] = useState<'banner' | 'lista'>('banner');
  const [mentionAll, setMentionAll] = useState(true);
  const [intro, setIntro] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [body, setBody] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const groups = useMemo(() => parse(text), [text]);
  const total = groups.reduce((n, g) => n + g.clubs.length, 0);
  const polls = Math.ceil(total / 12) || 1;

  const gerar = async () => {
    setBusy(true);
    try {
      const r = await api<Res>(`/leagues/${league.id}/enquete-clubes`, { method: 'POST', body: { title: title.trim() || 'Escolha dos clubes', intro: intro.trim(), groups, pick, mentionAll, division, style } });
      setRes(r);
      setBody(r.body);
      list.reload();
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
      if (body.trim() !== res.body.trim()) await api(`/content/${res.id}`, { method: 'PATCH', body: { title: title.trim() || 'Escolha dos clubes', body: body.trim() } });
      await api(`/content/${res.id}/approve`, { method: 'POST' });
      setPublishing({ id: res.id, status: 'approved', title, body: body.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'enquete_clubes', name: 'Enquete dos clubes' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wrap stack eq">
      <section className="card">
        <h2 className="h2">Enquete dos clubes</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>Cole a lista no formato do grupo (país e clubes numerados). O app manda o banner da chamada e, logo depois, as enquetes nativas do WhatsApp com os clubes como opções. Cada técnico tem 1 voto e os mais votados entram. Cada enquete aceita até 12 opções, então a lista é dividida por país.</p>
        <label className="f">Título<input className="in" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></label>
        <label className="f">Clubes por país<textarea className="in" style={{ minHeight: 300, fontFamily: 'inherit' }} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <p className="sm faint" style={{ marginTop: -4 }}>
          {groups.length ? `${groups.length} países · ${total} clubes · ${polls} ${polls === 1 ? 'enquete' : 'enquetes'} no WhatsApp` : 'Nenhum clube reconhecido ainda.'}
        </p>
        <div className="row" style={{ gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
          <label className="f" style={{ margin: 0 }}>Quantos clubes entram
            <input className="in" type="number" min={1} max={Math.max(1, Math.min(12, total - 1))} value={pick} onChange={(e) => setPick(Math.max(1, Math.min(12, Number(e.target.value) || 1)))} style={{ width: 90 }} />
          </label>
          <div>
            <div className="eyebrow">Imagem</div>
            <div className="chips">
              <button className={style === 'banner' ? 'on' : ''} onClick={() => setStyle('banner')}>Banner da chamada</button>
              <button className={style === 'lista' ? 'on' : ''} onClick={() => setStyle('lista')}>Arte com a lista</button>
            </div>
          </div>
          <div>
            <div className="eyebrow">Tema da arte</div>
            <div className="chips">
              <button className={division === '1' ? 'on' : ''} onClick={() => setDivision('1')}>Champions League</button>
              <button className={division === '2' ? 'on' : ''} onClick={() => setDivision('2')}>Europa League</button>
            </div>
          </div>
        </div>
        <label className="f">Chamada (opcional)<input className="in" value={intro} maxLength={500} onChange={(e) => setIntro(e.target.value)} placeholder={`Treinadores, vocês decidem: quais ${pick} clubes entram na ${league.name}?`} /></label>
        <label className="check" style={{ marginTop: 4 }}><input type="checkbox" checked={mentionAll} onChange={(e) => setMentionAll(e.target.checked)} /> 📣 Marcar todos do grupo no envio</label>
        <div className="row" style={{ gap: 8, marginTop: 14 }}>
          <button className="btn pri" disabled={busy || total < 2 || pick >= total} onClick={gerar}>{busy && !res ? <><span className="spin" /> Gerando…</> : res ? '🎨 Gerar de novo' : 'Gerar arte e enquete'}</button>
        </div>
      </section>

      {res && (
        <section className="card">
          <h2 className="h2">Prévia</h2>
          {res.art ? <img src={res.art} alt="Arte da enquete dos clubes" style={{ width: '100%', maxWidth: style === 'banner' ? 640 : 480, borderRadius: 14, display: 'block' }} /> : <p className="sm faint">A arte não saiu; a mensagem e as enquetes vão sem imagem.</p>}
          <label className="f" style={{ marginTop: 12 }}>Mensagem (dá para editar)<textarea className="in" style={{ minHeight: 260 }} value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} /></label>
          {res.pollList?.map((p, i) => (
            <div key={i} className="cq-vote" style={{ marginTop: 10 }}>
              <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <b>📊 {p.question}</b>
                <span className="tag">1 voto</span>
              </div>
              <div className="stack" style={{ gap: 4, marginTop: 6 }}>
                {p.options.map((o) => <div key={o} className="row" style={{ gap: 8, alignItems: 'center' }}><span style={{ width: 16, height: 16, borderRadius: 4, border: '2px solid currentColor', opacity: 0.6, display: 'inline-block' }} />{o}</div>)}
              </div>
            </div>
          ))}
          <p className="sm faint" style={{ marginTop: 8 }}>
            Depois da arte vão {res.polls} {res.polls === 1 ? 'enquete nativa' : 'enquetes nativas'} do WhatsApp, com os clubes como opções. Cada técnico vota em 1 clube; se votar nas duas enquetes, vale o último voto. Os {pick} mais votados entram.{mentionAll ? ' Todos do grupo são marcados.' : ''}
          </p>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button className="btn pri" disabled={busy} onClick={enviar}>{busy ? <span className="spin" /> : 'Aprovar e enviar'}</button>
            <a className="btn" href="#fila">Deixar na Fila</a>
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="h2">Votação</h2>
        {list.data?.items.length ? (
          <div className="stack">
            {list.data.items.map((it) => {
              const max = Math.max(1, ...it.results.map((r) => r.votes));
              return (
                <div key={it.id} className="cq-vote">
                  <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <b>{it.title}</b>
                    <span className={`tag ${it.voters ? 'warn' : ''}`}>{it.sent ? `${it.voters} ${it.voters === 1 ? 'técnico votou' : 'técnicos votaram'}` : 'Na Fila'}</span>
                  </div>
                  {it.sent && (
                    <div className="cq-bars">
                      {it.results.map((o, i) => (
                        <div key={o.club} className="cq-bar" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) 32px' }}>
                          <span>{i < it.pick && o.votes > 0 ? '✅ ' : ''}{o.club}</span>
                          <i style={{ width: `${(o.votes / max) * 100}%` }} />
                          <b>{o.votes}</b>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="sm faint">Nenhuma enquete de clubes ainda.</p>
        )}
      </section>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar enquete dos clubes</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); list.reload(); toast('Enviada. Os votos aparecem aqui.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
