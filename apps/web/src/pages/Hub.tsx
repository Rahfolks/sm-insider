import { useMemo, useState } from 'react';
import { ago, api, useAsync } from '../lib';
import { Empty, ErrorBox, Loading, useApp } from '../ui';

type Liga = { smClubId: string; club: string; coachId: string | null; coach: string | null; position: number | null; division: string | null };
type M = { id: number; comp: string; utcDate: string; status: string; matchday: number | null; home: string; away: string; homeGoals: number | null; awayGoals: number | null; homeCrest?: string | null; awayCrest?: string | null; homeLiga: Liga | null; awayLiga: Liga | null; compName?: string; emblem?: string | null };
type Row = { position: number; team: string; points: number; played: number; won?: number; draw?: number; lost?: number; gd?: number; crest?: string | null; liga: Liga | null };
type News = { id: string; title: string; url: string | null; source: string | null; at: string; image: string | null; links: Liga[]; market: boolean };
type Comp = { code: string; name: string; short: string; emblem: string | null; live: M[]; results: M[]; upcoming: M[]; table: Row[]; news: News[] };
type HubData = { configured: boolean; fetchedAt: string | null; error: string | null; strip: M[]; comps: Comp[]; others: News[]; channels?: Array<{ name: string; items: News[] }> };

const hora = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const dia = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  const tomorrow = new Date(today.getTime() + 864e5).toDateString() === d.toDateString();
  return same ? 'Hoje' : tomorrow ? 'Amanhã' : d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
};
const live = (m: M) => ['IN_PLAY', 'PAUSED'].includes(m.status);
const done = (m: M) => m.status === 'FINISHED';

function Crest({ src, alt, size = 22 }: { src?: string | null; alt: string; size?: number }) {
  if (!src) return <span className="hb-crest ph" style={{ width: size, height: size }} aria-hidden>{alt.slice(0, 1)}</span>;
  return <img className="hb-crest" src={src} alt="" width={size} height={size} loading="lazy" referrerPolicy="no-referrer" />;
}
function LigaTag({ l }: { l: Liga }) {
  return <span className="hb-liga" title={`Na liga: ${l.club}${l.position ? `, ${l.position}º da ${l.division}` : ''}`}>👑 {l.coach ?? l.club}</span>;
}

/** Central › Campeonatos: notícias, placares e tabela no estilo das páginas de esporte. */
export function Hub({ onPoll, busy }: { onPoll: (key: string, title: string) => void; busy: string }) {
  const { league } = useApp();
  const d = useAsync(() => api<HubData>(`/leagues/${league.id}/hub`), [league.id]);
  const [sel, setSel] = useState<string>('');
  const comps = d.data?.comps ?? [];
  const cur = comps.find((c) => c.code === sel) ?? null;
  const myClubs = useMemo(() => comps.flatMap((c) => c.table.filter((r) => r.liga).map((r) => ({ ...r, comp: c.short, emblem: c.emblem }))).sort((a, b) => (a.liga!.division ?? '').localeCompare(b.liga!.division ?? '') || (a.liga!.position ?? 99) - (b.liga!.position ?? 99)), [comps]);

  if (d.error) return <ErrorBox error={d.error} retry={d.reload} />;
  if (d.loading && !d.data) return <Loading lines={5} />;
  const h = d.data!;
  if (!h.configured) return <div className="real-note"><b>Campeonatos reais não conectados.</b> Falta a chave da football-data.org no servidor.</div>;

  const pollBtn = (key: string, title: string, label = 'Enquete') => (
    <button className="hb-poll" disabled={!!busy} onClick={(e) => { e.preventDefault(); e.stopPropagation(); onPoll(key, title); }}>
      {busy === key ? <span className="spin" /> : <>📊 {label}</>}
    </button>
  );
  const newsRow = (n: News, big = false) => (
    <article key={n.id} className={big ? 'hb-hero' : 'hb-row'}>
      <a className="hb-thumb" href={n.url ?? undefined} target="_blank" rel="noreferrer">
        {n.image ? <img src={n.image} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <span className="hb-thumb-ph">⚽</span>}
      </a>
      <div className="hb-txt">
        <a className="hb-title" href={n.url ?? undefined} target="_blank" rel="noreferrer">{n.title}</a>
        <div className="hb-meta">
          <span>{ago(n.at)}{n.source ? ` • ${n.source}` : ''}</span>
          {n.links.map((l) => <LigaTag key={l.smClubId} l={l} />)}
        </div>
        <div className="hb-acts">{pollBtn(`hubnews:${n.id}`, n.title, n.links.length ? 'Enquete com o técnico' : 'Enquete')}</div>
      </div>
    </article>
  );
  const matchRow = (m: M) => (
    <div key={m.id} className="hb-match">
      <div className="hb-mt">
        {[['home', m.home, m.homeCrest, m.homeGoals, m.homeLiga], ['away', m.away, m.awayCrest, m.awayGoals, m.awayLiga]].map(([k, name, crest, g, l]) => (
          <div key={k as string} className="hb-mteam">
            <Crest src={crest as string | null} alt={name as string} />
            <span className="hb-mname">{name as string}</span>
            {l ? <LigaTag l={l as Liga} /> : null}
            <b className="num">{done(m) || live(m) ? (g as number | null) ?? '' : ''}</b>
          </div>
        ))}
      </div>
      <div className="hb-mside">
        <span className={live(m) ? 'hb-live' : 'faint sm'}>{live(m) ? 'AO VIVO' : done(m) ? 'Final' : `${dia(m.utcDate)} ${hora(m.utcDate)}`}</span>
        {pollBtn(`rmatch:${m.id}`, `${m.home} × ${m.away}`, done(m) ? 'Discussão' : 'Palpite')}
      </div>
    </div>
  );
  const table = (c: Comp, rows = 20) => (
    <div className="hb-card">
      <div className="hb-card-h"><Crest src={c.emblem} alt={c.short} size={26} /><b>Classificação · {c.short}</b></div>
      {c.table.length ? (
        <div className="hb-tablewrap">
          <table className="hb-table">
            <thead><tr><th>#</th><th>Time</th><th>J</th><th>V</th><th>E</th><th>D</th><th>SG</th><th>PTS</th></tr></thead>
            <tbody>
              {c.table.slice(0, rows).map((r) => (
                <tr key={r.team} className={r.liga ? 'is-liga' : ''}>
                  <td className="num">{r.position}</td>
                  <td><span className="hb-tteam"><Crest src={r.crest} alt={r.team} size={18} />{r.team}{r.liga && <LigaTag l={r.liga} />}</span></td>
                  <td className="num">{r.played}</td><td className="num">{r.won ?? ''}</td><td className="num">{r.draw ?? ''}</td><td className="num">{r.lost ?? ''}</td>
                  <td className="num">{r.gd !== undefined ? (r.gd > 0 ? `+${r.gd}` : r.gd) : ''}</td><td className="num"><b>{r.points}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="sm faint" style={{ padding: '0 14px 14px' }}>Campeonato sem tabela de pontos corridos.</p>}
    </div>
  );

  return (
    <div className="hb">
      <nav className="hb-follow" aria-label="Campeonatos">
        <button className={!sel ? 'on' : ''} onClick={() => setSel('')}><span className="hb-circ">★</span><small>Tudo</small></button>
        {comps.map((c) => (
          <button key={c.code} className={sel === c.code ? 'on' : ''} onClick={() => setSel(c.code)}>
            <span className="hb-circ"><Crest src={c.emblem} alt={c.short} size={34} /></span><small>{c.short}</small>
          </button>
        ))}
      </nav>

      {h.strip.length > 0 && !cur && (
        <div className="hb-strip" aria-label="Placares">
          {h.strip.map((m) => (
            <div key={m.id} className="hb-sc">
              <div className="hb-sc-h"><Crest src={m.emblem} alt={m.compName ?? ''} size={14} /><span>{m.compName}</span><span className={live(m) ? 'hb-live' : ''}>{live(m) ? 'AO VIVO' : done(m) ? 'Final' : `${dia(m.utcDate)} ${hora(m.utcDate)}`}</span></div>
              {[[m.home, m.homeCrest, m.homeGoals, m.homeLiga], [m.away, m.awayCrest, m.awayGoals, m.awayLiga]].map(([n, c, g, l], i) => (
                <div key={i} className="hb-sc-t"><Crest src={c as string | null} alt={n as string} size={18} /><span className={l ? 'is-liga' : ''}>{n as string}</span><b className="num">{done(m) || live(m) ? (g as number | null) ?? '' : ''}</b></div>
              ))}
              {pollBtn(`rmatch:${m.id}`, `${m.home} × ${m.away}`, done(m) ? 'Discussão' : 'Palpite')}
            </div>
          ))}
        </div>
      )}

      {!cur ? (
        <div className="hb-grid">
          <div className="hb-main">
            {(h.channels ?? []).filter((ch) => ch.items.length).map((ch) => (
              <section key={ch.name} className="hb-card">
                <div className="hb-card-h"><span className="hb-circ sm hb-yt">▶</span><b>{ch.name}</b><small className="muted">vídeos novos</small></div>
                {newsRow(ch.items[0]!, true)}
                {ch.items.slice(1, 4).map((n) => newsRow(n))}
              </section>
            ))}
            {comps.filter((c) => c.news.length || c.upcoming.length || c.results.length).map((c) => (
              <section key={c.code} className="hb-card">
                <div className="hb-card-h">
                  <Crest src={c.emblem} alt={c.short} size={30} /><b>{c.name}</b>
                  <button className="hb-all" onClick={() => setSel(c.code)}>Ver tudo</button>
                </div>
                {c.news[0] ? newsRow(c.news[0], true) : null}
                {c.news.slice(1, 4).map((n) => newsRow(n))}
                {!c.news.length && [...c.live, ...c.upcoming.slice(0, 2), ...c.results.slice(0, 2)].map(matchRow)}
              </section>
            ))}
            {h.others.length > 0 && (
              <section className="hb-card">
                <div className="hb-card-h"><span className="hb-circ sm">⚽</span><b>Mais do futebol</b></div>
                {h.others.slice(0, 6).map((n) => newsRow(n))}
              </section>
            )}
          </div>
          <aside className="hb-side">
            <div className="hb-card">
              <div className="hb-card-h"><img className="hb-logo" src="/logo-160.png" alt="" /><b>Clubes da liga na vida real</b></div>
              {myClubs.length ? (
                <ul className="hb-mine">
                  {myClubs.map((r) => (
                    <li key={r.team + r.comp}>
                      <Crest src={r.crest} alt={r.team} size={20} />
                      <span className="hb-mine-n"><b>{r.liga!.club}</b><small>{r.liga!.coach ? `@${r.liga!.coach}` : 'sem técnico'} · {r.liga!.position}º na {r.liga!.division}</small></span>
                      <span className="hb-mine-r"><Crest src={r.emblem} alt={r.comp} size={14} /> {r.position}º</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="sm faint" style={{ padding: '0 14px 14px' }}>As tabelas reais ainda estão carregando.</p>}
            </div>
          </aside>
        </div>
      ) : (
        <div className="hb-grid">
          <div className="hb-main">
            <section className="hb-card">
              <div className="hb-card-h"><Crest src={cur.emblem} alt={cur.short} size={30} /><b>{cur.name}</b><button className="hb-all" onClick={() => setSel('')}>← Todos</button></div>
              {cur.news.length ? <>{newsRow(cur.news[0]!, true)}{cur.news.slice(1).map((n) => newsRow(n))}</> : <Empty title="Sem notícias agora">As manchetes chegam a cada 3 horas.</Empty>}
            </section>
            {(cur.live.length > 0 || cur.upcoming.length > 0) && (
              <section className="hb-card"><div className="hb-card-h"><b>Próximos jogos</b></div>{[...cur.live, ...cur.upcoming].map(matchRow)}</section>
            )}
            {cur.results.length > 0 && <section className="hb-card"><div className="hb-card-h"><b>Resultados</b></div>{cur.results.map(matchRow)}</section>}
          </div>
          <aside className="hb-side">{table(cur)}</aside>
        </div>
      )}
      <p className="sm faint" style={{ margin: '4px 2px 0' }}>Placares e tabelas: football-data.org{h.fetchedAt ? `, atualizado ${ago(h.fetchedAt)}` : ''}. Notícias: links das fontes (ESPN, OneFootball, 365Scores). 👑 = clube que também está na liga, com o técnico dono.</p>
    </div>
  );
}
