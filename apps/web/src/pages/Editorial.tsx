import { useEffect, useMemo, useState } from 'react';
import { lastPlayedRound, nextRound, PROGRAMS, TONE_LABEL, TONES, type GenResult, type ProgramDef, type Tone } from '@sm/core';
import { ago, api, ApiError, go, useAsync, useHash } from '../lib';
import { atLeast, Empty, ErrorBox, Icon, Loading, MatchCard, Notice, Sheet, UTabs, useApp, useToast } from '../ui';
import { STATUS_LABEL, type ContentRow } from './Insider';

type Group = { id: string; name: string; kind: 'official' | 'test'; allowed: boolean; listen: boolean; jid: string | null };
type Preview = { result: GenResult; ai?: { used: boolean; note?: string } };

/** Painel de publicação: grupo, modo e agendamento, com as travas visíveis. */
export function PublishPanel({ item, onDone }: { item: ContentRow; onDone: () => void }) {
  const { league, role } = useApp();
  const toast = useToast();
  const groups = useAsync(() => api<{ items: Group[] }>(`/leagues/${league.id}/groups`), [league.id]);
  const [groupId, setGroupId] = useState('');
  const [mode, setMode] = useState<'simulation' | 'live'>('simulation');
  const [when, setWhen] = useState('');
  const [withArt, setWithArt] = useState(true);
  const [busy, setBusy] = useState(false);
  const health = useAsync(() => api<{ whatsapp: { driver: string; state: string }; officialSend: boolean }>('/health'), []);
  const tags = useAsync(() => api<{ items: Array<{ name: string; club: string; status: 'marca' | 'sem_numero' | 'opt_out' | 'inativo' }> }>(`/content/${item.id}/mentions`), [item.id]);
  const stale = (tags.data?.items ?? []).filter((t) => t.status === 'inativo');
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
        ? 'O número do Donos da Bola ainda não está neste grupo (vincule em WhatsApp Connect).'
        : g.kind === 'official' && !health.data?.officialSend
          ? 'Grupos oficiais estão bloqueados durante a homologação.'
          : g.kind === 'official' && !atLeast(role, 'league_admin')
            ? 'Só o administrador da liga envia a grupos oficiais.'
            : health.data?.whatsapp.state !== 'connected'
              ? 'WhatsApp não está conectado no servidor.'
              : null;

  const submit = async () => {
    if (!g) return toast('Escolha um grupo.', true);
    if (stale.length) return toast(`Corrija antes: o texto marca ${stale.map((t) => '@' + t.name).join(', ')}, que não é mais técnico da liga.`, true);
    if (mode === 'live' && liveBlock) return toast(liveBlock, true);
    const scheduledAt = when ? new Date(when).toISOString() : undefined;
    if (scheduledAt && new Date(scheduledAt) < new Date()) return toast('O horário precisa estar no futuro.', true);
    if (mode === 'live' && !confirm(`Enviar de verdade para o grupo "${g.name}"?`)) return;
    setBusy(true);
    try {
      const r = await api<{ status: string; reason?: string }>(`/content/${item.id}/publish`, { method: 'POST', body: { groupId: g.id, mode, scheduledAt, withArt } });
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
            <div className="sm muted">{!x.allowed ? 'Bloqueado' : x.jid ? 'Número do Donos da Bola no grupo' : 'Número do Donos da Bola ainda não entrou'}</div>
          </span>
        </label>
      ))}
      {tags.data && (
        <div className="mtags">
          <b className="sm">Marcações</b>
          {tags.data.items.length ? (
            tags.data.items.map((t) => (
              <span key={t.name} className={`tag ${t.status === 'marca' ? 'ok' : t.status === 'inativo' ? 'err' : 'warn'}`} title={t.club}>
                @{t.name}
                {t.club ? ` · ${t.club}` : ''} ·{' '}
                {t.status === 'marca' ? 'marca de verdade' : t.status === 'inativo' ? 'não é mais técnico: corrija o texto' : t.status === 'opt_out' ? 'pediu para não ser marcado' : 'sem número validado, fica só como texto'}
              </span>
            ))
          ) : (
            <span className="sm faint">Este conteúdo não marca nenhum técnico.</span>
          )}
        </div>
      )}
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
      <label className="check">
        <input type="checkbox" checked={withArt} onChange={(e) => setWithArt(e.target.checked)} />
        Enviar a arte junto (a imagem vai com o texto como legenda)
      </label>
      {mode === 'simulation' && liveBlock && <p className="sm faint" style={{ margin: 0 }}>Envio real indisponível: {liveBlock}</p>}
      <button className="btn pri" disabled={busy || !g || stale.length > 0} onClick={submit}>
        {busy ? <span className="spin" /> : when ? 'Agendar' : mode === 'live' ? 'Enviar agora' : 'Simular envio'}
      </button>
    </div>
  );
}

type Row = ContentRow & { art_url?: string | null };

/** Grupos de programas e o formato de arte de cada um. */
const GROUPS: Array<{ name: string; hint: string; keys: string[] }> = [
  { name: 'Zoeira da rodada', hint: 'Zebra, goleada, crise e manchetes da rodada', keys: ['deu_zebra', 'virou_passeio', 'crise_fc', 'craques_bagres', 'estacionou_o_onibus', 'classificados_da_bola', 'setorista_fake'] },
  { name: 'Jogo a jogo', hint: 'Antes e depois de cada confronto, e o jornal da rodada', keys: ['cara_a_cara', 'pos_jogo', 'previa', 'resultados', 'jornal_da_rodada'] },
  { name: 'Opinião', hint: 'Uma pergunta para o grupo debater', keys: ['opiniao_impopular'] },
  { name: 'Números e mercado', hint: 'Ranking, tabela, transferências e futebol real', keys: ['power_ranking', 'raio_x', 'mercado_da_bola', 'giro_europeu'] },
];
/** Quadros fora do catálogo (sem uso ou substituídos por seções próprias). */
const SOON: string[] = [];
const LISTED = new Set(GROUPS.flatMap((g) => g.keys));
const DEFAULT_SHORTCUTS = ['cara_a_cara', 'pos_jogo', 'deu_zebra', 'jornal_da_rodada'];
const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const FORMAT: Record<string, string> = {
  resultados: 'Placar',
  previa: 'Placar',
  bolao_insider: 'Placar + palpites',
  cara_a_cara: 'Confronto',
  power_ranking: 'Ranking',
  raio_x: 'Tabela',
  craque: 'Destaque',
  sem_filtro: 'Confronto',
  cadeira_quente: 'Manchete',
  microfone_aberto: 'Manchete',
  resenha_da_rodada: 'Falas',
  jornal_da_rodada: 'Jornal',
  classificados_da_bola: 'Classificados',
  setorista_fake: 'Setorista',
  manchetes: 'Manchetes',
  memes: 'Meme',
  pos_jogo: 'Confronto',
  mercado_da_bola: 'Reforços',
  tomou_uma_facada: 'Facada',
  coletiva: 'Coletiva',
  craques_bagres: 'Craques × Bagres',
  deu_zebra: 'Confronto',
  virou_passeio: 'Confronto',
  crise_fc: 'Manchete',
  var_da_resenha: 'Falas',
  plantao_da_zoeira: 'Manchete',
  estacionou_o_onibus: 'Manchete',
  desaparecidos_fc: 'Manchete',
  opiniao_impopular: 'Enquete',
  giro_europeu: 'Manchete',
};

/** Miniatura esquemática do formato da arte. */
function Thumb({ k }: { k: string }) {
  const f = FORMAT[k] ?? 'Manchete';
  const bar = (y: number, w = 44, o = 0.5) => <rect x={10} y={y} width={w} height={5} rx={2.5} fill="currentColor" opacity={o} />;
  return (
    <svg viewBox="0 0 64 80" className="thumb" aria-hidden="true">
      <rect width="64" height="80" rx="8" fill="var(--bg)" />
      <path d="M44 0h20v20z" fill="var(--brand)" />
      {bar(10, 22, 0.9)}
      {f.startsWith('Placar') && [26, 38, 50, 62].map((y) => (
        <g key={y}>
          <circle cx="16" cy={y} r="3.5" fill="currentColor" opacity=".6" />
          <rect x="27" y={y - 3} width="10" height="6" rx="2" fill="currentColor" />
          <circle cx="48" cy={y} r="3.5" fill="currentColor" opacity=".6" />
        </g>
      ))}
      {f === 'Confronto' && (
        <>
          <circle cx="18" cy="38" r="9" fill="currentColor" opacity=".55" />
          <circle cx="46" cy="38" r="9" fill="currentColor" opacity=".55" />
          <rect x="28" y="35" width="8" height="6" rx="2" fill="var(--brand)" />
          {bar(56, 44, 0.35)}
          {bar(64, 30, 0.35)}
        </>
      )}
      {(f === 'Ranking' || f === 'Tabela') && [24, 32, 40, 48, 56, 64].map((y, i) => <rect key={y} x="10" y={y} width="44" height="5" rx="2" fill={i === 0 && f === 'Ranking' ? 'var(--brand)' : 'currentColor'} opacity={i === 0 ? 1 : 0.4} />)}
      {(f === 'Destaque' || f === 'Manchete') && (
        <>
          {bar(22, 40, 0.9)}
          {bar(30, 32, 0.9)}
          <rect x="10" y="44" width="13" height="14" rx="3" fill="currentColor" opacity=".35" />
          <rect x="26" y="44" width="13" height="14" rx="3" fill="var(--brand)" />
          <rect x="42" y="44" width="13" height="14" rx="3" fill="currentColor" opacity=".35" />
        </>
      )}
      {f === 'Jornal' && (
        <>
          <rect x="4" y="4" width="56" height="72" rx="4" fill="#F2EDE3" />
          <rect x="10" y="10" width="44" height="7" rx="1" fill="#15130F" />
          <rect x="10" y="21" width="44" height="1.5" fill="#15130F" />
          <rect x="10" y="26" width="40" height="5" rx="1" fill="#15130F" />
          <rect x="10" y="34" width="30" height="5" rx="1" fill="#15130F" />
          <rect x="10" y="43" width="44" height="9" fill="#15130F" />
          {[56, 61, 66].map((y) => <rect key={y} x="10" y={y} width="20" height="2.5" fill="#15130F" opacity=".5" />)}
          <rect x="34" y="55" width="20" height="14" fill="none" stroke="#15130F" strokeWidth="1.5" />
        </>
      )}
      {f === 'Manchetes' && [24, 40, 56].map((y) => (
        <g key={y}>
          <rect x="8" y={y} width="48" height="12" rx="3" fill="currentColor" opacity=".25" />
          <rect x="8" y={y} width="3" height="12" rx="1.5" fill="var(--brand)" />
          <rect x="15" y={y + 3} width="34" height="3" rx="1.5" fill="currentColor" />
        </g>
      ))}
      {f === 'Craques × Bagres' && (
        <>
          {[24, 36].map((y) => <rect key={y} x="8" y={y} width="48" height="9" rx="3" fill="var(--win)" opacity={y === 24 ? 0.9 : 0.45} />)}
          {[52, 64].map((y) => <rect key={y} x="8" y={y} width="48" height="9" rx="3" fill="var(--loss)" opacity={y === 52 ? 0.9 : 0.45} />)}
        </>
      )}
      {f === 'Reforços' && [0, 1, 2, 3].map((i) => <rect key={i} x={10 + (i % 2) * 23} y={26 + Math.floor(i / 2) * 24} width="20" height="20" rx="3" fill={i === 0 ? 'var(--brand)' : 'currentColor'} opacity={i === 0 ? 1 : 0.4} />)}
      {f === 'Facada' && (
        <>
          <rect x="8" y="24" width="48" height="16" rx="3" fill="var(--loss)" />
          {[46, 56, 66].map((y) => <rect key={y} x="8" y={y} width="48" height="7" rx="3" fill="currentColor" opacity=".4" />)}
        </>
      )}
      {f === 'Coletiva' && (
        <>
          <rect x="27" y="22" width="10" height="18" rx="5" fill="var(--brand)" />
          <path d="M23 34a9 9 0 0 0 18 0M32 43v6" stroke="currentColor" strokeWidth="2" fill="none" />
          {[54, 62, 70].map((y) => <rect key={y} x="10" y={y} width="44" height="5" rx="2" fill="currentColor" opacity=".45" />)}
        </>
      )}
      {f === 'Meme' && (
        <>
          <rect x="8" y="24" width="48" height="40" rx="6" fill="#fff" />
          <circle cx="15" cy="31" r="3" fill="var(--brand)" />
          {[40, 47, 54].map((y, i) => <rect key={y} x="13" y={y} width={i === 2 ? 22 : 38} height="4" rx="2" fill="#0F1419" />)}
        </>
      )}
      {f === 'Falas' && [24, 42, 60].map((y) => <rect key={y} x="10" y={y} width="44" height="13" rx="3" fill="currentColor" opacity=".3" />)}
    </svg>
  );
}

/** Prévia de como a mensagem chega no grupo (balão do WhatsApp). */
function WaPreview({ title, body, art, busy }: { title: string; body: string; art?: string | null; busy?: boolean }) {
  const { view } = useApp();
  const names = (view?.coaches ?? []).map((c) => c.name).sort((a, b) => b.length - a.length);
  const re = names.length ? new RegExp(`(@(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))`, 'g') : null;
  const rich = (t: string) => (re ? t.split(re).map((part, i) => (i % 2 ? <span key={i} className="wa-at">{part}</span> : part.replace(/\*/g, ''))) : t.replace(/\*/g, ''));
  return (
    <div className="wa">
      <div className="wa-bar"><span className="wa-av">DB</span><div><b>La Liga</b><small>Donos da Bola, você</small></div></div>
      <div className="wa-chat">
        <div className="wa-bubble">
          {art ? <img src={art} alt="Arte do conteúdo" /> : <div className="wa-art">{busy ? <span className="spin" /> : <span>A arte aparece aqui depois de salvar</span>}</div>}
          <b>{title || 'Título'}</b>
          <p>{body ? rich(body) : 'O texto do conteúdo aparece aqui.'}</p>
          <small>agora</small>
        </div>
      </div>
    </div>
  );
}

/** Envio em lote do pós-jogo da rodada: aprova e agenda um confronto a cada 3 minutos. */
function PosJogoBatch({ items, onDone }: { items: Row[]; onDone: () => void }) {
  const { league } = useApp();
  const toast = useToast();
  const groups = useAsync(() => api<{ items: Group[] }>(`/leagues/${league.id}/groups`), [league.id]);
  const [gid, setGid] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = (groups.data?.items ?? []).filter((g) => g.allowed && g.jid);
  useEffect(() => {
    if (!gid && ok.length) setGid((ok.find((g) => g.kind === 'official') ?? ok[0]!).id);
  }, [ok, gid]);
  if (!items.length) return null;
  const g = ok.find((x) => x.id === gid);
  const send = async () => {
    if (!g) return toast('Escolha um grupo liberado.', true);
    if (!confirm(`Aprovar e enviar ${items.length} pós-jogo(s) para "${g.name}", um a cada 3 minutos?`)) return;
    setBusy(true);
    try {
      const r = await api<{ scheduled: number; items: Array<{ status: string; error?: string }> }>(`/leagues/${league.id}/content/publish-batch`, { method: 'POST', body: { ids: items.map((c) => c.id), groupId: g.id, mode: 'live', spacingMin: 3 } });
      const errs = r.items.filter((x) => x.status === 'error');
      toast(`${r.scheduled} agendado(s) para ${g.name}. O primeiro sai em instantes.${errs.length ? ` ${errs.length} com erro: ${errs[0]!.error}` : ''}`, errs.length > 0);
      onDone();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card batch">
      <div>
        <b>Pós-jogo da rodada pronto</b>
        <div className="sm muted">{items.length} confronto(s) com perguntas para os técnicos. Confira as artes abaixo e envie todos de uma vez.</div>
      </div>
      <select className="in" value={gid} onChange={(e) => setGid(e.target.value)} aria-label="Grupo do envio">
        {ok.map((x) => <option key={x.id} value={x.id}>{x.name}{x.kind === 'official' ? ' (oficial)' : ' (teste)'}</option>)}
      </select>
      <button className="btn pri" disabled={busy || !g} onClick={send}>{busy ? <span className="spin" /> : `Aprovar e enviar ${items.length}`}</button>
    </div>
  );
}

export function Editorial({ section = 'criar', filaTab = 'fila' }: { section?: 'criar' | 'fila'; filaTab?: 'fila' | 'publicados' }) {
  const { view, league, role } = useApp();
  const toast = useToast();
  const [, arg] = useHash();
  const [tab, setTab] = useState<'criar' | 'fila' | 'publicados'>(section === 'fila' ? filaTab : 'criar');
  useEffect(() => {
    if (section === 'fila') setTab(filaTab);
  }, [section, filaTab]);
  const [program, setProgram] = useState<ProgramDef | null>(null);
  const [division, setDivision] = useState(view?.divisions[0]?.name ?? '');
  const [matchId, setMatchId] = useState('');
  const [club, setClub] = useState('*');
  const [mode, setMode] = useState<'pre' | 'pos' | 'resposta'>('pre');
  const [find, setFind] = useState('');
  const [showOld, setShowOld] = useState(false);
  const [newsId, setNewsId] = useState<string | null>(null);
  const [digest, setDigest] = useState(false);
  const [openGroup, setOpenGroup] = useState<string | null>(GROUPS[0]!.name);
  const [quoteIds, setQuoteIds] = useState<number[]>([]);
  const [tone, setTone] = useState<Tone>('jornalistico');
  const [useAI, setUseAI] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState<Row | null>(null);
  const [saved, setSaved] = useState<Row | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const [artUrl, setArtUrl] = useState<Record<string, string>>({});
  const programs = useAsync(() => api<{ ai: boolean }>('/programs'), []);
  const queue = useAsync(() => api<{ items: Row[] }>(`/leagues/${league.id}/content`), [league.id]);
  const admin = atLeast(role, 'league_admin');
  // atalhos: os quadros mais usados nos últimos conteúdos (ou um padrão)
  const shortcuts = useMemo(() => {
    const n = new Map<string, number>();
    for (const c of queue.data?.items ?? []) if (c.programs?.key && GROUPS.some((g) => g.keys.includes(c.programs.key))) n.set(c.programs.key, (n.get(c.programs.key) ?? 0) + 1);
    const used = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k).slice(0, 4);
    return [...used, ...DEFAULT_SHORTCUTS.filter((k) => !used.includes(k))].slice(0, 5);
  }, [queue.data]);

  // atalhos vindos de outras telas: #editorial/cara_a_cara:<matchId> ou #editorial/resenha_da_rodada:1,2,3
  useEffect(() => {
    if (!arg) return;
    const [key, rest] = arg.split(':');
    const p = PROGRAMS.find((x) => x.key === key);
    if (!p) return;
    pick(p);
    if (p.key === 'cara_a_cara' && rest) {
      setMatchId(rest);
      const m = (view?.divisions ?? []).flatMap((d) => d.matches).find((x) => x.smId === rest);
      if (m) setMode(m.played ? 'pos' : 'pre');
    }
    if (p.key === 'giro_europeu') setNewsId(rest || null);
    if (p.key === 'resenha_da_rodada' && rest) setQuoteIds(rest.split(',').map(Number).filter(Boolean));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arg]);

  const upcoming = useMemo(
    () =>
      (view?.divisions ?? []).flatMap((d) => {
        const nr = nextRound(d);
        return nr === null ? [] : d.matches.filter((m) => m.round === nr);
      }),
    [view],
  );
  const finished = useMemo(
    () =>
      (view?.divisions ?? []).flatMap((d) => {
        const lr = lastPlayedRound(d);
        return lr === null ? [] : d.matches.filter((m) => m.round === lr && m.played);
      }),
    [view],
  );
  const matchList = program?.key === 'pos_jogo' ? finished : program?.key === 'cara_a_cara' ? (mode === 'pos' ? finished : mode === 'resposta' ? [...upcoming, ...finished] : upcoming) : upcoming;

  function pick(p: ProgramDef) {
    setTab('criar');
    setNewsId(null);
    setProgram(p);
    setTone(p.defaultTone);
    setPreview(null);
    setEditing(null);
    setSaved(null);
    if (p.scope === 'division_or_all') setDivision('*');
    else if (division === '*') setDivision(view?.divisions[0]?.name ?? '');
    setTimeout(() => document.getElementById('ed-config')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  }

  const scope = () =>
    program?.scope === 'match' ? (program.key === 'cara_a_cara' ? { matchId, mode } : { matchId }) : program?.scope === 'quotes' ? { quoteIds } : program?.scope === 'league' ? (program.key === 'giro_europeu' ? (digest ? { digest: true } : newsId ? { newsId } : {}) : {}) : program?.scope === 'club' || program?.scope === 'club_or_all' ? { club } : { division };

  const runPreview = async () => {
    if (!program) return;
    if (program.scope === 'match' && !matchId) return toast('Escolha o confronto.', true);
    if (program.scope === 'club' && (!club || club === '*')) return toast('Escolha o clube.', true);
    setBusy('preview');
    setSaved(null);
    try {
      const p = await api<Preview>(`/leagues/${league.id}/content/preview`, { method: 'POST', body: { program: program.key, scope: scope(), tone, ai: useAI } });
      setPreview(p);
      if (p.result.ok) {
        setTitle(p.result.title);
        {
          // perguntas que já estão no texto não são repetidas no fim
          const txt = p.result.body;
          const extra = Object.entries(p.result.questions ?? {}).map(([c, qs]) => [c, qs.filter((q) => !txt.includes(q))] as const).filter(([, qs]) => qs.length);
          setBody(txt + (extra.length ? '\n\n' + extra.map(([c, qs]) => `Para ${c}:\n${qs.map((q) => `• ${q}`).join('\n')}`).join('\n\n') : ''));
        }
        setTimeout(() => document.getElementById('ed-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
      }
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  /** Atualiza o texto do conteúdo com os dados de agora (mesmo jogo, mesmo quadro). */
  const refreshText = async (c: Row) => {
    setBusy(`refresh:${c.id}`);
    try {
      const r = await api<{ note: string | null }>(`/content/${c.id}/refresh`, { method: 'POST' });
      toast(r.note ? `Texto atualizado. ${r.note}` : 'Texto atualizado. Se a manchete mudou, refaça a arte.');
      queue.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const makeArt = async (id: string) => {
    setBusy(`art:${id}`);
    try {
      const r = await api<{ signedUrl?: string | null }>(`/content/${id}/art`, { method: 'POST' });
      if (r.signedUrl) setArtUrl((x) => ({ ...x, [id]: r.signedUrl! }));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  /** Salva (rascunho ou nova versão) e já gera a arte. */
  const save = async () => {
    if (title.trim().length < 3 || body.trim().length < 10) return toast('Título e texto estão curtos demais.', true);
    setBusy('save');
    try {
      let id: string;
      if (editing) {
        await api(`/content/${editing.id}`, { method: 'PATCH', body: { title, body } });
        id = editing.id;
        toast('Nova versão salva. Ela volta para rascunho e precisa de aprovação.');
      } else if (preview?.result.ok && program) {
        const r = await api<{ id: string }>(`/leagues/${league.id}/content`, {
          method: 'POST',
          body: { program: program.key, scope: scope(), tone, title, body, data: { ...preview.result.data, poll: preview.result.poll }, missing: preview.result.missing },
        });
        id = r.id;
        toast('Rascunho salvo. Gerando a arte…');
      } else return;
      const row: Row = { ...(editing ?? ({} as Row)), id, title, body, status: 'draft', programs: editing?.programs ?? { key: program!.key, name: program!.name }, publications: editing?.publications ?? [], created_at: new Date().toISOString() } as Row;
      setSaved(row);
      setPreview(null);
      setEditing(null);
      queue.reload();
      await makeArt(id);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy((b) => (b === 'save' ? null : b));
    }
  };

  const act = async (c: Row, action: 'approve' | 'reject', thenPublish = false) => {
    setBusy(`${action}:${c.id}`);
    try {
      await api(`/content/${c.id}/${action}`, { method: 'POST' });
      toast(action === 'approve' ? 'Aprovado.' : 'Rejeitado.');
      if (thenPublish) setPublishing({ ...c, status: 'approved' });
      if (saved?.id === c.id) setSaved({ ...c, status: action === 'approve' ? 'approved' : 'rejected' });
      queue.reload();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const edit = (c: Row) => {
    setTab('criar');
    setEditing(c);
    setSaved(null);
    setPreview(null);
    setProgram(PROGRAMS.find((p) => p.key === c.programs.key) ?? null);
    setTitle(c.title);
    setBody(c.body);
    setTimeout(() => document.getElementById('ed-review')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const items = queue.data?.items ?? [];
  const pendingAll = items.filter((c) => c.programs.key !== 'papo' && ['draft', 'in_review', 'approved', 'scheduled'].includes(c.status));
  // rascunho parado há mais de 3 dias sai da lista principal (continua acessível)
  const staleCut = Date.now() - 3 * 864e5;
  const isStale = (c: Row) => c.status === 'draft' && Date.parse(c.created_at) < staleCut;
  const staleCount = pendingAll.filter(isStale).length;
  const pending = showOld ? pendingAll : pendingAll.filter((c) => !isStale(c));
  const published = items.filter((c) => c.status === 'published');
  const res = preview?.result;
  const art = (c: Row) => artUrl[c.id] ?? c.art_url ?? null;

  const divLabel = (d: string) => {
    const n = d.match(/\d+/)?.[0];
    const b = n ? league.branding?.divisions?.[n] : null;
    return b?.title ? `${b.title} · D${n}` : d;
  };
  const card = (c: Row) => {
    const lastPub = c.publications?.[0];
    return (
      <article key={c.id} className={`qcard q-${c.status}`}>
        <button className="qart" onClick={() => !art(c) && makeArt(c.id)} aria-label={art(c) ? `Arte: ${c.title}` : 'Gerar arte'}>
          {art(c) ? <img src={art(c)!} alt="" loading="lazy" /> : busy === `art:${c.id}` ? <span className="spin" /> : <span className="sm muted">Gerar arte</span>}
        </button>
        <div className="qbody">
          <div className="qtags">
            <span className="tag br">{c.programs.name}</span>
            {(c.scope as { division?: string } | null)?.division && <span className={`tag div-tag d${((c.scope as { division?: string }).division!.match(/\d+/) ?? ['1'])[0]}`}>{divLabel((c.scope as { division?: string }).division!)}</span>}
            <span className={`tag ${c.status === 'published' ? 'ok' : c.status === 'approved' || c.status === 'scheduled' ? 'warn' : ''}`}>{STATUS_LABEL[c.status]}</span>
          </div>
          <b className="qtitle">{c.title}</b>
          <span className="sm muted">
            {ago(c.created_at)}
            {lastPub ? ` · ${lastPub.mode === 'simulation' ? 'simulação' : 'envio'} ${lastPub.status}${lastPub.wa_groups ? ` → ${lastPub.wa_groups.name}` : ''}` : ''}
          </span>
          <div className="qact">
            {c.status === 'draft' && admin && <button className="btn pri" disabled={busy === `approve:${c.id}`} onClick={() => act(c, 'approve', true)}>{busy === `approve:${c.id}` ? <span className="spin" /> : 'Aprovar e publicar'}</button>}
            {['approved', 'scheduled', 'published'].includes(c.status) && <button className="btn pri" onClick={() => setPublishing(c)}>{c.status === 'published' ? 'Publicar de novo' : 'Publicar'}</button>}
            {c.status !== 'published' && <button className="mini" onClick={() => edit(c)}>Editar</button>}
            {c.status !== 'published' && !['fabrica_memes', 'arte_jogo', 'craque_rodada', 'craque_resultado', 'enquete'].includes(c.programs.key) && <button className="mini" disabled={busy === `refresh:${c.id}`} onClick={() => refreshText(c)}>{busy === `refresh:${c.id}` ? <span className="spin" /> : 'Atualizar texto'}</button>}
            {art(c) && <button className="mini" disabled={busy === `art:${c.id}`} onClick={() => makeArt(c.id)}>Refazer arte</button>}
            {c.status === 'draft' && admin && <button className="mini" onClick={() => act(c, 'reject')}>Rejeitar</button>}
            {c.status === 'draft' && !admin && <span className="sm faint">Aguardando aprovação do admin</span>}
          </div>
        </div>
      </article>
    );
  };

  return (
    <div className="wrap">
      {section === 'fila' && tab === 'criar' && (
        <button className="btn auto" style={{ marginBottom: 12 }} onClick={() => { setEditing(null); setTab(filaTab); }}>← Voltar para a Fila</button>
      )}

      {tab === 'criar' && (
        <div className="ed">
          {!editing && program && (
            <section className="picked">
              <div className="pcard on">
                <Thumb k={program.key} />
                <span className="pinfo">
                  <b>{program.name}</b>
                  <span>{program.description}</span>
                  <small>{FORMAT[program.key]}</small>
                </span>
              </div>
              <button className="btn auto" onClick={() => { setProgram(null); setPreview(null); setSaved(null); }}>Trocar</button>
            </section>
          )}
          {!editing && !program && (
            <section className="stack" style={{ gap: 10 }}>
              <input className="in" placeholder="Buscar quadro (ex.: zebra, coletiva, mercado)" value={find} onChange={(e) => setFind(e.target.value)} aria-label="Buscar quadro" />
              {find.trim() ? (
                <div className="pgrid compact">
                  {PROGRAMS.filter((p) => LISTED.has(p.key) && norm(`${p.name} ${p.description}`).includes(norm(find.trim()))).map((p) => (
                    <button key={p.key} className="pcard" onClick={() => pick(p)}>
                      <span className="pinfo"><b>{p.name}</b><span>{p.description}</span></span>
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="eyebrow" style={{ margin: 0 }}>Atalhos</div>
                  <div className="chips">
                    {shortcuts.map((k) => {
                      const p = PROGRAMS.find((x) => x.key === k);
                      return p ? <button key={k} onClick={() => pick(p)}>{p.name}</button> : null;
                    })}
                  </div>
                  {GROUPS.map((g) => (
                    <div key={g.name} className={`pgroup acc${openGroup === g.name ? ' open' : ''}`}>
                      <button className="acc-head" onClick={() => setOpenGroup(openGroup === g.name ? null : g.name)} aria-expanded={openGroup === g.name}>
                        <span><b>{g.name}</b><small>{g.hint}</small></span>
                        <span className="acc-n">{g.keys.length}</span>
                      </button>
                      {openGroup === g.name && (
                        <div className="pgrid compact">
                          {g.keys.map((k) => {
                            const p = PROGRAMS.find((x) => x.key === k);
                            if (!p) return null;
                            return (
                              <button key={k} className="pcard" onClick={() => pick(p)}>
                                <Thumb k={k} />
                                <span className="pinfo">
                                  <b>{p.name}</b>
                                  <span>{p.description}</span>
                                  <small>{FORMAT[k]}</small>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </>
              )}
            </section>
          )}

          {program && !editing && !saved && (
            <section className="card estep" id="ed-config">
              <h2 className="h2"><span className="stepn">2</span>Configurar</h2>
              {program.key === 'giro_europeu' && (
                <>
                  <div className="eyebrow">Formato</div>
                  <div className="chips" style={{ marginBottom: 6 }}>
                    <button className={!digest ? 'on' : ''} onClick={() => { setDigest(false); setPreview(null); }}>{newsId ? 'Notícia escolhida' : 'Notícia mais recente'}</button>
                    <button className={digest ? 'on' : ''} onClick={() => { setDigest(true); setPreview(null); }}>Resumo da semana por clube</button>
                  </div>
                  <p className="sm faint" style={{ margin: '0 0 8px' }}>
                    {digest ? 'Junta as notícias reais dos últimos 7 dias por elenco da liga e marca o técnico de cada um.' : 'Uma notícia real com jogador de um elenco da liga, marcando o técnico. Para escolher outra notícia, use Tendências.'}
                  </p>
                </>
              )}
              {program.scope === 'match' && (
                <>
                  {program.key === 'cara_a_cara' && (
                    <>
                      <div className="eyebrow">Modalidade</div>
                      <div className="chips" style={{ marginBottom: 6 }}>
                        {([['pre', 'Pré-jogo'], ['pos', 'Pós-jogo'], ['resposta', 'Direito de resposta']] as const).map(([k, l]) => (
                          <button key={k} className={mode === k ? 'on' : ''} onClick={() => { setMode(k); setMatchId(''); setPreview(null); }}>{l}</button>
                        ))}
                      </div>
                      <p className="sm faint" style={{ margin: '0 0 8px' }}>
                        {mode === 'pre'
                          ? 'Uma pergunta diferente para cada técnico, a partir do favoritismo, retrospecto, sequência, artilheiros, reforços e falas no grupo.'
                          : mode === 'pos'
                            ? 'O que aconteceu no jogo: vencedor, derrotado, zebra, goleada, liderança e quem decidiu. Uma pergunta para cada técnico.'
                            : 'Usa uma fala real de um dos técnicos (resposta ao Donos da Bola no grupo) e dá o direito de resposta ao adversário. Nunca inventa declarações.'}
                      </p>
                    </>
                  )}
                  <div className="eyebrow">Confronto</div>
                  {matchList.length ? (
                    <div className="pickmatch">
                      {matchList.map((m) => (
                        <div key={m.smId} className={matchId === m.smId ? 'sel' : ''}>
                          <MatchCard m={m} pills={false} onOpen={() => setMatchId(m.smId)} />
                        </div>
                      ))}
                    </div>
                  ) : (
                    <Empty title={program.key === 'pos_jogo' || mode === 'pos' ? 'Nenhum jogo encerrado na última rodada' : 'Nenhum jogo futuro capturado'} />
                  )}
                </>
              )}
              {(program.scope === 'division' || program.scope === 'division_or_all') && (
                <>
                  <div className="eyebrow">Divisão</div>
                  <div className="chips">
                    {program.scope === 'division_or_all' && <button className={division === '*' ? 'on' : ''} onClick={() => setDivision('*')}>Todas</button>}
                    {view?.divisions.map((d) => <button key={d.name} className={division === d.name ? 'on' : ''} onClick={() => setDivision(d.name)}>{d.name}</button>)}
                  </div>
                </>
              )}
              {(program.scope === 'club' || program.scope === 'club_or_all') && (
                <>
                  <div className="eyebrow">{program.scope === 'club' ? 'Técnico / clube' : 'Clube'}</div>
                  <div className="chips">
                    {program.scope === 'club_or_all' && <button className={club === '*' ? 'on' : ''} onClick={() => setClub('*')}>Toda a liga</button>}
                    {(view?.divisions ?? [])
                      .flatMap((d) => d.standings)
                      .filter((r) => program.key !== 'mercado_da_bola' || (view?.transfers ?? []).some((t) => t.toId === r.smClubId || t.fromId === r.smClubId))
                      .map((r) => (
                        <button key={r.smClubId} className={club === r.smClubId ? 'on' : ''} onClick={() => setClub(r.smClubId)}>
                          {r.name}
                          {program.key === 'coletiva' ? ` · ${(view?.coaches ?? []).find((c) => c.smClubId === r.smClubId)?.name ?? 'sem técnico'}` : ''}
                        </button>
                      ))}
                  </div>
                  {program.key === 'mercado_da_bola' && !(view?.transfers ?? []).length && <p className="sm muted">Nenhuma transferência capturada ainda. Abra o mercado no jogo com a extensão.</p>}
                </>
              )}
              {program.scope === 'quotes' && (
                <p className="sm">{quoteIds.length ? `${quoteIds.length} fala(s) escolhidas.` : <a href="#grupo">Escolha as falas em Grupo →</a>}</p>
              )}
              <div className="eyebrow">Tom</div>
              <div className="chips">
                {TONES.map((t) => <button key={t} className={tone === t ? 'on' : ''} onClick={() => setTone(t)}>{TONE_LABEL[t]}</button>)}
              </div>
              <div className="row" style={{ marginTop: 14, alignItems: 'center' }}>
                <label className="check" title={programs.data?.ai ? '' : 'Configure AI_* no servidor para ativar'}>
                  <input type="checkbox" checked={useAI} disabled={!programs.data?.ai} onChange={(e) => setUseAI(e.target.checked)} /> Reescrever o tom com IA {programs.data?.ai ? '' : '(não configurada)'}
                </label>
                <button className="btn pri auto" onClick={runPreview} disabled={busy === 'preview'}>
                  {busy === 'preview' ? <span className="spin" /> : preview ? 'Gerar de novo' : 'Gerar conteúdo'}
                </button>
              </div>
              {res && !res.ok && (
                <div style={{ marginTop: 14 }}>
                  <Notice title="Geração bloqueada: faltam dados">
                    {res.reason} {res.missing.length > 0 && <>Faltando: {res.missing.map((m) => m.label).join(', ')}.</>}
                  </Notice>
                </div>
              )}
            </section>
          )}

          {((res && res.ok) || editing || saved) && (
            <section className="card estep review" id="ed-review">
              <div>
                <h2 className="h2"><span className="stepn">3</span>{saved ? 'Pronto para publicar' : editing ? `Editando: ${editing.programs.name}` : 'Revisar o texto'}</h2>
                {preview?.ai?.note && <Notice title={preview.ai.note} />}
                {res?.ok && res.missing.length > 0 && <p className="sm muted">Ficou de fora por falta de dado: {res.missing.map((m) => m.label).join(', ')}.</p>}
                {saved ? (
                  <div className="stack">
                    <p className="muted" style={{ margin: 0 }}>Rascunho salvo{saved.status === 'approved' ? ' e aprovado' : ''}. Confira a arte ao lado.</p>
                    <div className="qact">
                      {saved.status === 'draft' && admin && <button className="btn pri" disabled={busy === `approve:${saved.id}`} onClick={() => act(saved, 'approve', true)}>Aprovar e publicar</button>}
                      {saved.status === 'approved' && <button className="btn pri" onClick={() => setPublishing(saved)}>Publicar</button>}
                      <button className="btn" onClick={() => edit(saved)}>Editar texto</button>
                      <button className="btn" disabled={busy === `art:${saved.id}`} onClick={() => makeArt(saved.id)}>Refazer arte</button>
                      <button className="btn ghost" onClick={() => { setSaved(null); setProgram(null); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Criar outro</button>
                    </div>
                  </div>
                ) : (
                  <div className="stack">
                    <label className="f">Título<input className="in" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} id="ed-title" /></label>
                    <label className="f">Texto<textarea className="in" value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} id="ed-body" /></label>
                    {res?.ok && res.poll && <p className="sm muted" style={{ margin: 0 }}>Enquete anexada: “{res.poll.question}” ({res.poll.options.length} opções).</p>}
                    <div className="qact">
                      <button className="btn pri" onClick={save} disabled={busy === 'save'}>{busy === 'save' ? <span className="spin" /> : editing ? 'Salvar versão e gerar arte' : 'Salvar e gerar arte'}</button>
                      <button className="btn ghost" onClick={() => { setPreview(null); setEditing(null); }}>Descartar</button>
                    </div>
                  </div>
                )}
              </div>
              <WaPreview title={title} body={body} art={saved ? art(saved) : editing ? art(editing) : null} busy={!!saved && busy === `art:${saved.id}`} />
            </section>
          )}
        </div>
      )}

      {(tab === 'fila' || tab === 'publicados') && (
        <section>
          {queue.error && <ErrorBox error={queue.error} retry={queue.reload} />}
          {queue.loading && !queue.data ? (
            <Loading />
          ) : (tab === 'fila' ? pendingAll : published).length ? (
            <>
            {tab === 'fila' && admin && <PosJogoBatch items={pending.filter((c) => c.programs.key === 'pos_jogo' && ['draft', 'in_review', 'approved'].includes(c.status))} onDone={() => queue.reload()} />}
            <div className="qgrid">{(tab === 'fila' ? pending : published).slice(0, 30).map(card)}</div>
            {tab === 'fila' && staleCount > 0 && <button className="btn auto" style={{ marginTop: 12 }} onClick={() => setShowOld(!showOld)}>{showOld ? 'Esconder rascunhos antigos' : `Mostrar ${staleCount} rascunho${staleCount > 1 ? 's' : ''} com mais de 3 dias`}</button>}
            </>
          ) : (
            <Empty title={tab === 'fila' ? 'Fila vazia' : 'Nada publicado ainda'}>{tab === 'fila' ? 'Rascunhos e aprovados aparecem aqui.' : 'O que for enviado ao grupo aparece aqui.'}</Empty>
          )}
        </section>
      )}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Publicar</h2>
            <p className="muted" style={{ marginTop: 0 }}>{publishing.title}</p>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); queue.reload(); if (saved) setSaved(null); if (section === 'fila') setTab('publicados'); else go('fila/publicados'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
