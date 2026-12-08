/*
 * Fábrica de Memes: ideias prontas a partir dos dados reais da liga, no padrão das páginas de
 * meme de futebol (legenda branca em cima da imagem, post com texto, comparação em dois quadros
 * e o clássico com texto em cima e embaixo). As cenas da IA são sempre de personagens genéricos:
 * nunca pessoas reais, nunca logos, nunca texto na imagem (o texto entra na composição).
 */
import { formPoints, lastPlayedRound, roundMatches } from './stats.js';
import { money, premium } from './mercado.js';
import type { LeagueView } from './types.js';
import { losingStreak, makePicker, who } from './zoeira.js';

export type MemeFormat = 'post' | 'duas' | 'lado' | 'legenda' | 'comparacao' | 'classico';

/** Os três primeiros são o card de post (avatar, nome, selo, @, texto e imagem arredondada). */
export const MEME_FORMATS: Array<{ key: MemeFormat; label: string; hint: string; images: 1 | 2; post?: boolean }> = [
  { key: 'post', label: 'Post', hint: 'Card do Insider: texto em cima e uma imagem', images: 1, post: true },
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
  /** Imagem de dados reais sugerida para cada quadro (placar ou tabela), quando fizer sentido. */
  cards?: Array<MemeCard | null>;
  clubId: string | null;
}

export type MemeStyle = 'foto' | 'cartum';

/** Imagem montada com os dados reais da liga (sem IA): placar do jogo ou trecho da tabela. */
export type MemeCard = { kind: 'placar'; matchId: string } | { kind: 'tabela'; division: string; clubId: string };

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
  { label: 'Troféu', scene: 'a football captain lifting a golden trophy on the pitch, confetti falling, teammates celebrating' },
];

const U = (s: string) => s.toLocaleUpperCase('pt-BR');

export function memeIdeas(league: LeagueView, opts: { seed: number; avoid?: string[] }): { ideas: MemeIdea[]; phrases: string[] } {
  const p = makePicker(opts.seed, opts.avoid ?? []);
  const ideas: MemeIdea[] = [];
  const sc = (label: string) => MEME_SCENES.find((s) => s.label === label)!.scene;
  const line = (key: string, list: string[], vars: Record<string, string | number>) => p.lineAny(key, list, vars);
  for (const d of league.divisions) {
    const r = lastPlayedRound(d);
    const games = r === null ? [] : roundMatches(d, r).filter((m) => m.played);
    const big = [...games].sort((a, b) => Math.abs((b.homeGoals ?? 0) - (b.awayGoals ?? 0)) - Math.abs((a.homeGoals ?? 0) - (a.awayGoals ?? 0)))[0];
    if (big && Math.abs((big.homeGoals ?? 0) - (big.awayGoals ?? 0)) >= 2) {
      const homeLost = (big.homeGoals ?? 0) < (big.awayGoals ?? 0);
      const lId = homeLost ? big.homeId : big.awayId;
      const lName = homeLost ? big.home : big.away;
      const wName = homeLost ? big.away : big.home;
      const placar = `${Math.max(big.homeGoals ?? 0, big.awayGoals ?? 0)}x${Math.min(big.homeGoals ?? 0, big.awayGoals ?? 0)}`;
      const t = who(league, lId, lName);
      const goleiro = p.rand() < 0.5;
      ideas.push({
        id: `goleada:${big.smId}`,
        label: `Goleada · ${d.name}`,
        format: 'post',
        legenda: goleiro
          ? line('meme_post_goleiro', [
              'O goleiro do {clube} tentando dormir depois de tomar {placar} do {vencedor}:',
              'Torcida do {clube}: "pelo menos o goleiro salvou umas"\n\nO goleiro depois do {placar}:',
              'O goleiro do {clube} buscando a bola no fundo da rede pela {n}ª vez:',
            ], { clube: lName, placar, vencedor: wName, n: Math.max(big.homeGoals ?? 0, big.awayGoals ?? 0) })
          : line('meme_post_tecnico', [
              'Diretoria do {clube}: "e aí, como foi o jogo?"\n\nO técnico depois do {placar}:',
              'Técnico do {clube} antes do jogo: "vamos impor nosso estilo"\n\nO estilo do {clube} contra o {vencedor}:',
              'O técnico do {clube} vendo o {vencedor} fazer o {n}º gol:',
            ], { clube: lName, placar, vencedor: wName, n: Math.max(big.homeGoals ?? 0, big.awayGoals ?? 0) }),
        top: `QUANDO O ${U(lName)} LEVA ${placar.replace('x', '×')}`,
        bottom: 'E O TÉCNICO DIZ QUE FOI DETALHE',
        caption: line('meme_cap_goleada', ['{t}, esse aqui é pra você 😂', 'Fábrica de memes trabalhando, {t}. Nada pessoal', '{t}, o grupo pediu e a fábrica entregou 📸'], { t }),
        scene: sc(goleiro ? 'Goleiro caído' : 'Técnico desesperado'),
        cards: [null],
        clubId: lId,
      });
    }
    if (big && Math.abs((big.homeGoals ?? 0) - (big.awayGoals ?? 0)) >= 3) {
      const homeLost = (big.homeGoals ?? 0) < (big.awayGoals ?? 0);
      const lId = homeLost ? big.homeId : big.awayId;
      const lName = homeLost ? big.home : big.away;
      ideas.push({
        id: `placar:${big.smId}`,
        label: `Placar · ${d.name}`,
        format: 'post',
        legenda: line('meme_post_placar', [
          'Essa imagem deveria ser exibida no CT do {clube} todo dia de manhã',
          'O técnico do {clube} vai entrar no grupo dizendo que foi detalhe. O detalhe:',
          'Print pra eternidade. Técnico do {clube}, não adianta apagar a mensagem',
          'Alguém avisa o técnico do {clube} que o jogo já acabou',
        ], { clube: lName }),
        top: '',
        bottom: '',
        caption: `${who(league, lId, lName)}, a fábrica guardou o print 📸`,
        scene: sc('Goleiro caído'),
        cards: [{ kind: 'placar', matchId: big.smId }],
        clubId: lId,
      });
    }
    const s = d.standings;
    if (s.length) {
      const last = s[s.length - 1]!;
      ideas.push({
        id: `lanterna:${last.smClubId}`,
        label: `Lanterna · ${d.name}`,
        format: 'duas',
        legenda: line('meme_post_lanterna', [
          'O {clube} na pré-temporada / O {clube} na {pos}ª posição',
          'Técnico do {clube} em agosto: "esse ano é nosso"\n\nO {clube} com {pts} pontos:',
          'Expectativa do {clube} pra temporada / A realidade na {div}',
        ], { clube: last.name, pos: last.position, pts: last.points, div: d.name }),
        top: 'EXPECTATIVA',
        bottom: 'REALIDADE',
        caption: `${who(league, last.smClubId, last.name)}, ${last.position}º com ${last.points} ${last.points === 1 ? 'ponto' : 'pontos'}. A fábrica só registrou 🔦`,
        scene: sc('Torcida em festa'),
        scene2: sc('Estádio vazio'),
        cards: [null, { kind: 'tabela', division: d.name, clubId: last.smClubId }],
        clubId: last.smClubId,
      });
      const slump = [...s].sort((a, b) => losingStreak(b) - losingStreak(a))[0];
      if (slump && losingStreak(slump) >= 2)
        ideas.push({
          id: `sequencia:${slump.smClubId}`,
          label: `Sequência ruim · ${d.name}`,
          format: 'post',
          legenda: line('meme_post_sequencia', [
            'Técnico do {clube}: "o trabalho vai aparecer"\n\nO trabalho depois de {n} derrotas seguidas:',
            'O técnico do {clube} chegando no CT depois de {n} derrotas seguidas:',
            '{n} derrotas seguidas e o técnico do {clube} ainda pedindo paciência:',
          ], { clube: slump.name, n: losingStreak(slump) }),
          top: `${losingStreak(slump)} DERROTAS SEGUIDAS`,
          bottom: `E O ${U(slump.name)} SEGUE CONFIANTE`,
          caption: `${who(league, slump.smClubId, slump.name)}, a fase é essa 📉`,
          scene: sc('Vestiário em silêncio'),
          clubId: slump.smClubId,
        });
      const hot = [...s].sort((a, b) => formPoints(b.form) - formPoints(a.form))[0];
      if (hot && formPoints(hot.form) >= 10)
        ideas.push({
          id: `embalado:${hot.smClubId}`,
          label: `Em alta · ${d.name}`,
          format: 'post',
          legenda: line('meme_post_embalado', [
            'O resto da {div} vendo o {clube} somar {pts} de 15 pontos:',
            'Esse {clube} dos últimos 5 jogos deveria ganhar o Prêmio Nobel da Paz',
            'O técnico do {clube} chegando no grupo depois de {pts} de 15 pontos:',
          ], { clube: hot.name, pts: formPoints(hot.form), div: d.name }),
          top: `O ${U(hot.name)} NOS ÚLTIMOS 5 JOGOS`,
          bottom: 'E O RESTO DA LIGA SÓ OLHANDO',
          caption: `${who(league, hot.smClubId, hot.name)}, até a fábrica respeita 🚀`,
          scene: sc('Comemoração'),
          clubId: hot.smClubId,
        });
      const leaky = [...s].sort((a, b) => b.ga - a.ga)[0];
      if (leaky)
        ideas.push({
          id: `zaga:${leaky.smClubId}`,
          label: `Pior defesa · ${d.name}`,
          format: 'lado',
          legenda: '',
          top: `A zaga do ${leaky.name} voltando`,
          bottom: 'O atacante adversário',
          caption: `${who(league, leaky.smClubId, leaky.name)}, ${leaky.ga} gols sofridos. Contrata um zagueiro 🚧`,
          scene: sc('Jogador cansado'),
          scene2: sc('Atacante correndo'),
          clubId: leaky.smClubId,
        });
    }
    const draw = games.find((m) => m.homeGoals === m.awayGoals);
    if (draw)
      ideas.push({
        id: `empate:${draw.smId}`,
        label: `Empate · ${d.name}`,
        format: 'post',
        legenda: `${draw.home} ${draw.homeGoals}x${draw.awayGoals} ${draw.away}\n\nQuem assistiu esse jogo até o final:`,
        top: `${U(draw.home)} ${draw.homeGoals}×${draw.awayGoals} ${U(draw.away)}`,
        bottom: 'NINGUÉM GANHOU, TODO MUNDO PERDEU',
        caption: `${who(league, draw.homeId, draw.home)} e ${who(league, draw.awayId, draw.away)}, que jogo, hein 😴`,
        scene: sc('Torcedor dormindo'),
        cards: [{ kind: 'placar', matchId: draw.smId }],
        clubId: draw.homeId,
      });
  }
  const deals = (league.transfers ?? []).filter((t) => t.toId && premium(t) !== null).sort((a, b) => premium(b)! - premium(a)!);
  const f = deals[0];
  if (f && premium(f)! > 20)
    ideas.push({
      id: `facada:${f.id}`,
      label: 'Facada no mercado',
      format: 'post',
      legenda: `Técnico do ${f.toName}: "esse ${f.player} vale mesmo ${money(f.amount)}?"\n\nO vendedor:`,
      top: `PAGOU ${U(money(f.amount))} NUM JOGADOR DE ${U(money(f.value))}`,
      bottom: 'NEGÓCIO DO SÉCULO (PRA QUEM VENDEU)',
      caption: `${who(league, f.toId!, f.toName)}, ${f.player} custou ${premium(f)!.toLocaleString('pt-BR')}% acima do valor 🔪`,
      scene: sc('Dirigente gastando'),
      clubId: f.toId,
    });
  const shuffled = ideas.map((x) => ({ x, k: p.rand() })).sort((a, b) => a.k - b.k).map((o) => o.x);
  return { ideas: shuffled.slice(0, 8), phrases: [...p.used] };
}
