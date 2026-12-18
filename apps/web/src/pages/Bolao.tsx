import { useEffect, useState } from 'react';
import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type G = { matchId: string; home: string; away: string; homeId: string; awayId: string; date: string | null; homePos: number | null; awayPos: number | null; homeCoach: string | null; awayCoach: string | null };
type Div = { division: string; round: number; games: G[]; bolao: { id: string; title: string; link: string; matchIds: string[]; picked: string[]; missing: string[] } | null };
type Rank = { name: string; points: number; played: number; exact?: number };
type Game = { pollId: string; question: string; round: number; division: string; result: string | null; votes: number; right: string | null };
type Data = { divisions: Div[]; coaches: Array<{ id: string; name: string; claimed: boolean }>; ranking: Rank[]; games: Game[]; unknownVoters: number };
type Aud = 'tecnicos' | 'todos' | 'nenhum';

function DivCard({ dv, onSent }: { dv: Div; onSent: () => void }) {
  const { league } = useApp();
  const toast = useToast();
  const [sel, setSel] = useState<string[]>(dv.bolao?.matchIds ?? dv.games.slice(0, 6).map((g) => g.matchId));
  const [title, setTitle] = useState(dv.bolao?.title ?? '');
  const [used, setUsed] = useState<string[]>([]);
  const [aud, setAud] = useState<Aud>('tecnicos');
  const [art, setArt] = useState(true);
  const [busy, setBusy] = useState('');
  const [out, setOut] = useState<{ id: string; link: string; art: string | null; body: string; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const novoTitulo = async () => {
    setBusy('title');
    try {
      const r = await api<{ title: string }>(`/leagues/${league.id}/bolao/title`, { method: 'POST', body: { division: dv.division, avoid: [...used, title].filter(Boolean).slice(-8) } });
      setUsed((u) => [...u, r.title]);
      setTitle(r.title);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  useEffect(() => {
    if (!title) void novoTitulo();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const montar = async () => {
    setBusy('make');
    try {
      const r = await api<{ id: string; link: string; art: string | null; body: string }>(`/leagues/${league.id}/bolao`, { method: 'POST', body: { division: dv.division, title: title.trim(), matchIds: sel, audience: aud, art } });
      setOut(r);
      toast('Bolão montado. Revise e envie.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, `Bolão · ${dv.division}`, out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: `Bolão · ${dv.division}`, body: '', tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'bolao_rodada', name: 'Bolão da Rodada' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const copiar = async (t: string) => {
    try {
      await navigator.clipboard.writeText(t);
      toast('Link copiado.');
    } catch {
      toast('Não consegui copiar; segure no link para copiar.', true);
    }
  };
  const link = out?.link ?? dv.bolao?.link ?? null;

  return (
    <section className="card stack bl-div">
      <div className="bl-head">
        <span className="bl-kick">Rodada {dv.round}</span>
        <h2 className="h2" style={{ margin: 0 }}>{dv.division}</h2>
      </div>

      <label className="f">Título provocativo
        <div className="row" style={{ gap: 8 }}>
          <input className="in" value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)} placeholder="ex.: Quem errar vira figurinha de zoeira" style={{ flex: 1 }} />
          <button className="btn" disabled={!!busy} onClick={novoTitulo} title="Gerar outro título">{busy === 'title' ? <span className="spin" /> : '🎲 Outro'}</button>
        </div>
      </label>

      <div className="stack" style={{ gap: 6 }}>
        {dv.games.map((g) => (
          <label key={g.matchId} className={`bl-pick ${sel.includes(g.matchId) ? 'on' : ''}`}>
            <input type="checkbox" checked={sel.includes(g.matchId)} onChange={() => setSel(sel.includes(g.matchId) ? sel.filter((x) => x !== g.matchId) : sel.length < 6 ? [...sel, g.matchId] : sel)} />
            <span className="bl-teams">
              <span className="bl-side"><img src={`/crests/${g.homeId}.png`} alt="" /><b>{g.home}</b><small>{g.homePos}º{g.homeCoach ? ` · @${g.homeCoach}` : ''}</small></span>
              <i>×</i>
              <span className="bl-side r"><img src={`/crests/${g.awayId}.png`} alt="" /><b>{g.away}</b><small>{g.awayPos}º{g.awayCoach ? ` · @${g.awayCoach}` : ''}</small></span>
            </span>
            <span className="faint sm">{g.date ? fmtDate(g.date) : ''}</span>
          </label>
        ))}
      </div>

      <div className="chips">
        {([['tecnicos', '🎯 Marcar os técnicos'], ['todos', '📣 Marcar o grupo todo'], ['nenhum', '👥 Sem marcar']] as const).map(([k, l]) => (
          <button key={k} className={aud === k ? 'on' : ''} onClick={() => setAud(k)}>{l}</button>
        ))}
      </div>
      <label className="check"><input type="checkbox" checked={art} onChange={(e) => setArt(e.target.checked)} /> 🎨 Gerar arte da divisão</label>
      <button className="btn pri" disabled={!sel.length || title.trim().length < 3 || !!busy} onClick={montar}>{busy === 'make' ? <span className="spin" /> : `Montar Bolão da ${dv.division}`}</button>

      {out && (
        <div className="bl-out stack">
          {out.art && <img className="bl-art" src={out.art} alt={`Arte do Bolão da ${dv.division}`} />}
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}

      {link && (
        <div className="bl-link">
          <div className="sm"><b>Link de palpite dos técnicos</b> (placar exato 3 pts, resultado 1)</div>
          <div className="row" style={{ gap: 8 }}>
            <code className="bl-url">{link}</code>
            <button className="btn sm" onClick={() => copiar(link)}>Copiar</button>
            <a className="btn sm" href={link} target="_blank" rel="noreferrer">Abrir ↗</a>
          </div>
          {dv.bolao && (
            <div className="sm muted">
              {dv.bolao.picked.length ? <>✅ {dv.bolao.picked.join(', ')}</> : 'Ninguém palpitou no link ainda.'}
              {dv.bolao.missing.length > 0 && <> · ⏳ faltam {dv.bolao.missing.length}: {dv.bolao.missing.join(', ')}</>}
            </div>
          )}
        </div>
      )}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar Bolão · {dv.division}</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setOut(null); toast('Bolão enviado. Os palpites são contados sozinhos.'); onSent(); }} />
          </>
        )}
      </Sheet>
    </section>
  );
}

/** Cobrança do Bolão: depois do jogo, provoca quem errou, quem votou contra o próprio time e quem não palpitou. */
function Cobranca() {
  const { league } = useApp();
  const toast = useToast();
  const r = useAsync(() => api<{ rounds: Array<{ division: string; round: number }> }>(`/leagues/${league.id}/bolao/cobranca`), [league.id]);
  const [busy, setBusy] = useState('');
  const [out, setOut] = useState<{ id: string; body: string; edited?: boolean; label: string } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const gerar = async (division: string, round: number) => {
    setBusy(`${division}|${round}`);
    try {
      const x = await api<{ id: string; body: string; pending: number }>(`/leagues/${league.id}/bolao/cobranca`, { method: 'POST', body: { division, round } });
      setOut({ id: x.id, body: x.body, label: `Cobrança do Bolão R${round} · ${division}` });
      if (x.pending) toast(`${x.pending} jogo(s) desse bolão ainda sem resultado ficaram de fora.`);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, out.label, out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: out.label, body: out.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'bolao_cobranca', name: 'Cobrança do Bolão' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <section className="card c12 stack">
      <h2 className="h2">📣 Cobrança do Bolão</h2>
      <p className="sm muted" style={{ margin: 0 }}>Depois do jogo: marca quem votou contra o próprio time, quem confiou e perdeu, quem cravou o placar, o vidente e o pé-frio da rodada, e quem não palpitou. Só usa votos e palpites reais.</p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {(r.data?.rounds ?? []).map((x) => (
          <button key={`${x.division}|${x.round}`} className="btn" disabled={!!busy} onClick={() => gerar(x.division, x.round)}>{busy === `${x.division}|${x.round}` ? <span className="spin" /> : `Rodada ${x.round} · ${x.division}`}</button>
        ))}
        {r.data && !r.data.rounds.length && <span className="sm faint">Nenhum bolão enviado ainda.</span>}
      </div>
      {out && !publishing && (
        <div className="bl-out stack">
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
      {publishing && <PublishPanel item={publishing} onDone={() => { toast('Enviado.'); setPublishing(null); setOut(null); }} />}
    </section>
  );
}

/** Bolão da Rodada por divisão: título provocativo, arte, enquetes e link para os técnicos cravarem o placar. */
export function Bolao() {
  const { league } = useApp();
  const toast = useToast();
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/bolao`), [league.id]);
  const [busy, setBusy] = useState('');

  const postRanking = async () => {
    setBusy('rank');
    try {
      await api(`/leagues/${league.id}/bolao/ranking`, { method: 'POST' });
      toast('Ranking salvo na Fila para revisar e enviar.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const liberar = async (id: string, name: string) => {
    try {
      await api(`/leagues/${league.id}/bolao/claims/${id}/reset`, { method: 'POST' });
      toast(`${name} liberado para entrar por outro aparelho.`);
      d.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap stack">
      <header className="sec-head">
        <div>
          <p className="kicker">Bolão da Rodada</p>
          <h1 className="sec-title">Palpite vale ponto</h1>
          <p className="sm muted" style={{ margin: 0 }}>Um Bolão por divisão. Os técnicos cravam o placar pelo link (exato vale 3, resultado vale 1) ou votam nas enquetes do grupo (resultado vale 1). Sem dinheiro, só resenha.</p>
        </div>
      </header>
      {d.error && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data ? <Loading lines={4} /> : (
        <>
          {d.data?.divisions.length ? (
            <div className="bl-divs">{d.data.divisions.map((dv) => <DivCard key={`${dv.division}-${dv.round}`} dv={dv} onSent={d.reload} />)}</div>
          ) : <Empty title="Sem jogos em aberto">Quando a próxima rodada estiver na tabela capturada, os jogos das duas divisões aparecem aqui.</Empty>}

          <div className="grid">
            <Cobranca />
            <section className="card c7 stack">
              <h2 className="h2">Ranking da temporada</h2>
              {d.data?.ranking.length ? (
                <>
                  <ol className="bl-rank">
                    {d.data.ranking.map((r, i) => (
                      <li key={r.name}><span className="bl-pos">{i + 1}</span><b>{r.name}</b><span className="num">{r.points} pt{r.points === 1 ? '' : 's'}</span><span className="faint sm num">{r.played} palpite{r.played === 1 ? '' : 's'}{r.exact ? ` · ${r.exact} na mosca` : ''}</span></li>
                    ))}
                  </ol>
                  {d.data.unknownVoters > 0 && <p className="sm faint" style={{ margin: 0 }}>{d.data.unknownVoters} voto(s) em enquete de número sem técnico vinculado ficaram fora. Vincule em Liga › Treinadores.</p>}
                  <button className="btn" disabled={!!busy} onClick={postRanking}>{busy === 'rank' ? <span className="spin" /> : 'Gerar post do ranking'}</button>
                </>
              ) : <Empty title="Ranking começa na primeira rodada">Depois que um Bolão for enviado e o resultado capturado, os pontos aparecem aqui.</Empty>}
            </section>
            <section className="card c5 stack">
              <h2 className="h2">Técnicos no link</h2>
              <p className="sm muted" style={{ margin: 0 }}>Cada técnico escolhe o nome uma vez e fica preso ao aparelho. Se trocar de celular, libere aqui.</p>
              {(d.data?.coaches ?? []).map((c) => (
                <div key={c.id} className="item"><div style={{ minWidth: 0 }}><b>{c.name}</b><div className="sm muted">{c.claimed ? 'Já entrou no link' : 'Ainda não entrou'}</div></div>{c.claimed && <button className="btn sm" onClick={() => liberar(c.id, c.name)}>Liberar</button>}</div>
              ))}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
