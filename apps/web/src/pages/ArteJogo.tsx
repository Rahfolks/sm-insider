import { useState } from 'react';
import { lastPlayedRound, nextRound } from '@sm/core';
import { api } from '../lib';
import { Icon, Sheet, useApp, useToast } from '../ui';
import { PublishPanel } from './Editorial';
import type { ContentRow } from './Insider';

type Res = { id: string; url: string | null; headline: string; caption: string; mode: 'pre' | 'pos'; note: string | null };

/** Arte do jogo: capa provocativa de pré ou pós-jogo, pronta para o grupo. */
export function ArteJogo() {
  const { league, view } = useApp();
  const toast = useToast();
  const [mode, setMode] = useState<'pre' | 'pos'>('pre');
  const [matchId, setMatchId] = useState('');
  const [style, setStyle] = useState<'partida' | 'capa'>('partida');
  const [headline, setHeadline] = useState('');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Res | null>(null);
  const [caption, setCaption] = useState('');
  const [publishing, setPublishing] = useState<ContentRow | null>(null);

  // ligas com mais de uma divisão (Champions × Europa League): um botão por divisão, sem misturar os confrontos
  const divs = view?.divisions ?? [];
  const [divIdx, setDivIdx] = useState(0);
  const divTitle = (i: number) => {
    const br = (league as { branding?: { theme?: string; divisions?: Record<string, { title?: string }> } | null }).branding;
    return br?.divisions?.[String(i + 1)]?.title ?? (br?.theme === 'ucl' ? (i === 0 ? 'Champions League' : 'Europa League') : divs[i]?.name ?? `Divisão ${i + 1}`);
  };
  const divIcon = (i: number) => ((league as { branding?: { theme?: string } | null }).branding?.theme === 'ucl' ? (i === 0 ? '🔵 ' : '🟠 ') : '');
  const matches = divs.filter((_, i) => divs.length < 2 || i === divIdx).flatMap((d) => {
    const r = mode === 'pre' ? nextRound(d) : lastPlayedRound(d);
    return r === null ? [] : d.matches.filter((m) => m.round === r && (mode === 'pre' ? !m.played : m.played)).map((m) => ({ ...m, div: d.name }));
  });

  const gerar = async () => {
    if (!matchId) return toast('Escolha o jogo.', true);
    setBusy(true);
    try {
      // manda as perguntas já usadas para o GPT não repetir quando gera de novo
      const avoid = res && res.mode === mode ? caption.split('\n').filter((l) => l.startsWith('❓')).map((l) => l.slice(0, 280)).slice(0, 12) : [];
      const r = await api<Res>(`/leagues/${league.id}/arte-jogo`, { method: 'POST', body: { matchId, avoid, style, ...(headline.trim() ? { headline: headline.trim() } : {}) } });
      setRes(r);
      setCaption(r.caption);
      if (r.note) toast(r.note, true);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };

  const publicar = async () => {
    if (!res) return;
    try {
      if (caption.trim() !== res.caption) await api(`/content/${res.id}`, { method: 'PATCH', body: { title: res.headline, body: caption.trim() } });
      await api(`/content/${res.id}/approve`, { method: 'POST' });
      setPublishing({ id: res.id, status: 'approved', title: res.headline, body: caption.trim(), tone: 'provocativo', created_at: new Date().toISOString(), approved_at: new Date().toISOString(), scope: { matchId }, programs: { key: 'arte_jogo', name: 'Arte do jogo' }, publications: [] });
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  return (
    <div className="wrap aj">
      <section className="card">
        <h2 className="h2">Arte do jogo</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>Arte no formato da tela de jogo do SM (estádio, público, escudos, placar, técnicos e gols) ou capa com manchete, mais uma pergunta provocativa para cada técnico, com os números do jogo, sem repetir as perguntas dos outros confrontos da rodada. Fica na Fila até você mandar para o grupo.</p>
        <div className="chips" style={{ marginBottom: 12 }}>
          <button className={mode === 'pre' ? 'on' : ''} onClick={() => { setMode('pre'); setMatchId(''); setRes(null); }}>Pré-jogo</button>
          <button className={mode === 'pos' ? 'on' : ''} onClick={() => { setMode('pos'); setMatchId(''); setRes(null); }}>Pós-jogo</button>
        </div>
        <div className="chips" style={{ marginBottom: 12 }}>
          <button className={style === 'partida' ? 'on' : ''} onClick={() => { setStyle('partida'); setRes(null); }}>🏟️ Placar do jogo</button>
          <button className={style === 'capa' ? 'on' : ''} onClick={() => { setStyle('capa'); setRes(null); }}>📰 Capa com manchete</button>
        </div>
        {divs.length > 1 && (
          <div className="chips" style={{ marginBottom: 12 }}>
            {divs.map((_, i) => (
              <button key={i} className={divIdx === i ? 'on' : ''} onClick={() => { setDivIdx(i); setMatchId(''); setRes(null); }}>{divIcon(i)}{divTitle(i)}</button>
            ))}
          </div>
        )}
        <div className="aj-list">
          {matches.length ? matches.map((m) => (
            <button key={m.smId} className={`aj-m${matchId === m.smId ? ' on' : ''}`} onClick={() => { setMatchId(m.smId); setRes(null); }}>
              <span>{m.home}</span>
              <b>{m.played ? `${m.homeGoals}×${m.awayGoals}` : '×'}</b>
              <span>{m.away}</span>
              <small>{divs.length > 1 ? divTitle(divIdx) : m.div} · R{m.round}</small>
            </button>
          )) : <p className="sm faint">{mode === 'pre' ? 'Nenhum jogo da próxima rodada capturado.' : 'Nenhum resultado da última rodada.'}</p>}
        </div>
        <label className="f" style={{ marginTop: 12 }}>
          Manchete da capa (opcional; em branco, o GPT escreve)
          <input className="in" value={headline} maxLength={80} onChange={(e) => setHeadline(e.target.value)} placeholder={mode === 'pre' ? 'ex.: Quem perder some do grupo' : 'ex.: Atropelo no clássico'} />
        </label>
        <button className="btn pri big" style={{ width: '100%', marginTop: 12 }} disabled={busy || !matchId} onClick={gerar}>
          {busy ? <><span className="spin" /> Gerando a arte… (uns 20 s)</> : res ? '🎲 Gerar de novo (outras perguntas)' : 'Gerar arte com perguntas'}
        </button>
      </section>

      {res && (
        <section className="card aj-res">
          <div className="aj-img">{res.url ? <img src={res.url} alt={res.headline} /> : <div className="meme-ph">Sem prévia</div>}</div>
          <div className="stack">
            <label className="f">
              Legenda com as perguntas de cada técnico (dá para editar)
              <textarea className="in" style={{ minHeight: 260 }} value={caption} maxLength={1000} onChange={(e) => setCaption(e.target.value)} />
            </label>
            <button className="btn pri" onClick={publicar}>Aprovar e enviar para o grupo</button>
            <p className="sm faint" style={{ margin: 0 }}>Na próxima tela você escolhe o grupo, simula ou envia, e pode agendar.</p>
          </div>
        </section>
      )}

      <Sheet open={!!publishing} onClose={() => setPublishing(null)}>
        {publishing && (
          <>
            <h2 className="h2" style={{ fontSize: 28 }}><Icon k="send" s={22} /> Enviar arte</h2>
            <PublishPanel item={publishing} onDone={() => { setPublishing(null); setRes(null); toast('Pronto. Acompanhe em Fila › Publicados.'); }} />
          </>
        )}
      </Sheet>
    </div>
  );
}
