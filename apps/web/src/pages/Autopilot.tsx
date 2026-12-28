import { useEffect, useState } from 'react';
import { AUTOPILOT_LABEL, DEFAULT_WEEK, PROGRAMS, type AutopilotMode } from '@sm/core';
import { api, useAsync } from '../lib';
import { askConfirm, ErrorBox, Loading, Notice, useApp, useToast } from '../ui';

type Rule = { id?: string; weekday: number; run_at: string; enabled: boolean; group_id: string | null; programs: { key: string; name: string } };
type Group = { id: string; name: string; kind: string; allowed: boolean };
const DAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MODES: Array<{ mode: AutopilotMode; text: string }> = [
  { mode: 'off', text: 'Nada é gerado.' },
  { mode: 'awaiting_approval', text: 'Gera rascunhos no horário; você aprova e publica.' },
  { mode: 'test', text: 'Gera, aprova e simula o envio. Nada sai.' },
  { mode: 'active', text: 'Gera e envia sozinho aos grupos liberados.' },
  { mode: 'paused', text: 'Suspenso temporariamente.' },
];

export function Autopilot() {
  const { league } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<{ state: { mode: AutopilotMode; kill_switch_at: string | null } | null; rules: Rule[] }>(`/leagues/${league.id}/autopilot`), [league.id]);
  const groups = useAsync(() => api<{ items: Group[] }>(`/leagues/${league.id}/groups`), [league.id]);
  const [rules, setRules] = useState<Array<{ program: string; weekday: number; runAt: string; groupId: string | null; enabled: boolean }>>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data.data) return;
    const r = data.data.rules;
    setRules(
      r.length
        ? r.map((x) => ({ program: x.programs.key, weekday: x.weekday, runAt: x.run_at.slice(0, 5), groupId: x.group_id, enabled: x.enabled }))
        : DEFAULT_WEEK.map((x) => ({ program: x.program, weekday: x.weekday, runAt: x.time, groupId: null, enabled: false })),
    );
  }, [data.data]);

  const setMode = async (mode: AutopilotMode) => {
    if (mode === 'active' && !(await askConfirm('No modo Ativo o Autopilot publica sem revisão nos grupos liberados. Continuar?'))) return;
    try {
      await api(`/leagues/${league.id}/autopilot`, { method: 'PUT', body: { mode } });
      toast(`Autopilot: ${AUTOPILOT_LABEL[mode]}.`);
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const kill = async () => {
    if (!(await askConfirm('Interromper agora? Pausa o Autopilot e cancela tudo que estiver na fila de envio.', 'Interromper'))) return;
    try {
      const r = await api<{ cancelled: number }>(`/leagues/${league.id}/autopilot/kill`, { method: 'POST' });
      toast(`Interrompido. ${r.cancelled} envio(s) cancelado(s).`);
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const saveRules = async () => {
    setBusy(true);
    try {
      const r = await api<{ count: number }>(`/leagues/${league.id}/autopilot/rules`, { method: 'PUT', body: { rules } });
      toast(`${r.count} regra(s) salvas.`);
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const upd = (i: number, p: Partial<(typeof rules)[number]>) => setRules((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));

  if (data.error) return <div className="wrap"><ErrorBox error={data.error} retry={data.reload} /></div>;
  if (!data.data) return <div className="wrap"><Loading /></div>;
  const mode = data.data.state?.mode ?? 'off';
  return (
    <div className="wrap grid">
      <section className="card c12">
        <h2 className="h2">Estado: {AUTOPILOT_LABEL[mode]} <button className="btn danger auto" style={{ marginLeft: 'auto' }} onClick={kill}>Interrupção emergencial</button></h2>
        {data.data.state?.kill_switch_at && <Notice kind="err" title={`Interrompido em ${new Date(data.data.state.kill_switch_at).toLocaleString('pt-BR')}. Escolha um modo para retomar.`} />}
        <div className="opts" style={{ marginTop: 12 }}>
          {MODES.map((m) => (
            <button key={m.mode} className={`opt ${mode === m.mode ? 'on' : ''}`} onClick={() => setMode(m.mode)}>
              <b>{AUTOPILOT_LABEL[m.mode]}</b>
              <span>{m.text}</span>
            </button>
          ))}
        </div>
        <p className="sm faint">Em qualquer modo: um conteúdo por programa e escopo por dia, até 6 envios reais por grupo por dia, e grupos oficiais travados até a homologação terminar.</p>
      </section>
      <section className="card c12">
        <h2 className="h2">Programação semanal</h2>
        <div className="scroll">
          <table>
            <thead><tr><th>Dia</th><th className="l">Horário</th><th className="l">Programa</th><th className="l">Grupo</th><th className="l">Ativa</th></tr></thead>
            <tbody>
              {rules.map((r, i) => (
                <tr key={i}>
                  <td><select className="in" value={r.weekday} onChange={(e) => upd(i, { weekday: Number(e.target.value) })}>{DAYS.map((d, k) => <option key={d} value={k}>{d}</option>)}</select></td>
                  <td className="l"><input className="in" type="time" value={r.runAt} onChange={(e) => upd(i, { runAt: e.target.value })} /></td>
                  <td className="l"><select className="in" value={r.program} onChange={(e) => upd(i, { program: e.target.value })}>{PROGRAMS.map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</select></td>
                  <td className="l"><select className="in" value={r.groupId ?? ''} onChange={(e) => upd(i, { groupId: e.target.value || null })}><option value="">Só rascunho</option>{groups.data?.items.map((g) => <option key={g.id} value={g.id} disabled={!g.allowed}>{g.name}{g.kind === 'official' ? ' (oficial)' : ''}</option>)}</select></td>
                  <td className="l"><label className="check"><input type="checkbox" checked={r.enabled} onChange={(e) => upd(i, { enabled: e.target.checked })} /></label></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn auto" onClick={() => setRules((rs) => [...rs, { program: 'previa', weekday: 0, runAt: '10:00', groupId: null, enabled: false }])}>Adicionar regra</button>
          <span />
          <button className="btn pri auto" disabled={busy} onClick={saveRules}>{busy ? <span className="spin" /> : 'Salvar programação'}</button>
        </div>
      </section>
    </div>
  );
}
