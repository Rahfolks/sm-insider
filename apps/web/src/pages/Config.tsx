import { useState } from 'react';
import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Loading, Notice, useApp, useToast } from '../ui';

type Run = { id: string; status: string; counts: Record<string, number>; error: string | null; started_at: string };

export function Config() {
  const { league, view, reloadView } = useApp();
  const toast = useToast();
  const runs = useAsync(() => api<{ runs: Run[] }>(`/leagues/${league.id}/sync`), [league.id]);
  const [busy, setBusy] = useState(false);
  const sync = async (force: boolean) => {
    setBusy(true);
    try {
      const r = await api<{ runs: Run[]; message?: string }>(`/leagues/${league.id}/sync${force ? '?force=true' : ''}`, { method: 'POST' });
      toast(r.message ?? `Sincronização: ${r.runs.map((x) => x.status).join(', ')}.`, r.runs.some((x) => x.status === 'error'));
      runs.reload();
      reloadView();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="wrap grid">
      <section className="card c5">
        <h2 className="h2">Liga</h2>
        <div className="stack sm">
          <div className="item"><div className="muted">Nome</div><b>{league.name}</b></div>
          <div className="item"><div className="muted">Game World ID</div><b className="num">{league.game_world_id}</b></div>
          <div className="item"><div className="muted">Temporada</div><b className="num">{league.season}</b></div>
          <div className="item"><div className="muted">Divisões</div><b>{view?.divisions.map((d) => d.name).join(', ') || '—'}</b></div>
          <div className="item"><div className="muted">Clubes sincronizados</div><b className="num">{view?.divisions.reduce((s, d) => s + d.standings.length, 0) ?? 0}</b></div>
          <div className="item"><div className="muted">Treinadores vinculados</div><b className="num">{view?.coaches.length ?? 0}</b></div>
        </div>
      </section>
      <section className="card c7">
        <h2 className="h2">Sincronização com o Soccer Manager</h2>
        <Notice kind="ok" title="Como os dados chegam">
          A extensão Football Intelligence grava o que você abre no jogo. A API lê essas capturas a cada 2 minutos e organiza tabela, jogos, gols e jogadores. Nada é inventado: o que não foi capturado aparece como indisponível.
        </Notice>
        <div className="row" style={{ margin: '12px 0' }}>
          <button className="btn pri auto" disabled={busy} onClick={() => sync(false)}>{busy ? <span className="spin" /> : 'Sincronizar agora'}</button>
          <button className="btn auto" disabled={busy} onClick={() => sync(true)}>Reprocessar última captura</button>
        </div>
        {runs.error && <ErrorBox error={runs.error} retry={runs.reload} />}
        {runs.loading && !runs.data ? <Loading /> : runs.data?.runs.length ? runs.data.runs.slice(0, 8).map((r) => (
          <div key={r.id} className="item">
            <span className={`tag ${r.status === 'success' ? 'ok' : r.status === 'error' ? 'err' : 'warn'}`}>{r.status}</span>
            <div><b className="sm">{fmtDate(r.started_at, true)}</b><div className="sm muted">{r.error ?? Object.entries(r.counts ?? {}).map(([k, v]) => `${k}: ${v}`).join(' · ')}</div></div>
          </div>
        )) : <Empty title="Nenhuma sincronização ainda" />}
      </section>
    </div>
  );
}
