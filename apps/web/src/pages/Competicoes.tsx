import { useState } from 'react';
import { headToHead, nextRound, lastPlayedRound, rowOf, topScorers, generate, type DivisionView, type Match } from '@sm/core';
import { go } from '../lib';
import { atLeast, Club, Crest, Empty, Form, MatchCard, MatchGroup, matchStatus, Sheet, StandingsTable, useApp } from '../ui';

/** Página de um confronto: prévia, retrospecto, números e perguntas editoriais (ou pós-jogo). */
export function MatchSheet({ m, onClose }: { m: Match | null; onClose: () => void }) {
  const { view, role } = useApp();
  if (!m || !view) return null;
  const div = view.divisions.find((d) => d.name === m.division)!;
  const h = rowOf(div, m.homeId);
  const a = rowOf(div, m.awayId);
  const h2h = headToHead(div, m.homeId, m.awayId).filter((x) => x.smId !== m.smId);
  const cara = !m.played ? generate(view, 'cara_a_cara', { matchId: m.smId }) : null;
  const line = (label: string, x: number | string, y: number | string, lowerBetter = false) => {
    const nx = Number(x);
    const ny = Number(y);
    const best = nx === ny ? 0 : (nx > ny) !== lowerBetter ? -1 : 1;
    return (
      <>
        <b className="num" style={{ textAlign: 'right', color: best === -1 ? 'var(--brand)' : undefined }}>{x}</b>
        <span className="sm muted" style={{ textAlign: 'center' }}>{label}</span>
        <b className="num" style={{ color: best === 1 ? 'var(--brand)' : undefined }}>{y}</b>
      </>
    );
  };
  return (
    <Sheet open onClose={onClose}>
      <span className="tag br">
        {m.division} · Rodada {m.round}
      </span>
      <div className="hero">
        <div className="t">
          <Crest name={m.home} size={72} />
          <b>{m.home}</b>
          {h && <span className="sm muted">{h.position}º · {h.points} pts</span>}
        </div>
        <div>
          <div className="big">{m.played ? `${m.homeGoals}–${m.awayGoals}` : '×'}</div>
          <div className="sm muted" style={{ textAlign: 'center' }}>{m.date ? new Date(`${m.date}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' }) : 'Data não capturada'}</div>
        </div>
        <div className="t">
          <Crest name={m.away} size={72} />
          <b>{m.away}</b>
          {a && <span className="sm muted">{a.position}º · {a.points} pts</span>}
        </div>
      </div>
      {m.played && m.goals.length > 0 && (
        <div className="card" style={{ marginTop: 12 }}>
          <h3 className="h2">Gols</h3>
          {m.goals.map((g, i) => (
            <div key={i} className="item">
              <span className="num faint" style={{ width: 34 }}>{g.minute ?? '—'}'</span>
              <div>{g.player}</div>
              <span className="sm muted">{g.smClubId === m.homeId ? m.home : m.away}</span>
            </div>
          ))}
        </div>
      )}
      {h && a && (
        <div className="card" style={{ marginTop: 12 }}>
          <h3 className="h2">Temporada</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: '8px 14px', alignItems: 'center' }}>
            {line('Pontos', h.points, a.points)}
            {line('Gols pró por jogo', (h.gf / Math.max(1, h.played)).toFixed(2), (a.gf / Math.max(1, a.played)).toFixed(2))}
            {line('Gols contra por jogo', (h.ga / Math.max(1, h.played)).toFixed(2), (a.ga / Math.max(1, a.played)).toFixed(2), true)}
            <span style={{ justifySelf: 'end' }}><Form form={h.form} /></span>
            <span className="sm muted" style={{ textAlign: 'center' }}>Forma</span>
            <Form form={a.form} />
          </div>
        </div>
      )}
      <div className="card" style={{ marginTop: 12 }}>
        <h3 className="h2">Retrospecto na temporada</h3>
        {h2h.length ? h2h.map((x) => <MatchCard key={x.smId} m={x} pills={false} />) : <Empty title="Primeiro encontro nesta temporada">Temporadas anteriores ainda não foram importadas.</Empty>}
      </div>
      {cara?.ok && (
        <div className="card" style={{ marginTop: 12 }}>
          <h3 className="h2">Cara a Cara</h3>
          {Object.entries(cara.questions ?? {}).map(([coach, qs]) => (
            <div key={coach}>
              <div className="sm muted" style={{ margin: '10px 0 6px' }}>Para {coach}</div>
              {qs.slice(0, 3).map((q) => <div className="q" key={q}>{q}</div>)}
            </div>
          ))}
          {atLeast(role, 'editor') && (
            <button className="btn pri" style={{ marginTop: 8 }} onClick={() => { onClose(); go(`editorial/cara_a_cara:${m.smId}`); }}>
              Levar para a Central Editorial
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}

function Rounds({ div, onOpen }: { div: DivisionView; onOpen: (m: Match) => void }) {
  const rounds = [...new Set(div.matches.map((m) => m.round))].sort((a, b) => a - b);
  const [r, setR] = useState(nextRound(div) ?? lastPlayedRound(div) ?? rounds[0] ?? 0);
  const i = rounds.indexOf(r);
  if (!rounds.length) return <Empty title="Nenhum jogo capturado">Abra resultados e calendário no Soccer Manager com a extensão ativa.</Empty>;
  const ms = div.matches.filter((m) => m.round === r);
  return (
    <>
      <MatchGroup
        title={div.name}
        matches={ms}
        onOpen={onOpen}
        right={
          <span className="rnav">
            <button aria-label="Rodada anterior" disabled={i <= 0} onClick={() => setR(rounds[i - 1]!)}>‹</button>
            <span>Rodada {r}{ms[0] ? ` · ${matchStatus(ms[0])}` : ''}</span>
            <button aria-label="Próxima rodada" disabled={i >= rounds.length - 1} onClick={() => setR(rounds[i + 1]!)}>›</button>
          </span>
        }
      />
      <p className="sm faint">Jogos da rodada {r}. Toque em um jogo para ver gols, retrospecto e o Cara a Cara. As pastilhas 1 · X · 2 mostram os palpites do Bolão.</p>
    </>
  );
}

export function Competicoes() {
  const { view } = useApp();
  const [tab, setTab] = useState<'tabela' | 'rodadas' | 'artilharia'>('tabela');
  const [divName, setDivName] = useState(view?.divisions[0]?.name ?? '');
  const [open, setOpen] = useState<Match | null>(null);
  if (!view?.divisions.length) return <div className="wrap"><Empty title="Nenhuma divisão sincronizada">Use a extensão no Soccer Manager e depois sincronize em Configurações.</Empty></div>;
  const div = view.divisions.find((d) => d.name === divName) ?? view.divisions[0]!;
  const n = view.divisions.length;
  const idx = view.divisions.indexOf(div);
  return (
    <div className="wrap">
      <div className="tabs">
        {(['tabela', 'rodadas', 'artilharia'] as const).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t === 'tabela' ? 'Classificação' : t === 'rodadas' ? 'Rodadas' : 'Artilharia'}</button>
        ))}
        <span style={{ flex: 1 }} />
        {view.divisions.map((d) => (
          <button key={d.name} className={d.name === div.name ? 'on' : ''} onClick={() => setDivName(d.name)}>{d.name}</button>
        ))}
      </div>
      <section className={tab === 'rodadas' ? '' : 'card'}>
        {tab === 'tabela' && <StandingsTable rows={div.standings} promote={idx > 0 ? 2 : 0} relegate={idx < n - 1 ? 2 : 0} />}
        {tab === 'rodadas' && <Rounds div={div} onOpen={setOpen} />}
        {tab === 'artilharia' &&
          (div.players.length ? (
            <div className="scroll">
              <table>
                <thead><tr><th>Jogador</th><th className="l">Clube</th><th>Jogos</th><th>Gols</th><th>Nota média</th></tr></thead>
                <tbody>
                  {topScorers(div.players, 25).map((p, i) => (
                    <tr key={p.smId}><td><span className="pos">{i + 1}</span>{p.name}</td><td className="l"><Club name={p.clubName} size={18} /></td><td>{p.games}</td><td><b>{p.goals}</b></td><td>{p.rating?.toFixed(2) ?? '—'}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty title="Estatísticas de jogadores não capturadas" />
          ))}
      </section>
      <MatchSheet m={open} onClose={() => setOpen(null)} />
    </div>
  );
}
