import { LeagueFeatureCard } from '../theme';
import { ago, api, fmtDate, useAsync } from '../lib';
import { ErrorBox, Loading, useApp } from '../ui';

type Attention = { kind: string; level: 'err' | 'warn'; title: string; detail: string; href?: string; action?: string };
type Ops = {
  health: { clubs: number; players: number; squadPlayers: number; squadClubs: number; missingSquads: string[]; divisions: Array<{ name: string; firstRound: number | null; lastRound: number | null; late: Array<{ round: number; date: string | null }> }>; lastCapture: string | null };
  attention: Attention[];
  ready: Array<{ id: string; title: string; status: string; created_at: string; programs: { key: string; name: string } }>;
  scheduled: Array<{ id: string; scheduled_at: string | null; content_items: { title: string } | null; wa_groups: { name: string } | null }>;
  week: { sent: number; polls: number; votes: number; voters: number; replies: number; messages: number; people: number; activeCoaches: number; coaches: number; bestHour: number | null; byHour: number[]; mentions: Array<{ id: string; name: string; n: number }>; tracking: boolean };
};

const ACTIONS = [
  { href: '#criar/central', k: 'Central de Enquetes', t: 'Notícia real + liga, pronta para votar' },
  { href: '#criar/bolao', k: 'Bolão da Rodada', t: 'Palpites valendo ponto' },
  { href: '#criar/arte', k: 'Arte do jogo', t: 'Capa de pré ou pós-jogo' },
  { href: '#criar/cara_a_cara', k: 'Entrevista', t: 'Uma pergunta para cada técnico' },
];

/** Mesa de operação: o que precisa de você, o que está pronto, a agenda e a semana no grupo. */
export function Mesa() {
  const { league } = useApp();
  const d = useAsync(() => api<Ops>(`/leagues/${league.id}/ops`), [league.id]);
  if (d.error) return <div className="wrap"><ErrorBox error={d.error} retry={d.reload} /></div>;
  if (d.loading && !d.data) return <div className="wrap"><Loading lines={4} /></div>;
  const o = d.data!;
  const w = o.week;
  const quiet = w.mentions.filter((m) => m.n === 0).map((m) => m.name);
  const peak = Math.max(1, ...w.byHour);
  return (
    <div className="wrap mesa">
      <section className="mesa-attn" aria-label="Precisa de você">
        <div className="mesa-h"><span className="kicker">Precisa de você</span>{o.attention.length === 0 && <span className="ok-dot">Tudo em ordem</span>}</div>
        {o.attention.length > 0 && (
          <div className="attn-list">
            {o.attention.map((a, i) => (
              <a key={i} className={`attn attn-${a.level}`} href={a.href}>
                <span className="attn-dot" aria-hidden />
                <span className="attn-body"><b>{a.title}</b><span>{a.detail}</span></span>
                {a.action && <span className="attn-act">{a.action} →</span>}
              </a>
            ))}
          </div>
        )}
      </section>

      <div className="mesa-cols">
        <section className="mcard">
          <div className="mesa-h"><span className="kicker">Pronto para enviar</span><a className="more" href="#fila/aprovar">Fila →</a></div>
          {o.ready.length ? (
            <ul className="ready">
              {o.ready.map((r) => (
                <li key={r.id}><a href="#fila/aprovar"><span className="ready-prog">{r.programs.name}</span><b>{r.title}</b><span className="faint sm">{r.status === 'approved' ? 'Aprovado' : 'Rascunho'} · {ago(r.created_at)}</span></a></li>
              ))}
            </ul>
          ) : <p className="sm muted">Nada novo nas últimas 48 horas. Comece pela Central de Enquetes.</p>}
          <div className="lfc-grid quick-grid">
            {ACTIONS.map((a) => (
              <LeagueFeatureCard key={a.href} compact k={a.href.replace('#criar/', '')} title={a.k} text={a.t} href={a.href} />
            ))}
          </div>
        </section>

        <section className="mcard">
          <div className="mesa-h"><span className="kicker">Agenda</span></div>
          {o.scheduled.length ? (
            <ul className="agenda">
              {o.scheduled.map((s) => (
                <li key={s.id}><span className="ag-time num">{s.scheduled_at ? fmtDate(s.scheduled_at, true) : 'Agora'}</span><span><b>{s.content_items?.title}</b><span className="faint sm"> · {s.wa_groups?.name}</span></span></li>
              ))}
            </ul>
          ) : <p className="sm muted" style={{ marginTop: 0 }}>Nenhum envio agendado.</p>}
          <div className="health">
            <div><span className="faint sm">Elencos</span><b className="num">{o.health.squadClubs}/{o.health.clubs}</b></div>
            <div><span className="faint sm">Jogadores</span><b className="num">{o.health.players}</b></div>
            {o.health.divisions.map((x) => (
              <div key={x.name}><span className="faint sm">{x.name}</span><b className="num">{x.firstRound !== null ? `R${x.firstRound}–R${x.lastRound}` : '—'}</b></div>
            ))}
            <div><span className="faint sm">Última captura</span><b>{o.health.lastCapture ? ago(o.health.lastCapture) : '—'}</b></div>
          </div>
        </section>
      </div>

      <section className="mcard week">
        <div className="mesa-h"><span className="kicker">Semana no grupo</span><span className="faint sm">últimos 7 dias</span></div>
        <div className="stats">
          <div className="stat"><b className="num">{w.sent}</b><span>envios</span></div>
          <div className="stat"><b className="num">{w.votes}</b><span>votos em {w.polls} enquete{w.polls === 1 ? '' : 's'}</span></div>
          <div className="stat"><b className="num">{w.replies}</b><span>respostas aos posts</span></div>
          <div className="stat"><b className="num">{w.activeCoaches}<small>/{w.coaches}</small></b><span>técnicos participaram</span></div>
          <div className="stat"><b className="num">{w.bestHour !== null ? `${w.bestHour}h` : '—'}</b><span>horário mais ativo</span></div>
        </div>
        {w.tracking ? (
          <div className="hours" aria-label="Mensagens por hora">
            {w.byHour.map((n, h) => <span key={h} title={`${h}h: ${n} mensagens`} style={{ height: `${Math.max(4, (n / peak) * 100)}%` }} className={h === w.bestHour ? 'on' : ''} />)}
          </div>
        ) : <p className="sm faint" style={{ margin: '4px 0 0' }}>A contagem de mensagens por hora começa a partir de agora (só números, nunca o texto).</p>}
        {quiet.length > 0 && <p className="sm" style={{ margin: '10px 0 0' }}><b>Sem citação na semana:</b> <span className="muted">{quiet.slice(0, 10).join(', ')}{quiet.length > 10 ? ` e mais ${quiet.length - 10}` : ''}</span>. A Central dá prioridade a eles.</p>}
      </section>
    </div>
  );
}
