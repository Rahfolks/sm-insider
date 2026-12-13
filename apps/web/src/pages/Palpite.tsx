import { useEffect, useState } from 'react';
import { API_URL } from '../lib';

type Coach = { id: string; name: string; club: string; smClubId: string; claimed: boolean; picked: boolean };
type M = {
  matchId: string; home: string; away: string; homeId: string; awayId: string; date: string | null; homePos: number | null; awayPos: number | null;
  homeCoach: string | null; awayCoach: string | null; locked: boolean; result: { h: number; a: number } | null; mine: { h: number; a: number } | null;
  all: Array<{ name: string; h: number; a: number }>; count: number;
};
type Data = { division: string; round: number; title: string; me: { id: string; name: string } | null; coaches: Coach[]; matches: M[] };

const deviceId = () => {
  try {
    let d = localStorage.getItem('bolao-device');
    if (!d) {
      d = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('bolao-device', d);
    }
    return d;
  } catch {
    return '';
  }
};

async function call<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`${API_URL}${path}`, { method: body ? 'POST' : 'GET', headers: { 'x-device': deviceId(), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { message?: string; error?: string }).message ?? (j as { error?: string }).error ?? 'Não deu certo. Tente de novo.');
  return j as T;
}

const pts = (p: { h: number; a: number }, r: { h: number; a: number }) => (p.h === r.h && p.a === r.a ? 3 : Math.sign(p.h - p.a) === Math.sign(r.h - r.a) ? 1 : 0);
const fmt = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().slice(0, 2).join('/') : '');

/** Página pública do Bolão: o técnico escolhe quem é e crava o placar de cada jogo. */
export function Palpite({ token }: { token: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [score, setScore] = useState<Record<string, { h: string; a: string }>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [pick, setPick] = useState('');

  const load = async () => {
    try {
      const r = await call<Data>(`/public/bolao/${encodeURIComponent(token)}`);
      setD(r);
      setScore(Object.fromEntries(r.matches.map((m) => [m.matchId, { h: m.mine ? String(m.mine.h) : '', a: m.mine ? String(m.mine.a) : '' }])));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const entrar = async () => {
    if (!pick) return;
    setBusy(true);
    setMsg('');
    try {
      await call(`/public/bolao/${encodeURIComponent(token)}/claim`, { coachId: pick, device: deviceId() });
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const salvar = async () => {
    if (!d) return;
    const picks = d.matches
      .filter((m) => !m.locked && score[m.matchId]?.h !== '' && score[m.matchId]?.a !== '')
      .map((m) => ({ matchId: m.matchId, h: Number(score[m.matchId]!.h), a: Number(score[m.matchId]!.a) }));
    if (!picks.length) {
      setMsg('Preencha o placar de pelo menos um jogo.');
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const r = await call<{ saved: number; closed: number }>(`/public/bolao/${encodeURIComponent(token)}/picks`, { device: deviceId(), picks });
      setMsg(`✅ ${r.saved} palpite${r.saved === 1 ? '' : 's'} salvo${r.saved === 1 ? '' : 's'}. Dá para mudar até sair o resultado.${r.closed ? ` ${r.closed} jogo(s) já tinham fechado.` : ''}`);
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const set = (id: string, side: 'h' | 'a', v: string) => setScore({ ...score, [id]: { ...(score[id] ?? { h: '', a: '' }), [side]: v.replace(/\D/g, '').slice(0, 2) } });

  return (
    <div className="pp">
      <header className="pp-top">
        <img src="/logo-160.png" width="64" height="64" alt="" />
        <div><b>DONOS DA BOLA</b><span>Bolão da Rodada</span></div>
      </header>
      {err && <div className="pp-card pp-err">{err}</div>}
      {!d && !err && <div className="pp-card">Carregando…</div>}
      {d && (
        <>
          <section className="pp-hero">
            <span className="pp-kicker">Rodada {d.round} · {d.division}</span>
            <h1>{d.title}</h1>
            <p>Placar exato vale <b>3 pontos</b>, acertar o vencedor ou o empate vale <b>1</b>. Os palpites fecham quando sai o resultado, e só aí todo mundo vê o de todo mundo.</p>
          </section>

          {!d.me ? (
            <section className="pp-card">
              <h2>Quem é você?</h2>
              <p className="pp-sm">Escolha seu nome uma vez. Este aparelho fica ligado a você.</p>
              <div className="pp-coaches">
                {d.coaches.map((c) => (
                  <button key={c.id} className={pick === c.id ? 'on' : ''} disabled={c.claimed} onClick={() => setPick(c.id)}>
                    <img src={`/crests/${c.smClubId}.png`} alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} />
                    <span><b>{c.name}</b><small>{c.club}{c.claimed ? ' · já entrou' : ''}</small></span>
                  </button>
                ))}
              </div>
              <button className="pp-btn" disabled={!pick || busy} onClick={entrar}>{busy ? 'Entrando…' : 'Sou eu, quero palpitar'}</button>
              {msg && <p className="pp-msg">{msg}</p>}
            </section>
          ) : (
            <>
              <p className="pp-me">Palpitando como <b>@{d.me.name}</b></p>
              {d.matches.map((m) => {
                const s = score[m.matchId] ?? { h: '', a: '' };
                return (
                  <section key={m.matchId} className={`pp-match${m.locked ? ' locked' : ''}`}>
                    <div className="pp-meta">{fmt(m.date)}{m.locked ? (m.result ? ' · encerrado' : ' · palpites fechados') : ` · ${m.count} palpite${m.count === 1 ? '' : 's'}`}</div>
                    <div className="pp-row">
                      <div className="pp-team">
                        <img src={`/crests/${m.homeId}.png`} alt="" />
                        <b>{m.home}</b>
                        <small>{m.homePos ? `${m.homePos}º` : ''}{m.homeCoach ? ` · @${m.homeCoach}` : ''}</small>
                      </div>
                      <div className="pp-score">
                        {m.locked ? (
                          <span className="pp-final">{m.result ? `${m.result.h} × ${m.result.a}` : '× '}</span>
                        ) : (
                          <>
                            <input inputMode="numeric" aria-label={`Gols do ${m.home}`} value={s.h} onChange={(e) => set(m.matchId, 'h', e.target.value)} />
                            <i>×</i>
                            <input inputMode="numeric" aria-label={`Gols do ${m.away}`} value={s.a} onChange={(e) => set(m.matchId, 'a', e.target.value)} />
                          </>
                        )}
                      </div>
                      <div className="pp-team">
                        <img src={`/crests/${m.awayId}.png`} alt="" />
                        <b>{m.away}</b>
                        <small>{m.awayPos ? `${m.awayPos}º` : ''}{m.awayCoach ? ` · @${m.awayCoach}` : ''}</small>
                      </div>
                    </div>
                    {m.locked && m.mine && <div className="pp-mine">Seu palpite: {m.mine.h} × {m.mine.a}{m.result ? ` · ${pts(m.mine, m.result)} pt` : ''}</div>}
                    {m.locked && m.all.length > 0 && (
                      <div className="pp-all">
                        {m.all.map((p) => <span key={p.name} className={m.result && pts(p, m.result) === 3 ? 'exact' : ''}>@{p.name} {p.h}×{p.a}</span>)}
                      </div>
                    )}
                  </section>
                );
              })}
              {d.matches.some((m) => !m.locked) && <button className="pp-btn" disabled={busy} onClick={salvar}>{busy ? 'Salvando…' : 'Salvar meus palpites'}</button>}
              {msg && <p className="pp-msg">{msg}</p>}
              <section className="pp-card">
                <h2>Quem já palpitou</h2>
                <div className="pp-who">
                  {d.coaches.map((c) => <span key={c.id} className={c.picked ? 'ok' : ''}>{c.picked ? '✅' : '⏳'} {c.name}</span>)}
                </div>
              </section>
            </>
          )}
        </>
      )}
      <footer className="pp-foot">@donosdabola · sem dinheiro, só resenha</footer>
    </div>
  );
}
