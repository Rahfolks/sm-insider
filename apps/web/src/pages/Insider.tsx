import { useState } from 'react';
import { ago, api, useAsync } from '../lib';
import { atLeast, Empty, ErrorBox, Loading, Sheet, useApp } from '../ui';

export type ContentRow = {
  id: string;
  status: string;
  title: string;
  body: string;
  tone: string;
  created_at: string;
  approved_at: string | null;
  scope: { division?: string; matchId?: string };
  programs: { key: string; name: string };
  publications: Array<{ id: string; status: string; mode: string; sent_at: string | null; scheduled_at: string | null; wa_groups: { name: string } | null }>;
};

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Rascunho',
  in_review: 'Em revisão',
  approved: 'Aprovado',
  scheduled: 'Agendado',
  published: 'Publicado',
  rejected: 'Rejeitado',
};

export function Insider() {
  const { league, role } = useApp();
  const editor = atLeast(role, 'editor');
  const [status, setStatus] = useState(editor ? 'published' : '');
  const [prog, setProg] = useState('');
  const [open, setOpen] = useState<ContentRow | null>(null);
  const list = useAsync(() => api<{ items: ContentRow[] }>(`/leagues/${league.id}/content${status ? `?status=${status}` : ''}`), [league.id, status]);
  const art = useAsync(() => (open ? api<{ signedUrl: string | null }>(`/content/${open.id}/art`) : Promise.resolve(null)), [open?.id]);
  const items = (list.data?.items ?? []).filter((c) => !prog || c.programs.key === prog);
  const programs = [...new Map((list.data?.items ?? []).map((c) => [c.programs.key, c.programs.name])).entries()];

  return (
    <div className="wrap">
      <div className="tabs">
        {editor &&
          ['published', 'approved', 'draft', ''].map((s) => (
            <button key={s || 'all'} className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>
              {s ? STATUS_LABEL[s] : 'Todos'}
            </button>
          ))}
        {programs.length > 1 && (
          <select className="in" style={{ width: 'auto', minHeight: 34, padding: '4px 8px' }} value={prog} onChange={(e) => setProg(e.target.value)} aria-label="Programa">
            <option value="">Todos os programas</option>
            {programs.map(([k, n]) => (
              <option key={k} value={k}>{n}</option>
            ))}
          </select>
        )}
      </div>
      {list.error && <ErrorBox error={list.error} retry={list.reload} />}
      {list.loading && !list.data ? (
        <Loading lines={6} />
      ) : items.length ? (
        <div className="feed">
          {items.map((c, i) => (
            <button key={c.id} className="art" style={{ textAlign: 'left', cursor: 'pointer', gridColumn: i === 0 ? '1 / -1' : undefined }} onClick={() => setOpen(c)}>
              <span className="tag br" style={{ alignSelf: 'flex-start' }}>{c.programs.name}</span>
              <h3 style={i === 0 ? { fontSize: 'clamp(28px,3.4vw,40px)', lineHeight: 1.02 } : undefined}>{c.title}</h3>
              <p style={{ display: '-webkit-box', WebkitLineClamp: i === 0 ? 4 : 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{c.body}</p>
              <span className="sm faint">{ago(c.approved_at ?? c.created_at)}{editor && c.status !== 'published' ? ` · ${STATUS_LABEL[c.status]}` : ''}</span>
            </button>
          ))}
        </div>
      ) : (
        <Empty title="Nenhuma matéria aqui ainda">{editor ? <>Gere conteúdo na <a href="#editorial">Central Editorial</a>.</> : 'As matérias aparecem aqui quando forem publicadas.'}</Empty>
      )}
      <Sheet open={!!open} onClose={() => setOpen(null)}>
        {open && (
          <>
            <span className="tag br">{open.programs.name}</span>
            <h2 style={{ font: '800 clamp(28px,4vw,38px)/1.02 var(--disp)', margin: '12px 0 14px' }}>{open.title}</h2>
            {art.data?.signedUrl && <img className="artimg" src={art.data.signedUrl} alt={`Arte: ${open.title}`} style={{ marginBottom: 14 }} />}
            <div style={{ whiteSpace: 'pre-line', fontSize: 16.5, lineHeight: 1.6 }}>{open.body}</div>
            <p className="sm faint" style={{ marginTop: 24 }}>Gerado a partir dos dados sincronizados do Soccer Manager · {ago(open.created_at)}</p>
          </>
        )}
      </Sheet>
    </div>
  );
}
