import type { ReactNode } from 'react';
import { api, useAsync } from '../lib';
import { useToast } from '../ui';
import { go, useHash } from '../lib';
import { atLeast, useApp } from '../ui';
import { Dashboard } from './Dashboard';
import { Insider } from './Insider';
import { Radar } from './Radar';
import { Editorial } from './Editorial';
import { Memes } from './Memes';
import { ArteJogo } from './ArteJogo';
import { Craque } from './Craque';
import { Enquete } from './Enquete';
import { Stats } from './Stats';
import { Tendencias } from './Tendencias';
import { Papo } from './Papo';
import { Competicoes } from './Competicoes';
import { Treinadores } from './Treinadores';
import { Resenha } from './Resenha';
import { Autopilot } from './Autopilot';
import { WhatsApp } from './WhatsApp';
import { Config } from './Config';
import { Atividades, Publicacoes } from './Logs';

/*
 * As 5 seções do app (Início, Criar, Fila, Liga, Grupo) e Ajustes.
 * Cada seção tem no máximo uma barra de abas; o endereço é #secao/aba.
 */

type Tab = { key: string; label: string; show?: boolean };

function SubNav({ base, tabs, current }: { base: string; tabs: Tab[]; current: string }) {
  const vis = tabs.filter((t) => t.show !== false);
  if (vis.length < 2) return null;
  return (
    <nav className="subnav" aria-label="Seções">
      {vis.map((t) => (
        <a key={t.key} href={`#${base}/${t.key}`} className={t.key === current ? 'on' : ''} aria-current={t.key === current ? 'page' : undefined}>
          {t.label}
        </a>
      ))}
    </nav>
  );
}

function useSub(tabs: Tab[]): string {
  const [, arg] = useHash();
  const vis = tabs.filter((t) => t.show !== false);
  const k = (arg ?? '').split(':')[0]!;
  return vis.find((t) => t.key === k)?.key ?? vis[0]!.key;
}

/* ---------- Início ---------- */
export function Inicio() {
  const { role } = useApp();
  const editor = atLeast(role, 'editor');
  const tabs: Tab[] = [
    { key: 'resumo', label: 'Resumo' },
    { key: 'radar', label: 'Radar da rodada', show: editor },
    { key: 'materias', label: 'Matérias' },
  ];
  const sub = useSub(tabs);
  return (
    <>
      <SubNav base="inicio" tabs={tabs} current={sub} />
      {sub === 'resumo' && <Dashboard />}
      {sub === 'radar' && (
        <div className="wrap">
          <Radar onCreate={(program, o) => go(`criar/${program}${o.matchId ? `:${o.matchId}` : ''}`)} />
        </div>
      )}
      {sub === 'materias' && <Insider />}
    </>
  );
}

/* ---------- Criar ---------- */
const TILES: Array<{ key: string; title: string; text: string }> = [
  { key: 'arte', title: 'Arte do jogo', text: 'Capa provocativa de pré ou pós-jogo, com foto e placar, pronta para o grupo.' },
  { key: 'cara_a_cara', title: 'Entrevista', text: 'Pré-jogo, pós-jogo ou direito de resposta, com perguntas para os dois técnicos.' },
  { key: 'stats', title: 'Posts de estatística', text: 'Card no estilo das páginas de futebol com os números da liga.' },
  { key: 'curiosidades', title: 'Curiosidades e entretenimento', text: 'Posts de perfis do Instagram: escolha, reescreva no nosso card ou repasse com crédito.' },
  { key: 'craque', title: 'Craque da Rodada', text: 'Quatro candidatos, enquete no grupo, o app conta os votos e anuncia o vencedor.' },
  { key: 'enquete', title: 'Enquete', text: 'Mensagem + enquete do WhatsApp, com os votos contados pelo app.' },
  { key: 'memes', title: 'Meme', text: 'Três memes prontos sobre um jogo, um técnico ou a rodada.' },
  { key: 'real', title: 'Futebol real', text: 'Notícias de verdade sobre jogadores dos elencos da liga.' },
  { key: 'assunto', title: 'Assunto do dia', text: 'Perguntas e enquetes para movimentar o grupo.' },
  { key: 'outros', title: 'Outros formatos', text: 'Tabela, ranking, zebra, mercado, prévia, resultados e mais.' },
];

export function Criar() {
  const [, arg] = useHash();
  const k = (arg ?? '').split(':')[0]!;
  if (!k) {
    return (
      <div className="wrap">
        <p className="lede">O que você quer publicar?</p>
        <div className="tiles">
          {TILES.map((t, i) => (
            <a key={t.key} className="tile" href={`#criar/${t.key}`}>
              <span className="tile-n">{String(i + 1).padStart(2, '0')}</span>
              <b>{t.title}</b>
              <span>{t.text}</span>
            </a>
          ))}
        </div>
      </div>
    );
  }
  const back = (
    <div className="crumb">
      <a href="#criar">← Criar</a>
    </div>
  );
  if (k === 'memes') return <>{back}<Memes /></>;
  if (k === 'arte') return <>{back}<ArteJogo /></>;
  if (k === 'craque') return <>{back}<Craque /></>;
  if (k === 'enquete') return <>{back}<Enquete /></>;
  if (k === 'stats') return <>{back}<Stats /></>;
  if (k === 'curiosidades') return <>{back}<Stats mode="curiosidades" /></>;
  if (k === 'real') return <>{back}<Tendencias only="real" /></>;
  if (k === 'assunto') return <>{back}<Papo /></>;
  return <>{back}<Editorial section="criar" /></>;
}

/* ---------- Fila ---------- */
export function Fila() {
  const tabs: Tab[] = [
    { key: 'aprovar', label: 'Para aprovar' },
    { key: 'publicados', label: 'Publicados' },
    { key: 'envios', label: 'Envios' },
  ];
  const sub = useSub(tabs);
  return (
    <>
      <SubNav base="fila" tabs={tabs} current={sub} />
      {sub === 'envios' ? <Publicacoes /> : <Editorial section="fila" filaTab={sub === 'publicados' ? 'publicados' : 'fila'} />}
    </>
  );
}

/* ---------- Liga ---------- */
export function Liga() {
  const { role } = useApp();
  const tabs: Tab[] = [
    { key: 'tabela', label: 'Tabela e jogos' },
    { key: 'treinadores', label: 'Treinadores', show: atLeast(role, 'league_admin') },
  ];
  const sub = useSub(tabs);
  return (
    <>
      <SubNav base="liga" tabs={tabs} current={sub} />
      {sub === 'treinadores' ? <Treinadores /> : <Competicoes />}
    </>
  );
}

/* ---------- Grupo ---------- */
export function Grupo() {
  return <Resenha />;
}

/* ---------- Ajustes ---------- */
const LEVELS: Array<[string, string]> = [['leve', 'Leve'], ['provocativo', 'Provocativo'], ['pesada', 'Resenha pesada']];

/** Tudo o que o app prepara sozinho, num lugar só. Rascunhos vão para a Fila; nada sai sem aprovação. */
function Automaticos() {
  const { league } = useApp();
  const toast = useToast();
  const pos = useAsync(() => api<{ auto_pos_jogo: boolean; max_sends_per_day?: number }>(`/leagues/${league.id}/settings`), [league.id]);
  const memes = useAsync(() => api<{ auto: boolean; level: string }>(`/leagues/${league.id}/memes/ideas?only=__none__`), [league.id]);
  const save = async (fn: () => Promise<unknown>, ok: string, reload: () => void) => {
    try {
      await fn();
      reload();
      toast(ok);
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <div className="wrap">
      <section className="card">
        <h2 className="h2">O que o app prepara sozinho</h2>
        <p className="sm muted" style={{ marginTop: 0 }}>Tudo vira rascunho na Fila. Nada é enviado ao grupo sem a sua aprovação.</p>
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={!!pos.data?.auto_pos_jogo} disabled={!pos.data} onChange={(e) => save(() => api(`/leagues/${league.id}/settings`, { method: 'PATCH', body: { auto_pos_jogo: e.target.checked } }), e.target.checked ? 'Pós-jogo automático ligado.' : 'Pós-jogo automático desligado.', pos.reload)} />
            Pós-jogo de cada confronto quando a rodada termina (texto, arte e uma pergunta por técnico)
          </label>
          <label className="check">
            <input type="checkbox" checked={!!memes.data?.auto} disabled={!memes.data} onChange={(e) => save(() => api(`/leagues/${league.id}/memes/settings`, { method: 'PATCH', body: { auto_memes: e.target.checked } }), e.target.checked ? 'Memes automáticos ligados.' : 'Memes automáticos desligados.', memes.reload)} />
            Três memes quando a rodada termina
          </label>
          <div>
            <div className="eyebrow">Limite de envios reais por dia, por grupo</div>
            <div className="chips">
              {[16, 30, 40, 60, 100].map((n) => (
                <button key={n} className={(pos.data?.max_sends_per_day ?? 40) === n ? 'on' : ''} disabled={!pos.data} onClick={() => save(() => api(`/leagues/${league.id}/settings`, { method: 'PATCH', body: { max_sends_per_day: n } }), `Limite: ${n} envios por dia.`, pos.reload)}>{n}</button>
              ))}
            </div>
            <p className="sm faint" style={{ margin: '6px 0 0' }}>Protege o número de bloqueio por excesso de mensagens. Conta só envios reais, por grupo, do dia (horário da liga).</p>
          </div>
          <div>
            <div className="eyebrow">Humor dos memes</div>
            <div className="chips">
              {LEVELS.map(([k, l]) => (
                <button key={k} className={memes.data?.level === k ? 'on' : ''} disabled={!memes.data} onClick={() => save(() => api(`/leagues/${league.id}/memes/settings`, { method: 'PATCH', body: { meme_level: k } }), `Humor: ${l}.`, memes.reload)}>{l}</button>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export function Ajustes() {
  const { role } = useApp();
  const tabs: Tab[] = [
    { key: 'automatico', label: 'Automático' },
    { key: 'whatsapp', label: 'WhatsApp', show: atLeast(role, 'superadmin') },
    { key: 'fontes', label: 'Fontes de notícias' },
    { key: 'liga', label: 'Liga e sincronização' },
    { key: 'historico', label: 'Histórico' },
  ];
  const sub = useSub(tabs);
  const page: Record<string, ReactNode> = {
    automatico: (
      <>
        <Automaticos />
        <Autopilot />
      </>
    ),
    whatsapp: <WhatsApp />,
    fontes: <Tendencias only="fontes" />,
    liga: <Config />,
    historico: <Atividades />,
  };
  return (
    <>
      <SubNav base="ajustes" tabs={tabs} current={sub} />
      {page[sub]}
    </>
  );
}

/** Endereços antigos → novos (links salvos e atalhos continuam funcionando). */
export const LEGACY: Record<string, string> = {
  dashboard: 'inicio',
  insider: 'inicio/materias',
  competicoes: 'liga',
  jogo: 'liga',
  editorial: 'criar',
  memes: 'criar/memes',
  tendencias: 'criar/real',
  papo: 'criar/assunto',
  resenha: 'grupo',
  publicacoes: 'fila/envios',
  treinadores: 'liga/treinadores',
  autopilot: 'ajustes/automatico',
  whatsapp: 'ajustes/whatsapp',
  atividades: 'ajustes/historico',
  config: 'ajustes/liga',
};
