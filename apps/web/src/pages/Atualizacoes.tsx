import { useState } from 'react';
import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import { PushToggle } from './PushToggle';
import type { ContentRow } from './Insider';

type U = { id: string; name: string; kind: 'rating' | 'value' | 'club'; old: number | null; new: number | null; club: string; smClubId: string | null; coach: string | null; oldClub: string | null; oldCoach: string | null; at: string; posted: boolean };
type Data = { lastSquadSync: string | null; total: number; up: U[]; down: U[]; valueUp: U[]; valueDown: U[]; moves: U[]; bestCoach: [string, number] | null; worstCoach: [string, number] | null };
const money = (v: number) => (v >= 1e6 ? `${(v / 1e6).toFixed(1).replace('.', ',')}M` : `${Math.round(v / 1e3)} mil`);

/** Atualização dos jogadores: o que mudou de nota, valor e clube entre uma leitura dos elencos e outra. */
export function Atualizacoes() {
  const { league } = useApp();
  const toast = useToast();
  // 0 = só a última atualização (o lote da leitura de elencos mais recente)
  const [days, setDays] = useState(0);
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/player-updates?${days ? `days=${days}` : 'days=60&latest=true'}`), [league.id, days]);
  const [sel, setSel] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ id: string; body: string; art: string | null; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const all = d.data ? [...d.data.up, ...d.data.down, ...d.data.valueUp, ...d.data.valueDown, ...d.data.moves] : [];
  const chosen = sel ?? all.filter((u) => !u.posted).map((u) => u.id);
  const toggle = (id: string) => setSel(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  // seleção em massa: tudo, nada ou um bloco inteiro (subiram, caíram, valor, trocas)
  const setMany = (ids: string[], on: boolean) => setSel(on ? [...new Set([...chosen, ...ids])] : chosen.filter((x) => !ids.includes(x)));
  const allOn = (ids: string[]) => ids.length > 0 && ids.every((x) => chosen.includes(x));
  const head = (title: string, list: U[]) => {
    const ids = list.map((u) => u.id);
    const on = allOn(ids);
    return (
      <div className="au-head">
        <h2 className="h2">{title} ({list.length})</h2>
        {list.length > 0 && <button className="btn sm" onClick={() => setMany(ids, !on)}>{on ? 'Desmarcar todos' : 'Marcar todos'}</button>}
      </div>
    );
  };

  const [focus, setFocus] = useState<'nota' | 'valor'>('nota');
  const valueIds = new Set([...(d.data?.valueUp ?? []), ...(d.data?.valueDown ?? [])].map((u) => u.id));
  const nNota = chosen.filter((x) => !valueIds.has(x)).length;
  const nValor = chosen.filter((x) => valueIds.has(x)).length;
  const montar = async (f: 'nota' | 'valor') => {
    setBusy(true);
    setFocus(f);
    try {
      setOut(await api(`/leagues/${league.id}/player-updates/post`, { method: 'POST', body: { days: days || 60, latest: days === 0, ids: chosen, art: true, focus: f } }));
      d.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, focus === 'valor' ? 'Valor de mercado' : 'Atualização dos jogadores', out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: 'Atualização dos jogadores', body: out.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'atualizacoes', name: 'Atualização dos jogadores' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const row = (u: U, tone: 'up' | 'down' | 'value' | 'move') => (
    <label key={u.id} className={`au-row au-${tone}${u.posted ? ' posted' : ''}`}>
      <input type="checkbox" checked={chosen.includes(u.id)} onChange={() => toggle(u.id)} />
      {u.smClubId ? <img src={`/crests/${u.smClubId}.png`} alt="" /> : <span />}
      <span className="au-who"><b>{u.name}</b><small>{u.kind === 'club' ? `${u.oldClub ?? '?'}${u.oldCoach ? ` (@${u.oldCoach})` : ''} → ${u.club}${u.coach ? ` (@${u.coach})` : ''}` : `${u.club}${u.coach ? ` · @${u.coach}` : ''}`}{u.posted ? ' · já postado' : ''}</small></span>
      {u.kind === 'rating' && <span className="au-num">{u.old} → <b>{u.new}</b> <em>{u.new! > u.old! ? '+' : ''}{u.new! - u.old!}</em></span>}
      {u.kind === 'value' && <span className="au-num">{money(u.old!)} → <b>{money(u.new!)}</b></span>}
    </label>
  );

  return (
    <div className="wrap stack">
      <header className="sec-head">
        <div>
          <p className="kicker">Atualização dos jogadores</p>
          <h1 className="sec-title">Quem subiu, quem caiu</h1>
          <p className="sm muted" style={{ margin: 0 }}>A cada leitura dos elencos no Soccer Manager o app compara com a anterior: nota do jogador, valor de mercado (mudança de 10% ou mais) e troca de clube dentro da liga.{d.data?.lastSquadSync ? ` Última leitura: ${fmtDate(d.data.lastSquadSync)}.` : ''}</p>
        </div>
        <div className="chips">{[0, 3, 7, 14, 30].map((n) => <button key={n} className={days === n ? 'on' : ''} onClick={() => { setDays(n); setSel(null); }}>{n ? `${n} dias` : '🆕 Última atualização'}</button>)}</div>
      </header>
      <PushToggle />
      {d.error && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data ? <Loading lines={5} /> : d.data && (
        d.data.total === 0 ? (
          <Empty title="Nada mudou ainda">As mudanças aparecem a partir da próxima leitura dos elencos (sincronização com o Soccer Manager). A primeira leitura serve de base para comparar.</Empty>
        ) : (
          <>
            {(d.data.bestCoach || d.data.worstCoach) && (
              <div className="ig-stats">
                {d.data.bestCoach && <div className="ig-stat"><b>📈 @{d.data.bestCoach[0]}</b><span>{d.data.bestCoach[1]} jogadores em alta</span></div>}
                {d.data.worstCoach && <div className="ig-stat"><b>📉 @{d.data.worstCoach[0]}</b><span>{d.data.worstCoach[1]} jogadores em queda</span></div>}
              </div>
            )}
            <div className="au-bar">
              <span className="sm"><b>{chosen.length}</b> de {all.length} selecionados</span>
              <button className="btn sm" onClick={() => setSel(all.map((u) => u.id))} disabled={chosen.length === all.length}>✓ Selecionar todos</button>
              <button className="btn sm" onClick={() => setSel([])} disabled={!chosen.length}>Limpar seleção</button>
              <button className="btn sm" onClick={() => setSel(all.filter((u) => !u.posted).map((u) => u.id))}>Só os não postados</button>
            </div>
            <div className="grid">
              <section className="card c6 stack">{head('🟢 Subiram', d.data.up)}{d.data.up.length ? d.data.up.map((u) => row(u, 'up')) : <p className="sm muted">Ninguém subiu de nota.</p>}</section>
              <section className="card c6 stack">{head('🔴 Caíram', d.data.down)}{d.data.down.length ? d.data.down.map((u) => row(u, 'down')) : <p className="sm muted">Ninguém caiu de nota.</p>}</section>
              {(d.data.valueUp.length > 0 || d.data.valueDown.length > 0) && <section className="card c6 stack">{head('💰 Valor de mercado', [...d.data.valueUp, ...d.data.valueDown])}{[...d.data.valueUp, ...d.data.valueDown].map((u) => row(u, 'value'))}</section>}
              {d.data.moves.length > 0 && <section className="card c6 stack">{head('🔁 Trocaram de clube', d.data.moves)}{d.data.moves.map((u) => row(u, 'move'))}</section>}
            </div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <button className="btn pri" disabled={busy || !nNota} onClick={() => montar('nota')}>{busy && focus === 'nota' ? <span className="spin" /> : `📊 Post das notas (${nNota})`}</button>
              <button className="btn pri" disabled={busy || !nValor} onClick={() => montar('valor')}>{busy && focus === 'valor' ? <span className="spin" /> : `💰 Post do valor de mercado (${nValor})`}</button>
            </div>
          </>
        )
      )}
      <Sheet open={!!out && !publishing} onClose={() => setOut(null)}>
        {out && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}>{focus === 'valor' ? '💰 Valor de mercado' : '📊 Atualização dos jogadores'}</h2>
            {out.art && <img className="bl-art" src={out.art} alt="Arte da atualização dos jogadores" />}
            <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
            <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
          </>
        )}
      </Sheet>
      <Sheet open={!!publishing} onClose={() => { setPublishing(null); setOut(null); }}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar atualização</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setOut(null); toast('Atualização enviada.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
