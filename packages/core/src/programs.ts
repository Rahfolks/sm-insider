export type ScopeKind = 'match' | 'division' | 'division_or_all' | 'league' | 'quotes' | 'club' | 'club_or_all';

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
  { key: 'setorista_fake', name: 'Plantão do Setorista', description: 'Boatos inventados (e avisados como tal) a partir de fatos reais da rodada: promessas absurdas, áudios vazados e reuniões de emergência, marcando os técnicos', scope: 'division', defaultTone: 'humoristico', art: 'jornal' },
  { key: 'classificados_da_bola', name: 'Classificados da Bola', description: 'Página de anúncios zoando os números reais de cada clube (lanterna, zaga, ataque, jejum, queda, goleada, empates e líder), marcando o técnico', scope: 'division', defaultTone: 'humoristico', art: 'jornal' },
  { key: 'jornal_da_rodada', name: 'Diário da Bola', description: 'Diário da Bola: o giro provocativo da rodada, confronto a confronto, com gols, tabela e sequências reais, marcando todos os técnicos e chamando para a resenha (uma edição por divisão)', scope: 'division', defaultTone: 'provocativo', art: 'jornal' },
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
  { key: 'bolao_insider', name: 'Bolão da Liga', description: 'Enquete de palpites da próxima rodada', scope: 'division', defaultTone: 'informal', art: 'noticia' },
  { key: 'raio_x', name: 'Raio-X', description: 'Números da divisão: ataques, defesas, médias', scope: 'division', defaultTone: 'analitico', art: 'classificacao' },
  { key: 'craque', name: 'Craque da Rodada', description: 'Artilheiro e melhor média de nota', scope: 'division', defaultTone: 'jornalistico', art: 'selecao_rodada' },
  { key: 'resenha_da_rodada', name: 'A Resenha da Rodada', description: 'Falas dos treinadores no grupo', scope: 'quotes', defaultTone: 'informal', art: 'resenha' },
  { key: 'selecao_da_rodada', name: 'Seleção da Rodada', description: 'Melhores jogadores da rodada', scope: 'division', defaultTone: 'jornalistico', art: 'selecao_rodada' },
  { key: 'mercado_da_bola', name: 'Mercado da Bola', description: 'Novos reforços de um clube ou os maiores negócios da liga', scope: 'club_or_all', defaultTone: 'jornalistico', art: 'mercado' },
  { key: 'tomou_uma_facada', name: 'Tomou uma Facada?', description: 'Quem pagou caro demais e quem fez negócio da China', scope: 'league', defaultTone: 'humoristico', art: 'facada' },
  { key: 'coletiva', name: 'Coletiva de Imprensa', description: 'Três perguntas provocativas para um técnico responder no grupo', scope: 'club', defaultTone: 'provocativo', art: 'coletiva' },
  { key: 'deu_zebra', name: 'Deu Zebra', description: 'Todos os resultados contra o favoritismo da rodada', scope: 'division_or_all', defaultTone: 'humoristico', art: 'noticia' },
  { key: 'virou_passeio', name: 'Virou Passeio', description: 'As goleadas da rodada, com zoeira para quem levou', scope: 'division_or_all', defaultTone: 'humoristico', art: 'noticia' },
  { key: 'crise_fc', name: 'Crise FC', description: 'Quem não para de perder e o próximo jogo de cada um', scope: 'division_or_all', defaultTone: 'provocativo', art: 'noticia' },
  { key: 'var_da_resenha', name: 'VAR da Resenha', description: 'Falas reais dos técnicos que envelheceram mal', scope: 'league', defaultTone: 'provocativo', art: 'noticia' },
  { key: 'plantao_da_zoeira', name: 'Plantão da Zoeira', description: 'Notícias fictícias (humor declarado) inspiradas na rodada', scope: 'division_or_all', defaultTone: 'humoristico', art: 'noticia' },
  { key: 'estacionou_o_onibus', name: 'Estacionou o Ônibus', description: 'O ataque que menos produz e os 0x0 da rodada', scope: 'division_or_all', defaultTone: 'humoristico', art: 'noticia' },
  { key: 'desaparecidos_fc', name: 'Desaparecidos FC', description: 'Artilheiros que pararam de marcar', scope: 'division_or_all', defaultTone: 'humoristico', art: 'noticia' },
  { key: 'opiniao_impopular', name: 'Opinião Impopular', description: 'Uma afirmação polêmica sustentada por números, com enquete', scope: 'division_or_all', defaultTone: 'provocativo', art: 'noticia' },
  { key: 'professor_pardal', name: 'Professor Pardal', description: 'Decisões táticas que não funcionaram', scope: 'division_or_all', defaultTone: 'humoristico', art: 'noticia' },
  { key: 'giro_europeu', name: 'Futebol Real × Liga', description: 'Notícia do futebol real sobre um jogador de um elenco da liga, com fonte e link', scope: 'league', defaultTone: 'jornalistico', art: 'noticia' },
  { key: 'central_das_copas', name: 'Central das Copas', description: 'Chaveamento e confrontos de copa', scope: 'league', defaultTone: 'jornalistico', art: 'noticia' },
];

export const programByKey = (key: string): ProgramDef | undefined => PROGRAMS.find((p) => p.key === key);
