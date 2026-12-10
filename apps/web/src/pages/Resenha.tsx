import { useState } from 'react';
import { ago, api, go, useAsync } from '../lib';
import { Crest, Empty, ErrorBox, Loading, useApp, useToast } from '../ui';

type Msg = {
  id: number;
  text: string;
  hidden: boolean;
  received_at: string;
  reply_to_message_id: number | null;
  quoted_publication_id: string | null;
  coaches: { name: string; club_tenures: Array<{ clubs: { name: string } }> } | null;
  publications: { content_items: { title: string; programs: { name: string } } } | null;
};

export function Resenha() {
  const { league } = useApp();
  const toast = useToast();
  const list = useAsync(() => api<{ items: Msg[] }>(`/leagues/${league.id}/resenha`), [league.id]);
  const [sel, setSel] = useState<number[]>([]);

  const items = list.data?.items ?? [];
  const threads = new Map<string, Msg[]>();
  for (const m of [...items].reverse()) {
    const k = m.quoted_publication_id ?? 'sem';
    threads.set(k, [...(threads.get(k) ?? []), m]);
  }
  const ranking = [...items.reduce((acc, m) => acc.set(m.coaches?.name ?? 'Não identificado', (acc.get(m.coaches?.name ?? 'Não identificado') ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);
  const max = ranking[0]?.[1] ?? 1;

  const toggleHide = async (m: Msg) => {
    try {
      await api(`/resenha/${m.id}`, { method: 'PATCH', body: { hidden: !m.hidden } });
      setSel((s) => s.filter((x) => x !== m.id));
      list.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap grid">
      <section className="card c8">
        <h2 className="h2">Respostas ao Donos da Bola no grupo <span className="tag">{items.length} falas</span></h2>
        {list.error && <ErrorBox error={list.error} retry={list.reload} />}
        {list.loading && !list.data ? (
          <Loading lines={5} />
        ) : !items.length ? (
          <Empty title="Nenhuma fala capturada ainda">
            Quando o Donos da Bola publicar no grupo de teste e os treinadores responderem à mensagem dele, as falas aparecem aqui. Conversas comuns do grupo não são guardadas.
          </Empty>
        ) : (
          [...threads.entries()].map(([k, ms]) => (
            <div key={k} style={{ marginBottom: 18 }}>
              <div className="sm muted" style={{ borderLeft: '3px solid var(--faint)', padding: '6px 10px', background: 'var(--bg)', borderRadius: '0 6px 6px 0', marginBottom: 6 }}>
                <b>{ms[0]?.publications?.content_items.programs.name ?? 'Donos da Bola'}</b> · {ms[0]?.publications?.content_items.title ?? 'publicação'}
              </div>
              {ms.map((m) => {
                const club = m.coaches?.club_tenures?.[0]?.clubs?.name;
                const on = sel.includes(m.id);
                return (
                  <div key={m.id} className={`msg ${on ? 'sel' : ''} ${m.hidden ? 'hid' : ''}`} style={{ marginLeft: m.reply_to_message_id ? 28 : 0 }}>
                    <div className="club sm">
                      {club && <Crest name={club} size={16} />}
                      <b>{m.coaches?.name ?? 'Número não vinculado'}</b>
                      <span className="faint">{club ?? ''} · {ago(m.received_at)}</span>
                    </div>
                    <div className="txt">{m.text}</div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className={`mini ${on ? 'on' : ''}`} disabled={m.hidden} onClick={() => setSel((s) => (on ? s.filter((x) => x !== m.id) : [...s, m.id]))}>{on ? '✓ Destacada' : 'Destacar'}</button>
                      <button className="mini" onClick={() => toggleHide(m)}>{m.hidden ? 'Mostrar' : 'Ocultar'}</button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </section>
      <section className="card c4">
        <h2 className="h2">A Resenha da semana</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>Destaque ao menos 2 falas. A matéria passa por aprovação antes de qualquer envio.</p>
        <div className="stat" style={{ marginBottom: 12 }}><b>{sel.length}</b><span>falas destacadas</span></div>
        <button className="btn pri" style={{ width: '100%' }} disabled={sel.length < 2} onClick={() => go(`criar/resenha_da_rodada:${sel.join(',')}`)}>Montar matéria</button>
        <h2 className="h2" style={{ marginTop: 22 }}>Quem mais participa</h2>
        {ranking.length ? ranking.map(([name, n]) => (
          <div key={name} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 28px', gap: 10, alignItems: 'center', marginBottom: 10 }}>
            <div><b className="sm">{name}</b><div style={{ height: 6, borderRadius: 3, background: 'var(--raised)', marginTop: 5 }}><div style={{ width: `${(n / max) * 100}%`, height: '100%', background: 'var(--brand)', borderRadius: 3 }} /></div></div>
            <b className="num" style={{ textAlign: 'right' }}>{n}</b>
          </div>
        )) : <p className="sm faint">Sem participação registrada.</p>}
      </section>
    </div>
  );
}
