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

export type MemeFormat = 'legenda' | 'post' | 'comparacao' | 'classico';

export const MEME_FORMATS: Array<{ key: MemeFormat; label: string; hint: string; images: 1 | 2 }> = [
  { key: 'legenda', label: 'Legenda', hint: 'Faixa branca com o texto em cima da imagem', images: 1 },
  { key: 'post', label: 'Post', hint: 'Post do Insider com texto e imagem', images: 1 },
  { key: 'comparacao', label: 'Comparação', hint: 'Dois quadros: expectativa × realidade', images: 2 },
  { key: 'classico', label: 'Clássico', hint: 'Texto branco em cima e embaixo da imagem', images: 1 },
];

export interface MemeIdea {
  id: string;
  label: string;
  format: MemeFormat;
  /** Legenda (formatos Legenda e Post), em minúsculas como nas páginas de meme. */
  legenda: string;
  /** Texto de cima/baixo (Clássico) ou rótulos dos quadros (Comparação). */
  top: string;
  bottom: string;
  /** Mensagem que acompanha o meme no grupo (marca o técnico). */
  caption: string;
  /** Cena(s) para a IA (em inglês, descreve só a imagem). Comparação usa as duas. */
  scene: string;
  scene2?: string;
  clubId: string | null;
}

export type MemeStyle = 'foto' | 'cartum';

/** Estilo fixo acrescentado a toda cena. Personagens genéricos, sem texto e sem logos. */
export const MEME_STYLE: Record<MemeStyle, string> = {
  foto: 'candid sports photograph, dramatic stadium lighting, shallow depth of field, telephoto lens, high detail, generic anonymous people, faces partially turned or blurred, no text, no letters, no logos, no brand marks, no real people',
  cartum: 'funny cartoon illustration, bold outlines, vibrant colors, exaggerated comedic expressions, generic fictional characters, football stadium setting, no text, no letters, no logos, no real people',
};

/** Cenas prontas para o editor (rótulo em português, cena em inglês). */
export const MEME_SCENES: Array<{ label: string; scene: string }> = [
  { label: 'Goleiro caído', scene: 'a goalkeeper lying face down inside the goal net, ball in the back of the net, rain' },
  { label: 'Técnico desesperado', scene: 'a football coach on the touchline with both hands on his head in disbelief' },
  { label: 'Torcedor chorando', scene: 'a football fan in the stands crying, wearing a scarf, other fans looking away' },
  { label: 'Torcida comemorando', scene: 'a crowd of football fans celebrating wildly in the stands, flares and confetti' },
  { label: 'Banco vazio', scene: 'a lonely football coach sitting alone on an empty bench in the rain' },
  { label: 'Jogador no chão', scene: 'a football player lying on the grass looking at the sky, exhausted and defeated' },
  { label: 'Comemoração', scene: 'a football player sliding on his knees celebrating a goal, arms wide open' },
  { label: 'Zagueiro perdido', scene: 'a confused football defender looking the wrong way while the ball passes behind him' },
  { label: 'Ônibus do time', scene: 'a football team bus leaving a stadium at night under heavy rain' },
  { label: 'Cofre aberto', scene: 'a man in a suit throwing stacks of money into the air inside a football stadium office' },
  { label: 'Estádio vazio', scene: 'an empty football stadium at night with one fan sitting alone in the stands' },
  { label: 'Troféu', scene: 'a shiny golden football trophy on a pedestal under spotlights' },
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
      ideas.push({
        id: `goleada:${big.smId}`,
        label: `Goleada · ${d.name}`,
        format: 'legenda',
        legenda: line('meme_leg_goleada', [
          'o técnico do {clube} explicando o {placar} pra diretoria:',
          'a zaga do {clube} vendo o {vencedor} chegar pela {n}ª vez:',
          'o goleiro do {clube} depois do {placar}:',
          'ninguém:\nabsolutamente ninguém:\no {clube} contra o {vencedor}:',
        ], { clube: lName, placar, vencedor: wName, n: Math.max(big.homeGoals ?? 0, big.awayGoals ?? 0) }),
        top: `QUANDO O ${U(lName)} LEVA ${placar.replace("x", "×")}`,
        bottom: 'E O TÉCNICO DIZ QUE FOI DETALHE',
        caption: line('meme_cap_goleada', ['{t}, esse aqui é pra você 😂', 'fábrica de memes trabalhando, {t}. nada pessoal', '{t}, o grupo pediu e a fábrica entregou 📸'], { t }),
        scene: sc(p.rand() < 0.5 ? 'Goleiro caído' : 'Técnico desesperado'),
        clubId: lId,
      });
    }
    const s = d.standings;
    if (s.length) {
      const last = s[s.length - 1]!;
      ideas.push({
        id: `lanterna:${last.smClubId}`,
        label: `Lanterna · ${d.name}`,
        format: 'comparacao',
        legenda: `o ${last.name} na temporada`,
        top: 'EXPECTATIVA',
        bottom: 'REALIDADE',
        caption: `${who(league, last.smClubId, last.name)}, ${last.position}º com ${last.points} pontos. a fábrica só registrou 🔦`,
        scene: sc('Torcida comemorando'),
        scene2: sc('Estádio vazio'),
        clubId: last.smClubId,
      });
      const slump = [...s].sort((a, b) => losingStreak(b) - losingStreak(a))[0];
      if (slump && losingStreak(slump) >= 2)
        ideas.push({
          id: `sequencia:${slump.smClubId}`,
          label: `Sequência ruim · ${d.name}`,
          format: 'post',
          legenda: `${losingStreak(slump)} derrotas seguidas e o técnico do ${slump.name} ainda posta "o trabalho vai aparecer" 🙏`,
          top: `${losingStreak(slump)} DERROTAS SEGUIDAS`,
          bottom: `E O ${U(slump.name)} SEGUE CONFIANTE`,
          caption: `${who(league, slump.smClubId, slump.name)}, a fase é essa 📉`,
          scene: sc('Banco vazio'),
          clubId: slump.smClubId,
        });
      const hot = [...s].sort((a, b) => formPoints(b.form) - formPoints(a.form))[0];
      if (hot && formPoints(hot.form) >= 10)
        ideas.push({
          id: `embalado:${hot.smClubId}`,
          label: `Em alta · ${d.name}`,
          format: 'legenda',
          legenda: `o resto da ${d.name} vendo o ${hot.name} somar ${formPoints(hot.form)} de 15 pontos:`,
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
          format: 'legenda',
          legenda: `pov: você é zagueiro do ${leaky.name} (${leaky.ga} gols sofridos)`,
          top: `A ZAGA DO ${U(leaky.name)}`,
          bottom: `${leaky.ga} GOLS SOFRIDOS E CONTANDO`,
          caption: `${who(league, leaky.smClubId, leaky.name)}, contrata um zagueiro 🚧`,
          scene: sc('Zagueiro perdido'),
          clubId: leaky.smClubId,
        });
    }
    const draw = games.find((m) => m.homeGoals === m.awayGoals);
    if (draw)
      ideas.push({
        id: `empate:${draw.smId}`,
        label: `Empate · ${d.name}`,
        format: 'classico',
        legenda: `${draw.home} ${draw.homeGoals}x${draw.awayGoals} ${draw.away}: ninguém ganhou, todo mundo perdeu`,
        top: `${U(draw.home)} ${draw.homeGoals}×${draw.awayGoals} ${U(draw.away)}`,
        bottom: 'NINGUÉM GANHOU, TODO MUNDO PERDEU',
        caption: `${who(league, draw.homeId, draw.home)} e ${who(league, draw.awayId, draw.away)}, que jogo, hein 😴`,
        scene: sc('Jogador no chão'),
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
      legenda: `o ${f.toName} pagando ${money(f.amount)} num jogador que vale ${money(f.value)}. negócio do século (pra quem vendeu) 💸`,
      top: `PAGOU ${U(money(f.amount))} NUM JOGADOR DE ${U(money(f.value))}`,
      bottom: 'NEGÓCIO DO SÉCULO (PRA QUEM VENDEU)',
      caption: `${who(league, f.toId!, f.toName)}, ${f.player} custou ${premium(f)!.toLocaleString('pt-BR')}% acima do valor 🔪`,
      scene: sc('Cofre aberto'),
      clubId: f.toId,
    });
  const shuffled = ideas.map((x) => ({ x, k: p.rand() })).sort((a, b) => a.k - b.k).map((o) => o.x);
  return { ideas: shuffled.slice(0, 8), phrases: [...p.used] };
}
