import { useEffect, useState } from 'react';
import { api } from '../lib';
import { useApp, useToast } from '../ui';

const b64ToBytes = (b64: string) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

/** Liga/desliga o aviso no celular (push) para a atualização dos jogadores, neste aparelho. */
export function PushToggle() {
  const { league } = useApp();
  const toast = useToast();
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supported) return;
    void navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => setOn(!!s && Notification.permission === 'granted')).catch(() => setOn(false));
  }, [supported]);

  const ligar = async () => {
    setBusy(true);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('O navegador bloqueou as notificações. Libere nas configurações do site/app.');
      const { publicKey } = await api<{ publicKey: string }>('/push/key');
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }));
      await api(`/leagues/${league.id}/push/subscribe`, { method: 'POST', body: { ...sub.toJSON(), topics: ['atualizacoes'] } });
      await api(`/leagues/${league.id}/push/test`, { method: 'POST' }).catch(() => null);
      setOn(true);
      toast('Notificações ligadas neste aparelho.');
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const desligar = async () => {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await api(`/leagues/${league.id}/push/unsubscribe`, { method: 'POST', body: { endpoint: sub.endpoint } }).catch(() => null);
        await sub.unsubscribe();
      }
      setOn(false);
    } finally {
      setBusy(false);
    }
  };

  if (!supported) {
    return <div className="push-box"><b>🔔 Aviso no celular</b><span className="sm muted">Este navegador não aceita notificações. No iPhone, instale o app na tela de início (Compartilhar › Adicionar à Tela de Início) e abra por lá.</span></div>;
  }
  return (
    <div className="push-box">
      <div><b>🔔 Avisar no celular quando os jogadores forem atualizados</b><span className="sm muted">{on ? 'Ligado neste aparelho.' : 'Chega um aviso assim que uma leitura dos elencos encontrar mudança de nota, valor ou clube.'}</span></div>
      {on ? <button className="btn sm" disabled={busy} onClick={desligar}>Desligar</button> : <button className="btn sm pri" disabled={busy || on === null} onClick={ligar}>{busy ? <span className="spin" /> : 'Ativar'}</button>}
    </div>
  );
}
