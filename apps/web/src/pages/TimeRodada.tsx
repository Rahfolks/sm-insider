import { useState } from 'react';
import { api, go, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type G = 'GK' | 'DEF' | 'MID' | 'ATT';
type P = { photo?: string | null; sm_player_id: number; sm_club_id: string; name: string; pos_group: G; rating: number; minutes: number; goals: number; assists: number; mom: boolean; team_goals: number; opp_goals: number; nota: number; club: string; coach: string | null; opp: string };
type Data = { round: number; games: number; formation: string | null; team: P[]; craque: P; bagre: P | null; fiasco: P[]; candidates: P[]; topClub: { smClubId: string; players: number; club: string; coach: string | null } | null; rounds: number[] };

const chip = (p: P, craque = false) => (
  <div key={p.sm_player_id} className={`tr-chip${craque ? ' gold' : ''}`}>
    <span className="tr-n" title="Nota na partida">nota {p.rating}</span>
    <span className="tr-face">
      <img
        src={`https://cdn.soccerwiki.org/images/player/${p.photo ?? `${p.sm_player_id}.png`}`}
        alt={p.name}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={(e) => {
          const el = e.currentTarget as HTMLImageElement;
          if (el.dataset.f === '1') el.src = `/crests/${p.sm_club_id}.png`;
          else if (!p.photo && el.src.endsWith('.png')) { el.dataset.f = '1'; el.src = el.src.replace(/\.png$/, '.jpg'); }
          else { el.dataset.f = '1'; el.src = `/crests/${p.sm_club_id}.png`; }
        }}
      />
      <img className="tr-crest" src={`/crests/${p.sm_club_id}.png`} alt="" />
    </span>
    <b>{p.name.split(' ').slice(-1)[0]}</b>
    <small>{p.goals ? `${'⚽'.repeat(Math.min(p.goals, 3))} ` : ''}{p.assists ? `${p.assists}A ` : ''}{p.mom ? '⭐' : ''}</small>
  </div>
);
const stat = (p: P) => `${p.club}${p.coach ? ` · @${p.coach}` : ''} · nota ${p.rating}${p.goals ? ` · ${p.goals} gol${p.goals > 1 ? 's' : ''}` : ''}${p.assists ? ` · ${p.assists} assist.` : ''}${p.mom ? ' · craque da partida' : ''} · ${p.team_goals}×${p.opp_goals} vs ${p.opp}`;

/** Time da Rodada: melhor 11 pelas notas do SM com bônus, craque, técnico da rodada e o bagre. */
export function TimeRodada() {
  const { league } = useApp();
  const toast = useToast();
  const [round, setRound] = useState<number | undefined>(undefined);
  // ligas com Champions e Europa League: time e craque por divisão, cada um com a arte do seu tema
  const themed = league.branding?.theme === 'ucl';
  const [div, setDiv] = useState<'1' | '2' | ''>(themed ? '1' : '');
  const qs = [round ? `round=${round}` : '', div ? `division=${div}` : ''].filter(Boolean).join('&');
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/rodada-awards${qs ? `?${qs}` : ''}`), [league.id, round, div]);
  const [bagre, setBagre] = useState(true);
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ id: string; body: string; art: string | null; edited?: boolean; label?: string } | null>(null);
  const [busyC, setBusyC] = useState(false);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const montar = async () => {
    if (!d.data) return;
    setBusy(true);
    try {
      setOut(await api(`/leagues/${league.id}/rodada-awards/post`, { method: 'POST', body: { round: d.data.round, bagre, art: true, ...(div ? { division: div } : {}) } }));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const craqueArte = async () => {
    if (!d.data) return;
    setBusyC(true);
    try {
      const r = await api<{ id: string; body: string; art: string | null }>(`/leagues/${league.id}/rodada-awards/craque-card`, { method: 'POST', body: { round: d.data.round, ...(div ? { division: div } : {}) } });
      setOut({ ...r, label: 'Craque da Rodada' });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusyC(false);
    }
  };
  const enviar = async () => {
    if (!out) return;
    const lbl = out.label ?? 'Time da Rodada';
    try {
      await approveWithEdits(out.id, lbl, out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: lbl, body: out.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: out.label ? 'craque_rodada_card' : 'time_rodada', name: lbl }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap stack">
      <header className="sec-head">
        <div>
          <p className="kicker">Time da Rodada</p>
          <h1 className="sec-title">Os 11 que jogaram de verdade</h1>
          <p className="sm muted" style={{ margin: 0 }}>Fotos do Soccer Manager só aqui na tela; na arte do grupo cada um vira uma camisa nas cores do clube. Notas das partidas no Soccer Manager. Gol (zagueiro vale mais), assistência, craque da partida e jogo sem sofrer gol dão bônus; cartão tira. O app testa as formações e fica com a mais forte.</p>
        </div>
        {themed && (
          <div className="chips">
            <button className={div === '1' ? 'on' : ''} onClick={() => { setDiv('1'); setOut(null); }}>🔵 Champions League</button>
            <button className={div === '2' ? 'on' : ''} onClick={() => { setDiv('2'); setOut(null); }}>🟠 Europa League</button>
          </div>
        )}
        {d.data && d.data.rounds.length > 1 && (
          <div className="chips">{d.data.rounds.slice(0, 6).map((r) => <button key={r} className={d.data!.round === r ? 'on' : ''} onClick={() => setRound(r)}>R{r}</button>)}</div>
        )}
      </header>
      {d.error && <ErrorBox error={d.error} retry={d.reload} />}
      {d.loading && !d.data ? <Loading lines={6} /> : d.data && (
        <div className="grid">
          <section className="card c7">
            <h2 className="h2">Rodada {d.data.round} · {d.data.formation} <span className="muted sm">({d.data.games} jogos)</span></h2>
            <div className="tr-pitch">
              {(['ATT', 'MID', 'DEF', 'GK'] as G[]).map((g) => <div key={g} className="tr-line">{d.data!.team.filter((p) => p.pos_group === g).map((p) => chip(p, p.sm_player_id === d.data!.craque.sm_player_id))}</div>)}
            </div>
          </section>
          <section className="card c5 stack">
            <div className="tr-award gold"><span>🏆 Craque da rodada · Nota Donos {String(d.data.craque.nota).replace('.', ',')}</span><b>{d.data.craque.name}</b><small>{stat(d.data.craque)}</small></div>
            <button className="btn" disabled={busyC} onClick={craqueArte}>{busyC ? <span className="spin" /> : '🏆 Arte do Craque da Rodada'}</button>
            {d.data.topClub && d.data.topClub.players >= 2 && <div className="tr-award"><span>🧠 Técnico da rodada</span><b>{d.data.topClub.coach ? `@${d.data.topClub.coach}` : d.data.topClub.club}</b><small>{d.data.topClub.club} emplacou {d.data.topClub.players} no time</small></div>}
            {d.data.bagre && <div className="tr-award bad"><span>🐟 Bagre da rodada</span><b>{d.data.bagre.name}</b><small>{stat(d.data.bagre)}</small></div>}
            <label className="check"><input type="checkbox" checked={bagre} onChange={(e) => setBagre(e.target.checked)} /> Incluir o Bagre no post</label>
            <button className="btn pri" disabled={busy} onClick={montar}>{busy ? <span className="spin" /> : '⭐ Montar post do Time da Rodada'}</button>
            <div className="sm muted">Candidatos ao Craque (votação): {d.data.candidates.map((c) => `${c.name} (${c.rating})`).join(', ')}</div>
            <button className="btn" onClick={() => go('criar/craque')}>🗳️ Abrir votação do Craque com esses 4</button>
          </section>
        </div>
      )}
      {!d.loading && !d.data && !d.error && <Empty title="Sem notas ainda">Sincronize com o Soccer Manager: os relatórios das partidas vêm junto.</Empty>}

      <Sheet open={!!out && !publishing} onClose={() => setOut(null)}>
        {out && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}>{out.label ? `🏆 ${out.label}` : '⭐ Time da Rodada'}</h2>
            {out.art && <img className="bl-art" src={out.art} alt={`Arte: ${out.label ?? 'Time da Rodada'}`} style={{ width: '100%', maxWidth: 540, height: 'auto', display: 'block' }} />}
            {out.art && (
              <button
                className="btn sm"
                style={{ marginTop: 8 }}
                onClick={async () => {
                  // baixa a arte em PNG (a URL assinada é de outro domínio, então passa por um blob)
                  try {
                    const blob = await (await fetch(out.art!)).blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${(out.label ?? 'Selecao da Rodada').replace(/[^\p{L}\p{N} _-]/gu, '')} R${d.data?.round ?? ''}.png`;
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                    setTimeout(() => URL.revokeObjectURL(url), 2000);
                  } catch {
                    window.open(out.art!, '_blank');
                  }
                }}
              >⬇️ Baixar PNG</button>
            )}
            <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
            <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
          </>
        )}
      </Sheet>
      <Sheet open={!!publishing} onClose={() => { setPublishing(null); setOut(null); }}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar {publishing.title}</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setOut(null); toast(`${publishing.title} enviado.`); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
