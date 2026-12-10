import { useEffect, useState } from 'react';
import { AUTOPILOT_LABEL, bestRated, lastPlayedRound, nextRound, powerRankingWithDelta, rowOf, roundMatches, topScorers, type AutopilotMode, type Match } from '@sm/core';
import { ago, api, useAsync } from '../lib';
import { atLeast, Crest, Empty, Form, Loading, MatchGroup, matchStatus, StandingsTable, UTabs, useApp } from '../ui';
import { MatchSheet } from './Competicoes';

type Health = { whatsapp: { driver: string; state: string }; ai: boolean; officialSend: boolean };
type ContentItem = { id: string; title: string; status: string; created_at: string; programs: { name: string } };

function Countdown({ date }: { date: string | null }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!date) return <div className="big">×</div>;
  const ms = new Date(`${date}T00:00:00`).getTime() - now;
  if (ms <= 0) return <div className="big">Hoje</div>;
  const d = Math.floor(ms / 864e5);
  const h = Math.floor((ms % 864e5) / 36e5);
  return <div className="big">{d > 0 ? `${d}d ${h}h` : `${h}h`}</div>;
}

export function Dashboard() {
  const { view, league, role, reloadView } = useApp();
  const [div, setDiv] = useState(0);
  const [open, setOpen] = useState<Match | null>(null);
  const [games, setGames] = useState<'res' | 'prox'>('res');
  const health = useAsync(() => api<Health>('/health'), []);
  const content = useAsync(() => api<{ items: ContentItem[] }>(`/leagues/${league.id}/content`), [league.id]);
  const auto = useAsync(() => (atLeast(role, 'league_admin') ? api<{ state: { mode: AutopilotMode } | null }>(`/leagues/${league.id}/autopilot`) : Promise.resolve(null)), [league.id, role]);

  if (!view) return null;
  if (!view.divisions.length)
    return (
      <div className="wrap">
        <Empty title="Ainda não há dados da liga">
          Abra a classificação e os resultados no Soccer Manager com a extensão Football Intelligence ativa. A sincronização roda sozinha a cada 2 minutos.
        </Empty>
      </div>
    );

  // confronto em destaque: jogo da próxima rodada entre os melhores colocados da primeira divisão
  const d0 = view.divisions[0]!;
  const nr = nextRound(d0);
  const featured = nr === null ? undefined : roundMatches(d0, nr).map((m) => ({ m, s: (rowOf(d0, m.homeId)?.position ?? 99) + (rowOf(d0, m.awayId)?.position ?? 99) })).sort((a, b) => a.s - b.s)[0]?.m;
  const fh = featured && rowOf(d0, featured.homeId);
  const fa = featured && rowOf(d0, featured.awayId);
  const lr = lastPlayedRound(d0);
  const allPlayers = view.divisions.flatMap((d) => d.players);
  const scorer = topScorers(allPlayers, 1)[0];
  const best = bestRated(allPlayers);
  const hot = view.divisions.flatMap((d) => powerRankingWithDelta(d).slice(0, 1).map((e) => ({ ...e, div: d.name })));
  const coach = (smClubId: string) => view.coaches.find((c) => c.smClubId === smClubId)?.name;
  const wa = health.data?.whatsapp;
  const stale = !view.lastSync || Date.now() - new Date(view.lastSync).getTime() > 2 * 86400_000;

  return (
    <div className="wrap grid">
      <section className="card c8">
        <h2 className="h2">
          Confronto em destaque {featured && <span className="tag br">{d0.name} · Rodada {featured.round}</span>}
          {featured && <button className="more" onClick={() => setOpen(featured)}>Abrir prévia →</button>}
        </h2>
        {featured && fh && fa ? (
          <div className="hero">
            <div className="t"><Crest name={featured.home} size={76} /><b>{featured.home}</b><span className="sm muted">{fh.position}º · {fh.points} pts</span><Form form={fh.form} /></div>
            <div><Countdown date={featured.date} /><div className="sm muted" style={{ textAlign: 'center', marginTop: 6 }}>{featured.date ? new Date(`${featured.date}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }) : 'Data não capturada'}</div></div>
            <div className="t"><Crest name={featured.away} size={76} /><b>{featured.away}</b><span className="sm muted">{fa.position}º · {fa.points} pts</span><Form form={fa.form} /></div>
          </div>
        ) : (
          <Empty title="Próxima rodada ainda não capturada">Abra o calendário no Soccer Manager com a extensão ativa.</Empty>
        )}
      </section>

      <section className="card c4">
        <h2 className="h2">Status</h2>
        <div className="item"><span className={`tag ${stale ? 'warn' : 'ok'}`}><span className="dot" /></span><div><b>Sincronização</b><div className="sm muted">Última: {ago(view.lastSync)}{stale ? ' · abra o jogo com a extensão' : ''}</div></div>{atLeast(role, 'league_admin') && <button className="mini" onClick={() => api(`/leagues/${league.id}/sync`, { method: 'POST' }).then(reloadView)}>Agora</button>}</div>
        {view.divisions.map((d) => {
          // a tabela já contou jogos que os resultados ainda não têm: falta abrir a página de Resultados dessa divisão
          const tabela = Math.max(0, ...d.standings.map((r) => r.played));
          const res = lastPlayedRound(d) ?? 0;
          return tabela > res ? (
            <div key={d.name} className="item"><span className="tag warn"><span className="dot" /></span><div><b>{d.name}: resultados atrasados</b><div className="sm muted">A tabela já tem {tabela} jogos, mas os placares só vão até a rodada {res}. No jogo, com a extensão, abra Resultados e Próximos jogos da {d.name}.</div></div></div>
          ) : null;
        })}
        <div className="item"><span className={`tag ${wa?.state === 'connected' ? 'ok' : wa?.driver === 'simulated' ? '' : 'err'}`}><span className="dot" /></span><div><b>WhatsApp</b><div className="sm muted">{health.loading ? 'verificando…' : !wa ? 'API fora do ar' : wa.driver === 'simulated' ? 'Modo simulação (nada é enviado)' : wa.state === 'connected' ? 'Conectado' : `Desconectado (${wa.state})`}</div></div></div>
        {auto.data?.state && <div className="item"><span className={`tag ${auto.data.state.mode === 'off' ? '' : 'warn'}`}><span className="dot" /></span><div><b>Autopilot</b><div className="sm muted">{AUTOPILOT_LABEL[auto.data.state.mode]}</div></div></div>}
        <div className="item"><span className="tag ok"><span className="dot" /></span><div><b>Grupos oficiais</b><div className="sm muted">{health.data?.officialSend ? 'Envio real liberado' : 'Bloqueados (homologação)'}</div></div></div>
      </section>

      <section className="c7">
        <div>
          <UTabs value={games} onChange={setGames} items={[['res', 'Resultados'], ['prox', 'Próximos jogos']]} />
          {view.divisions.map((d) => {
            const r = games === 'res' ? lastPlayedRound(d) : nextRound(d);
            const ms = r === null ? [] : roundMatches(d, r).filter((m) => (games === 'res' ? m.played : !m.played));
            return (
              <div key={d.name} style={{ marginBottom: 12 }}>
                <MatchGroup title={d.name} right={r === null ? undefined : `Rodada ${r}${ms[0] ? ` · ${matchStatus(ms[0])}` : ''}`} matches={ms} onOpen={setOpen} pills={games === 'prox'} />
              </div>
            );
          })}
        </div>
      </section>

      <section className="card c5">
        <h2 className="h2">Classificação<a className="more" href="#liga">Completa →</a></h2>
        <div className="tabs">{view.divisions.map((d, i) => <button key={d.name} className={i === div ? 'on' : ''} onClick={() => setDiv(i)}>{d.name}</button>)}</div>
        <StandingsTable rows={view.divisions[div]?.standings ?? []} compact />
      </section>

      <section className="card c5">
        <h2 className="h2">Líderes</h2>
        <div className="stats">
          {scorer && <div className="stat"><b>{scorer.goals}</b><span>gols · {scorer.name}</span></div>}
          {best && <div className="stat"><b>{best.rating?.toFixed(2)}</b><span>nota média · {best.name}</span></div>}
        </div>
        <h2 className="h2" style={{ marginTop: 18 }}>Em alta</h2>
        {hot.map((e) => (
          <div key={e.row.smClubId} className="item"><Crest name={e.row.name} size={24} /><div><b>{coach(e.row.smClubId) ?? e.row.name}</b><div className="sm muted">{e.row.name} · {e.div}</div></div><span className="num sm"><b>{e.formPts}</b>/15</span></div>
        ))}
      </section>

      <section className="card c7">
        <h2 className="h2">Últimos conteúdos<a className="more" href="#inicio/materias">Todas →</a></h2>
        {content.loading && !content.data ? <Loading /> : content.data?.items.length ? content.data.items.slice(0, 5).map((c) => (
          <div key={c.id} className="item"><span className="tag br">{c.programs.name}</span><div><b>{c.title}</b><div className="sm muted">{ago(c.created_at)}</div></div>{atLeast(role, 'editor') && <span className="tag">{c.status}</span>}</div>
        )) : <Empty title="Nenhum conteúdo ainda">{atLeast(role, 'editor') ? 'Gere o primeiro na Central Editorial.' : 'As matérias da liga aparecem aqui.'}</Empty>}
      </section>
      <MatchSheet m={open} onClose={() => setOpen(null)} />
    </div>
  );
}
