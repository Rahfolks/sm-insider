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
  const [auto, setAuto] = useState<string | null>(null);
  const [every, setEvery] = useState(30);
  type Inbox = { id: string; status: string; created_at: string; applied_at: string | null; summary: { divisions?: Array<{ name: string; rows: number; played: number }>; raw?: number; squads?: number } };
  const inbox = useAsync(() => api<{ items: Inbox[] }>(`/leagues/${league.id}/capture/inbox`), [league.id]);
  const aplicar = async (iid: string) => {
    setBusy(true);
    try {
      const r = await api<{ message?: string }>(`/leagues/${league.id}/capture/inbox/${iid}/apply`, { method: 'POST' });
      toast(r.message ?? 'Captura aplicada.');
      inbox.reload();
      runs.reload();
      reloadView();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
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
  const genAuto = async () => {
    try {
      const r = await api<{ bookmarklet: string; autoSync: string }>(`/leagues/${league.id}/capture-token?every=${every}`, { method: 'POST' });
      setAuto(r.autoSync);
      setMark(r.bookmarklet);
      toast('Link automático gerado. O atalho antigo parou de funcionar.');
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const copyAuto = async () => {
    if (!auto) return;
    try {
      await navigator.clipboard.writeText(auto);
      toast('Copiado. Cole no endereço de um favorito chamado "Donos Auto".');
    } catch {
      toast('Não consegui copiar. Segure no texto, selecione tudo e copie.', true);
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
      {(inbox.data?.items ?? []).some((i) => i.status === 'pending') && (
        <section className="card c12 stack">
          <h2 className="h2">Dados recebidos do Soccer Manager</h2>
          <p className="sm muted" style={{ margin: 0 }}>Chegaram pelo navegador logado no SM. Confira e aplique para atualizar tabela, resultados e elencos.</p>
          {(inbox.data?.items ?? []).filter((i) => i.status === 'pending').map((i) => (
            <div key={i.id} className="item">
              <div style={{ minWidth: 0 }}>
                <b>{fmtDate(i.created_at)}</b>
                <div className="sm muted">
                  {(i.summary.divisions ?? []).map((d) => `${d.name}: ${d.rows} clubes, ${d.played} jogos`).join(' · ') || 'Sem tabela'}
                  {i.summary.squads ? ` · elencos de ${i.summary.squads} clubes` : ''}
                  {i.summary.raw ? ` · ${i.summary.raw} outras páginas` : ''}
                </div>
              </div>
              <button className="btn pri sm" disabled={busy} onClick={() => aplicar(i.id)}>Aplicar</button>
            </div>
          ))}
        </section>
      )}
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
      <section className="card c12 stack">
        <h2 className="h2">🔄 Sincronização automática</h2>
        <p className="sm" style={{ margin: 0 }}>Funciona sem você me pedir: um favorito que, tocado <b>uma vez</b> na aba do Soccer Manager já logada, puxa tabela, resultados, copas, notas e números das partidas e os elencos dos 20 clubes, <b>aplica direto no app</b> (sem tocar em Aplicar) e repete sozinho enquanto a aba ficar aberta. As atualizações dos jogadores disparam o aviso no celular.</p>
        {runs.data?.runs?.[0] && <div className="sm faint">Última sincronização: {fmtDate(runs.data.runs[0].started_at, true)} ({runs.data.runs[0].status})</div>}
        <div className="chips">
          {[15, 30, 60].map((n) => <button key={n} className={every === n ? 'on' : ''} onClick={() => setEvery(n)}>A cada {n} min</button>)}
        </div>
        <ol className="stack sm" style={{ paddingLeft: 20, margin: 0 }}>
          <li>Toque em <b>Gerar link automático</b> e depois em <b>Copiar</b>.</li>
          <li>No navegador do computador (ou Chrome do celular), crie um favorito chamado <b>Donos Auto</b> e cole o link no endereço.</li>
          <li>Abra o Soccer Manager logado, dentro da liga Os Donos da Bola, e toque no favorito <b>Donos Auto</b>.</li>
          <li>Aparece uma caixinha roxa no canto: “sincronizado às… próxima às…”. <b>Deixe essa aba aberta</b> (no computador ela pode ficar em segundo plano). Para desligar, toque em <b>Parar</b> ou feche a aba.</li>
        </ol>
        <p className="sm faint" style={{ margin: 0 }}>Usa a sessão que já está aberta no navegador: nenhuma senha é guardada. Gerar um link novo invalida o anterior (e o atalho antigo do celular).</p>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn pri auto" onClick={genAuto}>{auto ? 'Gerar outro link' : 'Gerar link automático'}</button>
          {auto && <button className="btn auto" onClick={copyAuto}>Copiar</button>}
        </div>
        {auto && <textarea readOnly value={auto} rows={3} style={{ width: '100%', fontSize: 12 }} onFocus={(e) => e.currentTarget.select()} />}
      </section>
      <section className="card c12">
        <h2 className="h2">Atualizar a tabela pelo celular (uma vez)</h2>
        <ol className="stack sm" style={{ paddingLeft: 20, margin: '0 0 12px' }}>
          <li>Toque em <b>Gerar atalho</b> e depois em <b>Copiar</b>. Se você já tinha o favorito, troque o endereço dele pelo novo: o antigo para de funcionar.</li>
          <li>No Chrome ou Brave do celular, salve qualquer página nos favoritos. Edite esse favorito: nome <b>Donos da Bola</b> e, no endereço, apague tudo e cole o que você copiou.</li>
          <li>Abra o Soccer Manager logado e vá até a <b>tabela da Liga</b>.</li>
          <li>Na barra de endereço, digite <b>Donos da Bola</b> e toque no favorito que aparece. O atalho lê a tabela e também os <b>elencos dos 20 clubes</b> (leva uns 30 segundos) e mostra “Tabela atualizada… Elencos: 20 clubes”.</li>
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
