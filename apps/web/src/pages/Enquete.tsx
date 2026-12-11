import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Item = { id: string; title: string; status: string; created_at: string; results: { voters: number; options: Array<{ option: string; votes: number }> } | null };

/** Enquete: texto de chamada + enquete do WhatsApp, com os votos contados pelo app. */
export function Enquete() {
  const { league } = useApp();
  const toast = useToast();
  const list = useAsync(() => api<{ items: Item[] }>(`/leagues/${league.id}/enquetes`), [league.id]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  const ok = title.trim() && body.trim() && question.trim() && options.filter((o) => o.trim()).length >= 2;
  const salvar = async (enviar: boolean) => {
    setBusy(true);
    try {
      const opts = options.map((o) => o.trim()).filter(Boolean);
      const r = await api<{ id: string }>(`/leagues/${league.id}/enquete`, { method: 'POST', body: { title: title.trim(), body: body.trim(), question: question.trim(), options: opts } });
      list.reload();
      if (enviar) {
        await api(`/content/${r.id}/approve`, { method: 'POST' });
        setPublishing({ id: r.id, status: 'approved', title: title.trim(), body: body.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'enquete', name: 'Enquete' }, publications: [] });
      } else {
        toast('Enquete salva na Fila.');
        setTitle(''); setBody(''); setQuestion(''); setOptions(['', '']);
      }
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wrap stack eq">
      <section className="card">
        <h2 className="h2">Enquete</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>A mensagem vai primeiro e, logo depois, a enquete nativa do WhatsApp. O app conta os votos.</p>
        <label className="f">Título (só para a Fila)<input className="in" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="ex.: Haaland vale tudo isso?" /></label>
        <label className="f">Mensagem para o grupo<textarea className="in" style={{ minHeight: 180 }} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} placeholder={'🔥 ENQUETE | DONOS DA BOLA\n…'} /></label>
        <label className="f">Pergunta da enquete<input className="in" value={question} maxLength={255} onChange={(e) => setQuestion(e.target.value)} placeholder="ex.: Se você fosse o treinador do Arsenal, aceitaria?" /></label>
        <div className="eyebrow" style={{ marginTop: 6 }}>Opções (2 a 12)</div>
        <div className="stack" style={{ gap: 6 }}>
          {options.map((o, i) => (
            <div key={i} className="row" style={{ gap: 6 }}>
              <input className="in" style={{ flex: 1 }} value={o} maxLength={100} onChange={(e) => setOptions((xs) => xs.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`Opção ${i + 1}`} />
              {options.length > 2 && <button className="mini" onClick={() => setOptions((xs) => xs.filter((_, j) => j !== i))} aria-label="Remover opção">×</button>}
            </div>
          ))}
          {options.length < 12 && <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setOptions((xs) => [...xs, ''])}>+ Opção</button>}
        </div>
        <div className="row" style={{ gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <button className="btn pri" disabled={!ok || busy} onClick={() => salvar(true)}>{busy ? <span className="spin" /> : 'Aprovar e enviar'}</button>
          <button className="btn" disabled={!ok || busy} onClick={() => salvar(false)}>Salvar na Fila</button>
        </div>
      </section>

      <section className="card">
        <h2 className="h2">Últimas enquetes</h2>
        {list.data?.items.length ? (
          <div className="stack">
            {list.data.items.map((it) => (
              <div key={it.id} className="cq-vote">
                <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <b>{it.title}</b>
                  <span className={`tag ${it.results ? 'warn' : ''}`}>{it.results ? `${it.results.voters} ${it.results.voters === 1 ? 'voto' : 'votos'}` : it.status === 'published' ? 'Enviada' : 'Na Fila'}</span>
                </div>
                {it.results && (
                  <div className="cq-bars">
                    {it.results.options.map((o) => (
                      <div key={o.option} className="cq-bar" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr) 32px' }}>
                        <span>{o.option}</span>
                        <i style={{ width: `${it.results!.voters ? (o.votes / it.results!.voters) * 100 : 0}%` }} />
                        <b>{o.votes}</b>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <p className="sm faint">Nenhuma enquete ainda.</p>
        )}
      </section>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar enquete</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); list.reload(); setTitle(''); setBody(''); setQuestion(''); setOptions(['', '']); toast('Enviada. Os votos aparecem aqui.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
