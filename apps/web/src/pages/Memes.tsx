import { useEffect, useState } from 'react';
import { MEME_SCENES, type MemeIdea } from '@sm/core';
import { api, useAsync } from '../lib';
import { atLeast, Empty, ErrorBox, Icon, Loading, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Img = { image: string; url: string | null; source: 'ia' | 'upload' };

/** Fábrica de Memes: ideia da rodada → imagem por IA (ou enviada) → texto de meme → grupo. */
export function Memes() {
  const { league, view, role } = useApp();
  const toast = useToast();
  const ideas = useAsync(() => api<{ ideas: MemeIdea[] }>(`/leagues/${league.id}/memes/ideas`), [league.id]);
  const [scene, setScene] = useState('');
  const [top, setTop] = useState('');
  const [bottom, setBottom] = useState('');
  const [caption, setCaption] = useState('');
  const [club, setClub] = useState<string>('');
  const [img, setImg] = useState<Img | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [cool, setCool] = useState(0);
  const [done, setDone] = useState<{ id: string; url: string | null } | null>(null);
  const [publishing, setPublishing] = useState<ContentRow | null>(null);
  const admin = atLeast(role, 'league_admin');
  const clubs = (view?.divisions ?? []).flatMap((d) => d.standings);

  useEffect(() => {
    if (cool <= 0) return;
    const t = setTimeout(() => setCool((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cool]);

  const pickIdea = (i: MemeIdea) => {
    setScene(i.scene);
    setTop(i.top);
    setBottom(i.bottom);
    setCaption(i.caption);
    setClub(i.clubId ?? '');
    setDone(null);
    setTimeout(() => document.getElementById('meme-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const gen = async () => {
    setBusy('img');
    setDone(null);
    try {
      setImg(await api<Img>(`/leagues/${league.id}/memes/image`, { method: 'POST', body: { scene } }));
      setCool(45);
    } catch (e) {
      const m = (e as Error).message;
      const s = m.match(/(\d+) s/);
      if (s) setCool(Number(s[1]));
      toast(m, true);
    } finally {
      setBusy(null);
    }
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
      } catch (e) {
        toast((e as Error).message, true);
      } finally {
        setBusy(null);
      }
    };
    r.readAsDataURL(f);
  };

  const save = async () => {
    if (!img) return toast('Gere ou envie a imagem primeiro.', true);
    setBusy('save');
    try {
      const r = await api<{ id: string; url: string | null }>(`/leagues/${league.id}/memes`, { method: 'POST', body: { image: img.image, top, bottom, caption, clubId: club || null } });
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
      setPublishing({ id: done.id, status: 'approved', title: [top, bottom].filter(Boolean).join(' / '), body: caption, tone: 'humoristico', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: {}, programs: { key: 'fabrica_memes', name: 'Fábrica de Memes' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="wrap">
      <section className="card papo-head">
        <div>
          <h2 className="h2" style={{ margin: 0 }}>Fábrica de Memes</h2>
          <p className="sm muted" style={{ margin: '6px 0 0' }}>
            Escolha uma ideia da rodada (ou crie a sua), gere a imagem com IA, ajuste o texto e mande pro grupo. A IA só desenha personagens genéricos em estilo cartum: nada de pessoas reais, logos ou texto na imagem.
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
              <span className="tag br">{i.label}</span>
              <b>{i.top}</b>
              <span>{i.bottom}</span>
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
          <h2 className="h2" style={{ margin: 0 }}>1. Imagem</h2>
          <label className="f">
            Cena para a IA desenhar (pode escrever em português)
            <textarea className="in" style={{ minHeight: 90 }} value={scene} onChange={(e) => setScene(e.target.value)} maxLength={400} placeholder="ex.: um goleiro caído no gol cercado de bolas, chovendo" />
          </label>
          <div className="chips">
            {MEME_SCENES.map((s) => (
              <button key={s.label} className={scene === s.scene ? 'on' : ''} onClick={() => setScene(s.scene)}>{s.label}</button>
            ))}
          </div>
          <div className="qact">
            <button className="btn pri" disabled={busy === 'img' || cool > 0 || scene.trim().length < 5} onClick={gen}>
              {busy === 'img' ? <><span className="spin" /> Desenhando… (até 1 min)</> : cool > 0 ? `Próxima imagem em ${cool}s` : img ? 'Gerar outra imagem' : 'Gerar imagem com IA'}
            </button>
            <label className="btn" style={{ cursor: 'pointer' }}>
              Enviar imagem
              <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => upload(e.target.files?.[0])} />
            </label>
          </div>
          <p className="sm faint" style={{ margin: 0 }}>Gerador gratuito: uma imagem a cada 45 segundos, com a marca do gerador no canto.</p>

          <h2 className="h2" style={{ margin: '10px 0 0' }}>2. Texto do meme</h2>
          <label className="f">Texto de cima<input className="in" value={top} maxLength={90} onChange={(e) => setTop(e.target.value)} /></label>
          <label className="f">Texto de baixo<input className="in" value={bottom} maxLength={90} onChange={(e) => setBottom(e.target.value)} /></label>
          <label className="f">
            Clube marcado (escudo e @ do técnico)
            <select className="in" value={club} onChange={(e) => setClub(e.target.value)}>
              <option value="">Nenhum</option>
              {clubs.map((r) => <option key={r.smClubId} value={r.smClubId}>{r.name}{(view?.coaches ?? []).find((c) => c.smClubId === r.smClubId) ? ` · ${(view?.coaches ?? []).find((c) => c.smClubId === r.smClubId)!.name}` : ''}</option>)}
            </select>
          </label>
          <label className="f">Mensagem no grupo<textarea className="in" style={{ minHeight: 80 }} value={caption} maxLength={1000} onChange={(e) => setCaption(e.target.value)} placeholder="ex.: @Fulano, esse aqui é pra você 😂" /></label>
          <div className="qact">
            <button className="btn pri" disabled={!img || busy === 'save' || caption.trim().length < 3} onClick={save}>{busy === 'save' ? <span className="spin" /> : done ? 'Salvar de novo' : 'Montar meme'}</button>
            {done && admin && <button className="btn" disabled={busy === 'pub'} onClick={publish}>{busy === 'pub' ? <span className="spin" /> : 'Aprovar e publicar'}</button>}
          </div>
        </div>

        <div className="meme-preview">
          {done?.url ? (
            <img src={done.url} alt="Meme pronto" />
          ) : (
            <div className="meme-live">
              {img?.url ? <img src={img.url} alt="Imagem do meme" /> : <div className="meme-ph">{busy === 'img' ? <span className="spin" /> : 'A imagem aparece aqui'}</div>}
              {top && <span className="mt t">{top}</span>}
              {bottom && <span className="mt b">{bottom}</span>}
            </div>
          )}
          <p className="sm faint" style={{ margin: '8px 0 0' }}>{done ? 'Meme final, como vai para o grupo.' : 'Prévia. O meme final ganha a faixa com escudo e a marca do Insider.'}</p>
        </div>
      </section>

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Publicar meme</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setDone(null); setImg(null); ideas.reload(); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
