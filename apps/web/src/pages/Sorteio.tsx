import { useEffect, useState } from 'react';
import { api, useAsync } from '../lib';
import { ErrorBox, Icon, Loading, useApp, useToast } from '../ui';
import { approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Club = { name: string; smClubId: string };
type Pick = { n: number; pot: number; coach: string; club: string; smClubId: string; division: 1 | 2 };
type Draw = {
  id: string; title: string; status: 'draft' | 'locked' | 'done'; pots: Club[][]; coaches: Array<{ id: string; name: string }>; commit: string | null;
  total: number; revealed: number; autoEvery: number | null; picks: Pick[]; publicLink: string | null; contentId: string | null;
  links: Array<{ coachId: string; coach: string; link: string; opened: boolean }>;
  rules?: string[];
  exclusive?: Array<{ label: string; coachIds: string[]; clubIds: string[] }>;
  configHash?: string | null;
  published?: boolean;
};

const crest = (id: string) => `/crests/${id}.png`;
type Ex = { label: string; coachIds: string[]; clubIds: string[] };
const copy = async (t: string) => { try { await navigator.clipboard.writeText(t); return true; } catch { return false; } };

/** Sorteio estilo Champions: monta os potes, lacra o resultado, gera um link por técnico e conduz a cerimônia. */
export function Sorteio() {
  const { league } = useApp();
  const toast = useToast();
  const q = useAsync(() => api<{ draw: Draw | null }>(`/leagues/${league.id}/draws`), [league.id]);
  const [d, setD] = useState<Draw | null>(null);
  const [busy, setBusy] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [every, setEvery] = useState(8);
  const [names, setNames] = useState<string | null>(null);
  const [ex, setEx] = useState<Ex[] | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const [post, setPost] = useState<{ id: string; body: string; art: string | null } | null>(null);
  const [cta, setCta] = useState<{ id: string; body: string; art: string | null } | null>(null);
  const [ctaText, setCtaText] = useState('');
  const [ctaWhen, setCtaWhen] = useState('');
  const [ctaTest, setCtaTest] = useState(true);

  useEffect(() => { if (q.data) setD(q.data.draw); }, [q.data]);
  // durante a cerimônia, acompanha as bolinhas abrindo
  useEffect(() => {
    if (d?.status !== 'locked') return;
    const t = window.setInterval(() => { void api<{ draw: Draw | null }>(`/leagues/${league.id}/draws`).then((r) => r.draw && setD(r.draw)).catch(() => undefined); }, 3000);
    return () => window.clearInterval(t);
  }, [d?.status, league.id]);

  const run = async (k: string, fn: () => Promise<{ draw: Draw }>) => {
    setBusy(k);
    try { setD((await fn()).draw); } catch (e) { toast((e as Error).message, true); } finally { setBusy(''); }
  };
  const create = () => run('create', () => api(`/leagues/${league.id}/draws`, { method: 'POST', body: {} }));
  const act = (action: string, extra: Record<string, unknown> = {}) => run(action, () => api(`/leagues/${league.id}/draws/${d!.id}/action`, { method: 'POST', body: { action, ...extra } }));
  const swap = async (cid: string) => {
    if (!d || d.status !== 'draft') return;
    if (!sel) return setSel(cid);
    if (sel === cid) return setSel(null);
    const a = sel;
    setSel(null);
    await run('swap', () => api(`/leagues/${league.id}/draws/${d.id}`, { method: 'PATCH', body: { swap: [a, cid] } }));
  };
  const gerarPost = async () => {
    setBusy('post');
    try { setPost(await api(`/leagues/${league.id}/draws/${d!.id}/post`, { method: 'POST', body: {} })); } catch (e) { toast((e as Error).message, true); } finally { setBusy(''); }
  };
  const gerarCta = async () => {
    setBusy('cta');
    try {
      const r = await api<{ id: string; body: string; art: string | null }>(`/leagues/${league.id}/draws/${d!.id}/cta`, { method: 'POST', body: { when: ctaWhen.trim() || undefined, test: ctaTest } });
      setCta(r);
      setCtaText(r.body);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const mensagem = (l: Draw['links'][number]) =>
    `🎰 *${d!.title.toUpperCase()}*\n\nFala, ${l.coach}! 👇 *Toque no link para ver o sorteio ao vivo e descobrir o SEU clube:*\n${l.link}\n\nEsse link é só seu: quando a sua bolinha sair, o seu clube aparece em destaque na tela.\n🔐 O resultado já está lacrado. Ninguém mexe, nem o ADM.`;

  if (publishing)
    return (
      <div className="wrap">
        <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar · {publishing.title}</h2>
        <PublishPanel item={publishing} onDone={() => { toast('Pronto.'); setPublishing(null); }} />
      </div>
    );
  if (q.error) return <div className="wrap"><ErrorBox error={q.error} retry={q.reload} /></div>;
  if (q.loading && !q.data) return <div className="wrap"><Loading lines={6} /></div>;

  if (!d)
    return (
      <div className="wrap">
        <h2 className="h2">🎰 Sorteio da liga</h2>
        <p className="muted">Sorteio no estilo Champions: 5 potes de 4 clubes, 2 de cada pote para cada divisão, cada técnico com o próprio link para acompanhar ao vivo. Use os 20 técnicos atuais para testar antes de mandar para a nova liga.</p>
        <button className="btn pri" disabled={!!busy} onClick={create}>{busy ? <span className="spin" /> : 'Criar sorteio de teste'}</button>
      </div>
    );

  const n = d.revealed;
  const statusTxt = d.status === 'draft' ? 'Montando os potes' : d.status === 'locked' ? `Cerimônia: ${n} de ${d.total} bolinhas abertas${d.autoEvery ? ` · automático a cada ${d.autoEvery}s` : ''}` : 'Sorteio encerrado';

  return (
    <div className="wrap so">
      <h2 className="h2">🎰 {d.title}</h2>
      <div className={`so-status ${d.status}`}>{statusTxt}</div>

      {d.status === 'draft' && (
        <>
          <p className="muted">A cerimônia abre primeiro a Champions League (Divisão 1), pote 1 ao 5, e depois a Europa League (Divisão 2). Toque em um clube e depois em outro para trocar os dois de lugar. O primeiro de cada pote (★) é o cabeça de chave. Quando os potes estiverem certos, lacre o sorteio: o resultado é gerado e guardado com um código, e ninguém consegue mudar depois.</p>
          <div className="so-pots">
            {d.pots.map((p, i) => (
              <div key={i} className="so-pot">
                <div className="so-pot-h">Pote {i + 1}</div>
                {p.map((c, j) => (
                  <button key={c.smClubId} className={`so-club ${sel === c.smClubId ? 'sel' : ''}`} onClick={() => swap(c.smClubId)} disabled={busy === 'swap'}>
                    <img src={crest(c.smClubId)} alt="" /> <span>{c.name}</span>{j === 0 && <b className="so-seed" title="Cabeça de chave">★</b>}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="so-card">
            <h3>Técnicos na urna ({d.coaches.length})</h3>
            <p className="muted">Um nome por linha. Precisa ter o mesmo número de técnicos e de clubes ({d.pots.reduce((s, p) => s + p.length, 0)}).</p>
            <textarea className="in" rows={8} value={names ?? d.coaches.map((c) => c.name).join('\n')} onChange={(e) => setNames(e.target.value)} />
            {names !== null && (
              <button className="btn" disabled={!!busy} onClick={async () => { const list = names.split('\n').map((x) => x.trim()).filter(Boolean); await run('names', () => api(`/leagues/${league.id}/draws/${d.id}`, { method: 'PATCH', body: { participants: list } })); setNames(null); }}>{busy === 'names' ? <span className="spin" /> : 'Salvar técnicos'}</button>
            )}
          </div>
          <div className="so-card">
            <h3>Pote exclusivo do organizador</h3>
            <p className="muted">Só o ADM pode ter pote exclusivo: ele sai aleatoriamente entre os clubes escolhidos. A regra entra no código lacrado e aparece para todos no card de integridade e na chamada.</p>
            {(ex ?? d.exclusive ?? []).map((g, gi) => {
              const list = ex ?? d.exclusive ?? [];
              const upd = (ng: Ex) => setEx(list.map((x, i) => (i === gi ? ng : x)));
              const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
              return (
                <div key={gi} className="so-ex" style={{ border: '1px solid var(--line)', borderRadius: 12, padding: 12, marginBottom: 10 }}>
                  <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                    <input className="in" style={{ flex: 1 }} value={g.label} maxLength={40} onChange={(e) => upd({ ...g, label: e.target.value })} placeholder="Nome do pote (ex.: Organizador)" />
                    <button className="btn sm" onClick={() => setEx(list.filter((_, i) => i !== gi))}>Remover</button>
                  </div>
                  <div className="eyebrow" style={{ marginTop: 8 }}>ADM</div>
                  <div className="chips">{d.coaches.map((c) => <button key={c.id} className={g.coachIds.includes(c.id) ? 'on' : ''} onClick={() => upd({ ...g, coachIds: g.coachIds.includes(c.id) ? [] : [c.id] })}>{c.name}</button>)}</div>
                  <div className="eyebrow" style={{ marginTop: 8 }}>Clubes elegíveis</div>
                  <div className="chips">{d.pots.flat().map((c) => <button key={c.smClubId} className={g.clubIds.includes(c.smClubId) ? 'on' : ''} onClick={() => upd({ ...g, clubIds: toggle(g.clubIds, c.smClubId) })}>{c.name}</button>)}</div>
                </div>
              );
            })}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              {!(ex ?? d.exclusive ?? []).length && <button className="btn" onClick={() => setEx([{ label: 'Organizador', coachIds: [], clubIds: [] }])}>+ Pote do organizador</button>}
              {ex !== null && <button className="btn pri" disabled={!!busy} onClick={async () => { await run('ex', () => api(`/leagues/${league.id}/draws/${d.id}`, { method: 'PATCH', body: { exclusive: ex.filter((g) => g.coachIds.length === 1 && g.clubIds.length >= 2).slice(0, 1) } })); setEx(null); }}>{busy === 'ex' ? <span className="spin" /> : 'Salvar potes exclusivos'}</button>}
            </div>
          </div>
          {!!d.rules?.length && (
            <div className="so-card">
              <h3>Regra que os técnicos vão ver</h3>
              {d.rules.map((r) => <p key={r} style={{ margin: '4px 0' }}>{r}</p>)}
            </div>
          )}
          <button className="btn pri" disabled={!!busy || ex !== null} onClick={() => act('lock')}>{busy === 'lock' ? <span className="spin" /> : '🔐 Lacrar sorteio e gerar os links'}</button>
        </>
      )}

      {d.status !== 'draft' && (
        <>
          <div className="so-card">
            <h3>Cerimônia</h3>
            <div className="so-actions">
              <button className="btn pri" disabled={!!busy || d.status === 'done'} onClick={() => act('reveal')}>{busy === 'reveal' ? <span className="spin" /> : '⚪ Abrir próxima bolinha'}</button>
              {d.autoEvery ? (
                <button className="btn" disabled={!!busy || d.status === 'done'} onClick={() => act('pause')}>⏸ Pausar automático</button>
              ) : (
                <span className="so-auto">
                  <button className="btn" disabled={!!busy || d.status === 'done'} onClick={() => act('auto', { every })}>▶ Automático</button>
                  <select className="in" value={every} onChange={(e) => setEvery(Number(e.target.value))}>
                    {[5, 8, 12, 20, 30, 60].map((s) => <option key={s} value={s}>a cada {s}s</option>)}
                  </select>
                </span>
              )}
              <button className="btn" disabled={!!busy || d.status === 'done'} onClick={() => act('all')}>⏭ Revelar tudo</button>
              {!d.published && <button className="btn" disabled={!!busy} onClick={() => { if (window.confirm('Reiniciar apaga o resultado lacrado e volta para os potes. Os links dos técnicos continuam os mesmos.')) void act('reset'); }}>↺ Reiniciar teste</button>}
            </div>
            {d.publicLink && (
              <p className="so-link">Link geral (para quem só quer assistir): <a href={d.publicLink} target="_blank" rel="noreferrer">abrir</a> · <button className="lnk" onClick={async () => toast((await copy(d.publicLink!)) ? 'Link copiado.' : d.publicLink!)}>copiar</button></p>
            )}
            {d.commit && <p className="so-commit">🔐 Código lacrado: <code>{d.commit.slice(0, 16)}…</code>{d.configHash && <> · Configuração: <code>{d.configHash.slice(0, 12)}…</code></>}</p>}
            {d.commit && !d.published && (
              <div style={{ marginTop: 8 }}>
                <button className="btn pri" disabled={!!busy} onClick={() => { if (window.confirm('Publicar o código trava o sorteio: depois disso não dá para reiniciar nem mudar potes, técnicos ou regras. Publique quando for o sorteio de verdade.')) void act('publish'); }}>📢 Publicar código (trava o sorteio)</button>
                <button className="lnk" style={{ marginLeft: 8 }} onClick={async () => toast((await copy(`🔐 *SORTEIO LACRADO*\nCódigo do resultado: ${d.commit}\nConfiguração registrada: ${d.configHash ?? '-'}\n\nGuardem esses códigos. No fim a semente é revelada e qualquer um confere no link do sorteio que o resultado é exatamente esse.`)) ? 'Mensagem do código copiada.' : 'Não consegui copiar.')}>copiar mensagem do código</button>
              </div>
            )}
            {d.published && <p className="so-commit">📢 Código publicado: o sorteio está travado e não pode mais ser refeito.</p>}
          </div>

          {!!d.rules?.length && (
            <div className="so-card">
              <h3>📌 Regra anunciada (cabeça de chave)</h3>
              {d.rules.map((r) => <p key={r} style={{ margin: '4px 0' }}>{r}</p>)}
              <p className="muted">Aparece na página do sorteio, na chamada do grupo e na verificação final.</p>
            </div>
          )}

          <div className="so-card">
            <h3>📣 Chamada para o grupo</h3>
            <p className="muted">Arte + texto avisando que cada técnico recebeu o próprio link no privado e precisa abrir para ver o sorteio e o seu clube. Marca todos do grupo.</p>
            <div className="row" style={{ gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <input className="in" style={{ flex: '1 1 200px' }} value={ctaWhen} maxLength={60} placeholder="Quando? ex.: Hoje às 21h" onChange={(e) => setCtaWhen(e.target.value)} />
              <label className="check"><input type="checkbox" checked={ctaTest} onChange={(e) => setCtaTest(e.target.checked)} /> Marcar como TESTE</label>
              <button className="btn pri" disabled={!!busy} onClick={gerarCta}>{busy === 'cta' ? <span className="spin" /> : cta ? 'Gerar de novo' : 'Gerar chamada'}</button>
            </div>
            {cta && (
              <div className="stack" style={{ marginTop: 12 }}>
                {cta.art && <img src={cta.art} alt="Chamada do sorteio" style={{ width: '100%', maxWidth: 640, borderRadius: 14 }} />}
                <textarea className="in" style={{ minHeight: 220 }} value={ctaText} maxLength={4000} onChange={(e) => setCtaText(e.target.value)} />
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <button className="btn pri" onClick={async () => { try { await approveWithEdits(cta.id, `Chamada · ${d.title}`, ctaText, ctaText.trim() !== cta.body.trim()); } catch (e) { return toast((e as Error).message, true); } setPublishing({ id: cta.id, status: 'approved', title: `Chamada · ${d.title}`, body: ctaText, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'sorteio', name: 'Sorteio da liga' }, publications: [] } as unknown as ContentRow); }}>Enviar para um grupo</button>
                  <button className="btn" onClick={async () => toast((await copy(ctaText)) ? 'Texto copiado.' : 'Não consegui copiar.')}>Copiar texto</button>
                  {cta.art && <a className="btn" href={cta.art} target="_blank" rel="noreferrer">Abrir imagem</a>}
                </div>
              </div>
            )}
          </div>

          <div className="so-card">
            <h3>Links dos técnicos</h3>
            <p className="muted">Cada técnico vê o próprio clube em destaque quando a bolinha dele sair. Para o teste, abra alguns links você mesmo.</p>
            <div className="so-links">
              {d.links.map((l) => (
                <div key={l.coachId} className="so-lrow">
                  <span className={`dot ${l.opened ? 'on' : ''}`} title={l.opened ? 'Já abriu' : 'Ainda não abriu'} />
                  <b>{l.coach}</b>
                  <a href={l.link} target="_blank" rel="noreferrer">abrir</a>
                  <button className="lnk" onClick={async () => toast((await copy(mensagem(l))) ? `Mensagem do ${l.coach} copiada.` : l.link)}>copiar mensagem</button>
                </div>
              ))}
            </div>
          </div>

          {d.picks.length > 0 && (
            <div className="so-card">
              <h3>{d.status === 'done' ? 'Resultado' : `Já saíram (${n})`}</h3>
              <div className="so-res">
                {([1, 2] as const).map((k) => (
                  <div key={k}>
                    <div className="so-res-h">Divisão {k}</div>
                    {d.picks.slice(0, n).filter((p) => p.division === k).map((p) => (
                      <div key={p.n} className="so-rrow"><img src={crest(p.smClubId)} alt="" /><b>{p.club}</b><span>{p.coach}</span><em>P{p.pot}</em></div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {d.status === 'done' && (
            <div className="so-card">
              <h3>Post do resultado</h3>
              {!post ? (
                <button className="btn pri" disabled={!!busy} onClick={gerarPost}>{busy === 'post' ? <span className="spin" /> : '🖼️ Gerar post com arte'}</button>
              ) : (
                <>
                  {post.art && <img src={post.art} alt="Arte do sorteio" className="so-art" />}
                  <pre className="so-body">{post.body}</pre>
                  <button className="btn pri" onClick={async () => { try { await approveWithEdits(post.id, d.title, post.body, false); } catch (e) { return toast((e as Error).message, true); } setPublishing({ id: post.id, status: 'approved', title: d.title, body: post.body, tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'sorteio', name: 'Sorteio da liga' }, publications: [] } as unknown as ContentRow); }}>Enviar para um grupo</button>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
