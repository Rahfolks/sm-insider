import { useEffect, useMemo, useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Group = { country: string; clubs: string[] };
type Person = { jid: string; name: string | null; phone: string | null };
type Voter = Person & { club: string; clubs: string[]; at: string | null; both: boolean };
type Item = { id: string; title: string; status: string; created_at: string; pick: number; sent: boolean; voters: number; members: number | null; results: Array<{ club: string; votes: number; who: string[] }>; resultsOne?: Array<{ club: string; votes: number; who: string[] }>; votesTotal?: number; list: Voter[]; pending: Person[] };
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
  // resultado parcial ao vivo: recarrega a cada 30 s
  useEffect(() => {
    const t = setInterval(() => list.reload(), 30_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [league.id]);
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

  const anySent = !!list.data?.items.some((i) => i.sent);
  const votacao = (
      <section className="card">
        <div className="row" style={{ justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
          <h2 className="h2" style={{ margin: 0 }}>Votação</h2>
          <button className="btn sm" onClick={() => list.reload()} disabled={list.loading}>{list.loading ? <span className="spin" /> : '↻ Atualizar'}</button>
        </div>
        {list.data?.items.length ? (
          <div className="stack" style={{ marginTop: 10 }}>
            {list.data.items.filter((i) => i.sent || !anySent).map((it) => <Votacao key={it.id} it={it} onName={() => list.reload()} />)}
          </div>
        ) : (
          <p className="sm faint">Nenhuma enquete de clubes ainda.</p>
        )}
      </section>
  );

  return (
    <div className="wrap stack eq">
      {anySent && votacao}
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

      {!anySent && votacao}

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

const hora = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');

/** Nome editável de um número sem técnico ligado. */
function Nome({ p, onSaved }: { p: Person; onSaved: () => void }) {
  const { league } = useApp();
  const toast = useToast();
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState(p.name ?? '');
  const save = async () => {
    try {
      await api(`/leagues/${league.id}/contact-names`, { method: 'PUT', body: { jid: p.jid, name: v.trim() } });
      setEdit(false);
      onSaved();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  if (edit)
    return (
      <span className="row" style={{ gap: 6, flex: 1, minWidth: 0 }}>
        <input className="in" style={{ flex: 1, minWidth: 0, padding: '4px 8px' }} autoFocus value={v} maxLength={60} placeholder="Nome do técnico" onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        <button className="mini" onClick={save} aria-label="Salvar nome">✓</button>
      </span>
    );
  return (
    <span style={{ flex: 1, minWidth: 0 }}>
      <b>{p.name ?? p.phone ?? 'Sem nome'}</b>
      {p.name && p.phone && <span className="sm faint"> · {p.phone}</span>}
      <button className="mini" style={{ marginLeft: 6 }} onClick={() => setEdit(true)} aria-label="Dar nome">✎</button>
    </span>
  );
}

type Share = { id: string; body: string; art: string | null };

function Votacao({ it, onName }: { it: Item; onName: () => void }) {
  const { league } = useApp();
  const toast = useToast();
  const [open, setOpen] = useState(true);
  const [mode, setMode] = useState<'whatsapp' | 'um'>('whatsapp');
  const [sharing, setSharing] = useState(false);
  const [share, setShare] = useState<Share | null>(null);
  const [text, setText] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const results = mode === 'um' && it.resultsOne ? it.resultsOne : it.results;
  const max = Math.max(1, ...results.map((r) => r.votes));
  const cut = results[it.pick - 1]?.votes ?? 0;
  // empate na última vaga: mais clubes com a nota de corte do que vagas sobrando
  const above = results.filter((r) => r.votes > cut).length;
  const tie = cut > 0 && results.filter((r) => r.votes === cut).length > it.pick - above;
  const gerar = async (final: boolean) => {
    setSharing(true);
    try {
      const r = await api<Share>(`/leagues/${league.id}/enquete-clubes/${it.id}/parcial`, { method: 'POST', body: { mode, final } });
      setShare(r);
      setText(r.body);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSharing(false);
    }
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast('Texto copiado.');
    } catch {
      toast('Não consegui copiar; segure no texto para copiar.', true);
    }
  };
  // compartilhar pelo celular/computador (WhatsApp, Instagram...): imagem + texto
  const compartilhar = async () => {
    if (!share) return;
    try {
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      let files: File[] = [];
      if (share.art) {
        const blob = await (await fetch(share.art)).blob();
        files = [new File([blob], 'parcial-escolha-dos-clubes.png', { type: blob.type || 'image/png' })];
      }
      if (nav.share && files.length && nav.canShare?.({ files })) await nav.share({ files, text });
      else if (nav.share) await nav.share({ text, url: share.art ?? undefined });
      else {
        await navigator.clipboard.writeText(text);
        if (share.art) window.open(share.art, '_blank');
        toast('Texto copiado e imagem aberta: é só colar no grupo.');
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast('Não consegui abrir o compartilhamento; use Copiar texto e Abrir imagem.', true);
    }
  };
  const enviar = async () => {
    if (!share) return;
    try {
      if (text.trim() !== share.body.trim()) await api(`/content/${share.id}`, { method: 'PATCH', body: { title: `Parcial · ${it.title}`, body: text.trim() } });
      await api(`/content/${share.id}/approve`, { method: 'POST' });
      setPublishing({ id: share.id, status: 'approved', title: `Parcial · ${it.title}`, body: text.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'enquete_clubes_parcial', name: 'Parcial da enquete dos clubes' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <div className="cq-vote">
      <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <b>{it.title}</b>
        <span className={`tag ${it.voters ? 'warn' : ''}`}>
          {it.sent ? `${it.voters}${it.members ? ` de ${it.members}` : ''} ${it.voters === 1 ? 'votou' : 'votaram'}` : 'Na Fila (não enviada)'}
        </span>
      </div>
      {it.sent && (
        <>
          <div className="chips" style={{ marginTop: 10 }}>
            <button className={mode === 'whatsapp' ? 'on' : ''} onClick={() => setMode('whatsapp')}>Como no WhatsApp</button>
            <button className={mode === 'um' ? 'on' : ''} onClick={() => setMode('um')}>1 voto por técnico</button>
          </div>
          <p className="sm faint" style={{ margin: '6px 0 0' }}>{mode === 'whatsapp' ? `Soma das enquetes, igual ao que o grupo vê (${it.votesTotal ?? ''} votos de ${it.voters} técnicos).` : 'Cada técnico conta 1 vez: se votou nas duas enquetes, vale o último voto.'}</p>
          <div className="eyebrow" style={{ marginTop: 10 }}>Resultado parcial · os {it.pick} primeiros entram</div>
          <div className="cq-bars">
            {results.filter((o) => o.votes > 0).map((o, i) => (
              <div key={o.club}>
                <div className="cq-bar" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) 32px' }}>
                  <span>{i < it.pick && !(tie && o.votes === cut) ? '✅ ' : tie && o.votes === cut ? '⚖️ ' : ''}{o.club}{tie && o.votes === cut ? ' (empate na vaga)' : ''}</span>
                  <i style={{ width: `${(o.votes / max) * 100}%` }} />
                  <b>{o.votes}</b>
                </div>
                <div className="sm faint" style={{ margin: '-2px 0 6px' }}>{o.who.join(', ')}</div>
              </div>
            ))}
            {!it.voters && <p className="sm faint">Ainda sem votos.</p>}
          </div>
          {results.some((o) => o.votes === 0) && <p className="sm faint" style={{ marginTop: 4 }}>Sem voto: {results.filter((o) => o.votes === 0).map((o) => o.club).join(', ')}</p>}
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
            <button className="btn pri" disabled={sharing || !it.voters} onClick={() => gerar(false)}>{sharing ? <span className="spin" /> : '📤 Compartilhar parcial'}</button>
            <button className="btn" disabled={sharing || !it.voters} onClick={() => gerar(true)}>🏆 Resultado final</button>
          </div>
          {share && (
            <div className="stack" style={{ marginTop: 12 }}>
              {share.art ? <img src={share.art} alt="Arte da parcial" style={{ width: '100%', maxWidth: 420, borderRadius: 14 }} /> : <p className="sm faint">A arte não saiu; vai só o texto.</p>}
              <textarea className="in" style={{ minHeight: 220 }} value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} />
              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button className="btn pri" onClick={compartilhar}>📲 Compartilhar</button>
                <button className="btn" onClick={enviar}>Enviar pelo app ao grupo</button>
                <button className="btn" onClick={copiar}>Copiar texto</button>
                {share.art && <a className="btn" href={share.art} target="_blank" rel="noreferrer">Abrir imagem</a>}
              </div>
            </div>
          )}
          <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
            {publishing && (
              <>
                <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar parcial</h2>
                <PublishPanel item={publishing} onDone={() => { setPublishing(null); setShare(null); toast('Parcial enviada.'); }} />
              </>
            )}
          </Sheet>
          <button className="btn sm" style={{ marginTop: 8 }} onClick={() => setOpen(!open)}>{open ? 'Esconder quem votou' : 'Ver quem votou'}</button>
          {open && (
            <div className="stack" style={{ gap: 6, marginTop: 10 }}>
              <div className="eyebrow">Quem votou ({it.list.length})</div>
              {it.list.map((v) => (
                <div key={v.jid} className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Nome p={v} onSaved={onName} />
                  {(mode === 'whatsapp' ? v.clubs : [v.club]).map((c) => <span key={c} className="tag">{c}</span>)}
                  <span className="sm faint">{hora(v.at)}{v.both ? (mode === 'um' ? ' · votou nas 2, vale o último' : ' · votou nas 2') : ''}</span>
                </div>
              ))}
              {it.pending.length > 0 && (
                <>
                  <div className="eyebrow" style={{ marginTop: 8 }}>Ainda não votaram ({it.pending.length})</div>
                  {it.pending.map((p) => (
                    <div key={p.jid} className="row" style={{ gap: 8, alignItems: 'center' }}>
                      <Nome p={p} onSaved={onName} />
                    </div>
                  ))}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
