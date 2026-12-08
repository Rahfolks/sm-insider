import { useEffect, useState } from 'react';
import { lastPlayedRound, MEME_FORMATS, MEME_SCENES, roundMatches, type MemeCard, type MemeFormat, type MemeIdea, type MemeStyle } from '@sm/core';
import { api, useAsync } from '../lib';
import { atLeast, Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Img = { image: string; url: string | null; source: 'ia' | 'upload' | 'dados' };

/** Fábrica de Memes no padrão das páginas de meme de futebol (card de post com avatar, selo e @). */
export function Memes() {
  const { league, view, role } = useApp();
  const toast = useToast();
  const ideas = useAsync(() => api<{ ideas: MemeIdea[] }>(`/leagues/${league.id}/memes/ideas`), [league.id]);
  const [format, setFormat] = useState<MemeFormat>('post');
  const [style, setStyle] = useState<MemeStyle>('foto');
  const [scenes, setScenes] = useState<[string, string]>(['', '']);
  const [legenda, setLegenda] = useState('');
  const [top, setTop] = useState('');
  const [bottom, setBottom] = useState('');
  const [caption, setCaption] = useState('');
  const [club, setClub] = useState<string>('');
  const [cards, setCards] = useState<Array<MemeCard | null>>([]);
  const [matchSel, setMatchSel] = useState('');
  const [imgs, setImgs] = useState<[Img | null, Img | null]>([null, null]);
  const [slot, setSlot] = useState<0 | 1>(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [cool, setCool] = useState(0);
  const [done, setDone] = useState<{ id: string; url: string | null } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const admin = atLeast(role, 'league_admin');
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

  const pickIdea = (i: MemeIdea) => {
    setFormat(i.format);
    setScenes([i.scene, i.scene2 ?? '']);
    setLegenda(i.legenda);
    setTop(i.top);
    setBottom(i.bottom);
    setCaption(i.caption);
    setClub(i.clubId ?? '');
    setCards(i.cards ?? []);
    setSlot(0);
    setDone(null);
    setTimeout(() => document.getElementById('meme-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const setScene = (v: string) => setScenes((s) => (slot === 0 ? [v, s[1]] : [s[0], v]));
  const setImg = (v: Img) => setImgs((s) => (slot === 0 ? [v, s[1]] : [s[0], v]));

  const gen = async () => {
    setBusy('img');
    setDone(null);
    try {
      setImg(await api<Img>(`/leagues/${league.id}/memes/image`, { method: 'POST', body: { scene: scenes[slot], style, clubId: club || null } }));
      setCool(45);
      if (two && slot === 0 && !imgs[1]) setSlot(1);
    } catch (e) {
      const m = (e as Error).message;
      const s = m.match(/(\d+) s/);
      if (s) setCool(Number(s[1]));
      toast(m, true);
    } finally {
      setBusy(null);
    }
  };

  const fromData = async (card: MemeCard) => {
    setBusy('img');
    setDone(null);
    try {
      setImg(await api<Img>(`/leagues/${league.id}/memes/card`, { method: 'POST', body: card }));
      if (two && slot === 0 && !imgs[1]) setSlot(1);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };
  const cardLabel = (c: MemeCard) => {
    if (c.kind === 'tabela') return `Tabela com o ${clubs.find((r) => r.smClubId === c.clubId)?.name ?? 'clube'} em destaque`;
    const m = recent.find((x) => x.smId === c.matchId);
    return m ? `Placar: ${m.home} ${m.homeGoals}x${m.awayGoals} ${m.away}` : 'Placar do jogo';
  };

  const upload = (f: File | undefined) => {
    if (!f) return;
    if (f.size > 6 * 1024 * 1024) return toast('Imagem muito grande (máx. 6 MB).', true);
    const r = new FileReader();
    r.onload = async () => {
      setBusy('img');
      setDone(null);
      try {
        setImg(await api<Img>(`/leagues/${league.id}/memes/upload`, { method: 'POST', body: { dataUrl: r.result } }));
        if (two && slot === 0 && !imgs[1]) setSlot(1);
      } catch (e) {
        toast((e as Error).message, true);
      } finally {
        setBusy(null);
      }
    };
    r.readAsDataURL(f);
  };

  const save = async () => {
    if (!ready) return toast(two ? 'Esse formato precisa das duas imagens.' : 'Gere ou envie a imagem primeiro.', true);
    setBusy('save');
    try {
      const r = await api<{ id: string; url: string | null }>(`/leagues/${league.id}/memes`, {
        method: 'POST',
        body: { format, images: needed.map((i) => imgs[i as 0 | 1]!.image), legenda, top, bottom, caption, clubId: club || null },
      });
      setDone(r);
      toast('Meme pronto. Ele também está na Fila da Central Editorial.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const publish = async () => {
    if (!done) return;
    setBusy('pub');
    try {
      await api(`/content/${done.id}/approve`, { method: 'POST' });
      setPublishing({ id: done.id, status: 'approved', title: legenda || [top, bottom].filter(Boolean).join(' / '), body: caption, tone: 'humoristico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'fabrica_memes', name: 'Fábrica de Memes' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  const pic = (i: 0 | 1) => (imgs[i]?.url ? <img src={imgs[i]!.url!} alt="" /> : <div className="meme-ph">{busy === 'img' && slot === i ? <span className="spin" /> : two ? (i === 0 ? 'Imagem 1' : 'Imagem 2') : 'A imagem aparece aqui'}</div>);

  return (
    <div className="wrap">
      <section className="card papo-head">
        <div>
          <h2 className="h2" style={{ margin: 0 }}>Fábrica de Memes</h2>
          <p className="sm muted" style={{ margin: '6px 0 0' }}>
            No padrão das páginas de meme de futebol: card do Insider com o texto em cima e a imagem embaixo, com uma ou duas imagens. A IA cria cenas com pessoas genéricas (nunca jogadores ou técnicos reais), sem texto e sem logos. Você também pode enviar uma imagem.
          </p>
        </div>
      </section>

      <h2 className="eyebrow">Ideias da rodada</h2>
      {ideas.error && <ErrorBox error={ideas.error} retry={ideas.reload} />}
      {ideas.loading && !ideas.data ? (
        <Loading />
      ) : ideas.data?.ideas.length ? (
        <div className="meme-ideas">
          {ideas.data.ideas.map((i) => (
            <button key={i.id} className="meme-idea" onClick={() => pickIdea(i)}>
              <span className="row" style={{ gap: 6 }}>
                <span className="tag br">{i.label}</span>
                <span className="tag">{MEME_FORMATS.find((f) => f.key === i.format)?.label}</span>
              </span>
              <span className="cap">{i.format === 'classico' || !i.legenda ? `${i.top} / ${i.bottom}` : i.legenda}</span>
            </button>
          ))}
          <button className="meme-idea more" onClick={ideas.reload}>
            <Icon k="bolt" s={20} />
            <b>Outras ideias</b>
          </button>
        </div>
      ) : (
        <Empty title="Sem ideias agora">Atualize a tabela para a fábrica ter material.</Empty>
      )}

      <section className="card meme-editor" id="meme-editor">
        <div className="stack">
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
          <p className="sm faint" style={{ margin: 0 }}>{MEME_FORMATS.find((f) => f.key === format)?.hint}</p>

          <h2 className="h2" style={{ margin: '8px 0 0' }}>1. Imagem{two ? 'ns' : ''}</h2>
          {two && (
            <div className="chips">
              <button className={slot === 0 ? 'on' : ''} onClick={() => setSlot(0)}>{format === 'duas' ? 'Imagem da esquerda' : 'Imagem de cima'}{format !== 'duas' && top ? ` (${top})` : ''}{imgs[0] ? ' ✓' : ''}</button>
              <button className={slot === 1 ? 'on' : ''} onClick={() => setSlot(1)}>{format === 'duas' ? 'Imagem da direita' : 'Imagem de baixo'}{format !== 'duas' && bottom ? ` (${bottom})` : ''}{imgs[1] ? ' ✓' : ''}</button>
            </div>
          )}
          <label className="f">
            Cena para a IA {two ? `(imagem ${slot + 1})` : ''} · pode escrever em português
            <textarea className="in" style={{ minHeight: 80 }} value={scenes[slot]} onChange={(e) => setScene(e.target.value)} maxLength={400} placeholder="ex.: um goleiro caído no gol, chovendo" />
          </label>
          <div className="chips">
            {MEME_SCENES.map((s) => (
              <button key={s.label} className={scenes[slot] === s.scene ? 'on' : ''} onClick={() => setScene(s.scene)}>{s.label}</button>
            ))}
          </div>
          <div className="row" style={{ gap: 8, alignItems: 'center' }}>
            <span className="sm muted">Estilo:</span>
            <div className="chips">
              <button className={style === 'foto' ? 'on' : ''} onClick={() => setStyle('foto')}>Foto</button>
              <button className={style === 'cartum' ? 'on' : ''} onClick={() => setStyle('cartum')}>Cartum</button>
            </div>
          </div>
          <div className="qact">
            <button className="btn pri" disabled={busy === 'img' || cool > 0 || scenes[slot].trim().length < 5} onClick={gen}>
              {busy === 'img' ? <><span className="spin" /> Gerando… (até 1 min)</> : cool > 0 ? `Próxima imagem em ${cool}s` : imgs[slot] ? 'Gerar outra' : 'Gerar imagem com IA'}
            </button>
            <label className="btn" style={{ cursor: 'pointer' }}>
              Enviar imagem
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} />
            </label>
          </div>
          <p className="sm faint" style={{ margin: 0 }}>Gerador gratuito: uma imagem a cada 45 segundos, com a marca do gerador no canto. Com um técnico marcado, o uniforme sai nas cores do escudo do clube.</p>

          <div className="meme-data">
            <b>Ou use uma imagem com os dados da liga</b>
            {cards[slot] && (
              <button className="btn sm pri" disabled={busy === 'img'} onClick={() => fromData(cards[slot]!)}>Sugestão: {cardLabel(cards[slot]!)}</button>
            )}
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
              <select className="in" style={{ flex: '1 1 220px' }} value={matchSel} onChange={(e) => setMatchSel(e.target.value)}>
                <option value="">Escolha um jogo…</option>
                {recent.map((m) => <option key={m.smId} value={m.smId}>R{m.round} · {m.home} {m.homeGoals}x{m.awayGoals} {m.away}</option>)}
              </select>
              <button className="btn" disabled={!matchSel || busy === 'img'} onClick={() => fromData({ kind: 'placar', matchId: matchSel })}>Usar placar</button>
              <button className="btn" disabled={!club || !clubDiv || busy === 'img'} onClick={() => fromData({ kind: 'tabela', division: clubDiv!, clubId: club })} title={club ? '' : 'Marque um técnico/clube abaixo'}>Tabela do clube</button>
            </div>
            {!club && <span className="sm faint">Para a tabela, escolha o clube em "Técnico marcado".</span>}
          </div>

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
            {done && admin && <button className="btn" disabled={busy === 'pub'} onClick={publish}>{busy === 'pub' ? <span className="spin" /> : 'Aprovar e publicar'}</button>}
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

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Publicar meme</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setDone(null); setImgs([null, null]); ideas.reload(); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
