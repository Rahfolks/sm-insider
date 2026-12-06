import { useEffect, useState } from 'react';
import { api, useAsync } from '../lib';
import { Empty, ErrorBox, Loading, Notice, useApp, useToast } from '../ui';

type Status = { driver: 'simulated' | 'baileys'; state: string; qr?: string; me?: string; lastError?: string; since: string };
type Group = { id: string; name: string; kind: 'official' | 'test'; allowed: boolean; listen: boolean; jid: string | null };
type WaGroup = { jid: string; name: string; size: number };

const STATE: Record<string, string> = {
  disabled: 'Desligado',
  starting: 'Iniciando…',
  qr: 'Aguardando leitura do QR code',
  connected: 'Conectado',
  reconnecting: 'Reconectando…',
  logged_out: 'Sessão encerrada no celular',
  error: 'Erro de conexão',
};

export function WhatsApp() {
  const { league } = useApp();
  const toast = useToast();
  const status = useAsync(() => api<Status>('/whatsapp/status'), []);
  const groups = useAsync(() => api<{ items: Group[] }>(`/leagues/${league.id}/groups`), [league.id]);
  const [waGroups, setWaGroups] = useState<WaGroup[] | null>(null);
  const [busy, setBusy] = useState(false);
  const st = status.data;

  // enquanto o QR estiver na tela ou reconectando, atualiza a cada 3 s
  useEffect(() => {
    if (!st || !['qr', 'starting', 'reconnecting'].includes(st.state)) return;
    const t = setInterval(status.reload, 3000);
    return () => clearInterval(t);
  }, [st?.state, status.reload]);

  const call = async (path: string) => {
    setBusy(true);
    try {
      await api(path, { method: 'POST' });
      status.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const loadWa = async () => {
    try {
      setWaGroups((await api<{ items: WaGroup[] }>('/whatsapp/groups')).items);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const patch = async (g: Group, body: Partial<Group>) => {
    if (body.allowed && g.kind === 'official' && !confirm(`Liberar o grupo oficial "${g.name}"? Envios reais continuam travados enquanto ALLOW_OFFICIAL_SEND=false no servidor.`)) return;
    try {
      await api(`/groups/${g.id}`, { method: 'PATCH', body });
      groups.reload();
      toast('Grupo atualizado.');
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap grid">
      <section className="card c5">
        <h2 className="h2">Conexão</h2>
        {status.error && <ErrorBox error={status.error} retry={status.reload} />}
        {!st ? (
          <Loading />
        ) : (
          <div className="stack">
            <div className="item">
              <span className={`tag ${st.state === 'connected' ? 'ok' : st.state === 'error' || st.state === 'logged_out' ? 'err' : 'warn'}`}><span className="dot" /></span>
              <div>
                <b>{st.driver === 'simulated' ? 'Modo simulação' : STATE[st.state] ?? st.state}</b>
                <div className="sm muted">{st.driver === 'simulated' ? 'O servidor está com WHATSAPP_DRIVER=simulated: nenhuma mensagem sai.' : st.me ? `Número ${st.me}` : 'Nenhum número conectado.'}</div>
              </div>
            </div>
            {st.lastError && <Notice kind="err" title={st.lastError} />}
            {st.state === 'qr' && st.qr && (
              <div style={{ display: 'grid', justifyItems: 'center', gap: 8 }}>
                <img className="qr" src={st.qr} alt="QR code para conectar o WhatsApp" />
                <span className="sm muted">No celular do número do Insider: WhatsApp → Dispositivos conectados → Conectar um dispositivo.</span>
              </div>
            )}
            {st.driver === 'baileys' && (
              <div className="row">
                {st.state !== 'connected' && <button className="btn pri auto" disabled={busy} onClick={() => call('/whatsapp/start')}>{st.state === 'qr' ? 'Gerar novo QR' : 'Conectar'}</button>}
                {st.state !== 'disabled' && <button className="btn danger auto" disabled={busy} onClick={() => confirm('Desconectar o WhatsApp do servidor?') && call('/whatsapp/stop')}>Desconectar</button>}
              </div>
            )}
            <Notice title="Integração não oficial">
              O Baileys não é uma API oficial do WhatsApp. Use um número dedicado ao Insider e não deixe a mesma conta conectada em outro serviço ao mesmo tempo.
            </Notice>
          </div>
        )}
      </section>

      <section className="card c7">
        <h2 className="h2">Grupos da liga</h2>
        {groups.error && <ErrorBox error={groups.error} retry={groups.reload} />}
        {groups.loading && !groups.data ? <Loading /> : groups.data?.items.length ? (
          groups.data.items.map((g) => (
            <div key={g.id} className="item" style={{ flexWrap: 'wrap' }}>
              <div>
                <b>{g.name}</b> <span className={`tag ${g.kind === 'test' ? 'ok' : 'err'}`}>{g.kind === 'test' ? 'Teste' : 'Oficial'}</span>
                <div className="sm muted">{g.jid ? `Vinculado (${g.jid.slice(0, 6)}…)` : 'Ainda sem vínculo: o número do Insider precisa entrar pelo convite e você vincula abaixo.'}</div>
              </div>
              <label className="check"><input type="checkbox" checked={g.allowed} onChange={(e) => patch(g, { allowed: e.target.checked })} /> Envio liberado</label>
              <label className="check"><input type="checkbox" checked={g.listen} onChange={(e) => patch(g, { listen: e.target.checked })} /> Capturar resenha</label>
              {waGroups && (
                <select className="in" style={{ width: 'auto' }} value={g.jid ?? ''} onChange={(e) => patch(g, { jid: e.target.value || null })} aria-label={`Vincular ${g.name}`}>
                  <option value="">Vincular a…</option>
                  {waGroups.map((w) => <option key={w.jid} value={w.jid}>{w.name} ({w.size})</option>)}
                </select>
              )}
            </div>
          ))
        ) : (
          <Empty title="Nenhum grupo cadastrado" />
        )}
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn auto" disabled={st?.state !== 'connected'} onClick={loadWa}>Listar grupos do número conectado</button>
        </div>
        {st?.state !== 'connected' && <p className="sm faint">Conecte o número para listar os grupos em que ele está.</p>}
      </section>
    </div>
  );
}
