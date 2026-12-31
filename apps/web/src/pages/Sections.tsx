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
import { EnqueteClubes } from './EnqueteClubes';
import { Amistosos } from './Amistosos';
import { Reforcos } from './Reforcos';
import { PowerPre } from './PowerPre';
import { Gastos } from './Gastos';
import { Chaveamento } from './Chaveamento';
import { Brilhar } from './Brilhar';
import { Genio } from './Genio';
import { NoticiasUefa } from './NoticiasUefa';
import { Craque } from './Craque';
import { Enquete } from './Enquete';
import { MercadoDia } from './MercadoDia';
import { Stats } from './Stats';
import { Central } from './Central';
import { Bolao } from './Bolao';
import { Repost } from './Repost';
import { Canal } from './Canal';
import { Interacao } from './Interacao';
import { Copas } from './Copas';
import { TimeRodada } from './TimeRodada';
import { Atualizacoes } from './Atualizacoes';
import { MercadoBola } from './MercadoBola';
import { Sorteio } from './Sorteio';
import { Tecnicos } from './Tecnicos';
import { EnquetesRodada } from './EnquetesRodada';
import { Setorista } from './Setorista';
import { Mesa } from './Mesa';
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
      {sub === 'resumo' && (editor ? <><Mesa /><Dashboard /></> : <Dashboard />)}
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
type TileT = { key: string; title: string; text: string; hot?: boolean };
const GROUPS: Array<{ name: string; hint: string; tiles: TileT[]; themed?: boolean }> = [
  {
    name: 'UEFA de verdade',
    hint: 'Notícias reais ligadas aos clubes e técnicos da liga',
    themed: true,
    tiles: [
      { key: 'noticias-ucl', title: 'Notícias · Champions League', text: 'As notícias reais da UEFA Champions League ligadas aos clubes da liga e aos técnicos.', hot: true },
      { key: 'noticias-uel', title: 'Notícias · Europa League', text: 'As notícias reais da UEFA Europa League ligadas aos clubes da liga e aos técnicos.', hot: true },
      { key: 'brilhar-ucl', title: 'Quem vai brilhar na Champions League?', text: 'Enquete com um craque por clube da 1ª divisão, arte e @todos.', hot: true },
      { key: 'brilhar-uel', title: 'Quem vai brilhar na Europa League?', text: 'Enquete com um craque por clube da 2ª divisão, arte e @todos.', hot: true },
      { key: 'genio', title: 'Gênio Tático', text: 'Selos táticos por pontos (Liga de domingo até Lendário), anúncio de quem subiu de nível, mural por divisão e enquete.', hot: true },
    ],
  },
  {
    name: 'Conversa',
    hint: 'Feito para o grupo responder e votar',
    tiles: [
      { key: 'mercadobola', title: 'Mercado da Bola', text: 'O vai e vem do futebol mundial (fechados, negociando, melou) cruzado com a liga, com arte e os técnicos marcados.', hot: true },
      { key: 'mercado', title: 'Mercado do Dia', text: 'Os anúncios de negociação do grupo viram o resumo do mercado de hoje, com os técnicos marcados.', hot: true },
      { key: 'reforcos', title: 'Reforços dos clubes', text: 'Quem chegou em cada time, puxado do SM, separado por divisão e pronto pra votação do melhor mercado.', hot: true },
      { key: 'power-pre', title: 'Power Ranking da pré-temporada', text: 'Os 20 clubes ranqueados por divisão: força do elenco, destaques e o que cada um gastou na janela.', hot: true },
      { key: 'chaveamento', title: 'Chaveamento da copa', text: 'Os confrontos de cada fase da copa com os técnicos, quem já está classificado e o chaveamento em arte, pronto pra enquete.', hot: true },
      { key: 'gastos', title: 'Quem mais gastou', text: 'Ranking dos clubes que mais investiram na janela: gastos, vendas, saldo e a contratação mais cara.', hot: true },
      { key: 'central', title: 'Central de Enquetes', text: 'Notícia real ligada ao técnico dono do jogador, virando enquete pronta.', hot: true },
      { key: 'bolao', title: 'Bolão da Rodada', text: 'Uma enquete por jogo, 1 ponto por acerto, ranking da temporada.', hot: true },
      { key: 'tribunal', title: 'Tribunal da Bola', text: 'Negócio ou decisão polêmica a julgamento: acusação, defesa e veredito.' },
      { key: 'cazetv', title: 'CazéTV', text: 'Cortes, memes e manchetes do canal virando enquete com o técnico ou repost marcando.', hot: true },
      { key: 'repost', title: 'Repassar do X / Instagram', text: 'Post da CazéTV, TNT e outras páginas com crédito, marcando o técnico do clube citado.', hot: true },
      { key: 'enquete', title: 'Enquete livre', text: 'Você escreve a pergunta e as opções; o app conta os votos.' },
      { key: 'atualizacoes', title: 'Atualização dos jogadores', text: 'Quem subiu e quem caiu de nota no SM, valor de mercado e trocas, marcando o técnico.', hot: true },
      { key: 'time', title: 'Time da Rodada', text: 'Melhor 11 pelas notas do SM, craque, técnico e bagre da rodada.', hot: true },
      { key: 'craque', title: 'Craque da Rodada', text: 'Quatro candidatos, votação no grupo e arte do vencedor.' },
      { key: 'enquetes', title: 'Enquetes da Rodada', text: 'Uma enquete por jogo da rodada anterior, sobre o lance que deu o que falar. Técnico contra técnico.', hot: true },
      { key: 'clubes', title: 'Enquete dos clubes', text: 'Os técnicos votam em quais clubes entram na liga: arte no tema, enquetes do WhatsApp e contagem dos votos.', hot: true },
      { key: 'amistosos', title: 'Amistosos', text: 'Agenda e resultados dos amistosos da pré-temporada, com os técnicos marcados e arte de placares para o grupo.', hot: true },
      { key: 'sorteio', title: 'Sorteio da liga', text: 'Sorteio estilo Champions: potes, resultado lacrado, link para cada técnico acompanhar ao vivo e arte do resultado.', hot: true },
      { key: 'tecnicos', title: 'Ranking dos Técnicos', text: 'Ranking oficial do SM, os 3 com mais títulos e a fila do título, com arte e os técnicos marcados.', hot: true },
    ],
  },
  {
    name: 'Rodada',
    hint: 'Antes e depois de cada jogo',
    tiles: [
      { key: 'arte', title: 'Arte do jogo', text: 'Placar no formato da tela do SM (estádio, público, técnicos, gols) ou capa com manchete.' },
      { key: 'cara_a_cara', title: 'Entrevista', text: 'Uma pergunta para cada técnico do confronto.' },
      { key: 'setorista_fake', title: 'Plantão do Setorista', text: 'Um boato de tabloide para cada confronto da rodada (áudio vazado, espionagem, aposta…), refazível jogo a jogo, com capa estilo jornal sensacionalista.', hot: true },
      { key: 'classificados_da_bola', title: 'Classificados da Bola', text: 'VENDE-SE zaga, PROCURA-SE atacante, ALUGA-SE lanterna: anúncios com os números reais, marcando cada técnico.', hot: true },
      { key: 'jornal_da_rodada', title: 'Diário da Bola', text: 'O giro provocativo da rodada: todos os confrontos com dados reais, técnicos marcados e resenha aberta.', hot: true },
      { key: 'outros', title: 'Outros formatos', text: 'Zebra, goleada, crise, prévia, resultados, ranking e mercado.' },
    ],
  },
  {
    name: 'Conteúdo',
    hint: 'Cards no estilo das páginas de futebol',
    tiles: [
      { key: 'stats', title: 'Posts de estatística', text: 'Números da liga em lista com emoji e uma provocação no fim.' },
      { key: 'curiosidades', title: 'Curiosidades', text: 'Print ou legenda de outra página, reescrito no nosso card com crédito.' },
      { key: 'memes', title: 'Memes', text: 'Três memes prontos sobre um jogo, um técnico ou a rodada.' },
      { key: 'real', title: 'Futebol real', text: 'Manchetes de jogadores dos elencos da liga.' },
      { key: 'assunto', title: 'Assunto do dia', text: 'Perguntas curtas para movimentar o grupo.' },
    ],
  },
];

/** Cards ilustrados da liga com tema (Champions / Europa League) no lugar do card de texto. */
/** Ligas com identidade própria (Champions D1 / Europa D2): todos os cards de Criar no mesmo padrão ilustrado. */
const themeArt = (key: string) => {
  const t = document.documentElement.dataset.leagueTheme;
  return t === 'ucl' || t === 'uel' ? `/brand/cards/${t}-${key}.jpg` : null;
};

export function Criar() {
  const [, arg] = useHash();
  const k = (arg ?? '').split(':')[0]!;
  if (!k) {
    return (
      <div className="wrap">
        <p className="lede">O que você quer publicar?</p>
        {GROUPS.filter((g) => !g.themed || themeArt('assunto')).map((g) => (
          <section key={g.name} className="cgroup">
            <div className="cgroup-h"><h2>{g.name}</h2><span>{g.hint}</span></div>
            <div className={`tiles${themeArt('assunto') ? ' art-grid' : ''}`}>
              {g.tiles.map((t) => (
                <a key={t.key} className={`tile${t.hot ? ' hot' : ''}${themeArt(t.key) ? ` art k-${t.key}` : ''}`} href={`#criar/${t.key}`} aria-label={t.title} title={t.text}>
                  {themeArt(t.key) ? (
                    <img src={themeArt(t.key)!} alt={t.title} loading="lazy" />
                  ) : (
                    <>
                      <b>{t.title}</b>
                      <span>{t.text}</span>
                      {t.hot && <em className="tile-new">Novo</em>}
                    </>
                  )}
                </a>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }
  const back = (
    <div className="crumb">
      <a href="#criar">← Criar</a>
    </div>
  );
  if (k === 'central') return <>{back}<Central /></>;
  if (k === 'tribunal') return <>{back}<Central initialTab="tribunal" /></>;
  if (k === 'bolao') return <>{back}<Bolao /></>;
  if (k === 'repost') return <>{back}<Repost /></>;
  if (k === 'cazetv') return <>{back}<Canal slug="cazetv" /></>;
  if (k === 'memes') return <>{back}<Memes /></>;
  if (k === 'arte') return <>{back}<ArteJogo /></>;
  if (k === 'craque') return <>{back}<Craque /></>;
  if (k === 'time') return <>{back}<TimeRodada /></>;
  if (k === 'atualizacoes') return <>{back}<Atualizacoes /></>;
  if (k === 'enquete') return <>{back}<Enquete /></>;
  if (k === 'mercado') return <>{back}<MercadoDia /></>;
  if (k === 'mercadobola') return <>{back}<MercadoBola /></>;
  if (k === 'tecnicos') return <>{back}<Tecnicos /></>;
  if (k === 'sorteio') return <>{back}<Sorteio /></>;
  if (k === 'clubes') return <>{back}<EnqueteClubes /></>;
  if (k === 'amistosos') return <>{back}<Amistosos /></>;
  if (k === 'reforcos') return <>{back}<Reforcos /></>;
  if (k === 'power-pre') return <>{back}<PowerPre /></>;
  if (k === 'gastos') return <>{back}<Gastos /></>;
  if (k === 'chaveamento') return <>{back}<Chaveamento /></>;
  if (k === 'noticias-ucl') return <>{back}<NoticiasUefa comp="ucl" /></>;
  if (k === 'noticias-uel') return <>{back}<NoticiasUefa comp="uel" /></>;
  if (k === 'brilhar-ucl') return <>{back}<Brilhar comp="ucl" /></>;
  if (k === 'brilhar-uel') return <>{back}<Brilhar comp="uel" /></>;
  if (k === 'genio') return <>{back}<Genio /></>;
  if (k === 'enquetes') return <>{back}<EnquetesRodada /></>;
  if (k === 'setorista_fake') return <>{back}<Setorista /></>;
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
    { key: 'copas', label: 'Copas' },
    { key: 'tecnicos', label: '🧠 Ranking de técnicos' },
    { key: 'treinadores', label: 'Treinadores', show: atLeast(role, 'league_admin') },
    { key: 'sincronizacao', label: '🔄 Sincronização', show: atLeast(role, 'league_admin') },
  ];
  const sub = useSub(tabs);
  return (
    <>
      <SubNav base="liga" tabs={tabs} current={sub} />
      {sub === 'sincronizacao' ? <Config /> : sub === 'tecnicos' ? <Tecnicos /> : sub === 'treinadores' ? <Treinadores /> : sub === 'copas' ? <Copas /> : <Competicoes />}
    </>
  );
}

/* ---------- Grupo ---------- */
export function Grupo() {
  const tabs: Tab[] = [
    { key: 'resenha', label: 'Resenha' },
    { key: 'interacao', label: 'Interação dos técnicos' },
  ];
  const sub = useSub(tabs);
  return (
    <>
      <SubNav base="grupo" tabs={tabs} current={sub} />
      {sub === 'interacao' ? <Interacao /> : <Resenha />}
    </>
  );
}

/* ---------- Ajustes ---------- */
const LEVELS: Array<[string, string]> = [['leve', 'Leve'], ['provocativo', 'Provocativo'], ['pesada', 'Resenha pesada']];

/** Tudo o que o app prepara sozinho, num lugar só. Rascunhos vão para a Fila; nada sai sem aprovação. */
function Automaticos() {
  const { league } = useApp();
  const toast = useToast();
  const pos = useAsync(() => api<{ auto_pos_jogo: boolean; max_sends_per_day?: number; auto_diario?: 'off' | 'fila' | 'enviar'; auto_resenha?: 'off' | 'fila' | 'enviar'; auto_respostas?: boolean }>(`/leagues/${league.id}/settings`), [league.id]);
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
        <p className="sm muted" style={{ marginTop: 0 }}>Tudo vira rascunho na Fila. Nada é enviado ao grupo sem a sua aprovação, exceto o Diário da Bola se você escolher "Enviar sozinho".</p>
        <div className="stack">
          <label className="check">
            <input type="checkbox" checked={!!pos.data?.auto_pos_jogo} disabled={!pos.data} onChange={(e) => save(() => api(`/leagues/${league.id}/settings`, { method: 'PATCH', body: { auto_pos_jogo: e.target.checked } }), e.target.checked ? 'Pós-jogo automático ligado.' : 'Pós-jogo automático desligado.', pos.reload)} />
            Pós-jogo de cada confronto quando a rodada termina (texto, arte e uma pergunta por técnico)
          </label>
          <div>
            <div className="eyebrow">Diário da Bola quando a rodada de cada divisão termina</div>
            <div className="chips">
              {([['off', 'Desligado'], ['fila', 'Rascunho na Fila'], ['enviar', 'Enviar sozinho ao grupo oficial']] as const).map(([k, l]) => (
                <button key={k} className={(pos.data?.auto_diario ?? 'off') === k ? 'on' : ''} disabled={!pos.data} onClick={() => save(() => api(`/leagues/${league.id}/settings`, { method: 'PATCH', body: { auto_diario: k } }), k === 'off' ? 'Diário automático desligado.' : k === 'fila' ? 'Diário automático: rascunho na Fila.' : 'Diário automático: envio sozinho ao grupo oficial.', pos.reload)}>{l}</button>
              ))}
            </div>
            <p className="sm faint" style={{ margin: '6px 0 0' }}>Uma edição por divisão, com arte, assim que todos os jogos da rodada tiverem placar no app. No envio automático, a 2ª divisão sai 15 minutos depois da 1ª.</p>
          </div>
          <div>
            <div className="eyebrow">🗳️ Resenha quando a rodada termina: cobrança do Bolão + enquetes dos lances</div>
            <div className="chips">
              {([['off', 'Desligado'], ['fila', 'Rascunho na Fila'], ['enviar', 'Enviar sozinho ao grupo oficial']] as const).map(([k, l]) => (
                <button key={k} className={(pos.data?.auto_resenha ?? 'off') === k ? 'on' : ''} disabled={!pos.data} onClick={() => save(() => api(`/leagues/${league.id}/settings`, { method: 'PATCH', body: { auto_resenha: k } }), k === 'off' ? 'Resenha automática desligada.' : k === 'fila' ? 'Resenha automática: rascunho na Fila.' : 'Resenha automática: envio sozinho ao grupo oficial.', pos.reload)}>{l}</button>
              ))}
            </div>
            {(pos.data?.auto_resenha ?? 'off') !== 'off' && <button className="btn sm" style={{ marginTop: 8 }} onClick={() => save(async () => { const r = await api<{ created: number }>(`/leagues/${league.id}/resenha/run`, { method: 'POST' }); if (!r.created) throw new Error('Nada novo: a rodada mais recente já tem cobrança e enquetes, ou ainda não fechou.'); }, 'Resenha da última rodada montada. Veja na Fila.', pos.reload)}>▶ Rodar agora com a última rodada</button>}
            <p className="sm faint" style={{ margin: '6px 0 0' }}>Por divisão, assim que todos os jogos da rodada tiverem placar: a cobrança do Bolão (se teve palpite) e uma enquete para cada um dos 3 lances mais quentes, marcando os técnicos. Nada sai entre 23h e 9h (vai para as 10h), 20 minutos entre um post e outro, e o limite diário vale.</p>
          </div>
          <label className="check">
            <input type="checkbox" checked={!!pos.data?.auto_respostas} disabled={!pos.data} onChange={(e) => save(() => api(`/leagues/${league.id}/settings`, { method: 'PATCH', body: { auto_respostas: e.target.checked } }), e.target.checked ? 'Respostas automáticas ligadas no grupo oficial.' : 'Respostas automáticas desligadas.', pos.reload)} />
            Responder sozinho no grupo oficial quando um técnico do confronto votar ou responder a um post do app (parcial da enquete e direito de resposta para o rival). Até 8 por dia, nada entre 23h e 9h, fala pesada não é repassada.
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
