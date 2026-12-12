import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Loading, useApp, useToast } from '../ui';

type Pub = { id: string; status: string; mode: string; scheduled_at: string | null; sent_at: string | null; error: string | null; created_at: string; wa_groups: { name: string; kind: string } | null; content_items: { title: string; programs: { name: string } } | null };
const PUB: Record<string, string> = { pending: 'Na fila', scheduled: 'Agendado', sending: 'Enviando', sent: 'Enviado', failed: 'Falhou', blocked: 'Bloqueado', cancelled: 'Cancelado' };

export function Publicacoes() {
  const { league } = useApp();
  const toast = useToast();
  const list = useAsync(() => api<{ items: Pub[] }>(`/leagues/${league.id}/publications`), [league.id]);
  const cancel = async (p: Pub) => {
    try {
      await api(`/publications/${p.id}/cancel`, { method: 'POST' });
      toast('Envio cancelado.');
      list.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const retry = async (p: Pub) => {
    try {
      await api(`/publications/${p.id}/retry`, { method: 'POST' });
      toast('Voltou para a fila. Sai em instantes.');
      list.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <div className="wrap">
      <section className="card">
        <h2 className="h2">Histórico de publicações</h2>
        {list.error && <ErrorBox error={list.error} retry={list.reload} />}
        {list.loading && !list.data ? <Loading /> : list.data?.items.length ? (
          <div className="scroll">
            <table>
              <thead><tr><th>Conteúdo</th><th className="l">Grupo</th><th className="l">Modo</th><th className="l">Status</th><th>Quando</th><th /></tr></thead>
              <tbody>
                {list.data.items.map((p) => (
                  <tr key={p.id}>
                    <td style={{ whiteSpace: 'normal' }}><b>{p.content_items?.title}</b><div className="sm faint">{p.content_items?.programs.name}</div></td>
                    <td className="l">{p.wa_groups?.name}</td>
                    <td className="l">{p.mode === 'simulation' ? 'Simulação' : 'Real'}</td>
                    <td className="l" style={{ whiteSpace: 'normal' }}><span className={`tag ${p.status === 'sent' ? 'ok' : ['failed', 'blocked'].includes(p.status) ? 'err' : 'warn'}`}>{PUB[p.status] ?? p.status}</span>{p.error && <div className="sm faint">{p.error}</div>}</td>
                    <td>{fmtDate(p.sent_at ?? p.scheduled_at ?? p.created_at, true)}</td>
                    <td>{['pending', 'scheduled'].includes(p.status) && <button className="mini" onClick={() => cancel(p)}>Cancelar</button>}{['blocked', 'failed'].includes(p.status) && <button className="mini" onClick={() => { if (window.confirm(`Reenviar para ${p.wa_groups?.name ?? 'o grupo'}?`)) retry(p); }}>Reenviar</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty title="Nenhuma publicação ainda">Envios e simulações feitos na Central Editorial ficam registrados aqui.</Empty>}
      </section>
    </div>
  );
}

type Act = { id: number; action: string; entity: string | null; metadata: Record<string, unknown>; created_at: string; profiles: { display_name: string } | null };
const ACTION: Record<string, string> = {
  'sync.success': 'Sincronização concluída', 'sync.error': 'Sincronização falhou', 'content.created': 'Conteúdo criado', 'content.edited': 'Conteúdo editado', 'content.approved': 'Conteúdo aprovado', 'content.rejected': 'Conteúdo rejeitado',
  'publication.sent': 'Mensagem enviada', 'publication.simulated': 'Envio simulado', 'publication.scheduled': 'Envio agendado', 'publication.blocked': 'Envio bloqueado', 'publication.failed': 'Envio falhou', 'publication.cancelled': 'Envio cancelado',
  'autopilot.mode': 'Autopilot alterado', 'autopilot.rules': 'Programação alterada', 'autopilot.kill_switch': 'Interrupção emergencial', 'autopilot.skipped': 'Autopilot pulou (sem dados)', 'autopilot.blocked': 'Autopilot bloqueado',
  'group.updated': 'Grupo atualizado', 'group.created': 'Grupo criado', 'resenha.hidden': 'Fala ocultada', 'resenha.restored': 'Fala restaurada',
};

export function Atividades() {
  const { league } = useApp();
  const list = useAsync(() => api<{ items: Act[] }>(`/leagues/${league.id}/activity`), [league.id]);
  const detail = (m: Record<string, unknown>) => {
    const parts = Object.entries(m).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).slice(0, 4).map(([k, v]) => `${k}: ${v}`);
    return parts.join(' · ');
  };
  return (
    <div className="wrap">
      <section className="card">
        <h2 className="h2">Histórico de atividades</h2>
        {list.error && <ErrorBox error={list.error} retry={list.reload} />}
        {list.loading && !list.data ? <Loading /> : list.data?.items.length ? list.data.items.map((a) => (
          <div key={a.id} className="item">
            <span className="sm faint num" style={{ width: 120 }}>{fmtDate(a.created_at, true)}</span>
            <div><b>{ACTION[a.action] ?? a.action}</b><div className="sm muted">{a.profiles?.display_name ?? 'Sistema'}{detail(a.metadata) ? ` · ${detail(a.metadata)}` : ''}</div></div>
          </div>
        )) : <Empty title="Sem atividades registradas" />}
      </section>
    </div>
  );
}
