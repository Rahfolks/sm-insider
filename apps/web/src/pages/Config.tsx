import { useState } from 'react';
import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Loading, Notice, useApp, useToast } from '../ui';

type Run = { id: string; status: string; counts: Record<string, number>; error: string | null; started_at: string };

export function Config() {
  const { league, view, reloadView } = useApp();
  const toast = useToast();
  const runs = useAsync(() => api<{ runs: Run[] }>(`/leagues/${league.id}/sync`), [league.id]);
  const [busy, setBusy] = useState(false);
  const [mark, setMark] = useState<string | null>(null);
  const settings = useAsync(() => api<{ auto_pos_jogo: boolean }>(`/leagues/${league.id}/settings`), [league.id]);
  const togglePos = async (v: boolean) => {
    try {
      await api(`/leagues/${league.id}/settings`, { method: 'PATCH', body: { auto_pos_jogo: v } });
      settings.reload();
      toast(v ? 'Pós-jogo automático ligado.' : 'Pós-jogo automático desligado.');
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const genMark = async () => {
    try {
      const r = await api<{ bookmarklet: string }>(`/leagues/${league.id}/capture-token`, { method: 'POST' });
      setMark(r.bookmarklet);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const copyMark = async () => {
    if (!mark) return;
    try {
      await navigator.clipboard.writeText(mark);
      toast('Atalho copiado. Agora cole no endereço do favorito.');
    } catch {
      toast('Não consegui copiar. Segure no texto, selecione tudo e copie.', true);
    }
  };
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
      <section className="card c12">
        <h2 className="h2">Pós-jogo automático</h2>
        <label className="check">
          <input type="checkbox" checked={!!settings.data?.auto_pos_jogo} disabled={!settings.data} onChange={(e) => togglePos(e.target.checked)} />
          Quando a rodada terminar, preparar um pós-jogo por confronto, com arte e uma pergunta para cada técnico
        </label>
        <p className="sm faint">Os rascunhos aparecem na Fila da Central Editorial. Nada é enviado sem a sua aprovação: lá você envia todos de uma vez, um a cada 3 minutos.</p>
      </section>
      <section className="card c12">
        <h2 className="h2">Atualizar a tabela pelo celular</h2>
        <ol className="stack sm" style={{ paddingLeft: 20, margin: '0 0 12px' }}>
          <li>Toque em <b>Gerar atalho</b> e depois em <b>Copiar</b>.</li>
          <li>No Chrome ou Brave do celular, salve qualquer página nos favoritos. Edite esse favorito: nome <b>SM Insider</b> e, no endereço, apague tudo e cole o que você copiou.</li>
          <li>Abra o Soccer Manager logado e vá até a <b>tabela da Liga</b>.</li>
          <li>Na barra de endereço, digite <b>SM Insider</b> e toque no favorito que aparece. Em alguns segundos surge “Tabela atualizada”.</li>
        </ol>
        <p className="sm faint">O atalho só lê a tabela, os resultados e os jogadores que a página da liga já carregou. Não faz nenhuma ação no jogo. Gerar um atalho novo invalida o anterior.</p>
        <div className="row" style={{ margin: '12px 0' }}>
          <button className="btn pri auto" onClick={genMark}>{mark ? 'Gerar outro atalho' : 'Gerar atalho'}</button>
          {mark && <button className="btn auto" onClick={copyMark}>Copiar</button>}
        </div>
        {mark && <textarea readOnly value={mark} rows={3} style={{ width: '100%', fontSize: 12 }} onFocus={(e) => e.currentTarget.select()} />}
      </section>
    </div>
  );
}
