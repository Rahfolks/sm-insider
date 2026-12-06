import { useEffect, useMemo, useState } from 'react';
import { nextRound, PROGRAMS, TONE_LABEL, TONES, type GenResult, type ProgramDef, type Tone } from '@sm/core';
import { ago, api, ApiError, useAsync, useHash } from '../lib';
import { atLeast, Empty, ErrorBox, Loading, Notice, Sheet, useApp, useToast } from '../ui';
import { STATUS_LABEL, type ContentRow } from './Insider';

type Group = { id: string; name: string; kind: 'official' | 'test'; allowed: boolean; listen: boolean; jid: string | null };
type Preview = { result: GenResult; ai?: { used: boolean; note?: string } };

/** Painel de publicação: grupo, modo e agendamento, com as travas visíveis. */
function PublishPanel({ item, onDone }: { item: ContentRow; onDone: () => void }) {
  const { league, role } = useApp();
  const toast = useToast();
  const groups = useAsync(() => api<{ items: Group[] }>(`/leagues/${league.id}/groups`), [league.id]);
  const [groupId, setGroupId] = useState('');
  const [mode, setMode] = useState<'simulation' | 'live'>('simulation');
  const [when, setWhen] = useState('');
  const [busy, setBusy] = useState(false);
  const health = useAsync(() => api<{ whatsapp: { driver: string; state: string }; officialSend: boolean }>('/health'), []);
  const g = groups.data?.items.find((x) => x.id === groupId);
  useEffect(() => {
    const first = groups.data?.items.find((x) => x.allowed && x.kind === 'test') ?? groups.data?.items.find((x) => x.allowed);
    if (first && !groupId) setGroupId(first.id);
  }, [groups.data, groupId]);

  const liveBlock = !g
    ? 'Escolha um grupo.'
    : !g.allowed
      ? 'Grupo ainda não liberado para envio.'
      : !g.jid
        ? 'O número do Insider ainda não está neste grupo (vincule em WhatsApp Connect).'
        : g.kind === 'official' && !health.data?.officialSend
          ? 'Grupos oficiais estão bloqueados durante a homologação.'
          : g.kind === 'official' && !atLeast(role, 'league_admin')
            ? 'Só o administrador da liga envia a grupos oficiais.'
            : health.data?.whatsapp.state !== 'connected'
              ? 'WhatsApp não está conectado no servidor.'
              : null;

  const submit = async () => {
    if (!g) return toast('Escolha um grupo.', true);
    if (mode === 'live' && liveBlock) return toast(liveBlock, true);
    const scheduledAt = when ? new Date(when).toISOString() : undefined;
    if (scheduledAt && new Date(scheduledAt) < new Date()) return toast('O horário precisa estar no futuro.', true);
    if (mode === 'live' && !confirm(`Enviar de verdade para o grupo "${g.name}"?`)) return;
    setBusy(true);
    try {
      const r = await api<{ status: string; reason?: string }>(`/content/${item.id}/publish`, { method: 'POST', body: { groupId: g.id, mode, scheduledAt } });
      if (r.status === 'sent') toast(mode === 'simulation' ? 'Simulação concluída. Nada foi enviado ao WhatsApp.' : `Enviado para ${g.name}.`);
      else if (r.status === 'scheduled') toast(`Agendado para ${new Date(scheduledAt!).toLocaleString('pt-BR')}.`);
      else toast(r.reason ?? `Envio ${r.status}.`, true);
      onDone();
    } catch (e) {
      toast((e as ApiError).message, true);
    } finally {
      setBusy(false);
    }
  };

  if (groups.loading && !groups.data) return <Loading />;
  if (groups.error) return <ErrorBox error={groups.error} retry={groups.reload} />;
  return (
    <div className="stack">
      {(groups.data?.items ?? []).map((x) => (
        <label key={x.id} className="check" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12, opacity: x.allowed ? 1 : 0.55 }}>
          <input type="radio" name="grp" checked={groupId === x.id} disabled={!x.allowed} onChange={() => setGroupId(x.id)} />
          <span style={{ flex: 1 }}>
            <b>{x.name}</b> <span className={`tag ${x.kind === 'test' ? 'ok' : 'err'}`}>{x.kind === 'test' ? 'Teste' : 'Oficial'}</span>
            <div className="sm muted">{!x.allowed ? 'Bloqueado' : x.jid ? 'Número do Insider no grupo' : 'Número do Insider ainda não entrou'}</div>
          </span>
        </label>
      ))}
      <div className="row">
        <label className="f">
          Modo
          <select className="in" value={mode} onChange={(e) => setMode(e.target.value as 'simulation' | 'live')} id="pub-mode">
            <option value="simulation">Simulação (nada sai do servidor)</option>
            <option value="live" disabled={!!liveBlock}>Envio real{liveBlock ? ' (indisponível)' : ''}</option>
          </select>
        </label>
        <label className="f">
          Agendar (opcional)
          <input className="in" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} id="pub-when" />
        </label>
      </div>
      {mode === 'simulation' && liveBlock && <p className="sm faint" style={{ margin: 0 }}>Envio real indisponível: {liveBlock}</p>}
      <button className="btn pri" disabled={busy || !g} onClick={submit}>
        {busy ? <span className="spin" /> : when ? 'Agendar' : mode === 'live' ? 'Enviar agora' : 'Simular envio'}
      </button>
    </div>
  );
}

export function Editorial() {
  const { view, league, role } = useApp();
  const toast = useToast();
  const [, arg] = useHash();
  const [program, setProgram] = useState<ProgramDef | null>(null);
  const [division, setDivision] = useState(view?.divisions[0]?.name ?? '');
  const [matchId, setMatchId] = useState('');
  const [quoteIds, setQuoteIds] = useState<number[]>([]);
  const [tone, setTone] = useState<Tone>('jornalistico');
  const [useAI, setUseAI] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState<ContentRow | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const [artUrl, setArtUrl] = useState<Record<string, string>>({});
  const programs = useAsync(() => api<{ ai: boolean }>('/programs'), []);
  const queue = useAsync(() => api<{ items: ContentRow[] }>(`/leagues/${league.id}/content`), [league.id]);

  // atalhos vindos de outras telas: #editorial/cara_a_cara:<matchId> ou #editorial/resenha_da_rodada:1,2,3
  useEffect(() => {
    if (!arg) return;
    const [key, rest] = arg.split(':');
    const p = PROGRAMS.find((x) => x.key === key);
    if (!p) return;
    setProgram(p);
    setTone(p.defaultTone);
    setPreview(null);
    if (p.key === 'cara_a_cara' && rest) setMatchId(rest);
    if (p.key === 'resenha_da_rodada' && rest) setQuoteIds(rest.split(',').map(Number).filter(Boolean));
  }, [arg]);

  const upcoming = useMemo(
    () =>
      (view?.divisions ?? []).flatMap((d) => {
        const nr = nextRound(d);
        return nr === null ? [] : d.matches.filter((m) => m.round === nr);
      }),
    [view],
  );

  const scope = () =>
    program?.scope === 'match' ? { matchId } : program?.scope === 'quotes' ? { quoteIds } : program?.scope === 'league' ? {} : { division };

  const runPreview = async () => {
    if (!program) return;
    if (program.scope === 'match' && !matchId) return toast('Escolha o confronto.', true);
    setBusy('preview');
    setEditing(null);
    try {
      const p = await api<Preview>(`/leagues/${league.id}/content/preview`, { method: 'POST', body: { program: program.key, scope: scope(), tone, ai: useAI } });
      setPreview(p);
      if (p.result.ok) {
        setTitle(p.result.title);
        setBody(p.result.body + (p.result.questions ? '\n\n' + Object.entries(p.result.questions).map(([c, qs]) => `Para ${c}:\n${qs.map((q) => `• ${q}`).join('\n')}`).join('\n\n') : ''));
      }
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (title.trim().length < 3 || body.trim().length < 10) return toast('Título e texto estão curtos demais.', true);
    setBusy('save');
    try {
      if (editing) {
        await api(`/content/${editing.id}`, { method: 'PATCH', body: { title, body } });
        toast('Nova versão salva. Ela volta para rascunho e precisa de aprovação.');
      } else if (preview?.result.ok && program) {
        await api(`/leagues/${league.id}/content`, {
          method: 'POST',
          body: { program: program.key, scope: scope(), tone, title, body, data: { ...preview.result.data, poll: preview.result.poll }, missing: preview.result.missing },
        });
        toast('Rascunho salvo. Aprove na fila editorial para publicar.');
      }
      setTimeout(() => document.getElementById('fila-editorial')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300);
      setPreview(null);
      setEditing(null);
      queue.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const act = async (c: ContentRow, action: 'approve' | 'reject' | 'art', thenPublish = false) => {
    setBusy(`${action}:${c.id}`);
    try {
      const r = await api<{ signedUrl?: string | null }>(`/content/${c.id}/${action}`, { method: 'POST' });
      if (action === 'art' && r.signedUrl) setArtUrl((x) => ({ ...x, [c.id]: r.signedUrl! }));
      toast(action === 'approve' ? 'Aprovado.' : action === 'reject' ? 'Rejeitado.' : 'Arte gerada.');
      if (thenPublish) setPublishing({ ...c, status: 'approved' });
      queue.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const res = preview?.result;
  return (
    <div className="wrap grid">
      <section className="card c7">
        {!editing && (
          <>
            <h2 className="h2">1. Programa</h2>
            <div className="opts">
              {PROGRAMS.map((p) => (
                <button key={p.key} className={`opt ${program?.key === p.key ? 'on' : ''}`} onClick={() => { setProgram(p); setTone(p.defaultTone); setPreview(null); }}>
                  <b>{p.name}</b>
                  <span>{p.description}</span>
                </button>
              ))}
            </div>
          </>
        )}

        {program && !editing && (
          <>
            <h2 className="h2" style={{ marginTop: 20 }}>2. Escopo e tom</h2>
            <div className="row">
              {program.scope === 'match' && (
                <label className="f">
                  Confronto
                  <select className="in" value={matchId} onChange={(e) => setMatchId(e.target.value)} id="ed-match">
                    <option value="">Escolha…</option>
                    {upcoming.map((m) => (
                      <option key={m.smId} value={m.smId}>{m.division} · Rod. {m.round} · {m.home} × {m.away}</option>
                    ))}
                  </select>
                </label>
              )}
              {(program.scope === 'division' || program.scope === 'division_or_all') && (
                <label className="f">
                  Divisão
                  <select className="in" value={division} onChange={(e) => setDivision(e.target.value)} id="ed-div">
                    {program.scope === 'division_or_all' && <option value="*">Geral (todas)</option>}
                    {view?.divisions.map((d) => <option key={d.name}>{d.name}</option>)}
                  </select>
                </label>
              )}
              {program.scope === 'quotes' && (
                <div className="f">
                  Falas destacadas
                  <span className="in" style={{ display: 'flex', alignItems: 'center' }}>{quoteIds.length ? `${quoteIds.length} fala(s)` : <a href="#resenha">Escolher na Resenha →</a>}</span>
                </div>
              )}
              <label className="f">
                Tom
                <select className="in" value={tone} onChange={(e) => setTone(e.target.value as Tone)} id="ed-tone">
                  {TONES.map((t) => <option key={t} value={t}>{TONE_LABEL[t]}</option>)}
                </select>
              </label>
            </div>
            <div className="row" style={{ marginTop: 12, alignItems: 'center' }}>
              <label className="check" title={programs.data?.ai ? '' : 'Configure AI_* no servidor para ativar'}>
                <input type="checkbox" checked={useAI} disabled={!programs.data?.ai} onChange={(e) => setUseAI(e.target.checked)} /> Reescrever o tom com IA {programs.data?.ai ? '' : '(não configurada)'}
              </label>
              <button className="btn pri auto" onClick={runPreview} disabled={busy === 'preview'}>
                {busy === 'preview' ? <span className="spin" /> : preview ? 'Gerar de novo' : 'Buscar dados e gerar'}
              </button>
            </div>
          </>
        )}

        {res && !res.ok && (
          <div style={{ marginTop: 16 }}>
            <Notice title="Geração bloqueada: faltam dados">
              {res.reason} {res.missing.length > 0 && <>Faltando: {res.missing.map((m) => m.label).join(', ')}.</>}
            </Notice>
          </div>
        )}

        {((res && res.ok) || editing) && (
          <>
            <h2 className="h2" style={{ marginTop: 20 }}>{editing ? `Editando: ${editing.programs.name}` : '3. Revisar e editar'}</h2>
            {preview?.ai?.note && <Notice title={preview.ai.note} />}
            {res?.ok && res.missing.length > 0 && <p className="sm muted">Ficou de fora por falta de dado: {res.missing.map((m) => m.label).join(', ')}.</p>}
            <div className="stack">
              <label className="f">Título<input className="in" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} id="ed-title" /></label>
              <label className="f">Texto<textarea className="in" value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} id="ed-body" /></label>
              {res?.ok && res.poll && <p className="sm muted" style={{ margin: 0 }}>Enquete anexada: “{res.poll.question}” ({res.poll.options.length} opções).</p>}
              <div className="row">
                <button className="btn auto" onClick={() => { setPreview(null); setEditing(null); }}>Descartar</button>
                <span />
                <button className="btn pri auto" onClick={save} disabled={busy === 'save'}>{busy === 'save' ? <span className="spin" /> : editing ? 'Salvar nova versão' : 'Salvar rascunho'}</button>
              </div>
            </div>
          </>
        )}
        {!program && !editing && <p className="sm faint" style={{ marginTop: 16 }}>Programas sem dados disponíveis avisam o que falta em vez de inventar números.</p>}
      </section>

      <section className="card c5" id="fila-editorial">
        <h2 className="h2">Fila editorial</h2>
        {queue.error && <ErrorBox error={queue.error} retry={queue.reload} />}
        {queue.loading && !queue.data ? (
          <Loading />
        ) : queue.data?.items.filter((c) => c.status !== 'rejected').length ? (
          queue.data.items
            .filter((c) => c.status !== 'rejected')
            .slice(0, 25)
            .map((c) => {
              const lastPub = c.publications?.[0];
              return (
                <div key={c.id} className="item" style={{ alignItems: 'flex-start', flexDirection: 'column' }}>
                  <div style={{ display: 'flex', gap: 8, width: '100%', alignItems: 'center' }}>
                    <span className="tag br">{c.programs.name}</span>
                    <span className={`tag ${c.status === 'published' ? 'ok' : c.status === 'approved' ? 'warn' : ''}`} style={{ marginLeft: 'auto' }}>{STATUS_LABEL[c.status]}</span>
                  </div>
                  <b>{c.title}</b>
                  <span className="sm muted">
                    {ago(c.created_at)}
                    {lastPub ? ` · ${lastPub.mode === 'simulation' ? 'simulação' : 'envio'} ${lastPub.status}${lastPub.wa_groups ? ` → ${lastPub.wa_groups.name}` : ''}` : ''}
                  </span>
                  {artUrl[c.id] && <img className="artimg" src={artUrl[c.id]} alt={`Arte: ${c.title}`} style={{ maxWidth: 220 }} />}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {c.status !== 'published' && <button className="mini" onClick={() => { setEditing(c); setPreview(null); setTitle(c.title); setBody(c.body); }}>Editar</button>}
                    {c.status === 'draft' && atLeast(role, 'league_admin') && <button className="mini on" disabled={busy === `approve:${c.id}`} onClick={() => act(c, 'approve', true)}>{busy === `approve:${c.id}` ? 'Aprovando…' : 'Aprovar e publicar'}</button>}
                    {c.status === 'draft' && !atLeast(role, 'league_admin') && <span className="sm faint">Aguardando aprovação do admin</span>}
                    {c.status === 'draft' && atLeast(role, 'league_admin') && <button className="mini" onClick={() => act(c, 'reject')}>Rejeitar</button>}
                    <button className="mini" disabled={busy === `art:${c.id}`} onClick={() => act(c, 'art')}>{busy === `art:${c.id}` ? 'Gerando…' : 'Gerar arte'}</button>
                    {['approved', 'scheduled', 'published'].includes(c.status) && <button className="mini" onClick={() => setPublishing(c)}>Publicar</button>}
                  </div>
                </div>
              );
            })
        ) : (
          <Empty title="Fila vazia">Rascunhos, aprovados e publicados aparecem aqui.</Empty>
        )}
      </section>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}>Publicar</h2>
            <p className="muted" style={{ marginTop: 0 }}>{publishing.title}</p>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); queue.reload(); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
