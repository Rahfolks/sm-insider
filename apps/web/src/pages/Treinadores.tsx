import { useState } from 'react';
import { api, useAsync } from '../lib';
import { Crest, Empty, ErrorBox, Loading, Notice, Sheet, useApp, useToast } from '../ui';

type Contact = { linked: boolean; validation: 'grupo' | 'ok' | 'nao_encontrado' | 'pendente' | null; validatedAt: string | null; optOut: boolean; phone: string | null };
type ClubRow = {
  id: string;
  smClubId: string;
  name: string;
  division: string;
  coach: { id: string; name: string; nickname: string | null; since: string | null; source: string; contact: Contact } | null;
  history: Array<{ coach: string; season: number; from: string | null; to: string | null }>;
};
type Res = { season: number; clubs: ClubRow[]; inactive: Array<{ id: string; name: string; nickname: string | null }> };
type PhoneRes = { validation: Contact['validation']; phone: string | null; group: string | null };

const day = (d: string | null) => (d ? d.split('-').reverse().join('/') : '—');
const STATUS: Record<string, { cls: string; label: string }> = {
  grupo: { cls: 'ok', label: 'Marcação ativa · está no grupo' },
  ok: { cls: 'ok', label: 'Número confirmado no WhatsApp' },
  pendente: { cls: 'warn', label: 'Aguardando validação (WhatsApp desconectado)' },
  nao_encontrado: { cls: 'err', label: 'Número sem WhatsApp: confira o número' },
  none: { cls: 'warn', label: 'Sem número: não será marcado' },
  opt_out: { cls: 'warn', label: 'Pediu para não ser marcado' },
};
const statusOf = (c: Contact) => (c.optOut ? STATUS.opt_out! : c.linked ? STATUS[c.validation === 'ok' ? 'ok' : 'grupo']! : STATUS[c.validation ?? 'none'] ?? STATUS.none!);
const phoneMsg = (r: PhoneRes) =>
  r.validation === 'grupo'
    ? `Número confirmado${r.group ? ` no grupo "${r.group}"` : ''}. Marcações ativadas.`
    : r.validation === 'ok'
      ? 'Número confirmado no WhatsApp, mas ele ainda não está nos grupos da liga. A marcação funciona quando ele entrar.'
      : r.validation === 'pendente'
        ? 'WhatsApp desconectado no servidor: o número ficou guardado e será validado quando você tocar em "Validar de novo".'
        : 'O WhatsApp não encontrou esse número (nem com nem sem o 9). Marcações continuam desligadas.';

/** Treinadores: troca de técnico pelo painel, número validado pelo WhatsApp e histórico de vínculos. */
export function Treinadores() {
  const { league, reloadView } = useApp();
  const toast = useToast();
  const data = useAsync(() => api<Res>(`/leagues/${league.id}/coaches`), [league.id]);
  const [swap, setSwap] = useState<ClubRow | null>(null);
  const [phoneFor, setPhoneFor] = useState<ClubRow | null>(null);
  const [name, setName] = useState('');
  const [nick, setNick] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');

  const openSwap = (c: ClubRow) => {
    setSwap(c);
    setName('');
    setNick('');
    setPhone('');
  };
  const doSwap = async () => {
    if (!swap) return;
    setBusy(true);
    try {
      const r = await api<{ previous: string | null; since: string; contact: PhoneRes | null }>(`/leagues/${league.id}/clubs/${swap.id}/coach`, { method: 'POST', body: { name, nickname: nick || undefined, phone: phone || undefined } });
      toast(`${name} agora é o técnico do ${swap.name}${r.previous ? ` (no lugar de ${r.previous})` : ''}.${r.contact ? ` ${phoneMsg(r.contact)}` : ' Informe o WhatsApp para ativar as marcações.'}`, r.contact?.validation === 'nao_encontrado');
      setSwap(null);
      data.reload();
      reloadView();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const doPhone = async (c: ClubRow, value?: string) => {
    if (!c.coach) return;
    setBusy(true);
    try {
      const r = await api<PhoneRes>(`/leagues/${league.id}/coaches/${c.coach.id}/phone`, { method: 'POST', body: value ? { phone: value } : {} });
      toast(phoneMsg(r), r.validation === 'nao_encontrado' || r.validation === 'pendente');
      setPhoneFor(null);
      data.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  if (data.loading && !data.data) return <div className="wrap"><Loading lines={6} /></div>;
  if (data.error) return <div className="wrap"><ErrorBox error={data.error} retry={data.reload} /></div>;
  const clubs = (data.data?.clubs ?? []).filter((c) => !q || `${c.name} ${c.coach?.name ?? ''} ${c.coach?.nickname ?? ''}`.toLocaleLowerCase('pt-BR').includes(q.toLocaleLowerCase('pt-BR')));
  const divisions = [...new Set(clubs.map((c) => c.division))];
  const noCoach = (data.data?.clubs ?? []).filter((c) => !c.coach).length;
  const unlinked = (data.data?.clubs ?? []).filter((c) => c.coach && !c.coach.contact.linked).length;

  return (
    <div className="wrap stack">
      <section className="card">
        <h2 className="h2" style={{ margin: 0 }}>Treinadores</h2>
        <p className="sm muted" style={{ margin: '6px 0 0' }}>
          Quem comanda cada clube e quem será marcado no grupo. Ao trocar um técnico, o anterior sai das marcações e das próximas publicações, o histórico dele fica guardado e os jogos de antes da troca não são atribuídos ao novo.
        </p>
        <div className="row" style={{ gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <input className="in" style={{ flex: '1 1 220px' }} placeholder="Buscar clube ou técnico" value={q} onChange={(e) => setQ(e.target.value)} />
          <span className={`tag ${noCoach ? 'err' : 'ok'}`}>{noCoach ? `${noCoach} clube(s) sem técnico` : '20 clubes com técnico'}</span>
          <span className={`tag ${unlinked ? 'warn' : 'ok'}`}>{unlinked ? `${unlinked} sem marcação ativa` : 'Todos marcáveis'}</span>
        </div>
      </section>

      {divisions.map((dv) => (
        <section key={dv} className="stack">
          <h2 className="eyebrow">{dv}</h2>
          <div className="coach-grid">
            {clubs.filter((c) => c.division === dv).map((c) => {
              const st = c.coach ? statusOf(c.coach.contact) : null;
              return (
                <div key={c.id} className="coach-card">
                  <div className="top">
                    <Crest name={c.name} size={36} />
                    <div>
                      <div className="sm muted">{c.name}</div>
                      <div className="nm">{c.coach ? c.coach.name : 'Sem técnico'}</div>
                      {c.coach?.nickname && <div className="sm faint">"{c.coach.nickname}" no grupo</div>}
                    </div>
                  </div>
                  {c.coach && st && (
                    <>
                      <span className={`tag ${st.cls}`} style={{ alignSelf: 'flex-start', whiteSpace: 'normal' }}>{st.label}{c.coach.contact.phone ? ` · ${c.coach.contact.phone}` : ''}</span>
                      <span className="sm faint">No clube desde {day(c.coach.since)}{c.coach.source === 'manual' ? ' · trocado pelo painel' : ''}</span>
                    </>
                  )}
                  <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                    <button className="btn sm" onClick={() => openSwap(c)}>Trocar técnico</button>
                    {c.coach && (
                      <button className="btn sm" onClick={() => { setPhoneFor(c); setPhone(''); }}>
                        {c.coach.contact.linked ? 'Trocar número' : 'Informar WhatsApp'}
                      </button>
                    )}
                    {c.coach && !c.coach.contact.linked && (c.coach.contact.validation === 'pendente' || c.coach.contact.validation === 'nao_encontrado') && (
                      <button className="btn sm" disabled={busy} onClick={() => doPhone(c)}>Validar de novo</button>
                    )}
                  </div>
                  {c.history.length > 0 && (
                    <details>
                      <summary>Histórico ({c.history.length})</summary>
                      {c.history.map((h, i) => (
                        <div key={i} className="sm" style={{ padding: '4px 0' }}>
                          {h.coach} · temporada {h.season} · {day(h.from)} a {day(h.to)}
                        </div>
                      ))}
                    </details>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
      {!clubs.length && <Empty title="Nada encontrado" />}

      {(data.data?.inactive.length ?? 0) > 0 && (
        <section className="card">
          <h2 className="h2" style={{ fontSize: 18 }}>Ex-técnicos</h2>
          <p className="sm faint" style={{ margin: '0 0 8px' }}>Não são marcados nem entram em novas publicações. O histórico de cada um continua no clube que comandaram.</p>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {data.data!.inactive.map((c) => <span key={c.id} className="tag">{c.name}</span>)}
          </div>
        </section>
      )}

      <Sheet open={!!swap} onClose={() => setSwap(null)}>
        {swap && (
          <div className="stack">
            <h2 className="h2" style={{ fontSize: 26 }}>Trocar técnico do {swap.name}</h2>
            {swap.coach && (
              <Notice kind="warn" title={`${swap.coach.name} sai hoje`}>
                O vínculo dele termina hoje, ele deixa de ser marcado e sai das próximas publicações. O histórico fica guardado. Conteúdos que ainda marcam ele ficam bloqueados até serem corrigidos.
              </Notice>
            )}
            <label className="f">Nome do novo técnico<input className="in" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="ex.: João Marcelo" /></label>
            <label className="f">Apelido no grupo (opcional)<input className="in" value={nick} maxLength={40} onChange={(e) => setNick(e.target.value)} /></label>
            <label className="f">
              WhatsApp com DDD (opcional agora)
              <input className="in" value={phone} maxLength={30} inputMode="tel" onChange={(e) => setPhone(e.target.value)} placeholder="ex.: 55 9678-7571" />
            </label>
            <p className="sm faint" style={{ margin: 0 }}>O servidor confere o número no WhatsApp, com e sem o 9 depois do DDD, e procura a pessoa nos grupos da liga. A marcação só é ativada com o número que o WhatsApp confirmar. Nada é enviado.</p>
            <button className="btn pri" disabled={busy || name.trim().length < 2} onClick={doSwap}>{busy ? <span className="spin" /> : 'Confirmar troca'}</button>
          </div>
        )}
      </Sheet>

      <Sheet open={!!phoneFor} onClose={() => setPhoneFor(null)}>
        {phoneFor?.coach && (
          <div className="stack">
            <h2 className="h2" style={{ fontSize: 26 }}>WhatsApp de {phoneFor.coach.name}</h2>
            <label className="f">
              Número com DDD
              <input className="in" value={phone} maxLength={30} inputMode="tel" onChange={(e) => setPhone(e.target.value)} placeholder="ex.: 55 9678-7571" />
            </label>
            <p className="sm faint" style={{ margin: 0 }}>Conferido no WhatsApp antes de ativar a marcação. Nenhuma mensagem é enviada.</p>
            <button className="btn pri" disabled={busy || phone.replace(/\D/g, '').length < 10} onClick={() => doPhone(phoneFor, phone)}>{busy ? <span className="spin" /> : 'Validar e salvar'}</button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
