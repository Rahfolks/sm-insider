import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App, { UpdateBanner } from './App';
import { Intro } from './Intro';
import { ToastProvider } from './ui';
import './styles.css';

// procura versão nova a cada 20 min e avisa quando ela assume (o app mostra "Atualizar")
const hadController = !!navigator.serviceWorker?.controller;
registerSW({
  immediate: true,
  onRegisteredSW(_url, r) {
    if (!r) return;
    r.update().catch(() => undefined); // já confere versão nova ao abrir
    setInterval(() => r.update().catch(() => undefined), 20 * 60_000);
  },
});
navigator.serviceWorker?.addEventListener('controllerchange', () => {
  if (!hadController) return;
  // páginas públicas (link do sorteio/palpite) não têm nada a perder: recarrega direto na versão nova
  if (/^#(sorteio|palpite)\//.test(location.hash)) location.reload();
  else window.dispatchEvent(new Event('app-updated'));
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <App />
      <UpdateBanner />
      <Intro />
    </ToastProvider>
  </StrictMode>,
);
