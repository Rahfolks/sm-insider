import { useState } from 'react';
import type { RadarItem } from '@sm/core';
import { api, useAsync } from '../lib';
import { Crest, Empty, ErrorBox, Loading, UTabs, useApp, useToast } from '../ui';

type Tag = { coach: string | null; status: 'ok' | 'sem_numero' | 'opt_out' | 'sem_tecnico' | 'anterior' };
type Made = { id: string; program: string; name: string; mode: string | null; status: string; sent: boolean; scheduled: boolean };
type Item = RadarItem & { tags: { home: Tag; away: Tag }; content: Made[]; status: 'pendente' | 'gerado' | 'agendado' | 'publicado' };
type Res = { which: 'last' | 'next'; divisions: Array<{ name: string; round: number | null; items: Item[] }> };

const STATUS: Record<Item['status'], { cls: string; label: string }> = {
  pendente: { cls: '', label: 'Nada gerado' },
  gerado: { cls: 'warn', label: 'Gerado, falta publicar' },
  agendado: { cls: 'warn', label: 'Agendado' },
  publicado: { cls: 'ok', label: 'Publicado' },
};
const TAG: Record<Tag['status'], string> = { ok: 'marca', sem_numero: 'sem número', opt_out: 'não quer ser marcado', sem_tecnico: 'sem técnico', anterior: 'jogo do técnico anterior, sem marcação' };
const heat = (p: number) => (p >= 60 ? 'hot' : p >= 30 ? 'warm' : 'cold');

/** Radar da Rodada: os confrontos processados, do maior potencial de resenha para o menor. */
export function Radar({ onCreate }: { onCreate: (program: string, opts: { matchId?: string; mode?: 'pre' | 'pos' | 'resposta'; division?: string }) => void }) {
  const { league } = useApp();
  const [which, setWhich] = useState<'last' | 'next'>('last');
  const data = useAsync(() => api<Res>(`/leagues/${league.id}/radar?which=${which}`), [league.id, which]);
  const [open, setOpen] = useState<string | null>(null);
  const [div, setDiv] = useState<string>('todas');
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const divs = data.data?.divisions ?? [];
  const shown = div === 'todas' ? divs : divs.filter((d) => d.name === div);
  const hasPos = (it: Item) => it.content.some((c) => c.program === 'pos_jogo' || (c.program === 'cara_a_cara' && c.mode === 'pos'));

  /** Gera o pós-jogo (texto + arte) dos confrontos escolhidos e deixa na Fila. */
  const posJogo = async (ids: string[], key: string) => {
    if (!ids.length) return;
    setBusy(key);
    try {
      const r = await api<{ items: Array<{ ok: boolean; existed?: boolean; reason?: string }> }>(`/leagues/${league.id}/pos-jogo`, { method: 'POST', body: { matchIds: ids } });
      const novos = r.items.filter((x) => x.ok && !x.existed).length;
      const ja = r.items.filter((x) => x.existed).length;
      const erro = r.items.find((x) => !x.ok);
      toast(`${novos ? `${novos} pós-jogo pronto${novos > 1 ? 's' : ''} na Fila.` : ''}${ja ? ` ${ja} já existia${ja > 1 ? 'm' : ''}.` : ''}${erro ? ` Falhou: ${erro.reason}` : ''}`.trim() || 'Nada para gerar.', !!erro && !novos);
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const go = (it: Item, r: Item['recommended'][number]) => {
    if (r.program === 'memes') {
      location.hash = 'criar/memes';
      return;
    }
    onCreate(r.program, r.program === 'cara_a_cara' || r.program === 'pos_jogo' ? { matchId: it.matchId, mode: r.mode } : { division: it.division });
  };

  return (
    <div className="stack">
      <section className="card radar-head">
        <div>
          <h2 className="h2" style={{ margin: 0 }}>Radar da Rodada</h2>
          <p className="sm muted" style={{ margin: '6px 0 0' }}>
            Cada jogo lido a partir dos dados capturados, com uma nota de potencial de resenha. A nota serve para priorizar o que publicar: não é estatística oficial, e cada ponto mostra de onde veio.
          </p>
        </div>
        <UTabs value={which} onChange={setWhich} items={[['last', 'Última rodada'], ['next', 'Próxima rodada']]} />
        {divs.length > 1 && (
          <div className="chips" style={{ marginTop: 10 }}>
            <button className={div === 'todas' ? 'on' : ''} onClick={() => setDiv('todas')}>Todas as divisões</button>
            {divs.map((d) => (
              <button key={d.name} className={div === d.name ? 'on' : ''} onClick={() => setDiv(d.name)}>{d.name}</button>
            ))}
          </div>
        )}
      </section>
      {data.error && <ErrorBox error={data.error} retry={data.reload} />}
      {data.loading && !data.data ? (
        <Loading lines={6} />
      ) : (
        shown.map((d) => {
          const pend = d.items.filter((it) => it.score && !hasPos(it)).map((it) => it.matchId);
          return (
          <section key={d.name} className="stack">
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <h2 className="eyebrow" style={{ margin: 0 }}>
                {d.name}
                {d.round ? ` · rodada ${d.round}` : ''}
              </h2>
              {which === 'last' && pend.length > 0 && (
                <button className="btn pri sm" disabled={!!busy} onClick={() => posJogo(pend, `div:${d.name}`)}>
                  {busy === `div:${d.name}` ? <><span className="spin" /> Gerando {pend.length}…</> : `Fazer pós-jogo de ${pend.length === d.items.length ? 'todos' : 'os que faltam'} (${pend.length})`}
                </button>
              )}
            </div>
            {d.items.length ? (
              <div className="radar-grid">
                {d.items.map((it) => {
                  const st = STATUS[it.status];
                  return (
                    <article key={it.matchId} className={`radar-card ${heat(it.potential)}`}>
                      <div className="radar-top">
                        <div className="radar-pot" title="Potencial de resenha (0 a 100)">
                          <b>{it.potential}</b>
                          <span>resenha</span>
                        </div>
                        <div className="radar-match">
                          <div className="rm-side">
                            <Crest name={it.home.name} size={30} />
                            <span>{it.home.name}</span>
                          </div>
                          <div className="rm-score">{it.score ? it.score.replace('x', ' × ') : '×'}</div>
                          <div className="rm-side r">
                            <span>{it.away.name}</span>
                            <Crest name={it.away.name} size={30} />
                          </div>
                        </div>
                      </div>
                      <b className="radar-hl">{it.headline}</b>
                      <p className="sm muted" style={{ margin: 0 }}>{it.summary}</p>
                      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        {(['home', 'away'] as const).map((s) => {
                          const t = it.tags[s];
                          return (
                            <span key={s} className={`tag ${t.status === 'ok' ? 'ok' : t.status === 'anterior' ? '' : 'warn'}`}>
                              {t.coach ? `@${t.coach}` : it[s].name} · {TAG[t.status]}
                            </span>
                          );
                        })}
                        <span className={`tag ${st.cls}`}>{st.label}</span>
                      </div>
                      <button className="linkish sm" onClick={() => setOpen(open === it.matchId ? null : it.matchId)}>
                        {open === it.matchId ? 'Esconder' : 'Por que essa nota?'}
                      </button>
                      {open === it.matchId && (
                        <div className="radar-why">
                          <div className="sm"><b>Base</b> +5</div>
                          {it.reasons.map((r) => (
                            <div key={r.key + r.label} className="sm">
                              <b>+{r.pts}</b> {r.label}
                            </div>
                          ))}
                          {it.facts.length > 0 && <div className="sm faint" style={{ marginTop: 6 }}>{it.facts.join(' · ')}</div>}
                          {it.content.length > 0 && (
                            <div className="sm faint" style={{ marginTop: 6 }}>
                              Já feito: {it.content.map((c) => `${c.name}${c.mode ? ` (${c.mode === 'pre' ? 'pré' : c.mode === 'pos' ? 'pós' : 'resposta'})` : ''}${c.sent ? ' ✓ enviado' : ''}`).join(', ')}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="radar-recs">
                        {it.score && (
                          hasPos(it) ? (
                            <a className="btn sm" href="#fila">Pós-jogo na Fila</a>
                          ) : (
                            <button className="btn pri sm" disabled={!!busy} onClick={() => posJogo([it.matchId], it.matchId)}>
                              {busy === it.matchId ? <><span className="spin" /> Gerando…</> : 'Fazer pós-jogo'}
                            </button>
                          )
                        )}
                        {it.recommended.filter((r) => !(it.score && (r.program === 'pos_jogo' || (r.program === 'cara_a_cara' && r.mode === 'pos')))).map((r) => (
                          <button key={r.program + (r.mode ?? '')} className="btn sm" title={r.why} onClick={() => go(it, r)}>
                            {r.label}
                          </button>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <Empty title={which === 'last' ? 'Nenhum jogo disputado capturado' : 'Nenhum jogo futuro capturado'}>Atualize a tabela para o Radar ler a rodada.</Empty>
            )}
          </section>
          );
        })
      )}
    </div>
  );
}
