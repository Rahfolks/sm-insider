import { useEffect, useState } from 'react';
import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Pick = { division: string; round: number; matchId: string; home: string; away: string; date: string | null };
type Rank = { name: string; points: number; played: number };
type Game = { pollId: string; question: string; round: number; division: string; result: string | null; votes: number; right: string | null };
type Data = { picks: Pick[]; ranking: Rank[]; games: Game[]; unknownVoters: number };

/** Bolão da Rodada: uma enquete por jogo, 1 ponto por acerto, ranking da temporada. */
export function Bolao() {
  const { league } = useApp();
  const toast = useToast();
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/bolao`), [league.id]);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [all, setAll] = useState(true);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  useEffect(() => {
    if (d.data) setSel(d.data.picks.slice(0, 6).map((p) => p.matchId));
  }, [d.data]);

  const montar = async () => {
    setBusy('make');
    try {
      const r = await api<{ id: string; created: boolean }>(`/leagues/${league.id}/bolao`, { method: 'POST', body: { matchIds: sel, mentionAll: all } });
      if (!r.created) toast('Esse Bolão já estava na Fila; abrindo o envio.');
      await api(`/content/${r.id}/approve`, { method: 'POST' });
      setPublishing({ id: r.id, status: 'approved', title: 'Bolão da Rodada', body: '', tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'bolao_rodada', name: 'Bolão da Rodada' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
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

  const groups = [...new Set((d.data?.picks ?? []).map((p) => p.division))];
  return (
    <div className="wrap stack">
      <header className="sec-head">
        <div>
          <p className="kicker">Bolão da Rodada</p>
          <h1 className="sec-title">Palpite vale ponto</h1>
          <p className="sm muted" style={{ margin: 0 }}>Uma enquete por jogo (vitória, empate, vitória). Quando o resultado é capturado, cada acerto vale 1 ponto. Sem dinheiro, só resenha.</p>
        </div>
      </header>
      {d.error && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data ? <Loading lines={4} /> : (
        <div className="grid">
          <section className="card c7 stack">
            <h2 className="h2">Jogos da próxima rodada</h2>
            {d.data?.picks.length ? (
              <>
                <p className="sm muted" style={{ margin: 0 }}>Escolha até 6 jogos. Já vêm marcados os confrontos diretos e os jogos do topo.</p>
                {groups.map((g) => (
                  <div key={g} className="stack" style={{ gap: 6 }}>
                    <div className="eyebrow" style={{ margin: '6px 0 0' }}>{g}</div>
                    {d.data!.picks.filter((p) => p.division === g).map((p) => (
                      <label key={p.matchId} className={`bl-pick ${sel.includes(p.matchId) ? 'on' : ''}`}>
                        <input type="checkbox" checked={sel.includes(p.matchId)} onChange={() => setSel(sel.includes(p.matchId) ? sel.filter((x) => x !== p.matchId) : sel.length < 6 ? [...sel, p.matchId] : sel)} />
                        <span className="bl-teams"><b>{p.home}</b><i>×</i><b>{p.away}</b></span>
                        <span className="faint sm">R{p.round}{p.date ? ` · ${fmtDate(p.date)}` : ''}</span>
                      </label>
                    ))}
                  </div>
                ))}
                <label className="check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> 📣 Marcar o grupo todo (@todos)</label>
                <button className="btn pri" disabled={!sel.length || !!busy} onClick={montar}>{busy === 'make' ? <span className="spin" /> : `Montar Bolão com ${sel.length} jogo${sel.length === 1 ? '' : 's'}`}</button>
              </>
            ) : <Empty title="Sem jogos em aberto">Quando a próxima rodada estiver na tabela capturada, os jogos aparecem aqui.</Empty>}
          </section>
          <section className="card c5 stack">
            <h2 className="h2">Ranking da temporada</h2>
            {d.data?.ranking.length ? (
              <>
                <ol className="bl-rank">
                  {d.data.ranking.map((r, i) => (
                    <li key={r.name}><span className="bl-pos">{i + 1}</span><b>{r.name}</b><span className="num">{r.points} pt{r.points === 1 ? '' : 's'}</span><span className="faint sm num">{r.played} palpite{r.played === 1 ? '' : 's'}</span></li>
                  ))}
                </ol>
                {d.data.unknownVoters > 0 && <p className="sm faint" style={{ margin: 0 }}>{d.data.unknownVoters} palpite(s) de número sem técnico vinculado ficaram fora. Vincule em Liga › Treinadores.</p>}
                <button className="btn" disabled={!!busy} onClick={postRanking}>{busy === 'rank' ? <span className="spin" /> : 'Gerar post do ranking'}</button>
              </>
            ) : <Empty title="Ranking começa na primeira rodada">Depois que um Bolão for enviado e o resultado capturado, os pontos aparecem aqui.</Empty>}
            {d.data?.games.length ? (
              <>
                <div className="eyebrow">Jogos com palpite</div>
                {d.data.games.slice(0, 12).map((g) => (
                  <div key={g.pollId} className="item"><div style={{ minWidth: 0 }}><b>{g.question}</b><div className="sm muted">R{g.round} · {g.votes} palpite{g.votes === 1 ? '' : 's'}{g.result ? ` · ${g.result} (${g.right})` : ' · aguardando resultado'}</div></div></div>
                ))}
              </>
            ) : null}
          </section>
        </div>
      )}
      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar Bolão</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); toast('Bolão enviado. Os palpites são contados sozinhos.'); d.reload(); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
