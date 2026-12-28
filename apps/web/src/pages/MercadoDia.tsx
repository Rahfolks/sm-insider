import { useState } from 'react';
import { ago, api, useAsync } from '../lib';
import { askConfirm, atLeast, Icon, Sheet, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Sender = { k: string; name: string; club: string | null; clubId: string | null; linked: boolean; count: number };
type Status = { enabled: boolean; listening: string[]; day: string; count: number; people: number; senders?: Sender[]; items: Array<{ at: string; name: string; club: string | null; text: string }> };
type Poll = { question: string; options: string[] };
type Made = { id: string; title: string; body: string; messages: number; people: number; via: string; art: string | null; poll?: Poll | null; edited?: boolean };
type Coaches = { clubs: Array<{ name: string; coach: { id: string; name: string } | null }> };

const AVISO =
  '📢 *Aviso do Donos da Bola*\n\nA partir de hoje, os anúncios de mercado aqui do grupo (vendo, procuro, troco, proposta…) entram no *Mercado do Dia*, o resumo das negociações que sai no fim do dia.\n\nSó as mensagens de negociação entram, e elas são apagadas depois de 7 dias. Quem não quiser aparecer é só avisar a administração.';

/** Mercado do Dia: os anúncios de negociação feitos no grupo viram um resumo para aprovar. */
export function MercadoDia() {
  const { league, role } = useApp();
  const toast = useToast();
  const st = useAsync(() => api<Status>(`/leagues/${league.id}/mercado-do-dia`), [league.id]);
  const [busy, setBusy] = useState('');
  const [made, setMade] = useState<Made | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const admin = atLeast(role, 'league_admin');
  const coaches = useAsync(() => api<Coaches>(`/leagues/${league.id}/coaches`), [league.id]);
  const [addOpen, setAddOpen] = useState(false);
  const [addCoach, setAddCoach] = useState('');
  const [addText, setAddText] = useState('');
  const [pollOn, setPollOn] = useState(true);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [links, setLinks] = useState<Record<string, string>>({});
  const [highlight, setHighlight] = useState<string>('');
  const [pollQ, setPollQ] = useState('');
  const [pollOpts, setPollOpts] = useState('');
  const s = st.data;

  const toggle = async (on: boolean) => {
    if (!on && !(await askConfirm('Desligar apaga os anúncios já guardados. Continuar?', 'Desligar'))) return;
    setBusy('toggle');
    try {
      await api(`/leagues/${league.id}/mercado-do-dia`, { method: 'PATCH', body: { enabled: on } });
      toast(on ? 'Pronto: o app começa a juntar os anúncios de mercado do grupo.' : 'Desligado. Os anúncios guardados foram apagados.');
      st.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const montar = async () => {
    setBusy('make');
    try {
      const senders = st.data?.senders ?? [];
      const include = senders.filter((x) => !off.has(x.k)).map((x) => x.k);
      const m = await api<Made>(`/leagues/${league.id}/mercado-do-dia`, { method: 'POST', body: { include: senders.length ? include : undefined, links, highlight: highlight && !off.has(highlight) ? highlight : null } });
      if (Object.keys(links).length) { setLinks({}); st.reload(); }
      setMade(m);
      setPollOn(!!m.poll);
      setPollQ(m.poll?.question ?? 'Quem fez o melhor mercado do dia?');
      setPollOpts((m.poll?.options ?? []).join('\n'));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const enviar = async () => {
    if (!made) return;
    const options = [...new Set(pollOpts.split('\n').map((o) => o.trim()).filter(Boolean))];
    if (pollOn && (options.length < 2 || options.length > 12)) return toast('A enquete precisa de 2 a 12 opções (uma por linha).', true);
    try {
      await api(`/leagues/${league.id}/mercado-do-dia/${made.id}/enquete`, { method: 'PUT', body: { poll: pollOn ? { question: pollQ.trim(), options } : null } });
      await approveWithEdits(made.id, made.title, made.body, !!made.edited);
      setPublishing({ id: made.id, status: 'approved', title: made.title, body: made.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'mercado_do_dia', name: 'Mercado do Dia' }, publications: [] });
      setMade(null);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const adicionar = async () => {
    setBusy('add');
    try {
      await api(`/leagues/${league.id}/mercado-do-dia/anuncios`, { method: 'POST', body: { coachId: addCoach || null, text: addText } });
      toast('Anúncio adicionado ao mercado de hoje.');
      setAddText('');
      st.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const copiarAviso = async () => {
    try {
      await navigator.clipboard.writeText(AVISO);
      toast('Aviso copiado. Cole no grupo antes de ligar.');
    } catch {
      toast('Não consegui copiar. Selecione o texto e copie.', true);
    }
  };

  return (
    <div className="wrap stack">
      <section className="card">
        <h2 className="h2">💰 Mercado do Dia</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>
          O mercado anda no grupo antes de fechar no jogo. Com a leitura ligada, o app junta os anúncios de negociação dos técnicos (vendo, procuro, troco, proposta…) e, quando você quiser, monta o resumo do dia com cada técnico marcado. Conversa comum não entra.
        </p>
        {s && (
          <>
            <label className="check">
              <input type="checkbox" checked={s.enabled} disabled={!admin || busy === 'toggle'} onChange={(e) => toggle(e.target.checked)} />
              Ler anúncios de mercado do grupo {!admin && <span className="faint">(só o administrador da liga liga ou desliga)</span>}
            </label>
            {s.enabled && !s.listening.length && <p className="sm" style={{ color: 'var(--loss)', margin: 0 }}>Nenhum grupo está com a escuta ligada. Marque "Capturar resenha" no grupo da liga, na tela do WhatsApp em Ajustes.</p>}
            {s.enabled && s.listening.length > 0 && <p className="sm muted" style={{ margin: 0 }}>Lendo: {s.listening.join(', ')}. Só mensagens de negociação, apagadas após 7 dias; quem pediu para não participar fica de fora.</p>}
            {!s.enabled && (
              <div className="stack" style={{ gap: 6 }}>
                <p className="sm muted" style={{ margin: 0 }}>Antes de ligar, avise o grupo. Sugestão de aviso:</p>
                <div className="wp-prev"><div className="wp-bubble">{AVISO}</div></div>
                <button className="btn auto" onClick={copiarAviso}>Copiar aviso</button>
              </div>
            )}
          </>
        )}
      </section>

      {s?.enabled && (
        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
            <h2 className="h2" style={{ margin: 0 }}>Hoje no grupo</h2>
            <span className="tag">{s.count} anúncio{s.count === 1 ? '' : 's'} · {s.people} técnico{s.people === 1 ? '' : 's'}</span>
          </div>
          {s.items.length ? (
            <div className="stack" style={{ gap: 8, marginTop: 10 }}>
              {s.items.map((it, i) => (
                <div key={i} className="cq-vote">
                  <div className="sm muted">{it.name}{it.club ? ` · ${it.club}` : ''} · {ago(it.at)}</div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{it.text}</div>
                </div>
              ))}
            </div>
          ) : (
            <p className="sm faint">Nenhum anúncio de mercado hoje ainda. Eles aparecem aqui conforme os técnicos negociam no grupo.</p>
          )}
          {addOpen ? (
            <div className="stack" style={{ gap: 8, marginTop: 14 }}>
              <p className="sm muted" style={{ margin: 0 }}>Anúncio feito com arte ou print não chega como texto. Escreva aqui o que foi anunciado e ele entra no resumo de hoje.</p>
              <label className="f">
                <span>Técnico</span>
                <select className="in" value={addCoach} onChange={(e) => setAddCoach(e.target.value)}>
                  <option value="">Escolha o técnico</option>
                  {(coaches.data?.clubs ?? []).filter((c) => c.coach).map((c) => <option key={c.coach!.id} value={c.coach!.id}>{c.coach!.name} · {c.name}</option>)}
                </select>
              </label>
              <label className="f">
                <span>O que foi anunciado</span>
                <textarea className="in" rows={3} maxLength={1500} value={addText} onChange={(e) => setAddText(e.target.value)} placeholder="Ex.: Anunciou Calafiori e Merino como reforços." />
              </label>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn pri" disabled={!addCoach || addText.trim().length < 3 || !!busy} onClick={adicionar}>{busy === 'add' ? <span className="spin" /> : 'Adicionar'}</button>
                <button className="btn" onClick={() => setAddOpen(false)}>Fechar</button>
              </div>
            </div>
          ) : (
            <button className="btn auto" style={{ marginTop: 12 }} onClick={() => setAddOpen(true)}>+ Adicionar anúncio feito com arte</button>
          )}
          {(s.senders ?? []).length > 0 && (
            <div className="stack" style={{ gap: 8, marginTop: 16 }}>
              <div className="eyebrow">Técnicos e clubes no resumo</div>
              <p className="sm muted" style={{ margin: 0 }}>Confira o clube vinculado de cada técnico. Desmarque quem não deve entrar, troque o técnico se o número estiver ligado à pessoa errada e escolha o clube em destaque na arte (⭐).</p>
              {(s.senders ?? []).map((x) => {
                const linkedId = links[x.k];
                const pick = (coaches.data?.clubs ?? []).find((c) => c.coach?.id === linkedId);
                const club = pick ? pick.name : x.club;
                const name = pick ? pick.coach!.name : x.name;
                const on = !off.has(x.k);
                return (
                  <div key={x.k} className="cq-vote" style={{ opacity: on ? 1 : 0.55 }}>
                    <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
                      <label className="check" style={{ margin: 0 }}>
                        <input type="checkbox" checked={on} onChange={(e) => setOff((o) => { const n = new Set(o); if (e.target.checked) n.delete(x.k); else n.add(x.k); return n; })} />
                        <b>{name}</b>&nbsp;<span className="muted">· {club ?? 'sem clube vinculado'}</span>&nbsp;<span className="faint sm">({x.count} anúncio{x.count === 1 ? '' : 's'})</span>
                      </label>
                      <button className={`btn sm${highlight === x.k ? ' pri' : ''}`} disabled={!on || !club} onClick={() => setHighlight(highlight === x.k ? '' : x.k)} title="Clube em destaque na arte">{highlight === x.k ? '⭐ Destaque da arte' : '☆ Destacar na arte'}</button>
                    </div>
                    <select className="in" style={{ marginTop: 6 }} value={linkedId ?? ''} onChange={(e) => setLinks((l) => { const n = { ...l }; if (e.target.value) n[x.k] = e.target.value; else delete n[x.k]; return n; })}>
                      <option value="">{x.linked ? `Manter: ${x.name}${x.club ? ` · ${x.club}` : ''}` : 'Vincular a um técnico da liga…'}</option>
                      {(coaches.data?.clubs ?? []).filter((c) => c.coach).map((c) => <option key={c.coach!.id} value={c.coach!.id}>{c.coach!.name} · {c.name}</option>)}
                    </select>
                  </div>
                );
              })}
              {!highlight && <p className="sm faint" style={{ margin: 0 }}>Sem destaque escolhido, a arte usa o clube que mais anunciou.</p>}
            </div>
          )}
          <div className="row" style={{ gap: 8, marginTop: 14 }}>
            <button className="btn pri" disabled={!s.count || !!busy} onClick={montar}>{busy === 'make' ? <><span className="spin" /> Montando…</> : 'Montar resumo de hoje'}</button>
            <button className="btn" disabled={!!busy} onClick={() => st.reload()}>Atualizar</button>
          </div>
        </section>
      )}

      <Sheet open={!!made} onClose={() => setMade(null)}>
        {made && (
          <div className="stack">
            <h2 className="h2" style={{ fontSize: 26, margin: 0 }}>{made.title}</h2>
            <p className="sm muted" style={{ margin: 0 }}>Feito com {made.messages} anúncio{made.messages === 1 ? '' : 's'} de {made.people} técnico{made.people === 1 ? '' : 's'}. Já está na Fila como rascunho; para ajustar o texto, edite por lá.</p>
            <div className="wp-prev"><div className="wp-bubble">{made.art && <img className="wp-photo" src={made.art} alt="Capa do Mercado do Dia" />}{made.body}</div></div>
            <EditBody value={made.body} onChange={(v) => setMade({ ...made, body: v, edited: true })} />
            <section className="cq-vote stack" style={{ gap: 8 }}>
              <label className="check">
                <input type="checkbox" checked={pollOn} onChange={(e) => setPollOn(e.target.checked)} />
                Mandar enquete sobre os negócios junto
              </label>
              {pollOn && (
                <>
                  <label className="f">
                    <span>Pergunta</span>
                    <input className="in" maxLength={255} value={pollQ} onChange={(e) => setPollQ(e.target.value)} />
                  </label>
                  <label className="f">
                    <span>Opções <small className="faint">uma por linha · de 2 a 12</small></span>
                    <textarea className="in" rows={Math.min(12, Math.max(4, pollOpts.split('\n').length))} value={pollOpts} onChange={(e) => setPollOpts(e.target.value)} />
                  </label>
                </>
              )}
            </section>
            {!made.art && <p className="sm faint" style={{ margin: 0 }}>A capa não foi gerada desta vez; o resumo vai só com texto (dá para gerar a arte pela Fila).</p>}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <a className="btn" href="#fila">Editar na Fila</a>
              <button className="btn" disabled={!!busy} onClick={montar}>{busy === 'make' ? <span className="spin" /> : 'Montar de novo'}</button>
              <button className="btn pri" onClick={enviar}>Aprovar e enviar</button>
            </div>
          </div>
        )}
      </Sheet>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar Mercado do Dia</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); toast('Enviado.'); st.reload(); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
