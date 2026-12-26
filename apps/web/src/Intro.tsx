import { useEffect, useState } from 'react';

/**
 * Abertura animada do app: o logo entra com pincelada, impacto com tremida e clarão roxo,
 * lousa tática se desenhando, rede ao fundo, brilho passando e a frase da liga. Uma vez por sessão;
 * um toque pula. Com "reduzir movimento" do sistema, vira um fade curto.
 */
const KEY = 'intro:seen';
const TOTAL = 2900;

export function Intro() {
  const [show, setShow] = useState(() => {
    // links públicos do sorteio abrem direto, com a marca da liga do sorteio (sem a abertura do Donos da Bola)
    if (typeof location !== 'undefined' && /^#sorteio\//.test(location.hash)) return false;
    try {
      return !sessionStorage.getItem(KEY);
    } catch {
      return true;
    }
  });
  const [leaving, setLeaving] = useState(false);
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (!show) return;
    try {
      sessionStorage.setItem(KEY, '1');
    } catch {
      /* sem storage: mostra mesmo assim */
    }
    const total = reduced ? 900 : TOTAL;
    const t1 = setTimeout(() => setLeaving(true), total - 500);
    const t2 = setTimeout(() => setShow(false), total);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [show, reduced]);

  if (!show) return null;
  const skip = () => {
    setLeaving(true);
    setTimeout(() => setShow(false), 380);
  };
  return (
    <div className={`intro ${leaving ? 'out' : ''} ${reduced ? 'calm' : ''}`} onClick={skip} role="presentation" aria-hidden="true">
      <div className="intro-shard a" />
      <div className="intro-shard b" />
      <svg className="intro-chalk" viewBox="0 0 220 260" fill="none" stroke="#E9E6F0" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round">
        <path className="draw" d="M30 230 C 60 160, 110 120, 170 60" />
        <path className="draw d2" d="M150 52 L 172 58 L 164 80" />
        <circle className="pop p1" cx="190" cy="120" r="14" />
        <path className="pop p2" d="M40 120 l22 22 M62 120 l-22 22" />
        <circle className="pop p3" cx="60" cy="190" r="14" />
        <path className="pop p4" d="M110 210 l22 22 M132 210 l-22 22" />
      </svg>
      <svg className="intro-net" viewBox="0 0 200 300" stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="2">
        {Array.from({ length: 9 }, (_, i) => <line key={`v${i}`} x1={i * 25} y1="0" x2={i * 25 + 20} y2="300" />)}
        {Array.from({ length: 13 }, (_, i) => <line key={`h${i}`} x1="0" y1={i * 25} x2="200" y2={i * 25 + 10} />)}
      </svg>
      <div className="intro-burst" />
      <div className="intro-stage">
        <div className="intro-logo">
          <img src="/brand/logo-intro.jpg" alt="" width="1080" height="1080" />
          <span className="intro-shine" />
        </div>
        <div className="intro-tag">
          <span>A RESENHA COMEÇA AQUI</span>
          <i />
        </div>
      </div>
    </div>
  );
}
