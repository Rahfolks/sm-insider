import { useEffect, useState } from 'react';
import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Mt = { id: string; home: string; away: string; homeId: string; awayId: string; date: string | null; played: boolean; score: string | null; homeCoach: string | null; awayCoach: string | null; optOut: boolean };
type Data = { divisions: Array<{ name: string; rounds: Array<{ round: number; played: boolean; matches: Mt[] }> }> };
type Rumor = { matchId: string; target: string; tag: string; manchete: string; boato: string; cred: number; angle: string; home: string; away: string; gpt?: boolean };

/** Plantão do Setorista por confronto: um boato de tabloide para cada jogo da rodada, refazível um a um. */
export function Setorista() {
  const { league } = useApp();
  const toast = useToast();
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/setorista`), [league.id]);
  const [div, setDiv] = useState<string | null>(null);
  const [round, setRound] = useState<number | null>(null);
  const [rumors, setRumors] = useState<Record<string, Rumor>>({});
  const [off, setOff] = useState<string[]>([]);
  const [lead, setLead] = useState<string | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [history, setHistory] = useState<string[]>([]);
  const [out, setOut] = useState<{ id: string; body: string; art: string | null; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const divs = d.data?.divisions ?? [];
  const dv = divs.find((x) => x.name === div) ?? divs[0];
  const rd = dv?.rounds.find((r) => r.round === round) ?? dv?.rounds[0];
  const matches = (rd?.matches ?? []).filter((m) => !m.optOut);
  useEffect(() => {
    setRumors({});
    setOff([]);
    setLead(null);
    setOut(null);
  }, [dv?.name, rd?.round]);

  const gerar = async (ids: string[]) => {
    if (!dv || !rd) return;
    setBusy(ids.length === 1 ? ids[0]! : 'all');
    try {
      const others = Object.values(rumors).filter((r) => !ids.includes(r.matchId));
      const avoid = [...history, ...others.map((r) => `${r.manchete} — ${r.boato}`)].slice(-30);
      const r = await api<{ rumors: Rumor[]; note: string | null }>(`/leagues/${league.id}/setorista/rumors`, { method: 'POST', body: { division: dv.name, round: rd.round, matchIds: ids, avoid, usedAngles: others.map((o) => o.angle) } });
      setRumors((cur) => {
        const next = { ...cur };
        for (const x of r.rumors) next[x.matchId] = x;
        return next;
      });
      setHistory((h) => [...h, ...ids.map((i) => rumors[i]).filter(Boolean).map((x) => `${x!.manchete} — ${x!.boato}`)].slice(-40));
      if (r.note) toast(r.note);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const edit = (id: string, patch: Partial<Rumor>) => setRumors((cur) => ({ ...cur, [id]: { ...cur[id]!, ...patch } }));
  const chosen = matches.filter((m) => rumors[m.id] && !off.includes(m.id));
  const leadId = lead && chosen.some((m) => m.id === lead) ? lead : chosen[0]?.id ?? null;

  const montar = async () => {
    if (!dv || !rd || !chosen.length) return;
    setBusy('post');
    try {
      const ordered = [...chosen].sort((a, b) => Number(b.id === leadId) - Number(a.id === leadId));
      const items = ordered.map((m) => {
        const r = rumors[m.id]!;
        return { matchId: r.matchId, target: r.target, tag: r.tag, manchete: r.manchete, boato: r.boato, cred: r.cred, angle: r.angle };
      });
      setOut(await api<{ id: string; body: string; art: string | null }>(`/leagues/${league.id}/setorista/post`, { method: 'POST', body: { division: dv.name, round: rd.round, items } }));
      toast('Plantão montado. Revise o texto e envie.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, 'Plantão do Setorista', out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: 'Plantão do Setorista', body: '', tone: 'humoristico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'setorista_fake', name: 'Plantão do Setorista' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  if (d.error) return <ErrorBox error={d.error} retry={d.reload} />;
  if (d.loading && !d.data) return <Loading lines={6} />;
  if (publishing)
    return (
      <div className="wrap">
        <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar · Plantão do Setorista</h2>
        <PublishPanel item={publishing} onDone={() => { toast('Plantão enviado.'); setPublishing(null); setOut(null); }} />
      </div>
    );
  return (
    <div className="wrap stack">
      <div>
        <span className="bl-kick">🚨 Plantão do Setorista</span>
        <h2 className="h2" style={{ margin: '6px 0 0' }}>Um boato de tabloide por confronto</h2>
        <div className="sm muted">Cada jogo da rodada ganha um boato inventado com ângulo próprio (áudio vazado, espionagem, aposta, pedido à liga…), sempre partindo de um fato real do confronto. Dá para editar e gerar outro em cada jogo.</div>
      </div>
      {divs.length > 1 && (
        <div className="chips">
          {divs.map((x) => <button key={x.name} className={dv?.name === x.name ? 'on' : ''} onClick={() => { setDiv(x.name); setRound(null); }}>{x.name}</button>)}
        </div>
      )}
      {dv && dv.rounds.length > 0 && (
        <div className="chips">
          {dv.rounds.map((r) => <button key={r.round} className={rd?.round === r.round ? 'on' : ''} onClick={() => setRound(r.round)}>Rodada {r.round} {r.played ? '· disputada' : '· próxima'}</button>)}
        </div>
      )}
      {!matches.length ? (
        <Empty title="Sem confrontos">Não achei jogos para essa rodada. Sincronize a tabela do SM.</Empty>
      ) : (
        <>
          <button className="btn pri" disabled={!!busy} onClick={() => gerar(matches.map((m) => m.id))}>{busy === 'all' ? <span className="spin" /> : Object.keys(rumors).length ? '🎲 Refazer todos os boatos' : '🚨 Gerar boatos da rodada'}</button>
          <div className="st-list">
            {matches.map((m) => {
              const r = rumors[m.id];
              const on = !!r && !off.includes(m.id);
              return (
                <div key={m.id} className={`st-card ${on ? 'on' : ''} ${leadId === m.id && on ? 'lead' : ''}`}>
                  <div className="st-head">
                    <img src={`/crests/${m.homeId}.png`} alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
                    <b>{m.home}</b><span className="faint">{m.score ?? '×'}</span><b>{m.away}</b>
                    <img src={`/crests/${m.awayId}.png`} alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
                    <span className="faint sm" style={{ marginLeft: 'auto' }}>{m.date ? fmtDate(m.date) : ''}</span>
                  </div>
                  <div className="sm faint">{m.homeCoach ? `@${m.homeCoach}` : 'sem técnico'} × {m.awayCoach ? `@${m.awayCoach}` : 'sem técnico'}</div>
                  {r ? (
                    <>
                      <span className="st-tag">{r.tag}</span>
                      <input className="in st-hl" value={r.manchete} maxLength={80} onChange={(e) => edit(m.id, { manchete: e.target.value.toLocaleUpperCase('pt-BR') })} />
                      <textarea className="in" rows={3} value={r.boato} maxLength={400} onChange={(e) => edit(m.id, { boato: e.target.value })} />
                      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                        <button className="btn sm" disabled={!!busy} onClick={() => gerar([m.id])}>{busy === m.id ? <span className="spin" /> : '🎲 Gerar outro'}</button>
                        <button className="btn sm" onClick={() => setOff(on ? [...off, m.id] : off.filter((x) => x !== m.id))}>{on ? '✓ No post' : 'Fora do post'}</button>
                        {on && <button className={`btn sm ${leadId === m.id ? 'pri' : ''}`} onClick={() => setLead(m.id)}>{leadId === m.id ? '★ Manchete de capa' : '☆ Pôr na capa'}</button>}
                        <span className="sm faint" style={{ marginLeft: 'auto' }}>Credibilidade {r.cred + 1}/10</span>
                      </div>
                    </>
                  ) : (
                    <button className="btn sm" disabled={!!busy} onClick={() => gerar([m.id])}>{busy === m.id ? <span className="spin" /> : '🚨 Gerar boato deste jogo'}</button>
                  )}
                </div>
              );
            })}
          </div>
          <button className="btn pri" disabled={!!busy || !chosen.length} onClick={montar}>{busy === 'post' ? <span className="spin" /> : `📰 Montar capa de tabloide (${chosen.length} jogo${chosen.length === 1 ? '' : 's'})`}</button>
        </>
      )}
      {out && (
        <div className="bl-out stack">
          {out.art && <img className="bl-art" src={out.art} alt="Capa do Plantão do Setorista" />}
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
    </div>
  );
}
