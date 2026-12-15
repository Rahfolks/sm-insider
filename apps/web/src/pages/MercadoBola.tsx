import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type St = 'fechado' | 'negociando' | 'interesse' | 'melou' | 'livre' | 'renovou' | 'outro';
type Link = { players: Array<{ player: string; club: string; coach: string | null }>; clubs: Array<{ side: 'from' | 'to'; club: string; coach: string | null }> };
type Deal = { key: string; player: string; from_club: string | null; to_club: string | null; status: St; status_raw: string | null; prev_status: string | null; source: string; source_url: string; posted_at: string | null; current: boolean; isNew: boolean; changed: boolean; link: Link };
type Data = { checkedAt: string | null; report: Array<{ source: string; status: string; count: number }>; sources: Array<{ name: string; url: string }>; deals: Deal[] };

const ST: Record<St, { icon: string; label: string; cls: string }> = {
  fechado: { icon: '✅', label: 'Fechado', cls: 'ok' },
  negociando: { icon: '🤝', label: 'Negociando', cls: 'warn' },
  interesse: { icon: '👀', label: 'Interesse', cls: 'info' },
  melou: { icon: '❌', label: 'Melou', cls: 'bad' },
  livre: { icon: '🆓', label: 'Livre', cls: 'muted' },
  renovou: { icon: '✍️', label: 'Renovou', cls: 'pur' },
  outro: { icon: '📌', label: 'Mercado', cls: 'muted' },
};
type F = 'novos' | 'liga' | St | 'todos';
const hasLink = (d: Deal) => d.link.players.length > 0 || d.link.clubs.some((c) => c.coach);
const rank = (d: Deal) => (hasLink(d) ? 0 : 10) + (d.isNew || d.changed ? 0 : 5) + ({ fechado: 0, negociando: 1, melou: 2, interesse: 3, renovou: 4, livre: 5, outro: 6 }[d.status] ?? 6);

/** Mercado da Bola: vai e vem do futebol mundial cruzado com a liga, virando post com arte. */
export function MercadoBola() {
  const { league } = useApp();
  const toast = useToast();
  const [refresh, setRefresh] = useState(0);
  const d = useAsync(() => api<Data>(`/leagues/${league.id}/mercado-bola${refresh ? '?refresh=true' : ''}`), [league.id, refresh]);
  const [f, setF] = useState<F>('novos');
  const [sel, setSel] = useState<string[] | null>(null);
  const [aud, setAud] = useState<'tecnicos' | 'nenhum'>('tecnicos');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ id: string; body: string; art: string | null; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  if (d.error) return <ErrorBox error={d.error} retry={d.reload} />;
  if (d.loading && !d.data) return <Loading lines={6} />;
  const data = d.data!;
  const deals = data.deals.filter((x) => x.current || x.isNew || x.changed).sort((a, b) => rank(a) - rank(b));
  const shown = deals.filter((x) => (f === 'todos' ? true : f === 'novos' ? x.isNew || x.changed : f === 'liga' ? hasLink(x) : x.status === f));
  const chosen = sel ?? deals.filter((x) => !x.posted_at).slice(0, 6).map((x) => x.key);
  const toggle = (k: string) => setSel(chosen.includes(k) ? chosen.filter((x) => x !== k) : chosen.length >= 8 ? chosen : [...chosen, k]);
  const count = (fn: (x: Deal) => boolean) => deals.filter(fn).length;

  const gerar = async () => {
    setBusy(true);
    try {
      setOut(await api<{ id: string; body: string; art: string | null }>(`/leagues/${league.id}/mercado-bola/post`, { method: 'POST', body: { keys: chosen, audience: aud } }));
      toast('Post montado. Revise o texto e envie.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, 'Mercado da Bola', out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: 'Mercado da Bola', body: '', tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'mercado_bola', name: 'Mercado da Bola' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  if (publishing)
    return (
      <div className="wrap">
        <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar · Mercado da Bola</h2>
        <PublishPanel item={publishing} onDone={() => { toast('Mercado da Bola enviado.'); setPublishing(null); setOut(null); setSel(null); d.reload(); }} />
      </div>
    );

  const fail = data.report.find((r) => r.status !== 'ok');
  return (
    <div className="wrap stack">
      <div>
        <span className="bl-kick">💸 Mercado da Bola</span>
        <h2 className="h2" style={{ margin: '6px 0 0' }}>O vai e vem do futebol mundial</h2>
        <div className="sm muted">Contratações, saídas e negociações do dia, cruzadas com a liga: jogador que também está num elenco do Donos e clube real com o nome de um clube da liga marcam o técnico.</div>
      </div>
      <div className="cp-sync sm">
        🔄 {data.checkedAt ? `Lido às ${new Date(data.checkedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : 'Ainda não lido'} · fonte: {data.sources.map((s, i) => <a key={s.url} href={s.url} target="_blank" rel="noreferrer">{i ? ', ' : ''}{s.name}</a>)}
        {fail && <span className="cp-warn"> · {fail.source}: {fail.status}</span>}
        <button className="btn sm" style={{ marginLeft: 'auto' }} disabled={d.loading} onClick={() => setRefresh((n) => n + 1)}>{d.loading ? <span className="spin" /> : 'Atualizar'}</button>
      </div>
      {!deals.length ? (
        <Empty title="Nada no mercado agora">A fonte não trouxe negócios nesta leitura. Toque em Atualizar mais tarde.</Empty>
      ) : (
        <>
          <div className="chips">
            {([
              ['novos', `🆕 Novidades (${count((x) => x.isNew || x.changed)})`],
              ['liga', `🎮 Mexe com a liga (${count(hasLink)})`],
              ['fechado', `✅ Fechados (${count((x) => x.status === 'fechado')})`],
              ['negociando', `🤝 Negociando (${count((x) => x.status === 'negociando')})`],
              ['interesse', `👀 Interesse (${count((x) => x.status === 'interesse')})`],
              ['melou', `❌ Melou (${count((x) => x.status === 'melou')})`],
              ['todos', `Todos (${deals.length})`],
            ] as Array<[F, string]>).map(([k, l]) => <button key={k} className={f === k ? 'on' : ''} onClick={() => setF(k)}>{l}</button>)}
          </div>
          <div className="mb-list">
            {shown.length === 0 && <div className="sm muted">Nada neste filtro.</div>}
            {shown.map((x) => {
              const s = ST[x.status];
              const on = chosen.includes(x.key);
              return (
                <button key={x.key} className={`mb-row ${on ? 'on' : ''} ${hasLink(x) ? 'liga' : ''}`} onClick={() => toggle(x.key)}>
                  <span className={`mb-chk ${on ? 'on' : ''}`}>{on ? '✓' : ''}</span>
                  <span className="mb-main">
                    <b>{x.player}</b>
                    <small>{x.from_club ?? 'Sem clube'} → {x.to_club ?? (x.status === 'livre' ? 'mercado' : '?')}</small>
                    {x.link.players.map((p) => <small key={p.player} className="mb-hook">🎮 No Donos: {p.club}{p.coach ? ` · @${p.coach}` : ''}</small>)}
                    {x.link.clubs.filter((c) => c.coach).map((c) => <small key={c.side} className="mb-hook">🎮 {c.side === 'to' ? 'Quer' : 'Perde'}: {c.club} do @{c.coach}</small>)}
                  </span>
                  <span className={`mb-st ${s.cls}`}>{s.icon} {s.label}{x.isNew ? ' · novo' : x.changed ? ' · mudou' : ''}</span>
                </button>
              );
            })}
          </div>
          <div className="sm muted">{chosen.length} de até 8 selecionados para o post{chosen.length >= 8 ? ' (limite)' : ''}.</div>
          <div className="chips">
            {([['tecnicos', '🎯 Marcar os técnicos'], ['nenhum', '👥 Sem marcar']] as const).map(([k, l]) => (
              <button key={k} className={aud === k ? 'on' : ''} onClick={() => setAud(k)}>{l}</button>
            ))}
          </div>
          <button className="btn pri" disabled={busy || !chosen.length} onClick={gerar}>{busy ? <span className="spin" /> : out ? 'Montar de novo' : '💸 Montar post com arte'}</button>
        </>
      )}
      {out && (
        <div className="bl-out stack">
          {out.art && <img className="bl-art" src={out.art} alt="Arte do Mercado da Bola" />}
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
    </div>
  );
}
