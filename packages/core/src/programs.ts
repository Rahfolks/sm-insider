export type ScopeKind = 'match' | 'division' | 'division_or_all' | 'league' | 'quotes';

export interface ProgramDef {
  key: string;
  name: string;
  description: string;
  scope: ScopeKind;
  defaultTone: Tone;
  /** Template de arte usado pelo Estúdio. */
  art: string;
}

export const TONES = ['jornalistico', 'informal', 'provocativo', 'analitico', 'institucional', 'humoristico'] as const;
export type Tone = (typeof TONES)[number];

export const TONE_LABEL: Record<Tone, string> = {
  jornalistico: 'Jornalístico',
  informal: 'Informal',
  provocativo: 'Provocativo',
  analitico: 'Analítico',
  institucional: 'Institucional',
  humoristico: 'Humorístico',
};

export const PROGRAMS: ProgramDef[] = [
  { key: 'jornal_da_rodada', name: 'Jornal da Rodada', description: 'Capa de jornal: manchete, giro da rodada, classificados e pergunta do dia, zoando quem perdeu', scope: 'division_or_all', defaultTone: 'humoristico', art: 'jornal' },
  { key: 'manchetes', name: 'Manchetes', description: 'Manchetes sensacionalistas de cada resultado, marcando os técnicos', scope: 'division_or_all', defaultTone: 'provocativo', art: 'manchetes' },
  { key: 'memes', name: 'Memes da Rodada', description: 'Memes em texto sobre os derrotados e a tabela', scope: 'division_or_all', defaultTone: 'humoristico', art: 'meme' },
  { key: 'craques_bagres', name: 'Craques e Bagres', description: 'Quem brilhou e quem sumiu na rodada, com zoeira para os técnicos', scope: 'division_or_all', defaultTone: 'humoristico', art: 'craques_bagres' },
  { key: 'pos_jogo', name: 'Pós-jogo', description: 'Um confronto encerrado: placar, provocação e uma pergunta para cada técnico', scope: 'match', defaultTone: 'provocativo', art: 'pos_jogo' },
  { key: 'resultados', name: 'Resultados da Rodada', description: 'Placar de todos os jogos da rodada com os autores dos gols', scope: 'division', defaultTone: 'jornalistico', art: 'resultados' },
  { key: 'previa', name: 'Prévia da Rodada', description: 'Todos os jogos da próxima rodada com o momento de cada clube', scope: 'division', defaultTone: 'jornalistico', art: 'pre_jogo' },
  { key: 'cara_a_cara', name: 'Cara a Cara', description: 'Perguntas diferentes para cada treinador do confronto', scope: 'match', defaultTone: 'jornalistico', art: 'cara_a_cara' },
  { key: 'power_ranking', name: 'Power Ranking', description: 'Ranking além da tabela, com subida e queda', scope: 'division', defaultTone: 'analitico', art: 'power_ranking' },
  { key: 'sem_filtro', name: 'Sem Filtro', description: 'A zebra ou o resultado que ninguém esperava', scope: 'division', defaultTone: 'provocativo', art: 'noticia' },
  { key: 'cadeira_quente', name: 'Cadeira Quente', description: 'Treinador que mais caiu na tabela', scope: 'division', defaultTone: 'provocativo', art: 'noticia' },
  { key: 'microfone_aberto', name: 'Microfone Aberto', description: 'Pergunta aberta para o grupo responder', scope: 'division_or_all', defaultTone: 'informal', art: 'noticia' },
  { key: 'bolao_insider', name: 'Bolão Insider', description: 'Enquete de palpites da próxima rodada', scope: 'division', defaultTone: 'informal', art: 'noticia' },
  { key: 'raio_x', name: 'Raio-X', description: 'Números da divisão: ataques, defesas, médias', scope: 'division', defaultTone: 'analitico', art: 'classificacao' },
  { key: 'craque', name: 'Craque da Rodada', description: 'Artilheiro e melhor média de nota', scope: 'division', defaultTone: 'jornalistico', art: 'selecao_rodada' },
  { key: 'resenha_da_rodada', name: 'A Resenha da Rodada', description: 'Falas dos treinadores no grupo', scope: 'quotes', defaultTone: 'informal', art: 'resenha' },
  { key: 'selecao_da_rodada', name: 'Seleção da Rodada', description: 'Melhores jogadores da rodada', scope: 'division', defaultTone: 'jornalistico', art: 'selecao_rodada' },
  { key: 'mercado_da_bola', name: 'Mercado da Bola', description: 'Cobertura de transferências', scope: 'league', defaultTone: 'jornalistico', art: 'mercado' },
  { key: 'tomou_uma_facada', name: 'Tomou uma Facada?', description: 'Valor pago × valor esperado', scope: 'league', defaultTone: 'humoristico', art: 'mercado' },
  { key: 'giro_europeu', name: 'Giro Europeu', description: 'Futebol real que mexe no SMW', scope: 'league', defaultTone: 'jornalistico', art: 'noticia' },
  { key: 'central_das_copas', name: 'Central das Copas', description: 'Chaveamento e confrontos de copa', scope: 'league', defaultTone: 'jornalistico', art: 'noticia' },
];

export const programByKey = (key: string): ProgramDef | undefined => PROGRAMS.find((p) => p.key === key);
