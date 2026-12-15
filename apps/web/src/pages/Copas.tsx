import { useState } from 'react';
import { api, fmtDate, useAsync } from '../lib';
import { Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { EditBody, approveWithEdits } from './EditBody';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type M = { sm_fix_id: number; comp_name: string; round_name: string | null; match_date: string | null; home_id: string; away_id: string; home_name: string; away_name: string; home_score: number | null; away_score: number | null; home_pen: number | null; away_pen: number | null; played: boolean; note: string | null };
type Comp = { name: string; type: string; matches: M[] };
type Aud = 'tecnicos' | 'todos' | 'nenhum';
const LABEL: Record<string, string> = { leaguecup: 'Copa da liga', smfacup: 'Copa SMFA', supercup: 'Super Copa SMFA', smfashield: 'SMFA Shield' };
const isFinal = (r: string | null) => /final/i.test(r ?? '') && !/semi|quart|oitav/i.test(r ?? '');
const ago = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 2) return 'agora há pouco';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

/** Monta o post com enquete de um jogo de copa em aberto (a final em destaque): título, texto editável, arte e envio. */
function PollMaker({ m, onClose }: { m: M; onClose: () => void }) {
  const { league } = useApp();
  const toast = useToast();
  const final = isFinal(m.round_name);
  const [title, setTitle] = useState('');
  const [used, setUsed] = useState<string[]>([]);
  const [question, setQuestion] = useState(final ? `🏆 ${m.comp_name}: quem levanta a taça?` : `⚔️ ${m.home_name} × ${m.away_name}: quem passa?`);
  const [opts, setOpts] = useState<string[]>(final ? [`🏆 ${m.home_name}`, `🏆 ${m.away_name}`, '🧤 Só nos pênaltis'] : [m.home_name, m.away_name, '🧤 Só nos pênaltis']);
  const [aud, setAud] = useState<Aud>('tecnicos');
  const [art, setArt] = useState(true);
  const [busy, setBusy] = useState('');
  const [out, setOut] = useState<{ id: string; art: string | null; body: string; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const name = `${final ? 'Final' : 'Copa'} · ${m.comp_name}`;

  const novoTitulo = async () => {
    setBusy('title');
    try {
      const r = await api<{ title: string }>(`/leagues/${league.id}/cups/${m.sm_fix_id}/title`, { method: 'POST', body: { avoid: [...used, title].filter(Boolean).slice(-8) } });
      setUsed((u) => [...u, r.title]);
      setTitle(r.title);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const montar = async () => {
    setBusy('make');
    try {
      const options = opts.map((o) => o.trim()).filter(Boolean);
      const r = await api<{ id: string; art: string | null; body: string; title: string }>(`/leagues/${league.id}/cups/${m.sm_fix_id}/poll`, { method: 'POST', body: { ...(title.trim().length >= 3 ? { title: title.trim() } : {}), question: question.trim(), options, audience: aud, art } });
      if (!title.trim()) setTitle(r.title);
      setOut(r);
      toast('Post montado. Revise o texto e envie.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy('');
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, name, out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: name, body: '', tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'copa_final', name: 'Final de Copa' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  if (publishing)
    return (
      <>
        <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar · {name}</h2>
        <PublishPanel item={publishing} onDone={() => { toast('Enviado. A enquete vai junto com o post.'); onClose(); }} />
      </>
    );
  return (
    <div className="stack">
      <div>
        <span className="bl-kick">{final ? '🏆 Final' : m.round_name ?? 'Copa'} · {m.comp_name}</span>
        <h2 className="h2" style={{ margin: '6px 0 0', fontSize: 26 }}>{m.home_name} × {m.away_name}</h2>
        {m.match_date && <div className="faint sm">{fmtDate(m.match_date)}</div>}
      </div>
      <label className="f">Título provocativo
        <div className="row" style={{ gap: 8 }}>
          <input className="in" value={title} maxLength={140} onChange={(e) => setTitle(e.target.value)} placeholder="Deixe vazio e eu escrevo um" style={{ flex: 1 }} />
          <button className="btn" disabled={!!busy} onClick={novoTitulo} title="Gerar outro título">{busy === 'title' ? <span className="spin" /> : '🎲 Gerar'}</button>
        </div>
      </label>
      <label className="f">Pergunta da enquete
        <input className="in" value={question} maxLength={255} onChange={(e) => setQuestion(e.target.value)} />
      </label>
      <div className="f">Opções
        <div className="stack" style={{ gap: 6 }}>
          {opts.map((o, i) => (
            <div key={i} className="row" style={{ gap: 6 }}>
              <input className="in" value={o} maxLength={100} onChange={(e) => setOpts(opts.map((x, j) => (j === i ? e.target.value : x)))} style={{ flex: 1 }} />
              {opts.length > 2 && <button className="btn sm" onClick={() => setOpts(opts.filter((_, j) => j !== i))} aria-label="Tirar opção">✕</button>}
            </div>
          ))}
          {opts.length < 6 && <button className="btn sm" onClick={() => setOpts([...opts, ''])}>+ opção</button>}
        </div>
      </div>
      <div className="chips">
        {([['tecnicos', '🎯 Marcar os 2 técnicos'], ['todos', '📣 Marcar o grupo todo'], ['nenhum', '👥 Sem marcar']] as const).map(([k, l]) => (
          <button key={k} className={aud === k ? 'on' : ''} onClick={() => setAud(k)}>{l}</button>
        ))}
      </div>
      <label className="check"><input type="checkbox" checked={art} onChange={(e) => setArt(e.target.checked)} /> 🎨 Gerar arte do confronto</label>
      <button className="btn pri" disabled={!!busy || opts.filter((o) => o.trim()).length < 2 || question.trim().length < 3} onClick={montar}>{busy === 'make' ? <span className="spin" /> : out ? 'Montar de novo' : 'Montar post com enquete'}</button>
      {out && (
        <div className="bl-out stack">
          {out.art && <img className="bl-art" src={out.art} alt={`Arte de ${m.home_name} × ${m.away_name}`} />}
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <div className="sm muted">A enquete “{question}” vai logo depois do texto.</div>
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
    </div>
  );
}

/** Entrevista pós-jogo provocativa de um jogo de copa: perguntas para os dois técnicos, arte com o placar e texto editável. */
function InterviewMaker({ m, onClose }: { m: M; onClose: () => void }) {
  const { league } = useApp();
  const toast = useToast();
  const [aud, setAud] = useState<'tecnicos' | 'nenhum'>('tecnicos');
  const [art, setArt] = useState(true);
  const [busy, setBusy] = useState(false);
  const [used, setUsed] = useState<string[]>([]);
  const [out, setOut] = useState<{ id: string; art: string | null; body: string; note: string | null; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const pre = !m.played;
  const name = `${pre ? 'Pré-jogo' : 'Pós-jogo'} · ${m.comp_name}`;
  const gerar = async () => {
    setBusy(true);
    try {
      const r = await api<{ id: string; art: string | null; body: string; note: string | null; questions: string[] }>(`/leagues/${league.id}/cups/${m.sm_fix_id}/interview`, { method: 'POST', body: { audience: aud, art, avoid: used.slice(-16) } });
      setUsed((u) => [...u, ...r.questions]);
      setOut(r);
      if (r.note) toast(r.note);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, name, out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: name, body: '', tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'copa_entrevista', name: 'Entrevista Pós-jogo de Copa' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  if (publishing)
    return (
      <>
        <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar · {name}</h2>
        <PublishPanel item={publishing} onDone={() => { toast('Entrevista enviada.'); onClose(); }} />
      </>
    );
  return (
    <div className="stack">
      <div>
        <span className="bl-kick">🎙️ {pre ? 'Pré-jogo' : 'Pós-jogo'} · {m.round_name ?? 'Copa'} · {m.comp_name}</span>
        <h2 className="h2" style={{ margin: '6px 0 0', fontSize: 26 }}>{pre ? `${m.home_name} × ${m.away_name}` : `${m.home_name} ${m.home_score} × ${m.away_score} ${m.away_name}`}</h2>
        {pre && m.match_date && <div className="faint sm">{fmtDate(m.match_date)}</div>}
        {m.home_pen !== null && <div className="faint sm">Pênaltis {m.home_pen}–{m.away_pen}</div>}
      </div>
      <div className="sm muted">{pre ? 'Duas perguntas de pressão para cada técnico antes do jogo: peso da taça, caminho até aqui, quem carrega o time, tabela e confronto direto na liga.' : 'Duas perguntas venenosas para cada técnico: quem ganhou leva ironia, quem perdeu leva cobrança. Usa o placar, as notas dos jogadores, o caminho na copa e a tabela.'}</div>
      <div className="chips">
        {([['tecnicos', '🎯 Marcar os 2 técnicos'], ['nenhum', '👥 Sem marcar']] as const).map(([k, l]) => (
          <button key={k} className={aud === k ? 'on' : ''} onClick={() => setAud(k)}>{l}</button>
        ))}
      </div>
      <label className="check"><input type="checkbox" checked={art} onChange={(e) => setArt(e.target.checked)} /> 🎨 {pre ? 'Gerar arte do confronto' : 'Gerar arte com o placar'}</label>
      <button className="btn pri" disabled={busy} onClick={gerar}>{busy ? <span className="spin" /> : out ? '🎲 Outras perguntas' : pre ? '🎙️ Gerar entrevista pré-jogo' : '🎙️ Gerar entrevista pós-jogo'}</button>
      {out && (
        <div className="bl-out stack">
          {out.art && <img className="bl-art" src={out.art} alt={`Arte da entrevista ${m.home_name} × ${m.away_name}`} />}
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
    </div>
  );
}

/** Scout visual da partida: placar, gols com minuto, posse, finalizações, escanteios, cartões, destaques e tática. */
function ScoutMaker({ m, onClose }: { m: M; onClose: () => void }) {
  const { league } = useApp();
  const toast = useToast();
  const [aud, setAud] = useState<'tecnicos' | 'nenhum'>('tecnicos');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ id: string; art: string | null; body: string; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const name = `Scout · ${m.home_name} × ${m.away_name}`;
  const gerar = async () => {
    setBusy(true);
    try {
      setOut(await api<{ id: string; art: string | null; body: string }>(`/leagues/${league.id}/scout/${m.sm_fix_id}`, { method: 'POST', body: { audience: aud, art: true } }));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, name, out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: name, body: '', tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'scout_partida', name: 'Scout da Partida' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  if (publishing)
    return (
      <>
        <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar · {name}</h2>
        <PublishPanel item={publishing} onDone={() => { toast('Scout enviado.'); onClose(); }} />
      </>
    );
  return (
    <div className="stack">
      <div>
        <span className="bl-kick">📊 Scout da partida · {m.round_name ?? 'Copa'} · {m.comp_name}</span>
        <h2 className="h2" style={{ margin: '6px 0 0', fontSize: 26 }}>{m.home_name} {m.home_score} × {m.away_score} {m.away_name}</h2>
      </div>
      <div className="sm muted">Arte com os números do relatório do SM: gols com minuto, posse, finalizações, chutes no alvo, escanteios, cartões, craque, melhor do rival, bagre e a tática de cada um.</div>
      <div className="chips">
        {([['tecnicos', '🎯 Marcar os 2 técnicos'], ['nenhum', '👥 Sem marcar']] as const).map(([k, l]) => (
          <button key={k} className={aud === k ? 'on' : ''} onClick={() => setAud(k)}>{l}</button>
        ))}
      </div>
      <button className="btn pri" disabled={busy} onClick={gerar}>{busy ? <span className="spin" /> : out ? 'Gerar de novo' : '📊 Gerar scout'}</button>
      {out && (
        <div className="bl-out stack">
          {out.art && <img className="bl-art" src={out.art} alt={`Scout de ${m.home_name} × ${m.away_name}`} />}
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
    </div>
  );
}

type Pl = { id: string; club: string; name: string; pos: string; rating: number; goals: number; assists: number; minutes: number; mom: boolean };

/** Arte do destaque da partida: escolhe o jogador (craque do jogo já vem marcado) e gera a carta grande com os números. */
function DestaqueMaker({ m, onClose }: { m: M; onClose: () => void }) {
  const { league } = useApp();
  const toast = useToast();
  const pl = useAsync(() => api<{ players: Pl[] }>(`/leagues/${league.id}/match/${m.sm_fix_id}/players`), [league.id, m.sm_fix_id]);
  const [sel, setSel] = useState<string | null>(null);
  const [aud, setAud] = useState<'tecnicos' | 'nenhum'>('tecnicos');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ id: string; art: string | null; body: string; edited?: boolean } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const players = pl.data?.players ?? [];
  const chosen = sel ?? players[0]?.id ?? null;
  const pick = players.find((p) => p.id === chosen);
  const name = `Destaque · ${pick?.name ?? ''}`;
  const gerar = async () => {
    setBusy(true);
    try {
      setOut(await api<{ id: string; art: string | null; body: string }>(`/leagues/${league.id}/destaque/${m.sm_fix_id}`, { method: 'POST', body: { ...(chosen ? { player: chosen } : {}), audience: aud } }));
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const enviar = async () => {
    if (!out) return;
    try {
      await approveWithEdits(out.id, name, out.body, !!out.edited);
      setPublishing({ id: out.id, status: 'approved', title: name, body: '', tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'destaque_partida', name: 'Destaque da Partida' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  if (publishing)
    return (
      <>
        <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar · {name}</h2>
        <PublishPanel item={publishing} onDone={() => { toast('Destaque enviado.'); onClose(); }} />
      </>
    );
  return (
    <div className="stack">
      <div>
        <span className="bl-kick">⭐ Destaque da partida · {m.round_name ?? 'Copa'} · {m.comp_name}</span>
        <h2 className="h2" style={{ margin: '6px 0 0', fontSize: 26 }}>{m.home_name} {m.home_score} × {m.away_score} {m.away_name}</h2>
      </div>
      {pl.loading && !pl.data ? <Loading lines={3} /> : !players.length ? (
        <div className="sm muted">Ainda não tenho as notas dessa partida. Sincronize o SM depois do jogo.</div>
      ) : (
        <>
          <div className="sm muted">Notas oficiais do relatório da partida no SM, da maior para a menor. A maior nota já vem marcada (no empate, o craque do jogo ⭐).</div>
          <div className="ds-list">
            {players.slice(0, 12).map((p) => (
              <button key={p.id} className={`ds-pl ${p.id === chosen ? 'on' : ''}`} onClick={() => setSel(p.id)}>
                <span className="ds-nota">{p.rating}</span>
                <span className="ds-nm"><b>{p.name}</b><small>{p.pos} · {p.club === m.home_id ? m.home_name : m.away_name}{p.goals ? ` · ${p.goals} gol${p.goals > 1 ? 's' : ''}` : ''}{p.assists ? ` · ${p.assists} ast.` : ''}</small></span>
                {p.mom && <span className="ds-star">⭐</span>}
              </button>
            ))}
          </div>
          <div className="chips">
            {([['tecnicos', '🎯 Marcar os técnicos'], ['nenhum', '👥 Sem marcar']] as const).map(([k, l]) => (
              <button key={k} className={aud === k ? 'on' : ''} onClick={() => setAud(k)}>{l}</button>
            ))}
          </div>
          <button className="btn pri" disabled={busy || !chosen} onClick={gerar}>{busy ? <span className="spin" /> : out ? 'Gerar de novo' : '⭐ Gerar arte do destaque'}</button>
        </>
      )}
      {out && (
        <div className="bl-out stack">
          {out.art && <img className="bl-art" src={out.art} alt={`Destaque: ${pick?.name ?? ''}`} />}
          <EditBody value={out.body} onChange={(v) => setOut({ ...out, body: v, edited: true })} />
          <button className="btn pri" onClick={enviar}><Icon k="send" s={16} /> Aprovar e escolher o grupo</button>
        </div>
      )}
    </div>
  );
}

/** Copas da liga e copas SMFA com os clubes da liga: próximos jogos, resultados e a enquete da final. */
export function Copas() {
  const { league, view } = useApp();
  const d = useAsync(() => api<{ comps: Comp[]; updatedAt: string | null }>(`/leagues/${league.id}/cups`), [league.id]);
  const [poll, setPoll] = useState<M | null>(null);
  const [talk, setTalk] = useState<M | null>(null);
  const [scout, setScout] = useState<M | null>(null);
  const [dest, setDest] = useState<M | null>(null);
  const [locked, setLocked] = useState<{ m: M; what: 'pos' | 'scout' | 'dest' } | null>(null);
  const [checking, setChecking] = useState(false);
  const toast = useToast();
  const verificar = async () => {
    if (!locked) return;
    setChecking(true);
    try {
      const r = await api<{ comps: Comp[] }>(`/leagues/${league.id}/cups`);
      const fresh = r.comps.flatMap((c) => c.matches).find((x) => x.sm_fix_id === locked.m.sm_fix_id);
      if (fresh?.played && fresh.home_score !== null) {
        d.reload();
        const w = locked.what;
        setLocked(null);
        (w === 'pos' ? setTalk : w === 'scout' ? setScout : setDest)(fresh);
      } else toast('Ainda sem resultado no app. Se o jogo já acabou, sincronize o SM e verifique de novo.', true);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setChecking(false);
    }
  };
  const coach = (id: string) => view?.coaches.find((c) => c.smClubId === id)?.name ?? null;
  if (d.error) return <ErrorBox error={d.error} retry={d.reload} />;
  if (d.loading && !d.data) return <Loading lines={4} />;
  const comps = d.data?.comps ?? [];
  if (!comps.length) return <div className="wrap"><Empty title="Nenhuma copa capturada ainda">Abra a página da copa no Soccer Manager e sincronize (favorito ou navegador do app). Os jogos dos clubes da liga aparecem aqui.</Empty></div>;
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
  const stale = comps.some((c) => c.matches.some((m) => !m.played && m.match_date && m.match_date < today));
  const finals = comps.flatMap((c) => c.matches.filter((m) => !m.played && isFinal(m.round_name)));
  const row = (m: M) => (
    <div key={m.sm_fix_id} className="cp-row-wrap">
      <div className="cp-row">
        <span className="cp-side"><img src={`/crests/${m.home_id}.png`} alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} /><span><b>{m.home_name}</b>{coach(m.home_id) && <small>@{coach(m.home_id)}</small>}</span></span>
        <span className="cp-score">{m.played ? `${m.home_score} × ${m.away_score}` : '×'}{m.played && m.home_pen !== null && <small>pên. {m.home_pen}–{m.away_pen}</small>}</span>
        <span className="cp-side r"><span><b>{m.away_name}</b>{coach(m.away_id) && <small>@{coach(m.away_id)}</small>}</span><img src={`/crests/${m.away_id}.png`} alt="" onError={(e) => ((e.currentTarget as HTMLImageElement).style.visibility = 'hidden')} /></span>
      </div>
      <div className="cp-acts">
      {m.played && m.home_score !== null && <button className="btn sm cp-poll" onClick={() => setTalk(m)}>🎙️ Entrevista pós-jogo</button>}
      {m.played && m.home_score !== null && <button className="btn sm cp-poll" onClick={() => setScout(m)}>📊 Scout</button>}
      {m.played && m.home_score !== null && <button className="btn sm cp-poll" onClick={() => setDest(m)}>⭐ Destaque</button>}
      {!m.played && <button className="btn sm cp-poll" onClick={() => setTalk(m)}>🎙️ Entrevista pré-jogo</button>}
      {!m.played && <button className="btn sm cp-poll cp-lock" onClick={() => setLocked({ m, what: 'pos' })} title="Libera depois do jogo">🎙️ Entrevista pós-jogo 🔒</button>}
      {!m.played && isFinal(m.round_name) && <button className="btn sm cp-poll cp-lock" onClick={() => setLocked({ m, what: 'scout' })} title="Libera depois do jogo">📊 Scout 🔒</button>}
      {!m.played && isFinal(m.round_name) && <button className="btn sm cp-poll cp-lock" onClick={() => setLocked({ m, what: 'dest' })} title="Libera depois do jogo">⭐ Destaque 🔒</button>}
      {!m.played && <button className={`btn sm ${isFinal(m.round_name) ? 'pri' : ''} cp-poll`} onClick={() => setPoll(m)}>{isFinal(m.round_name) ? '🏆 Enquete da final' : '📊 Enquete'}</button>}
      </div>
    </div>
  );
  return (
    <div className="wrap stack">
      <div className="cp-sync sm">
        {d.data?.updatedAt ? <>🔄 Atualizado {ago(d.data.updatedAt)}</> : 'Sem data de atualização'}
        {stale && <span className="cp-warn"> · tem jogo com data passada ainda sem resultado: sincronize o SM de novo</span>}
        <button className="btn sm" onClick={d.reload} style={{ marginLeft: 'auto' }}>Recarregar</button>
      </div>
      {finals.length > 0 && (
        <section className="card stack cp-final">
          <span className="bl-kick">🏆 Final em aberto</span>
          {finals.map((m) => (
            <div key={m.sm_fix_id} className="stack" style={{ gap: 8 }}>
              <div className="cp-round">{m.comp_name}{m.match_date ? ` · ${fmtDate(m.match_date)}` : ''}</div>
              {row(m)}
            </div>
          ))}
        </section>
      )}
      {comps.map((c) => {
        const next = c.matches.filter((m) => !m.played).sort((a, b) => (a.match_date ?? '').localeCompare(b.match_date ?? ''));
        const done = c.matches.filter((m) => m.played).sort((a, b) => (b.match_date ?? '').localeCompare(a.match_date ?? ''));
        const groups = (list: M[]) => [...new Map(list.map((m) => [`${m.round_name ?? ''}|${m.match_date ?? ''}`, list.filter((x) => x.round_name === m.round_name && x.match_date === m.match_date)])).entries()];
        return (
          <section key={c.name} className="card stack">
            <div><span className="bl-kick">{LABEL[c.type] ?? 'Copa'}</span><h2 className="h2" style={{ margin: '6px 0 0' }}>{c.name}</h2></div>
            {next.length > 0 && groups(next).map(([k, ms]) => <div key={k} className="stack" style={{ gap: 6 }}><div className="cp-round">Próximo · {ms[0]!.round_name ?? ''}{ms[0]!.match_date ? ` · ${fmtDate(ms[0]!.match_date)}` : ''}</div>{ms.map(row)}</div>)}
            {done.length > 0 && groups(done).map(([k, ms]) => <div key={k} className="stack" style={{ gap: 6 }}><div className="cp-round">{ms[0]!.round_name ?? 'Resultado'}{ms[0]!.match_date ? ` · ${fmtDate(ms[0]!.match_date)}` : ''}</div>{ms.map(row)}</div>)}
          </section>
        );
      })}
      <Sheet open={!!poll} onClose={() => setPoll(null)}>
        {poll && <PollMaker key={poll.sm_fix_id} m={poll} onClose={() => setPoll(null)} />}
      </Sheet>
      <Sheet open={!!talk} onClose={() => setTalk(null)}>
        {talk && <InterviewMaker key={talk.sm_fix_id} m={talk} onClose={() => setTalk(null)} />}
      </Sheet>
      <Sheet open={!!scout} onClose={() => setScout(null)}>
        {scout && <ScoutMaker key={scout.sm_fix_id} m={scout} onClose={() => setScout(null)} />}
      </Sheet>
      <Sheet open={!!dest} onClose={() => setDest(null)}>
        {dest && <DestaqueMaker key={dest.sm_fix_id} m={dest} onClose={() => setDest(null)} />}
      </Sheet>
      <Sheet open={!!locked} onClose={() => setLocked(null)}>
        {locked && (
          <div className="stack">
            <span className="bl-kick">{locked.what === 'pos' ? '🎙️ Entrevista pós-jogo' : locked.what === 'scout' ? '📊 Scout da partida' : '⭐ Destaque da partida'}</span>
            <h2 className="h2" style={{ margin: 0, fontSize: 26 }}>{locked.m.home_name} × {locked.m.away_name}</h2>
            <div className="sm muted">Libera assim que o jogo terminar. Depois do apito final, sincronize o SM (favorito em Ajustes › Liga) e toque em verificar: o app puxa o placar, as notas oficiais e os números da partida e abre {locked.what === 'pos' ? 'a entrevista' : locked.what === 'scout' ? 'o scout' : 'o destaque'} direto.</div>
            <button className="btn pri" disabled={checking} onClick={verificar}>{checking ? <span className="spin" /> : '🔄 Verificar resultado'}</button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
