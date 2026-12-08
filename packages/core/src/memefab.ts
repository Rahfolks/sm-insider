/*
 * Fábrica de Memes: ideias prontas a partir dos dados reais da liga.
 * Cada ideia traz o texto de cima e de baixo (estilo meme), a mensagem para o grupo e
 * uma cena para a IA desenhar. As cenas são sempre de personagens genéricos em desenho:
 * nunca pessoas reais, nunca logos, nunca texto na imagem (o texto entra na composição).
 */
import { formPoints, lastPlayedRound, roundMatches } from './stats.js';
import { money, premium } from './mercado.js';
import type { LeagueView } from './types.js';
import { losingStreak, makePicker, who } from './zoeira.js';

export interface MemeIdea {
  id: string;
  label: string;
  top: string;
  bottom: string;
  /** Mensagem que acompanha o meme no grupo (marca o técnico). */
  caption: string;
  /** Cena para a IA (em inglês, descreve só o desenho). */
  scene: string;
  clubId: string | null;
}

/** Estilo fixo acrescentado a toda cena: desenho, personagens genéricos, sem texto e sem logos. */
export const MEME_STYLE =
  'funny cartoon illustration, bold outlines, vibrant colors, exaggerated comedic expressions, generic fictional characters, football stadium setting, no text, no letters, no words, no logos, no real people';

/** Cenas prontas para o editor (rótulo em português, cena em inglês). */
export const MEME_SCENES: Array<{ label: string; scene: string }> = [
  { label: 'Goleiro desesperado', scene: 'a cartoon goalkeeper lying face down inside the goal net surrounded by many footballs, rain falling' },
  { label: 'Técnico no banco', scene: 'a cartoon football coach sweating nervously on an empty bench, holding his head, stadium lights' },
  { label: 'Torcedor chorando', scene: 'a cartoon football fan in the stands crying a river of tears into a giant bucket' },
  { label: 'Ônibus ladeira abaixo', scene: 'a cartoon team bus rolling down a steep hill out of control, players looking out of the windows scared' },
  { label: 'Time no foguete', scene: 'a cartoon football team riding a rocket over a stadium, celebrating, fireworks' },
  { label: 'Cofre aberto', scene: 'a cartoon businessman in a suit happily throwing bags of money out of a window over a football pitch' },
  { label: 'Procura-se', scene: 'a cartoon missing person poster pinned on a stadium wall with the silhouette of a football striker, dramatic lighting' },
  { label: 'Zaga de cones', scene: 'cartoon football defenders replaced by orange traffic cones while attackers run past them laughing' },
  { label: 'Palhaço no gramado', scene: 'a cartoon clown in a football kit slipping on a banana peel in front of an open goal' },
  { label: 'Elevador quebrado', scene: 'a cartoon elevator falling down a shaft with a football team inside screaming' },
  { label: 'Empate sem graça', scene: 'two cartoon football players shaking hands awkwardly under the rain, both looking disappointed' },
  { label: 'Velório do time', scene: 'a cartoon funeral for a football with sad players in black suits holding umbrellas, comedic' },
];

const U = (s: string) => s.toLocaleUpperCase('pt-BR');

export function memeIdeas(league: LeagueView, opts: { seed: number; avoid?: string[] }): { ideas: MemeIdea[]; phrases: string[] } {
  const p = makePicker(opts.seed, opts.avoid ?? []);
  const ideas: MemeIdea[] = [];
  const scene = (label: string) => MEME_SCENES.find((s) => s.label === label)!.scene;
  for (const d of league.divisions) {
    const r = lastPlayedRound(d);
    const games = r === null ? [] : roundMatches(d, r).filter((m) => m.played);
    // maior goleada da rodada
    const big = [...games].sort((a, b) => Math.abs((b.homeGoals ?? 0) - (b.awayGoals ?? 0)) - Math.abs((a.homeGoals ?? 0) - (a.awayGoals ?? 0)))[0];
    if (big && Math.abs((big.homeGoals ?? 0) - (big.awayGoals ?? 0)) >= 2) {
      const homeLost = (big.homeGoals ?? 0) < (big.awayGoals ?? 0);
      const lId = homeLost ? big.homeId : big.awayId;
      const lName = homeLost ? big.home : big.away;
      const placar = `${Math.max(big.homeGoals ?? 0, big.awayGoals ?? 0)}×${Math.min(big.homeGoals ?? 0, big.awayGoals ?? 0)}`;
      ideas.push({
        id: `goleada:${big.smId}`,
        label: `Goleada · ${d.name}`,
        top: `QUANDO O ${U(lName)} LEVA ${placar}`,
        bottom: 'E O TÉCNICO DIZ QUE FOI DETALHE',
        caption: p.lineAny('meme_cap_goleada', ['{t}, esse aqui é pra você. 😂', 'Fábrica de memes trabalhando, {t}. Nada pessoal.', '{t}, o grupo pediu e a fábrica entregou.'], { t: who(league, lId, lName) }),
        scene: scene('Goleiro desesperado'),
        clubId: lId,
      });
    }
    const s = d.standings;
    if (s.length) {
      const last = s[s.length - 1]!;
      ideas.push({
        id: `lanterna:${last.smClubId}`,
        label: `Lanterna · ${d.name}`,
        top: `${U(last.name)} NA LANTERNA`,
        bottom: 'PRÓXIMA PARADA: O FUNDO DO POÇO',
        caption: p.lineAny('meme_cap_lanterna', ['{t}, a fábrica não perdoa a lanterna. 🔦', 'Lanterna acesa, meme no ar. Força, {t}.'], { t: who(league, last.smClubId, last.name) }),
        scene: scene(p.rand() < 0.5 ? 'Elevador quebrado' : 'Ônibus ladeira abaixo'),
        clubId: last.smClubId,
      });
      const slump = [...s].sort((a, b) => losingStreak(b) - losingStreak(a))[0];
      if (slump && losingStreak(slump) >= 2)
        ideas.push({
          id: `sequencia:${slump.smClubId}`,
          label: `Sequência ruim · ${d.name}`,
          top: `${losingStreak(slump)} DERROTAS SEGUIDAS`,
          bottom: `E O ${U(slump.name)} SEGUE CONFIANTE`,
          caption: `${who(league, slump.smClubId, slump.name)}, a fase é essa. A fábrica só registrou. 📸`,
          scene: scene('Técnico no banco'),
          clubId: slump.smClubId,
        });
      const hot = [...s].sort((a, b) => formPoints(b.form) - formPoints(a.form))[0];
      if (hot && formPoints(hot.form) >= 10)
        ideas.push({
          id: `foguete:${hot.smClubId}`,
          label: `Em alta · ${d.name}`,
          top: `O ${U(hot.name)} NOS ÚLTIMOS 5 JOGOS`,
          bottom: 'E O RESTO DA LIGA SÓ OLHANDO',
          caption: `${who(league, hot.smClubId, hot.name)}, ${formPoints(hot.form)} de 15. Até a fábrica respeita. 🚀`,
          scene: scene('Time no foguete'),
          clubId: hot.smClubId,
        });
      const leaky = [...s].sort((a, b) => b.ga - a.ga)[0];
      if (leaky)
        ideas.push({
          id: `zaga:${leaky.smClubId}`,
          label: `Pior defesa · ${d.name}`,
          top: `A ZAGA DO ${U(leaky.name)}`,
          bottom: `${leaky.ga} GOLS SOFRIDOS E CONTANDO`,
          caption: `${who(league, leaky.smClubId, leaky.name)}, contrata um zagueiro. Ou pelo menos um cone de verdade. 🚧`,
          scene: scene('Zaga de cones'),
          clubId: leaky.smClubId,
        });
    }
    const draw = games.find((m) => m.homeGoals === m.awayGoals);
    if (draw)
      ideas.push({
        id: `empate:${draw.smId}`,
        label: `Empate · ${d.name}`,
        top: `${U(draw.home)} ${draw.homeGoals}×${draw.awayGoals} ${U(draw.away)}`,
        bottom: 'NINGUÉM GANHOU, TODO MUNDO PERDEU',
        caption: `${who(league, draw.homeId, draw.home)} e ${who(league, draw.awayId, draw.away)}, que jogo, hein. 😴`,
        scene: scene('Empate sem graça'),
        clubId: draw.homeId,
      });
  }
  // facada do mercado
  const deals = (league.transfers ?? []).filter((t) => t.toId && premium(t) !== null).sort((a, b) => premium(b)! - premium(a)!);
  const f = deals[0];
  if (f && premium(f)! > 20)
    ideas.push({
      id: `facada:${f.id}`,
      label: 'Facada no mercado',
      top: `PAGOU ${U(money(f.amount))} NUM JOGADOR DE ${U(money(f.value))}`,
      bottom: 'NEGÓCIO DO SÉCULO (PRA QUEM VENDEU)',
      caption: `${who(league, f.toId!, f.toName)}, ${f.player} custou ${premium(f)!.toLocaleString('pt-BR')}% acima do valor. A fábrica não podia ficar calada. 💸`,
      scene: scene('Cofre aberto'),
      clubId: f.toId,
    });
  // embaralha mantendo variedade
  const shuffled = ideas.map((x) => ({ x, k: p.rand() })).sort((a, b) => a.k - b.k).map((o) => o.x);
  return { ideas: shuffled.slice(0, 8), phrases: [...p.used] };
}
