import { useEffect, useState } from 'react';
import type { CraqueCandidate } from '@sm/core';
import { api, useAsync } from '../lib';
import { Crest, Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Slot = { player: string; smClubId: string; club: string; reason: string; goals: number };
type Results = { voters: number; closed: boolean; options: Array<{ option: string; votes: number }> } | null;
type Data = {
  round: number;
  candidates: CraqueCandidate[];
  scorers: CraqueCandidate[];
  clubs: Array<{ smClubId: string; club: string; division: string }>;
  votes: Array<{ id: string; title: string; status: string; created_at: string; round: number | null; resultId: string | null; results: Results }>;
  ranking: Array<{ player: string; club: string; smClubId: string; wins: number; votes: number; rounds: number[] }>;
};
const toSlot = (c: CraqueCandidate): Slot => ({ player: c.player, smClubId: c.smClubId, club: c.club, reason: c.reasons.slice(0, 2).join(', '), goals: c.goals });
const EMPTY: Slot = { player: '', smClubId: '', club: '', reason: 'indicação do editor', goals: 0 };

/** Craque da Rodada: votação com enquete do WhatsApp, resultado lido pelo app e ranking da temporada. */
export function Craque() {
  const { league } = useApp();
  const toast = useToast();
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/craque`), [league.id]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [made, setMade] = useState<{ id: string; url: string | null; body: string; kind: 'voto' | 'resultado'; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  useEffect(() => {
    if (d.data && !slots.length) setSlots(d.data.candidates.map(toSlot));
  }, [d.data]);

  if (d.error) return <div className="wrap"><ErrorBox error={d.error} retry={d.reload} /></div>;
  if (!d.data) return <div className="wrap"><Loading lines={8} /></div>;
  const data = d.data;
  const set = (i: number, s: Slot) => setSlots((xs) => xs.map((x, j) => (j === i ? s : x)));

  const criar = async () => {
    const ok = slots.filter((s) => s.player.trim() && s.smClubId);
    if (ok.length < 2) return toast('Escolha pelo menos 2 candidatos.', true);
    setBusy('criar');
    try {
      const r = await api<{ id: string; url: string | null; body: string }>(`/leagues/${league.id}/craque`, { method: 'POST', body: { round: data.round, candidates: ok } });
      setMade({ ...r, kind: 'voto' });
      d.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const encerrar = async (cid: string, winner?: string) => {
    setBusy(cid);
    try {
      const r = await api<{ id: string; url: string | null; body: string; note: string | null }>(`/leagues/${league.id}/craque/${cid}/encerrar`, { method: 'POST', body: winner ? { winner } : {} });
      setMade({ ...r, kind: 'resultado' });
      if (r.note && !r.note.startsWith('Imagem do craque gerada')) toast(r.note, true);
      setTimeout(() => document.querySelector('.cq-made')?.scrollIntoView({ behavior: 'smooth' }), 80);
      d.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const outraImagem = async () => {
    if (!made) return;
    setBusy('img');
    try {
      const r = await api<{ signedUrl: string | null }>(`/content/${made.id}/art`, { method: 'POST', body: { ai: true } });
      setMade({ ...made, url: r.signedUrl });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const enviar = async () => {
    if (!made) return;
    try {
      await approveWithEdits(made.id, 'Craque da Rodada', made.body, !!made.edited);
      setPublishing({ id: made.id, status: 'approved', title: made.kind === 'voto' ? 'Craque da Rodada' : 'Craque da Rodada · resultado', body: made.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: made.kind === 'voto' ? 'craque_rodada' : 'craque_resultado', name: 'Craque da Rodada' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap stack cq">
      <section className="card">
        <h2 className="h2">Craque da Rodada · rodada {data.round}</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>
          O app sugere 4 jogadores pelos gols da rodada e explica cada escolha. Troque quem quiser ou use a última vaga para a sua indicação. Vai uma arte com os 4 e uma enquete do WhatsApp; o app lê os votos e você anuncia o vencedor.
        </p>
        {slots.length ? (
          <div className="cq-slots">
            {slots.map((s, i) => (
              <div key={i} className="cq-slot">
                <span className="cq-n">{i + 1}</span>
                <div className="stack" style={{ gap: 6, minWidth: 0 }}>
                  <select
                    className="in"
                    value={s.player ? `${s.smClubId}|${s.player}` : ''}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === '__editor') return set(i, { ...EMPTY });
                      const c = data.scorers.find((x) => `${x.smClubId}|${x.player}` === v);
                      if (c) set(i, toSlot(c));
                    }}
                  >
                    <option value="">Escolha…</option>
                    {data.scorers.map((c) => (
                      <option key={`${c.smClubId}|${c.player}|${c.matchId}`} value={`${c.smClubId}|${c.player}`}>
                        {c.player} · {c.club} · {c.goals} {c.goals === 1 ? 'gol' : 'gols'}
                      </option>
                    ))}
                    <option value="__editor">Indicação do editor (digitar)…</option>
                  </select>
                  {!data.scorers.some((c) => c.player === s.player && c.smClubId === s.smClubId) && (
                    <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                      <input className="in" style={{ flex: '1 1 160px' }} placeholder="Nome do jogador" value={s.player} maxLength={60} onChange={(e) => set(i, { ...s, player: e.target.value })} />
                      <select className="in" style={{ flex: '1 1 160px' }} value={s.smClubId} onChange={(e) => { const c = data.clubs.find((x) => x.smClubId === e.target.value); set(i, { ...s, smClubId: e.target.value, club: c?.club ?? '' }); }}>
                        <option value="">Clube…</option>
                        {data.clubs.map((c) => <option key={c.smClubId} value={c.smClubId}>{c.club}</option>)}
                      </select>
                    </div>
                  )}
                  <input className="in" value={s.reason} maxLength={80} onChange={(e) => set(i, { ...s, reason: e.target.value })} placeholder="Motivo (aparece na arte)" />
                </div>
              </div>
            ))}
            {slots.length < 4 && <button className="btn sm" onClick={() => setSlots((xs) => [...xs, { ...EMPTY }])}>+ Adicionar candidato</button>}
          </div>
        ) : (
          <Empty title="Sem goleadores na última rodada">Quando os resultados forem capturados, os candidatos aparecem aqui. Você também pode indicar manualmente.</Empty>
        )}
        <button className="btn pri big" style={{ width: '100%', marginTop: 12 }} disabled={busy === 'criar'} onClick={criar}>
          {busy === 'criar' ? <><span className="spin" /> Montando arte e enquete…</> : 'Criar votação'}
        </button>
      </section>

      {made && (
        <section className="card cq-made">
          <div>{made.url ? <img src={made.url} alt="Craque da Rodada" /> : <div className="meme-ph">Sem prévia</div>}</div>
          <div className="stack">
            <EditBody value={made.body} onChange={(v) => setMade({ ...made, body: v, edited: true })} />
            <button className="btn pri" onClick={enviar}>{made.kind === 'voto' ? 'Aprovar e enviar com a enquete' : 'Aprovar e anunciar no grupo'}</button>
            {made.kind === 'resultado' && (
              <button className="btn" disabled={busy === 'img'} onClick={outraImagem}>{busy === 'img' ? <><span className="spin" /> Gerando imagem… (uns 20 s)</> : 'Gerar outra imagem do craque'}</button>
            )}
            <p className="sm faint" style={{ margin: 0 }}>{made.kind === 'voto' ? 'A arte vai com o texto e, logo depois, a enquete do WhatsApp.' : 'O vencedor entrou no ranking da temporada.'}</p>
          </div>
        </section>
      )}

      <section className="card">
        <h2 className="h2">Votações</h2>
        {data.votes.length ? (
          <div className="stack">
            {data.votes.map((v) => (
              <div key={v.id} className="cq-vote">
                <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <b>{v.title}</b>
                  <span className={`tag ${v.resultId ? 'ok' : v.results ? 'warn' : ''}`}>{v.resultId ? 'Resultado criado' : v.results ? `${v.results.voters} ${v.results.voters === 1 ? 'voto' : 'votos'}` : v.status === 'published' ? 'Enviada' : 'Ainda não enviada'}</span>
                </div>
                {v.results && (
                  <div className="cq-bars">
                    {v.results.options.map((o) => (
                      <div key={o.option} className="cq-bar">
                        <span>{o.option}</span>
                        <i style={{ width: `${v.results!.voters ? (o.votes / v.results!.voters) * 100 : 0}%` }} />
                        <b>{o.votes}</b>
                        {!v.resultId && <button className="mini" disabled={busy === v.id} onClick={() => encerrar(v.id, o.option)} title="Usar este como vencedor">Vencedor</button>}
                      </div>
                    ))}
                  </div>
                )}
                {!v.resultId && v.results && (
                  <button className="btn sm" disabled={busy === v.id || !v.results.voters} onClick={() => encerrar(v.id)}>
                    {busy === v.id ? <span className="spin" /> : 'Encerrar e anunciar o mais votado'}
                  </button>
                )}
                {!v.results && v.status === 'published' && <p className="sm faint" style={{ margin: 0 }}>Os votos aparecem aqui quando a enquete é enviada pelo WhatsApp conectado (envio real).</p>}
              </div>
            ))}
          </div>
        ) : (
          <p className="sm faint">Nenhuma votação ainda.</p>
        )}
      </section>

      <section className="card">
        <h2 className="h2">Craques da temporada</h2>
        {data.ranking.length ? (
          <ol className="cq-rank">
            {data.ranking.map((r) => (
              <li key={`${r.smClubId}|${r.player}`}>
                <Crest name={r.club} size={26} />
                <b>{r.player}</b>
                <span className="sm muted">{r.club}</span>
                <span className="tag br">{r.wins}×</span>
                <span className="sm faint">rodada {r.rounds.sort((a, b) => a - b).join(', ')}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="sm faint">O ranking começa com o primeiro vencedor anunciado.</p>
        )}
      </section>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setMade(null); d.reload(); toast('Enviado. Acompanhe em Fila › Publicados.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
