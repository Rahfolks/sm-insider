import { api } from '../lib';

/** Texto do post editável antes de aprovar. O @Nome continua marcando o técnico. */
export function EditBody({ value, onChange, label = 'Texto do post' }: { value: string; onChange: (v: string) => void; label?: string }) {
  const rows = Math.min(28, Math.max(6, value.split('\n').length + 1));
  return (
    <label className="f edit-body">
      <span className="edit-head">{label} <small className="faint">edite à vontade · *negrito* · _itálico_ · @Nome marca o técnico · {value.length}/4000</small></span>
      <textarea className="in" rows={rows} maxLength={4000} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/** Salva a edição (se houve) e aprova. Editar volta o conteúdo para rascunho, então a aprovação vem depois. */
export async function approveWithEdits(id: string, title: string, body: string, edited: boolean) {
  if (edited) {
    if (body.trim().length < 10) throw new Error('O texto ficou curto demais.');
    await api(`/content/${id}`, { method: 'PATCH', body: { title: title.slice(0, 200).padEnd(3, '.'), body: body.trim() } });
  }
  await api(`/content/${id}/approve`, { method: 'POST' });
}
