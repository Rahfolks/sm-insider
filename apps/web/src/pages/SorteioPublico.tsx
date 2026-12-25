import { useEffect, useRef, useState } from 'react';
import { API_URL } from '../lib';

type Club = { name: string; smClubId: string; drawn: boolean };
type Pick = { n: number; pot: number; coachId: string; coach: string; club: string; smClubId: string; division: 1 | 2 };
type Data = {
  theme: string | null;
  title: string; status: 'draft' | 'locked' | 'done'; total: number; revealed: number; nextIn: number | null;
  pots: Club[][]; coaches: Array<{ name: string; drawn: boolean; me: boolean }>; picks: Pick[];
  me: { name: string; pick: Pick | null } | null; commit: string | null; seed: string | null; verified: boolean | null; rules?: string[]; configHash?: string | null; published?: boolean; verify?: unknown;
};

const crest = (id: string) => `/crests/${id}.png`;
const DIV = { 1: 'Divisão 1 · Champions League', 2: 'Divisão 2 · Europa League' } as const;

/** Página pública do sorteio: o técnico abre o link dele e acompanha as bolinhas abrindo ao vivo. */
export function SorteioPublico({ token }: { token: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [stage, setStage] = useState<'coach' | 'club' | null>(null);
  const seen = useRef<number | null>(null);
  const [show, setShow] = useState<Pick | null>(null);

  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const r = await fetch(`${API_URL}/public/sorteio/${token}`);
        const j = await r.json();
        if (!r.ok) throw new Error(j.message ?? 'Link inválido.');
        if (!alive) return;
        setD(j as Data);
        setErr('');
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
      if (alive) timer = window.setTimeout(tick, 2000);
    };
    void tick();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [token]);

  // animação da bolinha nova: primeiro o técnico, depois o clube
  useEffect(() => {
    if (!d) return;
    if (seen.current === null) { seen.current = d.revealed; setShow(d.picks.at(-1) ?? null); return; }
    if (d.revealed > seen.current) {
      seen.current = d.revealed;
      const p = d.picks.at(-1)!;
      setShow(p);
      setStage('coach');
      const t1 = window.setTimeout(() => setStage('club'), 1600);
      const t2 = window.setTimeout(() => setStage(null), 4200);
      return () => { window.clearTimeout(t1); window.clearTimeout(t2); };
    }
    if (d.revealed < seen.current) { seen.current = d.revealed; setShow(d.picks.at(-1) ?? null); }
  }, [d]);

  if (err && !d) return <div className="sp"><div className="sp-wrap"><div className="sp-card sp-center"><h2>Ops</h2><p>{err}</p></div></div></div>;
  if (!d) return <div className="sp"><div className="sp-wrap"><div className="sp-card sp-center"><span className="spin" /></div></div></div>;

  const pot = show?.pot ?? (d.picks.length ? d.picks.at(-1)!.pot : 1);
  const div = (k: 1 | 2) => d.picks.filter((p) => p.division === k);
  const mine = d.me?.pick ?? null;

  return (
    <div className={`sp ${d.theme === 'ucl' ? 'ucl' : ''}`}>
      <div className="sp-wrap">
        <header className="sp-head">
          <img src={d.theme === 'ucl' ? '/brand/ucl-icon.png' : '/icon-v2-192.png'} alt="" className="sp-logo" />
          <div>
            <div className="sp-kick">SORTEIO OFICIAL</div>
            <h1>{d.title}</h1>
          </div>
        </header>

        {d.me && (
          <div className={`sp-me ${mine ? 'got' : ''}`}>
            <div className="sp-me-l">Seu link · <b>{d.me.name}</b></div>
            {mine ? (
              <div className="sp-me-pick">
                <img src={crest(mine.smClubId)} alt="" />
                <div><div className="sp-me-club">{mine.club}</div><div className="sp-me-div">{DIV[mine.division]} · Pote {mine.pot}</div></div>
              </div>
            ) : (
              <div className="sp-me-wait">{d.status === 'draft' ? 'O sorteio ainda não começou. Deixa essa página aberta.' : 'Sua bolinha ainda não saiu. Segura o coração.'}</div>
            )}
          </div>
        )}

        <section className="sp-stage">
          {d.status === 'draft' && <div className="sp-idle"><div className="sp-ball big" /><p>Aguardando o sorteio começar</p></div>}
          {d.status !== 'draft' && !show && <div className="sp-idle"><div className="sp-ball big" /><p>Potes lacrados. A primeira bolinha sai já já.</p></div>}
          {show && (
            <div className={`sp-reveal ${stage ?? 'done'}`} key={show.n}>
              <div className="sp-n">{show.division === 1 ? 'Champions League' : 'Europa League'} · Pote {show.pot} · Bolinha {show.n} de {d.total}</div>
              <div className="sp-coach">{show.coach}</div>
              <div className="sp-arrow">vai treinar o</div>
              <div className="sp-club">
                <div className="sp-ball open"><img src={crest(show.smClubId)} alt="" /></div>
                <div className="sp-club-n">{show.club}</div>
              </div>
              <div className={`sp-div d${show.division}`}>{DIV[show.division]}</div>
            </div>
          )}
          {d.status === 'locked' && d.nextIn !== null && <div className="sp-next">Próxima bolinha em {Math.ceil(d.nextIn / 1000)}s</div>}
          {d.status === 'done' && <div className="sp-next">Sorteio encerrado</div>}
        </section>

        <section className="sp-pots">
          {d.pots.map((p, i) => (
            <div key={i} className={`sp-pot ${i + 1 === pot && d.status === 'locked' ? 'on' : ''}`}>
              <div className="sp-pot-h">Pote {i + 1}</div>
              <div className="sp-balls">
                {p.map((c) => (
                  <div key={c.smClubId} className={`sp-slot ${c.drawn ? 'out' : ''}`} title={c.name}>
                    <img src={crest(c.smClubId)} alt={c.name} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section className="sp-divs">
          {([1, 2] as const).map((k) => (
            <div key={k} className={`sp-col d${k}`}>
              <h3>{DIV[k]}</h3>
              {div(k).length === 0 && <p className="sp-empty">Ninguém ainda</p>}
              {div(k).map((p) => (
                <div key={p.n} className={`sp-row ${d.me && p.coachId === mine?.coachId ? 'me' : ''}`}>
                  <img src={crest(p.smClubId)} alt="" />
                  <div><b>{p.club}</b><span>{p.coach}</span></div>
                  <em>P{p.pot}</em>
                </div>
              ))}
            </div>
          ))}
        </section>

        <section className="sp-wait">
          <h3>Ainda na urna</h3>
          <div className="sp-names">
            {d.coaches.filter((c) => !c.drawn).map((c) => <span key={c.name} className={c.me ? 'me' : ''}>{c.name}</span>)}
            {d.coaches.every((c) => c.drawn) && <span>Todo mundo já saiu</span>}
          </div>
        </section>

        {!!d.rules?.length && (
          <section className="sp-card" style={{ marginTop: 12 }}>
            <div className="sp-kick">📋 CONDIÇÕES DO SORTEIO</div>
            {d.rules.map((r) => <p key={r} style={{ margin: '6px 0 0' }}>{r}</p>)}
            <p className="muted" style={{ margin: '8px 0 0', fontSize: 13 }}>Fora essas condições, tudo é sorteado ao acaso. Potes, técnicos e condições foram registrados e entram no código lacrado antes da primeira bolinha.</p>
            {d.commit && <p style={{ margin: '10px 0 0' }}>🔐 Código lacrado antes da primeira bolinha.</p>}
            {d.status === 'done' && d.verified && <p style={{ margin: '4px 0 0' }}>✅ Conferido: o resultado é exatamente o que foi lacrado antes do sorteio.</p>}
          </section>
        )}

        {d.commit && (
          <footer className="sp-seal">
            <div>🔐 Código lacrado antes da primeira bolinha</div>
            <code>{d.commit}</code>
            {d.status === 'done' && d.seed && (
              <p>{d.verified ? '✅ Conferido: o resultado é exatamente o que foi lacrado antes do sorteio.' : '⚠️ O código não bateu.'} Semente revelada: <code>{d.seed}</code></p>
            )}
            {d.configHash && <p style={{ margin: '6px 0 0' }}>Configuração registrada: <code>{d.configHash}</code></p>}
            {d.status !== 'done' && <p>O resultado já está guardado e não pode mais mudar. No fim, a semente aparece aqui e o app confere que bate com esse código.</p>}
            {d.status === 'done' && !!d.verify && (
              <p><button className="lnk" onClick={() => { const blob = new Blob([JSON.stringify(d.verify, null, 2)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'conferencia-sorteio.json'; a.click(); }}>⬇️ Baixar dados para conferência</button> · SHA-256 da configuração = código de configuração; SHA-256 de resultado|semente|configuração = código lacrado.</p>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}
