import { useState } from 'react';
import type { RadarItem } from '@sm/core';
import { api, useAsync } from '../lib';
import { Crest, Empty, ErrorBox, Loading, UTabs, useApp } from '../ui';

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
      </section>
      {data.error && <ErrorBox error={data.error} retry={data.reload} />}
      {data.loading && !data.data ? (
        <Loading lines={6} />
      ) : (
        (data.data?.divisions ?? []).map((d) => (
          <section key={d.name} className="stack">
            <h2 className="eyebrow">
              {d.name}
              {d.round ? ` · rodada ${d.round}` : ''}
            </h2>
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
                        {it.recommended.map((r) => (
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
        ))
      )}
    </div>
  );
}
