import { useEffect, useRef, useState } from 'react';
import { API_URL } from '../lib';

type Club = { name: string; smClubId: string; drawn: boolean };
type Pick = { n: number; pot: number; coachId: string; coach: string; club: string; smClubId: string; division: 1 | 2 };
type Data = {
  theme: string | null;
  title: string; status: 'draft' | 'locked' | 'done'; total: number; revealed: number; nextIn: number | null;
  pots: Club[][]; coaches: Array<{ name: string; drawn: boolean; me: boolean }>; picks: Pick[];
  me: { name: string; pick: Pick | null } | null; commit: string | null; seed: string | null; verified: boolean | null; configHash?: string | null; published?: boolean; unchanged?: boolean | null; verify?: unknown; rules?: string[];
};

const crest = (id: string) => `/crests/${id}.png`;
const DIV = { 1: 'Divisão 1 · Champions League', 2: 'Divisão 2 · Europa League' } as const;

/** Página pública do sorteio: o técnico abre o link dele e acompanha as bolinhas abrindo ao vivo. */
/** Aba do navegador com a marca da liga do sorteio (Champions League), não a do app. */
function useBrandTab(d: Data | null) {
  useEffect(() => {
    if (!d) return;
    const ucl = d.theme === 'ucl';
    document.title = ucl ? `${d.title.replace(/^TESTE · /, '')} · Champions League` : d.title;
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const touch = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
    if (ucl) {
      if (icon) icon.href = '/brand/ucl-icon.png';
      if (touch) touch.href = '/brand/ucl-icon.png';
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#020c2a');
      document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', 'Champions League');
    }
  }, [d?.theme, d?.title]);
}

export function SorteioPublico({ token }: { token: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  const [stage, setStage] = useState<'coach' | 'club' | null>(null);
  const seen = useRef<number | null>(null);
  const [show, setShow] = useState<Pick | null>(null);
  useBrandTab(d);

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

        <div className="sp-seed-leg">★ Cabeça de chave de cada pote</div>
        <section className="sp-pots">
          {d.pots.map((p, i) => (
            <div key={i} className={`sp-pot ${i + 1 === pot && d.status === 'locked' ? 'on' : ''}`}>
              <div className="sp-pot-h">Pote {i + 1}</div>
              {p[0] && <div className="sp-pot-seed">★ {p[0].name}</div>}
              <div className="sp-balls">
                {p.map((c, j) => (
                  <div key={c.smClubId} className={`sp-slot ${c.drawn ? 'out' : ''} ${j === 0 ? 'seed' : ''}`} title={j === 0 ? `${c.name} · cabeça de chave` : c.name}>
                    <img src={crest(c.smClubId)} alt={c.name} />
                    {j === 0 && <span className="sp-seed" aria-label="cabeça de chave">★</span>}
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

        {/* etapas do sorteio: cada linha só aparece quando a etapa de fato terminou */}
        {d.status !== 'draft' && (
          <div className="sp-steps">
            {d.commit && <div className="sp-integ-row">🔒 Configuração do sorteio registrada.</div>}
            {d.status === 'done' && <div className="sp-integ-row">🛡️ Distribuição dos clubes concluída.</div>}
            {d.status === 'done' && <div className="sp-integ-row">✅ Sorteio finalizado. Resultados disponíveis para consulta.</div>}
          </div>
        )}
      </div>
    </div>
  );
}

/** Integridade do sorteio: só os indicadores que a auditoria de fato confirma. */

/** Página separada de verificação: dados técnicos, condições do sorteio e download para conferência. */
export function SorteioVerificacao({ token }: { token: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState('');
  useBrandTab(d);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await fetch(`${API_URL}/public/sorteio/${token}`);
        const j = await r.json();
        if (!r.ok) throw new Error(j.message ?? 'Link inválido.');
        if (alive) setD(j as Data);
      } catch (e) {
        if (alive) setErr((e as Error).message);
      }
    })();
    return () => { alive = false; };
  }, [token]);
  if (err) return <div className="sp"><div className="sp-wrap"><div className="sp-card sp-center"><h2>Ops</h2><p>{err}</p></div></div></div>;
  if (!d) return <div className="sp"><div className="sp-wrap"><div className="sp-card sp-center"><span className="spin" /></div></div></div>;
  const done = d.status === 'done';
  const baixar = () => {
    const blob = new Blob([JSON.stringify(d.verify, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'conferencia-sorteio.json';
    a.click();
  };
  return (
    <div className={`sp ${d.theme === 'ucl' ? 'ucl' : ''}`}>
      <div className="sp-wrap">
        <header className="sp-head">
          <img src={d.theme === 'ucl' ? '/brand/ucl-icon.png' : '/icon-v2-192.png'} alt="" className="sp-logo" />
          <div>
            <div className="sp-kick">VERIFICAÇÃO DO SORTEIO</div>
            <h1 className="sp-title">{d.title}</h1>
          </div>
        </header>
        <section className="sp-seal sp-integ sp-verif">
          <div className="sp-kick">STATUS</div>
          <div className="sp-integ-row">{d.commit ? '🔒 Sorteio lacrado antes do início.' : '⏳ Aguardando o lacre.'}</div>
          <div className="sp-integ-row">{d.unchanged === true ? '🛡️ Nenhuma alteração após o lacre.' : d.unchanged === false ? '⚠️ A configuração mudou depois do lacre.' : '⏳ Verificação de alterações pendente.'}</div>
          <div className="sp-integ-row">{done ? (d.verified === true ? '✅ Integridade verificada. Os dados conferem com o lacre original.' : d.verified === false ? '⚠️ Os dados não conferem com o lacre.' : '⏳ Validando…') : '⏳ A conferência do resultado acontece quando a última bolinha sair.'}</div>
        </section>
        {!!d.rules?.length && (
          <section className="sp-seal sp-integ sp-verif">
            <div className="sp-kick">CONDIÇÕES DO SORTEIO</div>
            {d.rules.map((r) => <p key={r} style={{ margin: 0 }}>📋 {r}</p>)}
          </section>
        )}
        <section className="sp-seal sp-integ sp-verif">
          <div className="sp-kick">DADOS TÉCNICOS</div>
          <p>Código lacrado (SHA-256 de resultado|semente|configuração):<br /><code>{d.commit ?? '-'}</code></p>
          {d.configHash && <p>Configuração registrada (SHA-256 de técnicos, clubes, potes e condições):<br /><code>{d.configHash}</code></p>}
          {done && d.seed ? <p>Semente revelada:<br /><code>{d.seed}</code></p> : <p>A semente é revelada quando a última bolinha sair. Aí qualquer um refaz a conta e confere.</p>}
          {done && !!d.verify && <button className="sp-integ-btn" onClick={baixar}>⬇️ Baixar dados completos para conferência</button>}
        </section>
        <a className="sp-integ-back" href={`#sorteio/${token}`}>← Voltar ao sorteio</a>
      </div>
    </div>
  );
}
