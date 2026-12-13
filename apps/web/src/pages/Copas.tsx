import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Loading, useApp } from '../ui';

type M = { sm_fix_id: number; comp_name: string; round_name: string | null; match_date: string | null; home_id: string; away_id: string; home_name: string; away_name: string; home_score: number | null; away_score: number | null; home_pen: number | null; away_pen: number | null; played: boolean; note: string | null };
type Comp = { name: string; type: string; matches: M[] };
const LABEL: Record<string, string> = { leaguecup: 'Copa da liga', smfacup: 'Copa SMFA', supercup: 'Super Copa SMFA' };

/** Copas da liga e copas SMFA com os clubes da liga: próximos jogos e resultados. */
export function Copas() {
  const { league, view } = useApp();
  const d = useAsync(() => api<{ comps: Comp[] }>(`/leagues/${league.id}/cups`), [league.id]);
  const coach = (id: string) => view?.coaches.find((c) => c.smClubId === id)?.name ?? null;
  if (d.error) return <ErrorBox error={d.error} retry={d.reload} />;
  if (d.loading && !d.data) return <Loading lines={4} />;
  const comps = d.data?.comps ?? [];
  if (!comps.length) return <div className="wrap"><Empty title="Nenhuma copa capturada ainda">Abra a página da copa no Soccer Manager e sincronize (favorito ou navegador do app). Os jogos dos clubes da liga aparecem aqui.</Empty></div>;
  const row = (m: M) => (
    <div key={m.sm_fix_id} className="cp-row">
      <span className="cp-side"><img src={`/crests/${m.home_id}.png`} alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} /><span><b>{m.home_name}</b>{coach(m.home_id) && <small>@{coach(m.home_id)}</small>}</span></span>
      <span className="cp-score">{m.played ? `${m.home_score} × ${m.away_score}` : '×'}{m.played && m.home_pen !== null && <small>pên. {m.home_pen}–{m.away_pen}</small>}</span>
      <span className="cp-side r"><span><b>{m.away_name}</b>{coach(m.away_id) && <small>@{coach(m.away_id)}</small>}</span><img src={`/crests/${m.away_id}.png`} alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} /></span>
    </div>
  );
  return (
    <div className="wrap stack">
      {comps.map((c) => {
        const next = c.matches.filter((m) => !m.played).sort((a, b) => (a.match_date ?? '').localeCompare(b.match_date ?? ''));
        const done = c.matches.filter((m) => m.played).sort((a, b) => (b.match_date ?? '').localeCompare(a.match_date ?? ''));
        const groups = (list: M[]) => [...new Map(list.map((m) => [`${m.round_name ?? ''}|${m.match_date ?? ''}`, list.filter((x) => x.round_name === m.round_name && x.match_date === m.match_date)])).entries()];
        return (
          <section key={c.name} className="card stack">
            <div><span className="bl-kick">{LABEL[c.type] ?? 'Copa'}</span><h2 className="h2" style={{ margin: '6px 0 0' }}>{c.name}</h2></div>
            {next.length > 0 && groups(next).map(([k, ms]) => <div key={k} className="stack" style={{ gap: 6 }}><div className="cp-round">Próximo · {ms[0]!.round_name ?? ''}{ms[0]!.match_date ? ` · ${fmtDate(ms[0]!.match_date)}` : ''}</div>{ms.map(row)}</div>)}
            {done.length > 0 && groups(done).map(([k, ms]) => <div key={k} className="stack" style={{ gap: 6 }}><div className="cp-round">{ms[0]!.round_name ?? 'Resultado'}{ms[0]!.match_date ? ` · ${fmtDate(ms[0]!.match_date)}` : ''}</div>{ms.map(row)}</div>)}
          </section>
        );
      })}
    </div>
  );
}
