import { useEffect, useState } from 'react';
import { api, useAsync } from '../lib';
import { askConfirm, Empty, ErrorBox, Loading, Notice, useApp, useToast } from '../ui';

type Status = { driver: 'simulated' | 'baileys'; state: string; qr?: string; me?: string; lastError?: string; since: string };
type Group = { id: string; name: string; kind: 'official' | 'test'; allowed: boolean; listen: boolean; jid: string | null };
type WaGroup = { jid: string; name: string; size: number };
type Participant = { jid: string; phoneJid: string | null; phone: string | null; admin: boolean; coachId: string | null };
type CoachOpt = { id: string; name: string; club: string };

/** Liga cada participante do grupo a um técnico, para o Insider marcar (@) nas mensagens. */
function Mentions({ groups }: { groups: Group[] }) {
  const { league } = useApp();
  const toast = useToast();
  const linked = groups.filter((g) => g.jid);
  const pickDefault = () => linked.find((g) => g.kind === 'test')?.id ?? linked[0]?.id ?? '';
  const [gid, setGid] = useState(pickDefault);
  // trocou de liga: o grupo escolhido antes não pertence a esta liga
  const ids = linked.map((g) => g.id).join(',');
  useEffect(() => {
    if (!linked.some((g) => g.id === gid)) setGid(pickDefault());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);
  const valid = linked.some((g) => g.id === gid);
  const data = useAsync(() => (gid && valid ? api<{ group: string; participants: Participant[]; coaches: CoachOpt[] }>(`/leagues/${league.id}/groups/${gid}/participants`) : Promise.resolve(null)), [league.id, gid, valid]);
  const [saving, setSaving] = useState<string | null>(null);
  if (!linked.length) return <Empty title="Vincule um grupo primeiro">O número do Donos da Bola precisa estar no grupo.</Empty>;
  const d = data.data;
  const taken = new Map((d?.participants ?? []).filter((p) => p.coachId).map((p) => [p.coachId!, p.jid]));
  const set = async (p: Participant, coachId: string) => {
    setSaving(p.jid);
    try {
      if (coachId) await api(`/leagues/${league.id}/coach-contacts/${coachId}`, { method: 'PUT', body: { jid: p.jid, phoneJid: p.phoneJid } });
      else if (p.coachId) await api(`/leagues/${league.id}/coach-contacts/${p.coachId}`, { method: 'PUT', body: { jid: null } });
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSaving(null);
    }
  };
  const done = d ? d.participants.filter((p) => p.coachId).length : 0;
  return (
    <>
      {linked.length > 1 && (
        <div className="chips" style={{ marginBottom: 10 }}>
          {linked.map((g) => <button key={g.id} className={gid === g.id ? 'on' : ''} onClick={() => setGid(g.id)}>{g.name}</button>)}
        </div>
      )}
      {data.error && <ErrorBox error={data.error} retry={data.reload} />}
      {data.loading && !d ? <Loading /> : d && (
        <>
          <p className="sm muted" style={{ marginTop: 0 }}>{done} de {d.coaches.length} técnicos ligados. Quem estiver ligado é marcado de verdade quando o texto tiver “@Nome”.</p>
          <div className="stack" style={{ gap: 0 }}>
            {d.participants.map((p) => (
              <div key={p.jid} className="item" style={{ flexWrap: 'wrap' }}>
                <div style={{ minWidth: 150 }}>
                  <b className="num">{p.phone ?? 'Número oculto'}</b>
                  {p.admin && <span className="tag" style={{ marginLeft: 6 }}>admin</span>}
                </div>
                <select className="in" style={{ flex: '1 1 200px', width: 'auto' }} value={p.coachId ?? ''} disabled={saving === p.jid} onChange={(e) => set(p, e.target.value)} aria-label={`Técnico do número ${p.phone ?? ''}`}>
                  <option value="">Não é técnico da liga</option>
                  {d.coaches.map((c) => (
                    <option key={c.id} value={c.id} disabled={taken.has(c.id) && taken.get(c.id) !== p.jid}>{c.name}{c.club ? ` · ${c.club}` : ''}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <p className="sm faint">Os números ficam criptografados no servidor e só aparecem para o admin da liga.</p>
        </>
      )}
    </>
  );
}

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
  const add = async (w: WaGroup, kind: 'official' | 'test') => {
    try {
      await api(`/leagues/${league.id}/groups`, { method: 'POST', body: { name: w.name, kind, jid: w.jid } });
      groups.reload();
      toast(`"${w.name}" cadastrado como ${kind === 'test' ? 'teste' : 'oficial'}. Libere o envio quando quiser.`);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const patch = async (g: Group, body: Partial<Group>) => {
    if (body.jid !== undefined && body.jid !== g.jid && !(await askConfirm(`Trocar o grupo do WhatsApp de "${g.name}"? O cadastro passa a usar o nome do grupo escolhido e o envio fica bloqueado até você liberar de novo.`))) return;
    if (body.allowed && g.kind === 'official' && !(await askConfirm(`Liberar o grupo oficial "${g.name}"? Envios reais continuam travados enquanto ALLOW_OFFICIAL_SEND=false no servidor.`))) return;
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
                <span className="sm muted">No celular do número do Donos da Bola: WhatsApp → Dispositivos conectados → Conectar um dispositivo.</span>
              </div>
            )}
            {st.driver === 'baileys' && (
              <div className="row">
                {st.state !== 'connected' && <button className="btn pri auto" disabled={busy} onClick={() => call('/whatsapp/start')}>{st.state === 'qr' ? 'Gerar novo QR' : 'Conectar'}</button>}
                {st.state !== 'disabled' && <button className="btn danger auto" disabled={busy} onClick={() => void askConfirm('Desconectar o WhatsApp do servidor?', 'Desconectar').then((ok) => { if (ok) void call('/whatsapp/stop'); })}>Desconectar</button>}
              </div>
            )}
            <Notice title="Integração não oficial">
              O Baileys não é uma API oficial do WhatsApp. Use um número dedicado ao Donos da Bola e não deixe a mesma conta conectada em outro serviço ao mesmo tempo.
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
                <div className="sm muted">{g.jid ? `Vinculado (${g.jid.slice(0, 6)}…)` : 'Ainda sem vínculo: o número do Donos da Bola precisa entrar pelo convite e você vincula abaixo.'}</div>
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
        {waGroups && groups.data && (() => {
          const known = new Set(groups.data.items.map((g) => g.jid));
          const free = waGroups.filter((w) => !known.has(w.jid));
          return free.length ? (
            <div style={{ marginTop: 12 }}>
              <div className="eyebrow">Grupos do número ainda não cadastrados</div>
              {free.map((w) => (
                <div key={w.jid} className="item" style={{ flexWrap: 'wrap' }}>
                  <div><b>{w.name}</b><div className="sm muted">{w.size} participantes</div></div>
                  <button className="mini" onClick={() => add(w, 'official')}>Cadastrar como oficial</button>
                  <button className="mini" onClick={() => add(w, 'test')}>Cadastrar como teste</button>
                </div>
              ))}
            </div>
          ) : null;
        })()}
        {st?.state !== 'connected' && <p className="sm faint">Conecte o número para listar os grupos em que ele está.</p>}
      </section>

      <section className="card c12">
        <h2 className="h2">Marcar técnicos (@)</h2>
        {st?.state !== 'connected' ? <Empty title="Conecte o WhatsApp para ver os participantes" /> : groups.data ? <Mentions groups={groups.data.items} /> : <Loading />}
      </section>
    </div>
  );
}
