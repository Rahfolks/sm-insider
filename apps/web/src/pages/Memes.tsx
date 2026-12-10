import { useEffect, useState } from 'react';
import { lastPlayedRound, MEME_FORMATS, MEME_LEVELS, MEME_REACTIONS, MEME_SCENES, QUADROS, roundMatches, type MemeCard, type MemeFormat, type MemeIdea, type MemeLevel, type MemeStyle } from '@sm/core';
import { api, useAsync } from '../lib';
import { atLeast, Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Img = { image: string; url: string | null; source: 'ia' | 'upload' | 'dados' | 'biblioteca'; engine?: 'gpt' | 'gratuito'; note?: string | null };
type AiInfo = { gpt: boolean; model: string | null; available?: string[]; problem?: string | null; quality: string; cap: number; spent: number; price: number };
type IdeasRes = { ideas: MemeIdea[]; phrases: string[]; level: MemeLevel; auto: boolean; bestTime: { hour: number | null; sample: number }; library: Record<string, number>; ai?: AiInfo };
type LibItem = { id: string; tag: string; label: string | null; image: string; url: string | null };
type Hist = { id: string; title: string; body: string; status: string; created_at: string; quadro: string | null; url: string | null; sent: Array<{ at: string | null; group: string | null }> };

const STATUS: Record<string, string> = { draft: 'Rascunho', approved: 'Aprovado', published: 'Publicado', rejected: 'Descartado', scheduled: 'Agendado' };
const quadroLabel = (q: string | null | undefined) => (q && q in QUADROS ? `${QUADROS[q as keyof typeof QUADROS].emoji} ${QUADROS[q as keyof typeof QUADROS].label}` : null);

type Quick = { id: string; url: string | null; legenda: string; caption: string; clubId: string | null; state?: 'aprovado' | 'descartado' };

/** Fábrica de Memes: 1 tela. Escolhe o alvo, um toque, o GPT entrega 3 memes prontos para aprovar. */
export function Memes() {
  const { league, view } = useApp();
  const toast = useToast();
  const [adv, setAdv] = useState(false);
  const [alvo, setAlvo] = useState<'surpresa' | 'jogo' | 'tecnico'>('surpresa');
  const [matchId, setMatchId] = useState('');
  const [clubId, setClubId] = useState('');
  const [ideia, setIdeia] = useState('');
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<Quick[]>([]);
  const [ai, setAi] = useState<AiInfo | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const hist = useAsync(() => api<{ items: Hist[] }>(`/leagues/${league.id}/memes/history`), [league.id]);
  const status = useAsync(() => api<IdeasRes>(`/leagues/${league.id}/memes/ideas?only=__none__`), [league.id]);
  const aiInfo = ai ?? status.data?.ai ?? null;

  const divs = view?.divisions ?? [];
  const recentes = divs.flatMap((d) => {
    const lr = lastPlayedRound(d);
    const nr = d.matches.filter((m) => !m.played).map((m) => m.round).sort((a, b) => a - b)[0];
    return d.matches.filter((m) => (m.played && m.round === lr) || (!m.played && m.round === nr)).map((m) => ({ ...m, div: d.name }));
  });
  const clubes = divs.flatMap((d) => d.standings.map((r) => ({ ...r, coach: view?.coaches.find((c) => c.smClubId === r.smClubId)?.name ?? null }))).sort((a, b) => a.name.localeCompare(b.name));
  const pronto = alvo === 'surpresa' || (alvo === 'jogo' && matchId) || (alvo === 'tecnico' && clubId);

  const criar = async () => {
    setBusy(true);
    try {
      const r = await api<{ items: Quick[]; notes: string[]; ai: AiInfo }>(`/leagues/${league.id}/memes/quick`, {
        method: 'POST',
        body: { ...(alvo === 'jogo' ? { matchId } : alvo === 'tecnico' ? { clubId } : {}), ...(ideia.trim() ? { ideia: ideia.trim() } : {}), count: 3 },
      });
      setItems(r.items);
      setAi(r.ai);
      if (r.notes.length) toast(r.notes[0]!, true);
      hist.reload();
      setTimeout(() => document.getElementById('mq-res')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const aprovar = async (q: Quick) => {
    try {
      await api(`/content/${q.id}/approve`, { method: 'POST' });
      setItems((xs) => xs.map((x) => (x.id === q.id ? { ...x, state: 'aprovado' } : x)));
      setPublishing({ id: q.id, status: 'approved', title: q.legenda.split('\n')[0]!.slice(0, 180), body: q.caption, tone: 'humoristico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'fabrica_memes', name: 'Central de Memes' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  const descartar = async (q: Quick) => {
    try {
      await api(`/content/${q.id}/reject`, { method: 'POST', body: { reason: 'Descartado na Fábrica de Memes' } });
      setItems((xs) => xs.map((x) => (x.id === q.id ? { ...x, state: 'descartado' } : x)));
      hist.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  if (adv) return (
    <div className="stack">
      <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => setAdv(false)}>← Voltar para a Fábrica simples</button>
      <MemesAvancado />
    </div>
  );

  return (
    <div className="stack">
      <section className="card mq-hero">
        <h1 className="h1" style={{ margin: 0 }}>Fábrica de Memes</h1>
        <p className="muted" style={{ margin: '4px 0 14px' }}>Escolha o alvo e toque em criar. O GPT escreve e desenha 3 memes com o que aconteceu na liga. Você aprova o que gostar; nada vai para o grupo sem você.</p>

        <div className="eyebrow">Sobre o quê?</div>
        <div className="chips" style={{ marginBottom: 10 }}>
          {([['surpresa', '🎲 Surpreenda-me'], ['jogo', '⚽ Um jogo'], ['tecnico', '🎯 Um técnico']] as const).map(([k, l]) => (
            <button key={k} className={alvo === k ? 'on' : ''} onClick={() => setAlvo(k)}>{l}</button>
          ))}
        </div>
        {alvo === 'jogo' && (
          <select className="in" value={matchId} onChange={(e) => setMatchId(e.target.value)} style={{ marginBottom: 10 }}>
            <option value="">Escolha o jogo…</option>
            {recentes.map((m) => (
              <option key={m.smId} value={m.smId}>{m.played ? `R${m.round} · ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}` : `R${m.round} · ${m.home} × ${m.away} (próximo)`}</option>
            ))}
          </select>
        )}
        {alvo === 'tecnico' && (
          <select className="in" value={clubId} onChange={(e) => setClubId(e.target.value)} style={{ marginBottom: 10 }}>
            <option value="">Escolha o técnico…</option>
            {clubes.map((c) => (
              <option key={c.smClubId} value={c.smClubId}>{c.coach ? `${c.coach} · ${c.name}` : c.name}</option>
            ))}
          </select>
        )}
        <input className="in" value={ideia} onChange={(e) => setIdeia(e.target.value)} maxLength={240} placeholder="Tem uma ideia? (opcional) ex.: zoar a defesa que levou 4" style={{ marginBottom: 12 }} />
        <button className="btn pri big" disabled={busy || !pronto || aiInfo?.gpt === false} onClick={criar} style={{ width: '100%' }}>
          {busy ? <><span className="spin" /> Criando 3 memes… (até 1 min)</> : '✨ Criar 3 memes'}
        </button>
        <p className="sm faint" style={{ margin: '8px 0 0' }}>
          {aiInfo?.gpt === false
            ? `GPT indisponível${aiInfo.problem ? `: ${aiInfo.problem}` : ''}.`
            : aiInfo
              ? `Custa por volta de US$ 0,15 por toque · gasto no mês: US$ ${aiInfo.spent.toFixed(2)} de US$ ${aiInfo.cap.toFixed(2)}`
              : ' '}
        </p>
      </section>

      {items.length > 0 && (
        <section className="card" id="mq-res">
          <h2 className="h2" style={{ marginTop: 0 }}>Escolha o seu</h2>
          <div className="mq-grid">
            {items.map((q) => (
              <div key={q.id} className={`mq-item${q.state ? ` ${q.state}` : ''}`}>
                {q.url ? <img src={q.url} alt={q.legenda} /> : <div className="meme-ph">Sem prévia</div>}
                <p className="sm" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>💬 {q.caption}</p>
                {q.state === 'descartado' ? (
                  <span className="sm faint">Descartado</span>
                ) : q.state === 'aprovado' ? (
                  <button className="btn sm" onClick={() => aprovar(q)}>Publicar…</button>
                ) : (
                  <div className="row" style={{ gap: 6 }}>
                    <button className="btn pri sm" onClick={() => aprovar(q)}>Aprovar</button>
                    <button className="btn sm" onClick={() => descartar(q)}>Descartar</button>
                  </div>
                )}
              </div>
            ))}
          </div>
          <button className="btn" disabled={busy} onClick={criar} style={{ marginTop: 12 }}>{busy ? 'Criando…' : '🔄 Criar outros 3'}</button>
        </section>
      )}

      <section className="card">
        <h2 className="h2" style={{ marginTop: 0 }}>Últimos memes</h2>
        {hist.data?.items.length ? (
          <div className="cm-grid mq-hist">
            {hist.data.items.slice(0, 12).map((h) => (
              <div key={h.id} className="cm-item">
                {h.url ? <img src={h.url} alt="" /> : <div className="meme-ph">Sem prévia</div>}
                <span className="sm faint">{STATUS[h.status] ?? h.status} · {new Date(h.created_at).toLocaleDateString('pt-BR')}</span>
              </div>
            ))}
          </div>
        ) : (
          !hist.loading && <Empty title="Nenhum meme ainda">Os memes criados aparecem aqui.</Empty>
        )}
        <button className="btn sm" onClick={() => setAdv(true)} style={{ marginTop: 8 }}>Ferramentas avançadas (formatos, biblioteca, automático)</button>
      </section>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Publicar meme</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); hist.reload(); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}

/** Ferramentas avançadas: quadros com os dados da liga, nível do humor, biblioteca de reações, automático e histórico. */
function MemesAvancado() {
  const { league, view, role } = useApp();
  const toast = useToast();
  const admin = atLeast(role, 'league_admin');
  const [level, setLevel] = useState<MemeLevel | null>(null);
  const ideas = useAsync(() => api<IdeasRes>(`/leagues/${league.id}/memes/ideas${level ? `?level=${level}` : ''}`), [league.id, level]);
  const lib = useAsync(() => api<{ items: LibItem[] }>(`/leagues/${league.id}/memes/library`), [league.id]);
  const hist = useAsync(() => api<{ items: Hist[] }>(`/leagues/${league.id}/memes/history`), [league.id]);
  const curLevel = level ?? ideas.data?.level ?? 'provocativo';

  const [format, setFormat] = useState<MemeFormat>('post');
  const [style, setStyle] = useState<MemeStyle>('foto');
  const [engine, setEngine] = useState<'auto' | 'gratuito'>('auto');
  const [scenes, setScenes] = useState<[string, string]>(['', '']);
  const [legenda, setLegenda] = useState('');
  const [top, setTop] = useState('');
  const [bottom, setBottom] = useState('');
  const [caption, setCaption] = useState('');
  const [club, setClub] = useState<string>('');
  const [idea, setIdea] = useState<MemeIdea | null>(null);
  const [phrases, setPhrases] = useState<string[]>([]);
  const [cards, setCards] = useState<Array<MemeCard | null>>([]);
  const [reactions, setReactions] = useState<Array<string | null>>([]);
  const [matchSel, setMatchSel] = useState('');
  const [imgs, setImgs] = useState<[Img | null, Img | null]>([null, null]);
  const [slot, setSlot] = useState<0 | 1>(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [cool, setCool] = useState(0);
  const [done, setDone] = useState<{ id: string; url: string | null } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const [picker, setPicker] = useState(false);
  const [libTag, setLibTag] = useState<string>('deboche');
  const [autoRes, setAutoRes] = useState<{ items: Array<{ id: string; url: string | null; label: string; title: string; body: string }>; skipped: string[] } | null>(null);

  const clubs = (view?.divisions ?? []).flatMap((d) => d.standings);
  const recent = (view?.divisions ?? []).flatMap((d) => {
    const r = lastPlayedRound(d);
    if (r === null) return [];
    return [r, r - 1].filter((x) => x > 0).flatMap((x) => roundMatches(d, x).filter((m) => m.played));
  });
  const clubDiv = (view?.divisions ?? []).find((d) => d.standings.some((r) => r.smClubId === club))?.name;
  const fdef = MEME_FORMATS.find((f) => f.key === format)!;
  const two = fdef.images === 2;
  const isPost = !!fdef.post;
  const needed = two ? [0, 1] : [0];
  const ready = needed.every((i) => imgs[i as 0 | 1]);

  useEffect(() => {
    if (cool <= 0) return;
    const t = setTimeout(() => setCool((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cool]);
  useEffect(() => {
    if (!two) setSlot(0);
  }, [two]);

  const applyIdea = (i: MemeIdea, ph: string[]) => {
    setIdea(i);
    setPhrases(ph);
    setFormat(i.format);
    setScenes([i.scene, i.scene2 ?? '']);
    setLegenda(i.legenda);
    setTop(i.top);
    setBottom(i.bottom);
    setCaption(i.caption);
    setClub(i.clubId ?? '');
    setCards(i.cards ?? []);
    setReactions(i.reactions ?? []);
    setDone(null);
  };
  const pickIdea = (i: MemeIdea) => {
    applyIdea(i, ideas.data?.phrases ?? []);
    setImgs([null, null]);
    setSlot(0);
    setTimeout(() => document.getElementById('meme-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };
  const reroll = async () => {
    if (!idea) return;
    setBusy('reroll');
    try {
      const r = await api<IdeasRes>(`/leagues/${league.id}/memes/ideas?level=${curLevel}&only=${encodeURIComponent(idea.id)}`);
      if (r.ideas[0]) applyIdea(r.ideas[0], r.phrases);
      else toast('Essa ideia não está mais disponível.', true);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const changeLevel = async (v: MemeLevel) => {
    setLevel(v);
    if (admin) api(`/leagues/${league.id}/memes/settings`, { method: 'PATCH', body: { meme_level: v } }).catch(() => undefined);
  };
  const toggleAuto = async (v: boolean) => {
    try {
      await api(`/leagues/${league.id}/memes/settings`, { method: 'PATCH', body: { auto_memes: v } });
      toast(v ? 'Memes automáticos ligados. Eles vão para a Fila, nunca direto para o grupo.' : 'Memes automáticos desligados.');
      ideas.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const setScene = (v: string) => setScenes((s) => (slot === 0 ? [v, s[1]] : [s[0], v]));
  const setImg = (v: Img) => {
    setImgs((s) => (slot === 0 ? [v, s[1]] : [s[0], v]));
    if (two && slot === 0 && !imgs[1]) setSlot(1);
  };
  const run = async (fn: () => Promise<Img>) => {
    setBusy('img');
    setDone(null);
    try {
      setImg(await fn());
    } catch (e) {
      const m = (e as Error).message;
      const s = m.match(/(\d+) s/);
      if (s) setCool(Number(s[1]));
      toast(m, true);
    } finally {
      setBusy(null);
    }
  };
  const gen = () =>
    run(async () => {
      const r = await api<Img>(`/leagues/${league.id}/memes/image`, { method: 'POST', body: { scene: scenes[slot], style, clubId: club || null, engine: gptOn ? engine : 'gratuito' } });
      if (r.engine !== 'gpt') setCool(45);
      if (r.note) toast(r.note, true);
      if (r.engine === 'gpt') ideas.reload();
      return r;
    });
  const fromData = (card: MemeCard) => run(() => api<Img>(`/leagues/${league.id}/memes/card`, { method: 'POST', body: card }));
  const readFile = (f: File | undefined, cb: (dataUrl: string) => void) => {
    if (!f) return;
    if (f.size > 6 * 1024 * 1024) return toast('Imagem muito grande (máx. 6 MB).', true);
    const r = new FileReader();
    r.onload = () => cb(String(r.result));
    r.readAsDataURL(f);
  };
  const upload = (f: File | undefined) => readFile(f, (dataUrl) => run(() => api<Img>(`/leagues/${league.id}/memes/upload`, { method: 'POST', body: { dataUrl } })));
  const addLib = (f: File | undefined) =>
    readFile(f, async (dataUrl) => {
      setBusy('lib');
      try {
        await api(`/leagues/${league.id}/memes/library`, { method: 'POST', body: { dataUrl, tag: libTag } });
        toast('Imagem adicionada à Biblioteca.');
        lib.reload();
        ideas.reload();
      } catch (e) {
        toast((e as Error).message, true);
      } finally {
        setBusy(null);
      }
    });
  const delLib = async (it: LibItem) => {
    try {
      await api(`/leagues/${league.id}/memes/library/${it.id}`, { method: 'DELETE' });
      lib.reload();
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const save = async () => {
    if (!ready) return toast(two ? 'Esse formato precisa das duas imagens.' : 'Escolha a imagem primeiro.', true);
    setBusy('save');
    try {
      const r = await api<{ id: string; url: string | null }>(`/leagues/${league.id}/memes`, {
        method: 'POST',
        body: { format, images: needed.map((i) => imgs[i as 0 | 1]!.image), legenda, top, bottom, caption, clubId: club || null, idea: idea?.id ?? null, quadro: idea?.quadro ?? null, phrases },
      });
      setDone(r);
      hist.reload();
      toast('Meme pronto. Ele também está na Fila da Central Editorial.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const openPublish = async (id: string, title: string, body: string) => {
    setBusy('pub');
    try {
      await api(`/content/${id}/approve`, { method: 'POST' });
      setPublishing({ id, status: 'approved', title, body, tone: 'humoristico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'fabrica_memes', name: 'Central de Memes' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const autoGen = async () => {
    setBusy('auto');
    setAutoRes(null);
    try {
      const r = await api<{ items: Array<{ id: string; url: string | null; label: string; title: string; body: string }>; skipped: string[] }>(`/leagues/${league.id}/memes/auto`, { method: 'POST', body: { count: 3, level: curLevel } });
      setAutoRes(r);
      hist.reload();
      ideas.reload();
      if (!r.items.length) toast('Nenhuma ideia pôde ser montada sozinha. Adicione imagens à Biblioteca de reações.', true);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const cardLabel = (c: MemeCard) => {
    if (c.kind === 'fala') return 'Print da fala do técnico';
    if (c.kind === 'tabela') return `Tabela${c.round ? ` da rodada ${c.round}` : ''} com o ${clubs.find((r) => r.smClubId === c.clubId)?.name ?? 'clube'} em destaque`;
    const m = recent.find((x) => x.smId === c.matchId) ?? (view?.divisions ?? []).flatMap((d) => d.matches).find((x) => x.smId === c.matchId);
    return m ? `Placar: ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}` : 'Placar do jogo';
  };
  const libItems = lib.data?.items ?? [];
  const suggestedTag = reactions[slot] ?? null;
  const pic = (i: 0 | 1) => (imgs[i]?.url ? <img src={imgs[i]!.url!} alt="" /> : <div className="meme-ph">{busy === 'img' && slot === i ? <span className="spin" /> : two ? (i === 0 ? 'Imagem 1' : 'Imagem 2') : 'A imagem aparece aqui'}</div>);
  const bt = ideas.data?.bestTime;
  const ai = ideas.data?.ai;
  const gptOn = !!ai?.gpt && engine === 'auto';
  const usd = (n: number) => `US$ ${n.toFixed(2).replace('.', ',')}`;

  return (
    <div className="wrap">
      <section className="card papo-head">
        <div>
          <h2 className="h2" style={{ margin: 0 }}>Central de Memes</h2>
          <p className="sm muted" style={{ margin: '6px 0 0' }}>
            Memes no padrão das páginas de resenha, feitos com o que aconteceu na liga: placares, tabela, mercado e o que cada técnico falou no grupo. Tudo passa pela sua aprovação antes de ir para o grupo.
          </p>
        </div>
        <div className="cm-ctrl">
          <span className="sm muted">Nível do humor</span>
          <div className="chips">
            {MEME_LEVELS.map((l) => (
              <button key={l.key} className={curLevel === l.key ? 'on' : ''} title={l.hint} onClick={() => changeLevel(l.key)}>{l.label}</button>
            ))}
          </div>
        </div>
      </section>

      <section className="card cm-auto">
        <div className="stack" style={{ gap: 6 }}>
          <b>Memes prontos em um toque</b>
          <span className="sm muted">A Central escolhe as 3 melhores ideias, monta com placar, tabela, print da fala ou a Biblioteca de reações, e deixa como rascunho para você revisar.</span>
          {admin && (
            <label className="check sm">
              <input type="checkbox" checked={!!ideas.data?.auto} disabled={!ideas.data} onChange={(e) => toggleAuto(e.target.checked)} />
              Fazer isso sozinho quando a rodada terminar (vai para a Fila, nunca direto para o grupo)
            </label>
          )}
          <span className="sm faint">
            {bt?.hour !== null && bt?.hour !== undefined
              ? `Melhor horário: o grupo mais responde ao Insider por volta das ${bt.hour}h (${bt.sample} respostas analisadas).`
              : `Melhor horário: ainda não há respostas suficientes no grupo para medir (${bt?.sample ?? 0} até agora). Comece pelo horário do almoço ou depois das 20h.`}
          </span>
        </div>
        <button className="btn pri" disabled={busy === 'auto'} onClick={autoGen}>{busy === 'auto' ? <><span className="spin" /> Montando…</> : 'Gerar 3 memes prontos'}</button>
      </section>
      {autoRes && autoRes.items.length > 0 && (
        <div className="cm-grid">
          {autoRes.items.map((m) => (
            <div key={m.id} className="cm-item">
              {m.url ? <img src={m.url} alt={m.label} /> : <div className="meme-ph">Pronto</div>}
              <div className="row" style={{ justifyContent: 'space-between', gap: 6 }}>
                <span className="sm">{m.label}</span>
                {admin && <button className="btn sm" disabled={busy === 'pub'} onClick={() => openPublish(m.id, m.title, m.body)}>Publicar</button>}
              </div>
            </div>
          ))}
        </div>
      )}
      {autoRes && autoRes.skipped.length > 0 && <p className="sm faint">Sem imagem para montar sozinho: {autoRes.skipped.slice(0, 4).join(', ')}. Adicione reações à Biblioteca ou monte no editor.</p>}

      <h2 className="eyebrow">Ideias da rodada</h2>
      {ideas.error && <ErrorBox error={ideas.error} retry={ideas.reload} />}
      {ideas.loading && !ideas.data ? (
        <Loading />
      ) : ideas.data?.ideas.length ? (
        <div className="meme-ideas">
          {ideas.data.ideas.map((i) => (
            <button key={i.id} className={`meme-idea${i.done ? ' done' : ''}${idea?.id === i.id ? ' sel' : ''}`} onClick={() => pickIdea(i)}>
              <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <span className="tag br">{quadroLabel(i.quadro)}</span>
                {i.done && <span className="tag">já virou meme</span>}
              </span>
              <span className="sm faint">{i.label}</span>
              <span className="cap">{i.format === 'classico' || !i.legenda ? `${i.top} / ${i.bottom}` : i.legenda}</span>
            </button>
          ))}
          <button className="meme-idea more" onClick={ideas.reload}>
            <Icon k="bolt" s={20} />
            <b>Outras ideias</b>
          </button>
        </div>
      ) : (
        <Empty title="Sem ideias agora">Atualize a tabela para a Central ter material.</Empty>
      )}

      <section className="card meme-editor" id="meme-editor">
        <div className="stack">
          {idea && (
            <div className="row" style={{ justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <span className="tag br">{quadroLabel(idea.quadro)}</span>
              <button className="btn sm" disabled={busy === 'reroll'} onClick={reroll}>{busy === 'reroll' ? <span className="spin" /> : 'Outra versão do texto'}</button>
            </div>
          )}
          <div className="eyebrow" style={{ margin: 0 }}>Formato</div>
          <div className="chips">
            {MEME_FORMATS.filter((f) => f.post).map((f) => (
              <button key={f.key} className={format === f.key ? 'on' : ''} onClick={() => { setFormat(f.key); setDone(null); }} title={f.hint}>{f.label}</button>
            ))}
          </div>
          <div className="chips">
            <span className="sm faint" style={{ alignSelf: 'center' }}>Outros:</span>
            {MEME_FORMATS.filter((f) => !f.post).map((f) => (
              <button key={f.key} className={format === f.key ? 'on' : ''} onClick={() => { setFormat(f.key); setDone(null); }} title={f.hint}>{f.label}</button>
            ))}
          </div>
          <p className="sm faint" style={{ margin: 0 }}>{fdef.hint}</p>

          <h2 className="h2" style={{ margin: '8px 0 0' }}>1. Imagem{two ? 'ns' : ''}</h2>
          {two && (
            <div className="chips">
              <button className={slot === 0 ? 'on' : ''} onClick={() => setSlot(0)}>{format === 'duas' ? 'Imagem da esquerda' : 'Imagem de cima'}{imgs[0] ? ' ✓' : ''}</button>
              <button className={slot === 1 ? 'on' : ''} onClick={() => setSlot(1)}>{format === 'duas' ? 'Imagem da direita' : 'Imagem de baixo'}{imgs[1] ? ' ✓' : ''}</button>
            </div>
          )}

          <div className="meme-data">
            <b>Dados da liga</b>
            {cards[slot] && (
              <button className="btn sm pri" disabled={busy === 'img'} onClick={() => fromData(cards[slot]!)}>Sugestão: {cardLabel(cards[slot]!)}</button>
            )}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <select className="in" style={{ flex: '1 1 220px' }} value={matchSel} onChange={(e) => setMatchSel(e.target.value)}>
                <option value="">Escolha um jogo…</option>
                {recent.map((m) => <option key={m.smId} value={m.smId}>R{m.round} · {m.home} {m.homeGoals}x{m.awayGoals} {m.away}</option>)}
              </select>
              <button className="btn" disabled={!matchSel || busy === 'img'} onClick={() => fromData({ kind: 'placar', matchId: matchSel })}>Usar placar</button>
              <button className="btn" disabled={!club || !clubDiv || busy === 'img'} onClick={() => fromData({ kind: 'tabela', division: clubDiv!, clubId: club })}>Tabela do clube</button>
            </div>
          </div>

          <div className="meme-data">
            <b>Biblioteca de reações</b>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button className="btn" disabled={!libItems.length} onClick={() => setPicker(true)}>Escolher da Biblioteca{suggestedTag ? ` (sugestão: ${MEME_REACTIONS.find((r) => r.key === suggestedTag)?.label})` : ''}</button>
              <label className="btn" style={{ cursor: 'pointer' }}>
                Enviar imagem
                <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} />
              </label>
            </div>
            {!libItems.length && <span className="sm faint">A Biblioteca está vazia. Adicione reações lá embaixo para usar aqui e nos memes automáticos.</span>}
          </div>

          <details className="meme-data" open={!!ai?.gpt}>
            <summary><b>Gerar com IA</b> <span className="sm faint">· cenas de futebol com pessoas genéricas</span></summary>
            {ai?.gpt ? (
              <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <div className="chips">
                  <button className={engine === 'auto' ? 'on' : ''} onClick={() => setEngine('auto')}>GPT (melhor)</button>
                  <button className={engine === 'gratuito' ? 'on' : ''} onClick={() => setEngine('gratuito')}>Gratuito</button>
                </div>
                <span className="sm faint">
                  {engine === 'auto' ? `${ai.model ?? ''} · ≈ ${usd(ai.price)} por imagem · ` : ''}gasto no mês: {usd(ai.spent)} de {usd(ai.cap)}
                </span>
              </div>
            ) : ai?.problem ? (
              <span className="sm" style={{ color: 'var(--warn, #b45309)' }}>GPT indisponível: {ai.problem} Usando o gerador gratuito.</span>
            ) : (
              <span className="sm faint">Usando o gerador gratuito. Com a chave da OpenAI no servidor, aparece a opção GPT, com imagens melhores e sem espera.</span>
            )}
            <label className="f">
              Cena {two ? `(imagem ${slot + 1})` : ''} · pode escrever em português
              <textarea className="in" style={{ minHeight: 70 }} value={scenes[slot]} onChange={(e) => setScene(e.target.value)} maxLength={400} placeholder="ex.: goleiro caído no gol, chovendo" />
            </label>
            <div className="chips">
              {MEME_SCENES.map((s) => (
                <button key={s.label} className={scenes[slot] === s.scene ? 'on' : ''} onClick={() => setScene(s.scene)}>{s.label}</button>
              ))}
            </div>
            <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <div className="chips">
                <button className={style === 'foto' ? 'on' : ''} onClick={() => setStyle('foto')}>Foto</button>
                <button className={style === 'cartum' ? 'on' : ''} onClick={() => setStyle('cartum')}>Cartum</button>
              </div>
              <button className="btn pri" disabled={busy === 'img' || (!gptOn && cool > 0) || scenes[slot].trim().length < 5} onClick={gen}>
                {busy === 'img' ? <><span className="spin" /> Gerando… (até 1 min)</> : !gptOn && cool > 0 ? `Próxima em ${cool}s` : gptOn ? 'Gerar com GPT' : 'Gerar imagem'}
              </button>
            </div>
            <span className="sm faint">{gptOn ? 'GPT: sem espera e sem marca d\'água; se falhar, o app usa o gratuito.' : 'Gratuito: uma imagem a cada 45 segundos, com a marca do gerador.'} Com um técnico marcado, o uniforme sai nas cores do escudo.</span>
          </details>

          <h2 className="h2" style={{ margin: '8px 0 0' }}>2. Texto</h2>
          {format !== 'classico' && (
            <label className="f">
              {isPost ? `Texto do post${format === 'lado' ? ' (opcional)' : ''} · linha em branco separa a fala da resposta` : 'Legenda (em cima da imagem)'}
              <textarea className="in" style={{ minHeight: 96 }} value={legenda} maxLength={400} onChange={(e) => setLegenda(e.target.value)} placeholder={'ex.: Diretoria do Chelsea: "e aí, como foi o jogo?"\n\nO técnico depois do 4x0:'} />
            </label>
          )}
          {(format === 'classico' || format === 'comparacao' || format === 'lado') && (
            <div className="frow">
              <label className="f">{format === 'classico' ? 'Texto de cima' : format === 'lado' ? 'Texto ao lado da imagem de cima' : 'Rótulo da imagem 1'}<input className="in" value={top} maxLength={90} onChange={(e) => setTop(e.target.value)} /></label>
              <label className="f">{format === 'classico' ? 'Texto de baixo' : format === 'lado' ? 'Texto ao lado da imagem de baixo' : 'Rótulo da imagem 2'}<input className="in" value={bottom} maxLength={90} onChange={(e) => setBottom(e.target.value)} /></label>
            </div>
          )}
          <label className="f">
            Técnico marcado
            <select className="in" value={club} onChange={(e) => setClub(e.target.value)}>
              <option value="">Nenhum</option>
              {clubs.map((r) => {
                const c = (view?.coaches ?? []).find((x) => x.smClubId === r.smClubId);
                return <option key={r.smClubId} value={r.smClubId}>{r.name}{c ? ` · ${c.name}` : ''}</option>;
              })}
            </select>
          </label>
          <label className="f">Mensagem no grupo<textarea className="in" style={{ minHeight: 70 }} value={caption} maxLength={1000} onChange={(e) => setCaption(e.target.value)} placeholder="ex.: @Fulano, esse aqui é pra você 😂" /></label>
          <div className="qact">
            <button className="btn pri" disabled={!ready || busy === 'save' || caption.trim().length < 3} onClick={save}>{busy === 'save' ? <span className="spin" /> : done ? 'Montar de novo' : 'Montar meme'}</button>
            {done && admin && <button className="btn" disabled={busy === 'pub'} onClick={() => openPublish(done.id, legenda || [top, bottom].filter(Boolean).join(' / '), caption)}>{busy === 'pub' ? <span className="spin" /> : 'Aprovar e publicar'}</button>}
          </div>
        </div>

        <div className="meme-preview">
          {done?.url ? (
            <img src={done.url} alt="Meme pronto" />
          ) : (
            <div className={`mp mp-${format}${isPost ? ' mp-post' : ''}`}>
              {isPost && (
                <div className="mp-head"><span className="mp-av">SM!</span><div><b>SM INSIDER <i className="mp-ok" aria-label="verificado">✓</i></b><small>@donosdabola</small></div></div>
              )}
              {format !== 'classico' && legenda && <div className="mp-cap">{legenda}</div>}
              {format === 'duas' ? (
                <div className="mp-two"><div className="mp-img">{pic(0)}</div><div className="mp-img">{pic(1)}</div></div>
              ) : format === 'lado' ? (
                <div className="mp-side">
                  <div className="mp-img">{pic(0)}</div><div className="mp-st">{top}</div>
                  <div className="mp-img">{pic(1)}</div><div className="mp-st">{bottom}</div>
                </div>
              ) : format === 'comparacao' ? (
                <>
                  <div className="mp-img">{pic(0)}<span className="mp-chip">{top || 'EXPECTATIVA'}</span></div>
                  <div className="mp-img">{pic(1)}<span className="mp-chip">{bottom || 'REALIDADE'}</span></div>
                </>
              ) : (
                <div className="mp-img">
                  {pic(0)}
                  {format === 'classico' && top && <span className="mt t">{top}</span>}
                  {format === 'classico' && bottom && <span className="mt b">{bottom}</span>}
                </div>
              )}
            </div>
          )}
          <p className="sm faint" style={{ margin: '8px 0 0' }}>{done ? 'Meme final, como vai para o grupo.' : 'Prévia. O meme final sai com a marca do Insider.'}</p>
        </div>
      </section>

      <h2 className="eyebrow">Biblioteca de reações</h2>
      <section className="card stack">
        <p className="sm muted" style={{ margin: 0 }}>
          Imagens que você tem direito de usar (prints, fotos suas, imagens autorizadas), com uma etiqueta de reação. A Central usa essas imagens nas sugestões e nos memes automáticos.
        </p>
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select className="in" style={{ maxWidth: 220 }} value={libTag} onChange={(e) => setLibTag(e.target.value)}>
            {MEME_REACTIONS.map((r) => <option key={r.key} value={r.key}>{r.label}{ideas.data?.library[r.key] ? ` (${ideas.data.library[r.key]})` : ''}</option>)}
          </select>
          <label className="btn pri" style={{ cursor: 'pointer' }}>
            {busy === 'lib' ? <span className="spin" /> : 'Adicionar imagem'}
            <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => addLib(e.target.files?.[0])} />
          </label>
        </div>
        {lib.error && <ErrorBox error={lib.error} retry={lib.reload} />}
        {libItems.length ? (
          <div className="cm-lib">
            {libItems.map((it) => (
              <div key={it.id} className="cm-libitem">
                {it.url && <img src={it.url} alt="" />}
                <span className="tag">{MEME_REACTIONS.find((r) => r.key === it.tag)?.label ?? it.tag}</span>
                <button className="cm-x" title="Remover" onClick={() => delLib(it)}>×</button>
              </div>
            ))}
          </div>
        ) : (
          !lib.loading && <span className="sm faint">Nenhuma imagem ainda.</span>
        )}
      </section>

      <h2 className="eyebrow">Histórico</h2>
      {hist.error && <ErrorBox error={hist.error} retry={hist.reload} />}
      {hist.data?.items.length ? (
        <div className="cm-grid">
          {hist.data.items.map((h) => (
            <div key={h.id} className="cm-item">
              {h.url ? <img src={h.url} alt={h.title} /> : <div className="meme-ph">Sem arte</div>}
              <span className="sm">{quadroLabel(h.quadro) ?? 'Meme'}</span>
              <span className="sm faint">
                {STATUS[h.status] ?? h.status} · {new Date(h.created_at).toLocaleDateString('pt-BR')}
                {h.sent.length ? ` · enviado${h.sent[0]!.group ? ` em ${h.sent[0]!.group}` : ''}` : ''}
              </span>
            </div>
          ))}
        </div>
      ) : (
        !hist.loading && <Empty title="Nenhum meme ainda">Os memes montados aparecem aqui.</Empty>
      )}

      <Sheet open={picker} onClose={() => setPicker(false)}>
        <h2 className="h2" style={{ fontSize: 26 }}>Biblioteca de reações</h2>
        <div className="cm-lib">
          {[...libItems].sort((a, b) => Number(b.tag === suggestedTag) - Number(a.tag === suggestedTag)).map((it) => (
            <button
              key={it.id}
              className={`cm-libitem pick${it.tag === suggestedTag ? ' sug' : ''}`}
              onClick={() => {
                setImg({ image: it.image, url: it.url, source: 'biblioteca' });
                setDone(null);
                setPicker(false);
              }}
            >
              {it.url && <img src={it.url} alt="" />}
              <span className="tag">{MEME_REACTIONS.find((r) => r.key === it.tag)?.label ?? it.tag}</span>
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Publicar meme</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setDone(null); setImgs([null, null]); ideas.reload(); hist.reload(); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
