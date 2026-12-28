import { useEffect, useState } from 'react';
import { api, useAsync } from '../lib';
import { askConfirm, Empty, ErrorBox, Loading, Notice, useApp, useToast } from '../ui';

type Item = {
  id: string;
  status: string;
  title: string;
  body: string;
  data_snapshot: { kind: string; slot: string; poll?: { question: string; options: string[] } | null };
  publications?: Array<{ id: string; status: string; scheduled_at: string | null; sent_at: string | null; wa_groups: { name: string } | null }>;
};
type Group = { id: string; name: string; kind: 'official' | 'test'; allowed: boolean; jid: string | null };

const LABEL: Record<string, string> = { provocacao: 'Provocação', enquete: 'Enquete', voce_sabia: 'Você sabia?', rivalidade: 'Rivalidade', aquecimento: 'Aquecimento' };
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** Destaca "@Nome" como o WhatsApp mostra as marcações. */
function Rich({ text, names }: { text: string; names: string[] }) {
  if (!names.length) return <>{text}</>;
  const re = new RegExp(`(@(?:${[...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))`, 'g');
  return <>{text.split(re).map((p, i) => (i % 2 ? <span key={i} className="wa-at">{p}</span> : p))}</>;
}

export function Papo() {
  const { league, view } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<{ date: string; auto: boolean; items: Item[] }>(`/leagues/${league.id}/papo`), [league.id]);
  const groups = useAsync(() => api<{ items: Group[] }>(`/leagues/${league.id}/groups`), [league.id]);
  const [gid, setGid] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [when, setWhen] = useState<'slots' | 'now'>('slots');
  const [kind, setKind] = useState<string>('');
  const names = (view?.coaches ?? []).map((c) => c.name);
  const ok = (groups.data?.items ?? []).filter((g) => g.allowed && g.jid);
  useEffect(() => {
    if (!gid && ok.length) setGid((ok.find((g) => g.kind === 'official') ?? ok[0]!).id);
  }, [ok, gid]);

  const run = async (key: string, fn: () => Promise<unknown>, msg?: string) => {
    setBusy(key);
    try {
      await fn();
      if (msg) toast(msg);
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const items = data.data?.items ?? [];
  const pending = items.filter((i) => ['draft', 'approved'].includes(i.status));
  const g = ok.find((x) => x.id === gid);
  const approve = async () => {
    if (!g) return toast('Escolha um grupo liberado.', true);
    if (!(await askConfirm(when === 'now' ? `Aprovar e enviar agora ${pending.length} mensagem(ns) em "${g.name}", uma a cada 3 minutos?` : `Aprovar a pauta e agendar ${pending.length} mensagem(ns) em "${g.name}"?`))) return;
    return run(
      'approve',
      async () => {
        const r = await api<{ items: Array<{ slot: string; at: string | null; status: string; error?: string }> }>(`/leagues/${league.id}/papo/approve`, { method: 'POST', body: { groupId: g.id, when } });
        const sch = r.items.filter((x) => x.status === 'scheduled');
        const bad = r.items.filter((x) => x.status !== 'scheduled');
        toast(`${sch.length} agendada(s): ${sch.map((x) => hhmm(x.at!)).join(', ')}.${bad.length ? ` ${bad.length} não: ${bad[0]!.error}` : ''}`, bad.length > 0);
      },
    );
  };

  return (
    <div className="wrap">
      <section className="card papo-head">
        <div>
          <h2 className="h2" style={{ margin: 0 }}>Resenha do dia</h2>
          <p className="sm muted" style={{ margin: '6px 0 0' }}>
            Todo dia às 8h o app monta 3 mensagens de conversa com dados da liga, marcando os técnicos. Você aprova a pauta com um toque e cada uma sai no horário. Nada é enviado entre 23h e 8h.
          </p>
        </div>
        <label className="check">
          <input type="checkbox" checked={!!data.data?.auto} disabled={!data.data || busy === 'auto'} onChange={(e) => run('auto', () => api(`/leagues/${league.id}/papo/settings`, { method: 'PATCH', body: { auto: e.target.checked } }), e.target.checked ? 'Pauta diária ligada.' : 'Pauta diária desligada.')} />
          Montar a pauta todo dia
        </label>
      </section>

      {data.error && <ErrorBox error={data.error} retry={data.reload} />}
      {data.loading && !data.data ? (
        <Loading />
      ) : !items.length ? (
        <Empty title="A pauta de hoje ainda não foi montada">
          Ela sai automaticamente às 8h.{' '}
          <button className="btn pri auto" style={{ marginTop: 10 }} disabled={busy === 'gen'} onClick={() => run('gen', () => api(`/leagues/${league.id}/papo/generate`, { method: 'POST' }), 'Pauta montada.')}>
            {busy === 'gen' ? <span className="spin" /> : 'Montar agora'}
          </button>
        </Empty>
      ) : (
        <>
          <div className="papo-list">
            {items.map((it) => {
              const pub = it.publications?.[0];
              const st = pub ? (pub.status === 'sent' ? `Enviada ${pub.sent_at ? hhmm(pub.sent_at) : ''}` : pub.status === 'scheduled' ? `Agendada ${pub.scheduled_at ? hhmm(pub.scheduled_at) : ''}` : pub.status) : it.status === 'draft' ? 'Aguardando aprovação' : it.status;
              return (
                <article key={it.id} className="papo-item">
                  <div className="papo-meta">
                    <b className="papo-time">{/^\d\d:\d\d$/.test(it.data_snapshot.slot) ? it.data_snapshot.slot : 'Sem horário'}</b>
                    <span className="tag br">{LABEL[it.data_snapshot.kind] ?? it.data_snapshot.kind}</span>
                    <span className={`tag ${pub?.status === 'sent' ? 'ok' : pub ? 'warn' : ''}`}>{st}</span>
                  </div>
                  <div className="wa-bubble papo-bubble">
                    <p style={{ marginTop: 6 }}><Rich text={it.body} names={names} /></p>
                    {it.data_snapshot.poll && (
                      <div className="papo-poll">
                        <b>Enquete: {it.data_snapshot.poll.question}</b>
                        {it.data_snapshot.poll.options.map((o) => <span key={o}>○ {o}</span>)}
                      </div>
                    )}
                    <small>{/^\d\d:\d\d$/.test(it.data_snapshot.slot) ? it.data_snapshot.slot : 'agora'}</small>
                  </div>
                  {it.status !== 'published' && (
                    <div className="qact">
                      <button
                        className="mini"
                        disabled={busy === `now:${it.id}` || !g}
                        onClick={() => g && void askConfirm(`Enviar agora em "${g.name}"?`, 'Enviar').then((ok) => { if (ok) void run(`now:${it.id}`, () => api(`/content/${it.id}/papo-send-now`, { method: 'POST', body: { groupId: g.id } }), 'Mensagem enviada.'); })}
                      >
                        {busy === `now:${it.id}` ? <span className="spin" /> : 'Enviar agora'}
                      </button>
                      {it.status === 'draft' && <button className="mini" disabled={busy === it.id} onClick={() => run(it.id, () => api(`/content/${it.id}/papo-swap`, { method: 'POST' }))}>{busy === it.id ? <span className="spin" /> : 'Trocar mensagem'}</button>}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {pending.length > 0 ? (
            <section className="card batch">
              <div>
                <b>Aprovar a pauta de hoje</b>
                <div className="sm muted">{pending.length} mensagem(ns). {when === 'now' ? 'Saem já, uma a cada 3 minutos.' : 'Cada uma no seu horário; as que já passaram saem em seguida, com 3 minutos entre elas.'}</div>
              </div>
              <div className="chips" role="radiogroup" aria-label="Quando enviar">
                <button className={when === 'slots' ? 'on' : ''} onClick={() => setWhen('slots')}>Nos horários</button>
                <button className={when === 'now' ? 'on' : ''} onClick={() => setWhen('now')}>Agora</button>
              </div>
              <select className="in" value={gid} onChange={(e) => setGid(e.target.value)} aria-label="Grupo da resenha">
                {ok.map((x) => <option key={x.id} value={x.id}>{x.name}{x.kind === 'official' ? ' (oficial)' : ' (teste)'}</option>)}
              </select>
              <button className="btn pri" disabled={busy === 'approve' || !g} onClick={approve}>{busy === 'approve' ? <span className="spin" /> : 'Aprovar tudo'}</button>
            </section>
          ) : (
            <Notice title="Pauta de hoje aprovada">As mensagens saem nos horários marcados. Amanhã às 8h vem uma pauta nova.</Notice>
          )}
          <section className="card papo-extra">
            <div>
              <b>Mensagem avulsa, sem horário</b>
              <div className="sm muted">Gera mais uma mensagem agora. Ela entra na lista e você envia quando quiser.</div>
            </div>
            <div className="chips">
              {[['', 'Qualquer'], ['provocacao', 'Provocação'], ['enquete', 'Enquete'], ['voce_sabia', 'Você sabia?'], ['rivalidade', 'Rivalidade'], ['aquecimento', 'Aquecimento']].map(([k, l]) => (
                <button key={k} className={kind === k ? 'on' : ''} onClick={() => setKind(k!)}>{l}</button>
              ))}
            </div>
            <button className="btn auto" disabled={busy === 'extra'} onClick={() => run('extra', () => api(`/leagues/${league.id}/papo/extra`, { method: 'POST', body: kind ? { kind } : {} }), 'Mensagem avulsa criada.')}>
              {busy === 'extra' ? <span className="spin" /> : 'Gerar mensagem'}
            </button>
          </section>
          <p className="sm faint">
            Não gostou de tudo?{' '}
            <button className="linkbtn" disabled={busy === 'gen'} onClick={() => void askConfirm('Refazer as mensagens ainda não aprovadas?', 'Refazer').then((ok) => { if (ok) void run('gen', () => api(`/leagues/${league.id}/papo/generate`, { method: 'POST' }), 'Pauta refeita.'); })}>
              Refazer a pauta
            </button>
          </p>
        </>
      )}
    </div>
  );
}
