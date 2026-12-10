/*
 * Fábrica de Memes: ideias prontas a partir dos dados reais da liga, no padrão das páginas de
 * meme de futebol (legenda branca em cima da imagem, post com texto, comparação em dois quadros
 * e o clássico com texto em cima e embaixo). As cenas da IA são sempre de personagens genéricos:
 * nunca pessoas reais, nunca logos, nunca texto na imagem (o texto entra na composição).
 */
import { formPoints, lastPlayedRound, roundMatches } from './stats.js';
import { money, premium } from './mercado.js';
import type { LeagueView, StandingRow } from './types.js';
import { losingStreak, makePicker, who } from './zoeira.js';

export type MemeFormat = 'post' | 'duas' | 'lado' | 'legenda' | 'comparacao' | 'classico';

/** Os três primeiros são o card de post (avatar, nome, selo, @, texto e imagem arredondada). */
export const MEME_FORMATS: Array<{ key: MemeFormat; label: string; hint: string; images: 1 | 2; post?: boolean }> = [
  { key: 'post', label: 'Post', hint: 'Card do Donos da Bola: texto em cima e uma imagem', images: 1, post: true },
  { key: 'duas', label: 'Post · 2 imagens', hint: 'Texto em cima e duas imagens lado a lado (antes e depois)', images: 2, post: true },
  { key: 'lado', label: 'Post · imagem e texto', hint: 'Duas linhas: imagem à esquerda e texto grande à direita', images: 2, post: true },
  { key: 'legenda', label: 'Legenda', hint: 'Faixa branca com o texto em cima da imagem', images: 1 },
  { key: 'comparacao', label: 'Comparação', hint: 'Dois quadros: expectativa × realidade', images: 2 },
  { key: 'classico', label: 'Clássico', hint: 'Texto branco em cima e embaixo da imagem', images: 1 },
];

export interface MemeIdea {
  id: string;
  label: string;
  format: MemeFormat;
  /** Texto do post (ou legenda). Linha em branco separa a fala da resposta. */
  legenda: string;
  /** Texto de cima/baixo (Clássico), rótulos (Comparação) ou textos ao lado das imagens (Post · imagem e texto). */
  top: string;
  bottom: string;
  /** Mensagem que acompanha o meme no grupo (marca o técnico). */
  caption: string;
  /** Cena(s) para a IA (em inglês, descreve só a imagem). Comparação usa as duas. */
  scene: string;
  scene2?: string;
  /** Imagem de dados reais sugerida para cada quadro da arte (placar, tabela ou print da fala). */
  cards?: Array<MemeCard | null>;
  /** Etiqueta da Biblioteca de reações sugerida para cada quadro da arte (quando não há card). */
  reactions?: Array<string | null>;
  clubId: string | null;
  quadro: Quadro;
  /** Já virou meme nos últimos dias (fica no fim da lista). */
  done?: boolean;
  priority?: number;
}

export type MemeStyle = 'foto' | 'cartum';

/** Imagem montada com os dados reais da liga (sem IA): placar do jogo ou trecho da tabela. */
export type MemeCard =
  | { kind: 'placar'; matchId: string }
  | { kind: 'tabela'; division: string; clubId: string; round?: number }
  | { kind: 'fala'; quoteId: string };

export type MemeLevel = 'leve' | 'provocativo' | 'pesada';
export const MEME_LEVELS: Array<{ key: MemeLevel; label: string; hint: string }> = [
  { key: 'leve', label: 'Leve', hint: 'Brincadeira de boa, ninguém sai ofendido' },
  { key: 'provocativo', label: 'Provocativo', hint: 'Cutuca e marca o técnico' },
  { key: 'pesada', label: 'Resenha pesada', hint: 'Sem dó do resultado, mas sem ataque pessoal' },
];

export type Quadro = 'mercado' | 'resenha_fc' | 'falou_nao_bancou' | 'envelheceu_mal' | 'print_eterno' | 'crise_no_ct' | 'cavalo_paraguaio' | 'bagre_de_luxo' | 'alo_professor' | 'expectativa';
export const QUADROS: Record<Quadro, { emoji: string; label: string; hint: string }> = {
  resenha_fc: { emoji: '😂', label: 'Resenha FC', hint: 'O que aconteceu na rodada' },
  mercado: { emoji: '💼', label: 'Reforço', hint: 'Contratação recente de um clube da liga' },
  falou_nao_bancou: { emoji: '🎙️', label: 'Falou e Não Bancou', hint: 'Falou no grupo e perdeu o jogo seguinte' },
  envelheceu_mal: { emoji: '👀', label: 'Envelheceu Mal', hint: 'Previsão do técnico que deu errado' },
  print_eterno: { emoji: '🤡', label: 'Print Eterno', hint: 'O print da fala contra a tabela de hoje' },
  crise_no_ct: { emoji: '🚨', label: 'Crise no CT', hint: 'Sequência de derrotas' },
  cavalo_paraguaio: { emoji: '🐴', label: 'Cavalo Paraguaio', hint: 'Começou bem e despencou' },
  bagre_de_luxo: { emoji: '💸', label: 'Bagre de Luxo', hint: 'Contratação cara que não rende' },
  alo_professor: { emoji: '📞', label: 'Alô, Professor', hint: 'Perdeu para um time bem abaixo na tabela' },
  expectativa: { emoji: '📉', label: 'Expectativa x Realidade', hint: 'Lanterna e pior defesa' },
};

/** Etiquetas da Biblioteca de reações (imagens enviadas e autorizadas pelo admin). */
export const MEME_REACTIONS: Array<{ key: string; label: string }> = [
  { key: 'deboche', label: 'Deboche' },
  { key: 'choro', label: 'Choro' },
  { key: 'desespero', label: 'Desespero' },
  { key: 'raiva', label: 'Raiva' },
  { key: 'comemoracao', label: 'Comemoração' },
  { key: 'vergonha', label: 'Vergonha' },
  { key: 'confuso', label: 'Confuso' },
  { key: 'dinheiro', label: 'Dinheiro' },
  { key: 'sono', label: 'Sono / tédio' },
  { key: 'cansado', label: 'Cansado' },
];

/** Fala de um técnico capturada no grupo (resposta a uma mensagem do Insider). */
export interface CoachQuote {
  id: string;
  coach: string;
  smClubId: string;
  text: string;
  /** ISO */
  at: string;
}

/** Estilo fixo acrescentado a toda cena: futebol de verdade, pessoas genéricas, sem texto e sem logos. */
export function memeStyle(style: MemeStyle, kit: string[] = []): string {
  const uni = kit.length ? `, the featured team wears ${kit.join(' and ')} football kits` : '';
  return style === 'foto'
    ? `TV broadcast still from a Brazilian professional football match, real stadium with packed stands, green grass pitch, floodlights, sports photojournalism, telephoto lens, realistic, high detail${uni}, anonymous generic players with blurred or turned faces, no readable text, no letters, no sponsor logos, no club badges, no real people`
    : `funny cartoon illustration of a Brazilian football match scene, stadium and grass pitch, bold outlines, vibrant colors, exaggerated comedic expressions${uni}, generic fictional characters, no readable text, no letters, no logos, no real people`;
}

/** Cenas prontas para o editor (rótulo em português, cena em inglês). Todas de futebol. */
export const MEME_SCENES: Array<{ label: string; scene: string }> = [
  { label: 'Goleiro caído', scene: 'a goalkeeper lying face down on the grass inside the goal, ball in the back of the net, opponents celebrating in the background' },
  { label: 'Técnico desesperado', scene: 'a football manager in a club tracksuit standing in the technical area with both hands on his head in disbelief, stadium crowd behind' },
  { label: 'Técnico gritando', scene: 'a furious football manager shouting and gesturing at his players from the touchline, veins showing, fourth official nearby' },
  { label: 'Jogador ajoelhado', scene: 'a football player kneeling on the pitch with his head down after conceding, opponents celebrating a goal behind him' },
  { label: 'Comemoração', scene: 'a football player sliding on his knees celebrating a goal in front of the cheering fans, arms wide open' },
  { label: 'Zagueiro perdido', scene: 'a football defender slipping and falling on the grass while the attacker dribbles past him with the ball' },
  { label: 'Atacante correndo', scene: 'a football striker sprinting with the ball at full speed toward goal, strong motion blur, defenders far behind' },
  { label: 'Jogador cansado', scene: 'a football player bent over with hands on his knees, exhausted and sweating on the pitch, late in the match' },
  { label: 'Cartão vermelho', scene: 'a referee showing a red card to a football player who protests with his arms wide open, teammates surrounding' },
  { label: 'VAR', scene: 'a football referee checking the pitchside VAR monitor while players wait anxiously around him' },
  { label: 'Bola na trave', scene: 'the football hitting the goal post, the goalkeeper beaten diving the wrong way, striker with hands on his head' },
  { label: 'Torcedor chorando', scene: 'a football fan wearing a club shirt crying in the stands with hands on his face, sad fans around him' },
  { label: 'Torcida em festa', scene: 'packed football stands with fans in club shirts celebrating wildly, flags waving, flare smoke, confetti' },
  { label: 'Estádio vazio', scene: 'an empty football stadium after the match at night, one fan in a club shirt sitting alone with his head down' },
  { label: 'Torcida protestando', scene: 'angry football fans protesting outside the stadium at night, holding flags and banners, police nearby' },
  { label: 'Banco de reservas', scene: 'football substitutes sitting on the bench in padded jackets looking worried, staring at the pitch' },
  { label: 'Vestiário em silêncio', scene: 'a football dressing room after a defeat, players sitting on benches with heads down, kits on hooks, total silence' },
  { label: 'Coletiva', scene: 'a tired football manager at a post-match press conference table with many microphones in front of him' },
  { label: 'Dirigente gastando', scene: 'a football club director in a suit happily holding stacks of cash on the pitch, stadium behind' },
  { label: 'Torcedor dormindo', scene: 'a football fan in a club shirt asleep in the stadium stands with his mouth open during a boring match' },
  { label: 'Apresentação de reforço', scene: 'a new football signing being presented at the stadium, seen from behind, holding up a club shirt with both hands toward the cheering fans in the stands, camera flashes, celebratory atmosphere' },
  { label: 'Assinatura do contrato', scene: 'close-up of hands signing a football contract on a desk next to a folded club shirt and a pen, club office background, dramatic lighting' },
  { label: 'Troféu', scene: 'a football captain lifting a golden trophy on the pitch, confetti falling, teammates celebrating' },
];

const U = (s: string) => s.toLocaleUpperCase('pt-BR');

type Bank = Record<MemeLevel, string[]>;
/* Frases por quadro e por nível. Variáveis entre chaves. Nada de ataque pessoal: a piada é sempre o resultado. */
const B: Record<string, Bank> = {
  goleada: {
    leve: [
      'Diretoria do {perdedor}: "e aí, como foi o jogo?"\n\nO técnico depois do {placar}:',
      'O goleiro do {perdedor} buscando a bola no fundo da rede pela {n}ª vez:',
      'O {perdedor} saindo de campo depois do {placar} pro {vencedor}:',
    ],
    provocativo: [
      'Técnico do {perdedor} antes do jogo: "vamos impor nosso estilo"\n\nO estilo do {perdedor} contra o {vencedor}:',
      '{artilheiro} fez {gols_art} e o técnico do {perdedor} ainda vai dizer que foi detalhe:',
      'O {vencedor} enfiou {placar} e o técnico do {perdedor} já está procurando o botão de sair do grupo:',
    ],
    pesada: [
      '{placar}. Nem no videogame no fácil o {perdedor} apanha assim:',
      'O {vencedor} fez {placar} no {perdedor} e ainda tirou o pé no fim. A zaga do {perdedor}:',
      'Esse {placar} devia passar no CT do {perdedor} todo dia de manhã, em looping:',
    ],
  },
  placar: {
    leve: ['Essa imagem deveria ser exibida no CT do {perdedor} todo dia de manhã', 'Alguém avisa o técnico do {perdedor} que o jogo já acabou'],
    provocativo: ['O técnico do {perdedor} vai entrar no grupo dizendo que foi detalhe. O detalhe:', 'Print pra eternidade. Técnico do {perdedor}, não adianta apagar a mensagem'],
    pesada: ['Isso aqui não é placar, é boletim de ocorrência. Técnico do {perdedor}, entrega o cargo:', 'Se o {perdedor} fosse empresa, essa imagem era o pedido de falência'],
  },
  empate: {
    leve: ['{casa} {gc}x{gf} {fora}\n\nQuem assistiu esse jogo até o final:', '{casa} e {fora} dividindo os pontos e o tédio:'],
    provocativo: ['{casa} {gc}x{gf} {fora}. Os dois técnicos depois do apito final, felizes com 1 ponto:', 'Ninguém ganhou, todo mundo perdeu. {casa} {gc}x{gf} {fora}:'],
    pesada: ['{casa} {gc}x{gf} {fora}. Devolve o dinheiro do ingresso de quem assistiu:', 'Esse {casa} x {fora} devia ser usado pra curar insônia:'],
  },
  embalado: {
    leve: ['O resto da {div} vendo o {clube} somar {pts} de 15 pontos:', 'O técnico do {clube} chegando no grupo depois de {pts} de 15 pontos:'],
    provocativo: ['O {clube} nos últimos 5 jogos e o resto da {div} só olhando:', 'Os técnicos da {div} vendo o {clube} somar {pts} de 15 pontos:'],
    pesada: ['O {clube} fez {pts} de 15 pontos. O resto da {div} jogando pelo vice:', 'O {clube} tá jogando outro campeonato. A {div} inteira:'],
  },
  zaga_top: { leve: ['A zaga do {clube} voltando'], provocativo: ['A zaga do {clube} voltando'], pesada: ['A zaga do {clube} ({ga} gols) voltando'] },
  zaga_bottom: { leve: ['O atacante adversário'], provocativo: ['Qualquer atacante da liga'], pesada: ['Até o goleiro adversário'] },
  lanterna: {
    leve: ['O {clube} na pré-temporada / O {clube} na {pos}ª posição', 'Expectativa do {clube} pra temporada / A realidade na {div}'],
    provocativo: ['Técnico do {clube} em agosto: "esse ano é nosso"\n\nO {clube} com {pts} pontos:', 'O {clube} no papel / O {clube} na tabela'],
    pesada: ['O {clube} prometeu briga pelo título / O {clube} brigando com a lanterna', 'O projeto do {clube} / O que o projeto virou ({pts} pontos)'],
  },
  crise: {
    leve: ['Técnico do {clube}: "o trabalho vai aparecer"\n\nO trabalho depois de {n} derrotas seguidas:', 'O técnico do {clube} chegando no CT depois de {n} derrotas seguidas:'],
    provocativo: ['{n} derrotas seguidas e o técnico do {clube} ainda pedindo paciência:', 'Diretoria do {clube} depois da {n}ª derrota seguida, preparando a nota oficial:'],
    pesada: ['{n} derrotas seguidas. O {clube} já tá treinando pra Série B:', 'O {clube} perdeu {n} seguidas. O técnico vendo a diretoria entrar no vestiário:'],
  },
  cavalo: {
    leve: ['O {clube} na rodada {r0} / O {clube} na rodada {r1}', 'O {clube} em {p0}º / O {clube} em {p1}º'],
    provocativo: ['O {clube} na rodada {r0}: {p0}º lugar. O {clube} agora: {p1}º. Cavalo paraguaio confirmado:', 'Começou como candidato ao título, terminou como meme. {clube}: de {p0}º para {p1}º'],
    pesada: ['O {clube} largou em {p0}º e já tá em {p1}º. Cavalo paraguaio é elogio:', 'O {clube} na largada / O {clube} na reta final ({p1}º)'],
  },
  bagre: {
    leve: ['O {clube} pagou {pago} no {jogador}.\n\n{jogos} jogos depois, nota {nota}:', 'Torcida do {clube} esperando o {jogador} render os {pago}:'],
    provocativo: ['Técnico do {clube}: "esse {jogador} vale cada centavo"\n\nO {jogador} com nota {nota} em {jogos} jogos:', '{pago} no {jogador}. Banco de reservas premium do {clube}:'],
    pesada: ['O {clube} pagou {pago} e comprou um enfeite de vestiário. {jogador}, nota {nota}:', 'Pagou {pago} no {jogador}. Já pode pedir reembolso?'],
  },
  reforco: {
    leve: ['OFICIAL: {jogador} é o novo reforço do {clube}', 'Chegou! {jogador} desembarca no {clube} por {pago}'],
    provocativo: ['OFICIAL: {jogador} é do {clube}.\n\nPagou {pago}. Vai render ou vai virar bagre?', 'O {clube} foi às compras: {jogador} por {pago}. Agora não tem mais desculpa'],
    pesada: ['{clube} anuncia {jogador} por {pago}.\n\nA torcida: "agora vai". A tabela: "será?"', 'Reforço de {pago} no {clube}. Se não render, a conta vai pro técnico'],
  },
  facada: {
    leve: ['Técnico do {clube}: "esse {jogador} vale mesmo {pago}?"\n\nO vendedor:', 'O {clube} pagando {pago} num jogador que vale {valor}:'],
    provocativo: ['O {clube} pagou {pago} num jogador de {valor}. Negócio do século (pra quem vendeu):', 'Quem vendeu o {jogador} pro {clube} por {pago}:'],
    pesada: ['{pago} num jogador de {valor}. O {clube} não contratou, foi assaltado:', 'O {clube} pagando {premio}% acima do valor no {jogador}. A diretoria:'],
  },
  zebra: {
    leve: ['Alô, técnico do {perdedor}? É do {vencedor}, {pv}º colocado. Liguei só pra agradecer os 3 pontos', 'O {perdedor} ({pp}º) perdendo pro {vencedor} ({pv}º):'],
    provocativo: ['Alô, professor? O {vencedor} ({pv}º) mandou dizer que foi fácil. {placar}', 'O técnico do {perdedor} explicando como perdeu pro {pv}º colocado:'],
    pesada: ['O {perdedor} ({pp}º) tomou {placar} do {vencedor} ({pv}º). Alô, diretoria? Liga pro técnico:', 'Perder pro {pv}º colocado. O {perdedor} conseguiu:'],
  },
  falou: {
    leve: ['Técnico do {clube} no grupo: "{fala}"\n\nO {clube} na rodada seguinte:', '"{fala}"\n\nO técnico do {clube} depois do {placar}:'],
    provocativo: ['Técnico do {clube}: "{fala}"\n\nO {clube} logo depois: {placar}', 'Falou e não bancou. "{fala}" e o {clube} perdeu de {placar}:'],
    pesada: ['"{fala}"\n\nO {clube} tomou {placar}. Apaga a mensagem, professor:', 'O técnico do {clube} escreveu "{fala}" e entregou {placar}. Grupo, anotem:'],
  },
  envelheceu: {
    leve: ['Isso envelheceu mal. Técnico do {clube}: "{fala}"', 'Técnico do {clube} antes / O {clube} depois do {placar}'],
    provocativo: ['"{fala}" — técnico do {clube}, dias antes de perder de {placar}', 'A previsão do técnico do {clube} envelheceu como leite. "{fala}"'],
    pesada: ['"{fala}" disse o técnico do {clube}. O {placar} respondeu:', 'Previsão do {clube}: "{fala}". Resultado: {placar}. Fecha o grupo'],
  },
  print: {
    leve: ['O print / A tabela hoje', 'O que o técnico do {clube} falou / Onde o {clube} está'],
    provocativo: ['O técnico do {clube} falou isso aqui. O {clube} está em {pos}º:', 'Print eterno. O {clube} hoje: {pos}º com {pts} pontos'],
    pesada: ['O print não apaga, professor. {clube} em {pos}º:', 'Quem fala o que quer ouve o que não quer. {clube}, {pos}º:'],
  },
};
const CAP: Record<MemeLevel, string[]> = {
  leve: ['esse aqui é com carinho 😂', 'a Central de Memes passou por aqui 📸', 'nada pessoal, é só resenha 😅'],
  provocativo: ['esse aqui é pra você 😂', 'o grupo pediu e a Central entregou 📸', 'vai responder ou vai fingir que não viu? 👀'],
  pesada: ['sem choro. Responde aí 😂🔥', 'a resenha não perdoa 🔥', 'a Central não tem dó. Cadê a defesa? 👀'],
};
const PROMISE = /\b(ganh\w*|venc\w*|goleada|golear|atropel\w*|f[aá]cil|campe[aã]o|t[ií]tulo|acesso|subir|vou|vamos|amass\w*|passear|tranquil\w*|3 pontos)\b/i;

const pct = (n: number) => n.toLocaleString('pt-BR');
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export interface MemeIdeasOpts {
  seed: number;
  avoid?: string[];
  level?: MemeLevel;
  quotes?: CoachQuote[];
  /** Memes por clube nos últimos dias (para distribuir entre os 20 técnicos). */
  recentClubs?: Record<string, number>;
  /** Ideias que já viraram meme recentemente. */
  doneIds?: string[];
  /** Gera só esta ideia (para "outra versão"). */
  only?: string;
  max?: number;
}

export function memeIdeas(league: LeagueView, opts: MemeIdeasOpts): { ideas: MemeIdea[]; phrases: string[] } {
  const p = makePicker(opts.seed, opts.avoid ?? []);
  const level = opts.level ?? 'provocativo';
  const ideas: MemeIdea[] = [];
  const sc = (label: string) => MEME_SCENES.find((s) => s.label === label)!.scene;
  const say = (key: string, vars: Record<string, string | number>) => p.lineAny(`m_${key}_${level}`, B[key]![level], vars);
  /** "@Técnico, <fato>. <cutucada>" ou "@Técnico, <cutucada>". */
  const cap = (t: string, fact = '') => {
    const jab = p.lineAny(`m_cap_${level}`, CAP[level], {});
    return fact ? `${t}, ${fact}. ${jab}` : `${t}, ${jab.charAt(0).toLocaleLowerCase('pt-BR')}${jab.slice(1)}`;
  };
  const add = (i: Omit<MemeIdea, 'priority'>, priority: number) => ideas.push({ ...i, priority });
  const allRows = league.divisions.flatMap((d) => d.standings.map((r) => ({ r, d })));
  const rowOf = (id: string) => allRows.find((x) => x.r.smClubId === id);

  for (const d of league.divisions) {
    const r = lastPlayedRound(d);
    const games = r === null ? [] : roundMatches(d, r).filter((m) => m.played);
    const pos = (id: string) => d.standings.find((x) => x.smClubId === id)?.position ?? 0;

    // Resenha FC: maior goleada da rodada (imagem do placar ou cena)
    const big = [...games].sort((a, b) => Math.abs((b.homeGoals ?? 0) - (b.awayGoals ?? 0)) - Math.abs((a.homeGoals ?? 0) - (a.awayGoals ?? 0)))[0];
    const diff = big ? Math.abs((big.homeGoals ?? 0) - (big.awayGoals ?? 0)) : 0;
    if (big && diff >= 2) {
      const homeLost = (big.homeGoals ?? 0) < (big.awayGoals ?? 0);
      const lId = homeLost ? big.homeId : big.awayId;
      const wId = homeLost ? big.awayId : big.homeId;
      const lName = homeLost ? big.home : big.away;
      const wName = homeLost ? big.away : big.home;
      const hi = Math.max(big.homeGoals ?? 0, big.awayGoals ?? 0);
      const placar = `${hi}x${Math.min(big.homeGoals ?? 0, big.awayGoals ?? 0)}`;
      const scorers = new Map<string, number>();
      for (const g of big.goals.filter((g) => g.smClubId === wId)) scorers.set(g.player, (scorers.get(g.player) ?? 0) + 1);
      const art = [...scorers.entries()].sort((a, b) => b[1] - a[1])[0];
      const vars = { perdedor: lName, vencedor: wName, placar, n: hi, artilheiro: art?.[0] ?? `O ${wName}`, gols_art: art ? (art[1] > 1 ? art[1] : 'gol') : hi };
      let leg = say('goleada', vars);
      if (!art) leg = leg.replace(/^O \S+ fez gol/, `O ${wName} fez ${hi}`);
      const goleiro = p.rand() < 0.5;
      add(
        {
          id: `goleada:${big.smId}`,
          quadro: 'resenha_fc',
          label: `Goleada · ${d.name}`,
          format: 'post',
          legenda: leg,
          top: `QUANDO O ${U(lName)} LEVA ${placar.replace('x', '×')}`,
          bottom: 'E O TÉCNICO DIZ QUE FOI DETALHE',
          caption: cap(who(league, lId, lName, big.date)),
          scene: sc(goleiro ? 'Goleiro caído' : 'Técnico desesperado'),
          reactions: [goleiro ? 'vergonha' : 'desespero'],
          cards: [null],
          clubId: lId,
        },
        8 + diff,
      );
      if (diff >= 3)
        add(
          {
            id: `placar:${big.smId}`,
            quadro: 'resenha_fc',
            label: `Placar · ${d.name}`,
            format: 'post',
            legenda: say('placar', vars),
            top: '',
            bottom: '',
            caption: cap(who(league, lId, lName, big.date), 'a Central guardou o print'),
            scene: sc('Goleiro caído'),
            cards: [{ kind: 'placar', matchId: big.smId }],
            clubId: lId,
          },
          7 + diff,
        );
    }

    // Alô, Professor: perdeu para um time bem abaixo na tabela
    for (const m of games) {
      if (m.homeGoals === m.awayGoals) continue;
      const homeWon = (m.homeGoals ?? 0) > (m.awayGoals ?? 0);
      const [wId, wName, lId, lName] = homeWon ? [m.homeId, m.home, m.awayId, m.away] : [m.awayId, m.away, m.homeId, m.home];
      const pv = pos(wId);
      const pp = pos(lId);
      if (!pv || !pp || pv - pp < 5) continue;
      add(
        {
          id: `zebra:${m.smId}`,
          quadro: 'alo_professor',
          label: `Zebra · ${d.name}`,
          format: 'post',
          legenda: say('zebra', { perdedor: lName, vencedor: wName, pv, pp, placar: `${Math.max(m.homeGoals ?? 0, m.awayGoals ?? 0)}x${Math.min(m.homeGoals ?? 0, m.awayGoals ?? 0)}` }),
          top: `PERDEU PRO ${pv}º COLOCADO`,
          bottom: 'ALÔ, PROFESSOR?',
          caption: cap(who(league, lId, lName, m.date), 'tem ligação pra você 📞'),
          scene: sc('Técnico desesperado'),
          cards: [{ kind: 'placar', matchId: m.smId }],
          reactions: ['confuso'],
          clubId: lId,
        },
        9 + Math.min(4, pv - pp - 5),
      );
    }

    const s = d.standings;
    if (!s.length) continue;
    const last = s[s.length - 1]!;
    const lanLeg = say('lanterna', { clube: last.name, pos: last.position, pts: last.points, div: d.name });
    add(
      {
        id: `lanterna:${last.smClubId}`,
        quadro: 'expectativa',
        label: `Lanterna · ${d.name}`,
        format: 'duas',
        legenda: lanLeg,
        top: 'EXPECTATIVA',
        bottom: 'REALIDADE',
        caption: cap(who(league, last.smClubId, last.name), `${last.position}º com ${last.points} ${last.points === 1 ? 'ponto' : 'pontos'}`),
        scene: sc('Torcida em festa'),
        scene2: sc('Estádio vazio'),
        cards: [null, { kind: 'tabela', division: d.name, clubId: last.smClubId }],
        reactions: ['comemoracao', null],
        clubId: last.smClubId,
      },
      5,
    );

    // Crise no CT
    const slump = [...s].sort((a, b) => losingStreak(b) - losingStreak(a))[0];
    if (slump && losingStreak(slump) >= 2)
      add(
        {
          id: `crise:${slump.smClubId}:${losingStreak(slump)}`,
          quadro: 'crise_no_ct',
          label: `Crise no CT · ${d.name}`,
          format: 'post',
          legenda: say('crise', { clube: slump.name, n: losingStreak(slump) }),
          top: `${losingStreak(slump)} DERROTAS SEGUIDAS`,
          bottom: `E O ${U(slump.name)} SEGUE CONFIANTE`,
          caption: cap(who(league, slump.smClubId, slump.name), `${losingStreak(slump)} derrotas seguidas 📉`),
          scene: sc('Vestiário em silêncio'),
          reactions: ['desespero'],
          cards: [null],
          clubId: slump.smClubId,
        },
        5 + losingStreak(slump),
      );

    // Cavalo Paraguaio: estava no topo e despencou
    const hist = d.history.filter((h) => r !== null && h.round <= r - 3 && h.round >= 2);
    let horse: { row: StandingRow; p0: number; r0: number } | null = null;
    for (const h of hist)
      for (const old of h.standings) {
        const now = s.find((x) => x.smClubId === old.smClubId);
        if (!now || old.position > 3 || now.position - old.position < 4) continue;
        if (!horse || now.position - old.position > horse.row.position - horse.p0) horse = { row: now, p0: old.position, r0: h.round };
      }
    if (horse && r !== null)
      add(
        {
          id: `cavalo:${horse.row.smClubId}:${horse.row.position}`,
          quadro: 'cavalo_paraguaio',
          label: `Cavalo Paraguaio · ${d.name}`,
          format: 'duas',
          legenda: say('cavalo', { clube: horse.row.name, r0: horse.r0, r1: r, p0: horse.p0, p1: horse.row.position }),
          top: `RODADA ${horse.r0}`,
          bottom: 'HOJE',
          caption: cap(who(league, horse.row.smClubId, horse.row.name), `de ${horse.p0}º para ${horse.row.position}º 🐴`),
          scene: sc('Comemoração'),
          scene2: sc('Jogador ajoelhado'),
          cards: [{ kind: 'tabela', division: d.name, clubId: horse.row.smClubId, round: horse.r0 }, { kind: 'tabela', division: d.name, clubId: horse.row.smClubId }],
          clubId: horse.row.smClubId,
        },
        8 + Math.min(4, horse.row.position - horse.p0 - 4),
      );

    const hot = [...s].sort((a, b) => formPoints(b.form) - formPoints(a.form))[0];
    if (hot && formPoints(hot.form) >= 10)
      add(
        {
          id: `embalado:${hot.smClubId}`,
          quadro: 'resenha_fc',
          label: `Em alta · ${d.name}`,
          format: 'post',
          legenda: say('embalado', { clube: hot.name, pts: formPoints(hot.form), div: d.name }),
          top: `O ${U(hot.name)} NOS ÚLTIMOS 5 JOGOS`,
          bottom: 'E O RESTO DA LIGA SÓ OLHANDO',
          caption: `${who(league, hot.smClubId, hot.name)}, até a Central respeita 🚀`,
          scene: sc('Comemoração'),
          reactions: ['comemoracao'],
          cards: [{ kind: 'tabela', division: d.name, clubId: hot.smClubId }],
          clubId: hot.smClubId,
        },
        4,
      );
    const leaky = [...s].sort((a, b) => b.ga - a.ga)[0];
    if (leaky)
      add(
        {
          id: `zaga:${leaky.smClubId}:${leaky.ga}`,
          quadro: 'expectativa',
          label: `Pior defesa · ${d.name}`,
          format: 'lado',
          legenda: '',
          top: say('zaga_top', { clube: leaky.name, ga: leaky.ga }),
          bottom: say('zaga_bottom', {}),
          caption: cap(who(league, leaky.smClubId, leaky.name), `${leaky.ga} gols sofridos 🚧`),
          scene: sc('Jogador cansado'),
          scene2: sc('Atacante correndo'),
          reactions: ['cansado', 'comemoracao'],
          clubId: leaky.smClubId,
        },
        4,
      );
    const draw = games.find((m) => m.homeGoals === m.awayGoals);
    if (draw)
      add(
        {
          id: `empate:${draw.smId}`,
          quadro: 'resenha_fc',
          label: `Empate · ${d.name}`,
          format: 'post',
          legenda: say('empate', { casa: draw.home, fora: draw.away, gc: draw.homeGoals ?? 0, gf: draw.awayGoals ?? 0 }),
          top: `${U(draw.home)} ${draw.homeGoals}×${draw.awayGoals} ${U(draw.away)}`,
          bottom: 'NINGUÉM GANHOU, TODO MUNDO PERDEU',
          caption: `${who(league, draw.homeId, draw.home, draw.date)} e ${who(league, draw.awayId, draw.away, draw.date)}, que jogo, hein 😴`,
          scene: sc('Torcedor dormindo'),
          cards: [{ kind: 'placar', matchId: draw.smId }],
          reactions: ['sono'],
          clubId: draw.homeId,
        },
        3,
      );
  }

  // Mercado: Bagre de Luxo (caro e mal) ou facada (pagou muito acima do valor)
  const players = league.divisions.flatMap((d) => d.players);
  const deals = (league.transfers ?? []).filter((t) => t.toId && t.amount && !t.offers.length);
  let bagre: { t: (typeof deals)[number]; games: number; nota: number } | null = null;
  for (const t of deals) {
    const pl = players.find((x) => x.smClubId === t.toId && norm(x.name) === norm(t.player));
    const mates = players.filter((x) => x.smClubId === t.toId && x.rating !== null && x.games >= 2).map((x) => x.rating!);
    if (!pl || pl.rating === null || pl.games < 2 || mates.length < 5) continue;
    const med = [...mates].sort((a, b) => a - b)[Math.floor(mates.length / 2)]!;
    if (pl.rating >= med) continue;
    if (!bagre || (t.amount ?? 0) > (bagre.t.amount ?? 0)) bagre = { t, games: pl.games, nota: pl.rating };
  }
  if (bagre)
    add(
      {
        id: `bagre:${bagre.t.id}:${bagre.games}`,
        quadro: 'bagre_de_luxo',
        label: 'Bagre de Luxo',
        format: 'post',
        legenda: say('bagre', { clube: bagre.t.toName, jogador: bagre.t.player, pago: money(bagre.t.amount), jogos: bagre.games, nota: bagre.nota.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) }),
        top: `PAGOU ${U(money(bagre.t.amount))} NO ${U(bagre.t.player)}`,
        bottom: `NOTA ${bagre.nota.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}`,
        caption: cap(who(league, bagre.t.toId!, bagre.t.toName, bagre.t.date), `${bagre.t.player} com nota ${bagre.nota.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} 💸`),
        scene: sc('Banco de reservas'),
        reactions: ['dinheiro'],
        cards: [null],
        clubId: bagre.t.toId,
      },
      9,
    );
  const f = deals.filter((t) => premium(t) !== null).sort((a, b) => premium(b)! - premium(a)!)[0];
  if (f && premium(f)! > 20)
    add(
      {
        id: `facada:${f.id}`,
        quadro: 'bagre_de_luxo',
        label: 'Facada no mercado',
        format: 'post',
        legenda: say('facada', { clube: f.toName, jogador: f.player, pago: money(f.amount), valor: money(f.value), premio: pct(premium(f)!) }),
        top: `PAGOU ${U(money(f.amount))} NUM JOGADOR DE ${U(money(f.value))}`,
        bottom: 'NEGÓCIO DO SÉCULO (PRA QUEM VENDEU)',
        caption: cap(who(league, f.toId!, f.toName, f.date), `${f.player} custou ${pct(premium(f)!)}% acima do valor 🔪`),
        scene: sc('Dirigente gastando'),
        reactions: ['dinheiro'],
        cards: [null],
        clubId: f.toId,
      },
      6,
    );

  // Reforços recentes (contratação concluída por dinheiro nos últimos 14 dias)
  const cutoff = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);
  const recentDeals = deals.filter((t) => !t.date || t.date.slice(0, 10) >= cutoff).sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0)).slice(0, 2);
  for (const t of recentDeals)
    add(
      {
        id: `reforco:${t.id}`,
        quadro: 'mercado',
        label: `Reforço · ${t.toName}`,
        format: 'post',
        legenda: say('reforco', { jogador: t.player, clube: t.toName, pago: money(t.amount) }),
        top: `REFORÇO DO ${U(t.toName)}`,
        bottom: `${U(t.player)} · ${U(money(t.amount))}`,
        caption: cap(who(league, t.toId!, t.toName, t.date), `${t.player} chegou por ${money(t.amount)} 💼`),
        scene: sc('Apresentação de reforço'),
        reactions: ['dinheiro'],
        cards: [null],
        clubId: t.toId,
      },
      7,
    );

  // Falas dos técnicos no grupo: Falou e Não Bancou, Envelheceu Mal e Print Eterno
  const usedQuoteClub = new Set<string>();
  for (const q of [...(opts.quotes ?? [])].sort((a, b) => b.at.localeCompare(a.at))) {
    const text = q.text.replace(/\s+/g, ' ').replace(/["“”]/g, "'").trim();
    if (text.length < 8 || text.length > 160 || usedQuoteClub.has(q.smClubId)) continue;
    const found = rowOf(q.smClubId);
    if (!found) continue;
    const day = q.at.slice(0, 10);
    const next = found.d.matches.filter((m) => m.played && m.date && m.date >= day && (m.homeId === q.smClubId || m.awayId === q.smClubId)).sort((a, b) => a.date!.localeCompare(b.date!))[0];
    const club = found.r.name;
    const t = who(league, q.smClubId, club);
    if (next) {
      const mine = next.homeId === q.smClubId ? next.homeGoals ?? 0 : next.awayGoals ?? 0;
      const theirs = next.homeId === q.smClubId ? next.awayGoals ?? 0 : next.homeGoals ?? 0;
      if (mine < theirs) {
        const promise = PROMISE.test(text);
        usedQuoteClub.add(q.smClubId);
        add(
          {
            id: `${promise ? 'envelheceu' : 'falou'}:${q.id}`,
            quadro: promise ? 'envelheceu_mal' : 'falou_nao_bancou',
            label: `${promise ? 'Envelheceu Mal' : 'Falou e Não Bancou'} · ${club}`,
            format: promise ? 'duas' : 'post',
            legenda: say(promise ? 'envelheceu' : 'falou', { clube: club, fala: text, placar: `${theirs}x${mine}` }),
            top: 'O QUE ELE FALOU',
            bottom: 'O QUE ACONTECEU',
            caption: cap(t, 'o print não apaga 📸'),
            scene: sc('Técnico desesperado'),
            cards: promise ? [{ kind: 'fala', quoteId: q.id }, { kind: 'placar', matchId: next.smId }] : [{ kind: 'placar', matchId: next.smId }],
            clubId: q.smClubId,
          },
          promise ? 13 : 12,
        );
        continue;
      }
    }
    if (found.r.position > Math.ceil(found.d.standings.length / 2)) {
      usedQuoteClub.add(q.smClubId);
      add(
        {
          id: `print:${q.id}:${found.r.position}`,
          quadro: 'print_eterno',
          label: `Print Eterno · ${club}`,
          format: 'duas',
          legenda: say('print', { clube: club, pos: found.r.position, pts: found.r.points }),
          top: 'O PRINT',
          bottom: 'A TABELA',
          caption: cap(t, `${found.r.position}º na tabela 🤡`),
          scene: sc('Torcedor chorando'),
          cards: [{ kind: 'fala', quoteId: q.id }, { kind: 'tabela', division: found.d.name, clubId: q.smClubId }],
          clubId: q.smClubId,
        },
        10,
      );
    }
  }

  // Ordem: prioridade do quadro, menos peso para quem já foi muito zoado e para o que já virou meme
  const done = new Set(opts.doneIds ?? []);
  const recent = opts.recentClubs ?? {};
  for (const i of ideas) {
    i.done = done.has(i.id);
    i.priority = (i.priority ?? 0) - 2.5 * (i.clubId ? recent[i.clubId] ?? 0 : 0) - (i.done ? 20 : 0) + p.rand() * 2;
  }
  let list = ideas;
  if (opts.only) list = ideas.filter((i) => i.id === opts.only);
  list.sort((a, b) => b.priority! - a.priority!);
  const perClub = new Map<string, number>();
  const out: MemeIdea[] = [];
  for (const i of list) {
    const k = i.clubId ?? i.id;
    if ((perClub.get(k) ?? 0) >= 2 && !opts.only) continue;
    perClub.set(k, (perClub.get(k) ?? 0) + 1);
    out.push(i);
  }
  return { ideas: out.slice(0, opts.max ?? 10), phrases: [...p.used] };
}
