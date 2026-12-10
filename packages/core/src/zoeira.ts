/*
 * Motor de provocações do SM Insider.
 * Tom: resenha de amigos. Zoa o resultado, a tabela e a fase; nunca a pessoa.
 * Cada frase tem um id ("situação:índice"). O sorteio evita as frases usadas nos
 * conteúdos recentes da liga, então o grupo não lê a mesma piada duas vezes seguidas.
 */
import { rowOf } from './stats.js';
import type { DivisionView, LeagueView, Match, StandingRow } from './types.js';

export const BANK = {
  goleada: [
    '{perdedor}, o {clube_p} tomou {placar}. Dá pra pedir música no Fantástico?',
    'Teve torcedor do {clube_p} saindo no intervalo. {perdedor}, foi {placar}.',
    '{vencedor} passou o carro no {clube_p}: {placar}. Respira, {perdedor}.',
    '{placar}. {perdedor}, o goleiro do {clube_p} mandou avisar que está procurando outro clube.',
    'Placar de handebol? Não: {clube_v} {placar} {clube_p}. Tamo junto, {perdedor}.',
    'O {clube_p} entrou em campo, mas esqueceram de avisar o time. {placar}, {perdedor}.',
    'Depois desse {placar}, a diretoria do {clube_p} marcou reunião de emergência. {perdedor}, leva café.',
    '{perdedor}, o {clube_v} fez {gols_v} e só parou por educação.',
    'O {clube_p} jogou com 11? Pergunta sincera, {perdedor}. Foi {placar}.',
    '{vencedor} deu aula. {perdedor} assistiu da primeira fila: {placar}.',
  ],
  derrota_casa: [
    '{perdedor} perdeu dentro de casa. O {clube_p} vai devolver o ingresso da torcida?',
    'Casa cheia e {clube_p} derrotado: {placar}. {perdedor}, a torcida quer explicação.',
    '{vencedor} foi na casa do {perdedor}, comeu, bebeu e levou os 3 pontos.',
    'Mando de campo serviu de quê, {perdedor}? {placar} pro {clube_v}.',
    'O {clube_v} visitou o {clube_p} e saiu com a sacola cheia. {perdedor}, tranca a porta da próxima vez.',
    '{perdedor}, dizem que em casa a gente se sente à vontade. O {clube_v} se sentiu.',
  ],
  derrota: [
    '{perdedor}, perder de {placar} até dá pra explicar… mas o grupo quer ouvir.',
    'A culpa foi do gramado ou da escalação, {perdedor}? {placar} pro {clube_v}.',
    '{vencedor}: 3 pontos. {perdedor}: 0 desculpas aceitas.',
    'Faltou pouco, {perdedor}. Faltou, principalmente, fazer gol.',
    '{perdedor} jura que o {clube_p} jogou bem. O placar ({placar}) discorda.',
    'O {clube_p} perdeu e o grupo já está aquecendo os memes, {perdedor}.',
    '{vencedor} venceu e já está escolhendo a figurinha pra mandar pro {perdedor}.',
    '{perdedor}, o {clube_v} mandou um abraço. E levou os pontos junto.',
  ],
  empate: [
    '{a} e {b} empataram em {placar}. Ninguém ganhou, mas alguém está mais chateado.',
    '{placar} entre {clube_a} e {clube_b}. {a}, {b}: quem vai dizer que foi bom resultado?',
    'Empate em {placar}. {a} e {b} dividiram o ponto e as críticas.',
    '{clube_a} {placar} {clube_b}: foi xadrez ou medo de perder? {a}, {b}, a palavra é de vocês.',
    '{a} e {b} saíram de mãos dadas com o {placar}. Que bonito.',
  ],
  zebra: [
    'Zebra solta! {vencedor} ({pos_v}º) derrubou o {clube_p} ({pos_p}º). {perdedor}, explica pro grupo.',
    'Ninguém apostava no {clube_v}. Ninguém, menos o {vencedor}. {perdedor} ficou sem palavras?',
    '{perdedor}, perder pro {pos_v}º colocado não estava no roteiro.',
    'O {clube_p} era favorito. Era. {vencedor} mandou lembranças, {perdedor}.',
  ],
  sequencia: [
    '{perdedor} chegou a {n} derrotas seguidas. A cadeira está esquentando.',
    '{n} jogos sem vencer. {perdedor}, a diretoria do {clube_p} já está com o telefone na mão.',
    'Alguém avisa o {perdedor} que o {clube_p} pode vencer também? Já são {n} derrotas seguidas.',
  ],
  lider_tropeca: [
    'O líder tropeçou! {perdedor}, o {clube_p} sentiu a pressão de estar lá em cima?',
    'Lá de cima a queda é maior, {perdedor}. O {clube_v} que o diga.',
  ],
  lanterna: [
    '{clube} na lanterna. {tecnico}, o elevador pra parte de baixo chegou.',
    '{tecnico}, o {clube} segura a lanterna com muito carinho: {pts} pontos.',
    'Último lugar não é fim de mundo, {tecnico}. É só o fim da tabela.',
    'O {clube} está tão embaixo que já dá pra ver a Divisão de baixo. Força, {tecnico}.',
  ],
  // prévia
  confronto_direto: [
    'Duelo de gente grande: {a} × {b}. Quem perder ouve até a próxima rodada.',
    '{clube_a} ({pos_a}º) × {clube_b} ({pos_b}º). {a} e {b}, o grupo está de olho.',
    'Jogo de seis pontos. {a}, {b}: quem pisca primeiro?',
    'Clássico da rodada: {clube_a} × {clube_b}. Perdedor paga o meme, {a} e {b} já sabem.',
  ],
  favorito: [
    '{fav} chega como favorito contra o {clube_zebra}. {zebra}, vai deixar barato?',
    'No papel, o {clube_fav} ganha fácil. {zebra}, rasga esse papel.',
    '{zebra}, o {clube_fav} já está contando os pontos. Vai deixar?',
    'Diferença de {dif} pontos na tabela. {fav}, cuidado com o salto alto.',
  ],
  fundo: [
    'Jogo pra fugir do vexame: {clube_a} × {clube_b}. Quem perder ganha um meme de brinde, {a} e {b}.',
    '{a} × {b}: o confronto que ninguém quer perder, porque o grupo não perdoa.',
    'Quem perder {clube_a} × {clube_b} vai morar na zona de baixo. {a}, {b}, boa sorte.',
  ],
  jogo: [
    '{clube_a} × {clube_b}. {a} ou {b}: quem some do grupo depois do jogo?',
    'Aposta aberta: {a} ou {b}? Quem errar paga o meme.',
    '{a} contra {b}. Já separamos a figurinha do perdedor.',
    '{clube_a} recebe o {clube_b}. {b}, vai estragar a festa do {a}?',
    'Palpites pra {clube_a} × {clube_b}? {a} e {b}, podem começar a provocação.',
  ],
  // manchetes (tabloide)
  verbo_goleada: ['ATROPELA', 'PASSEIA SOBRE', 'DÁ AULA EM', 'HUMILHA', 'AMASSA'],
  verbo_vitoria: ['SUPERA', 'VENCE', 'BATE', 'DERRUBA', 'DESPACHA'],
  verbo_sufoco: ['VENCE NO SUFOCO', 'ARRANCA A VITÓRIA CONTRA', 'SUPERA', 'BATE', 'SEGURA'],
  manchete_sub: [
    '{perdedor}, alguma declaração?',
    'A assessoria de {perdedor} informou que não vai comentar.',
    '{perdedor} foi procurado pela reportagem e saiu pela porta dos fundos.',
    'Fontes próximas a {perdedor} dizem que o clima no {clube_p} está pesado.',
    '{vencedor} comemorou. {perdedor}, o grupo aguarda sua resposta.',
    'Exclusivo: {perdedor} já pediu a reprise do jogo para entender o que houve.',
    '{perdedor}, a coletiva está aberta. Pode falar.',
  ],
  manchete_empate: ['{a} e {b}, quem saiu mais satisfeito?', 'Ponto pra cada um. {a} e {b}, alguém ficou devendo?', '{a} e {b} preferiram não arriscar. O grupo pergunta: por quê?'],
  verbo_zebra: ['CHOCA A LIGA E VENCE', 'DERRUBA O FAVORITO', 'APRONTA CONTRA'],
  // classificados do jornal
  classificado_defesa: [
    'VENDE-SE: defesa do {clube}. {ga} gols sofridos, pouco usada. Tratar com {tecnico}.',
    'DOA-SE: zaga do {clube}, com {ga} gols na conta. Retirar com {tecnico}.',
  ],
  classificado_ataque: [
    'PROCURA-SE: atacante para o {clube}. Só {gf} gols em {j} jogos. Falar com {tecnico}.',
    'RECOMPENSA para quem achar o ataque do {clube} ({gf} gols em {j} jogos). Contato: {tecnico}.',
  ],
  classificado_lanterna: [
    'ALUGA-SE: vaga na lanterna, mobiliada, vista para a tabela inteira. Falar com {tecnico}.',
    'TROCA-SE: último lugar por qualquer posição acima. Interessados, procurar {tecnico}.',
  ],
  // perguntas para os técnicos em cada confronto
  pergunta_pre: [
    '{a}, qual placar você crava contra o {clube_b}?',
    '{a}, quem do seu time decide contra o {clube_b}?',
    '{a}, vai jogar pra ganhar ou só segurar o {clube_b}?',
    '{a}, o que o {clube_b} tem que te tira o sono?',
    '{a}, se perder pro {clube_b}, quem paga o pato?',
    '{a}, vai mexer no time pra pegar o {clube_b}?',
    '{a}, o {clube_b} é favorito ou é conversa?',
    '{a}, aceita um empate com o {clube_b} hoje?',
  ],
  pergunta_vitoria: [
    '{v}, o que fez a diferença contra o {clube_p}?',
    '{v}, quem foi o melhor em campo?',
    '{v}, dá pra sonhar mais alto depois dessa?',
    '{v}, vai mandar mensagem pro {p} ou deixa quieto?',
    '{v}, a tática foi sua ou foi sorte?',
  ],
  pergunta_derrota: [
    '{p}, o que deu errado contra o {clube_v}?',
    '{p}, foi o time ou foi a escalação?',
    '{p}, já sabe o que muda pra próxima rodada?',
    '{p}, culpa do juiz, do gramado ou da zaga?',
    '{p}, o {clube_v} mereceu ou foi acidente?',
    '{p}, a diretoria do {clube_p} já ligou?',
  ],
  pergunta_empate: [
    '{a}, empate foi bom ou faltou ousadia?',
    '{a}, quem saiu mais satisfeito, você ou {b}?',
    '{a}, dava pra ter ganhado do {clube_b}?',
  ],
  // mercado
  mercado_reforco: [
    '{t}, o {clube} foi às compras. Agora não tem mais desculpa.',
    'Chegou reforço no {clube}. {t}, a torcida já está cobrando resultado.',
    '{t} abriu o cofre. Se o {clube} não subir na tabela, o grupo vai lembrar.',
    'Mercado movimentado no {clube}. {t}, qual desses chega jogando?',
  ],
  mercado_geral: [
    'O mercado ferveu. {t}, o maior negócio foi seu: vai render ou vai virar meme?',
    '{t} gastou {valor} em {jogador}. A pergunta do grupo: valeu?',
    'Cofre aberto: {t} pagou {valor} por {jogador}. O resto da liga está anotando.',
  ],
  facada: [
    '{t} pagou {valor} por {jogador}, que vale {mercado}. Isso não é contratação, é facada.',
    'Facada da semana: {jogador} custou {pct}% acima do valor. {t}, quem te vendeu isso?',
    '{t}, o vendedor do {origem} está até agora comemorando. {pct}% acima do valor por {jogador}.',
    'Alguém avisa o {t} que dava pra pechinchar? {jogador} saiu {pct}% mais caro que o valor de mercado.',
  ],
  pechincha: [
    'Negócio da China: {t} levou {jogador} por {pct}% abaixo do valor. Assalto à luz do dia.',
    '{t} comprou {jogador} na promoção: {pct}% abaixo do valor. O {origem} vai se arrepender.',
    'Quem precisa de dinheiro quando tem o {t} negociando? {jogador} saiu {pct}% abaixo do valor.',
  ],
  // coletiva de imprensa
  coletiva_lider: ['O {clube} é líder com {pts} pontos. O título já é obrigação?', 'Liderar dá mais pressão ou mais tranquilidade?', 'Quem você vê como maior ameaça à liderança do {clube}?'],
  coletiva_topo: ['O {clube} está em {pos}º. Dá pra pensar em título ou o foco é garantir a parte de cima?', 'Faltam {gap} pontos para o líder. Onde o {clube} vai buscar esses pontos?'],
  coletiva_meio: ['Em {pos}º, o {clube} está no meio da tabela. Isso é o teto deste elenco?', 'O que falta para o {clube} brigar lá em cima?'],
  coletiva_baixo: ['O {clube} está em {pos}º, com {pts} pontos. A diretoria já te ligou?', 'O que muda para o {clube} sair lá de baixo?', 'Você ainda acredita na permanência? Seja sincero com o grupo.'],
  coletiva_forma_ruim: ['Foram {fp} pontos nos últimos 5 jogos. Fase ruim ou é o nível do time?', 'O {clube} não engrena. O problema é tático, físico ou de elenco?'],
  coletiva_forma_boa: ['{fp} de 15 pontos nos últimos 5. Qual foi a virada de chave?', 'O {clube} está voando. Alguém do grupo ainda duvida do seu trabalho?'],
  coletiva_defesa: ['Sua defesa já sofreu {ga} gols. Vai contratar zagueiro ou vai insistir?', '{ga} gols sofridos em {j} jogos. Quem é o responsável lá atrás?'],
  coletiva_ataque: ['O ataque do {clube} fez só {gf} gols. Cadê o centroavante?', '{gf} gols em {j} jogos. O {clube} cria pouco ou finaliza mal?'],
  coletiva_reforco: ['{jogador} chegou ao {clube}. Ele é titular já na próxima rodada?', 'Foram {n} reforço(s) no mercado. Qual foi a melhor contratação?'],
  coletiva_ultimo: ['Sobre o {placar} contra o {adversario}, o que você diria ao grupo?', 'Depois do {placar} contra o {adversario}, o que vai mudar?'],
  // craques e bagres
  craque_hat: [
    '{jogador} fez {n} e levou a bola pra casa. {tecnico}, renova esse contrato agora.',
    'Hat-trick de {jogador}! A defesa do {adversario} ainda está procurando ele.',
    '{jogador} marcou {n} vezes. O {adversario} pediu pra ele parar, ele não ouviu.',
  ],
  craque_doblete: [
    '{jogador} fez dois e saiu de campo pedindo música. Merecido, {tecnico}.',
    'Dois gols de {jogador}. O goleiro do {adversario} vai sonhar com ele hoje.',
    '{jogador} deixou dois no {adversario}. {perdedor}, anota o nome.',
  ],
  craque_decisivo: [
    '{jogador} fez o gol que valeu {pts}. Sem ele, {tecnico} estaria explicando outro resultado.',
    'Gol de {jogador} e {clube} com os pontos no bolso. Decisivo.',
    '{jogador} resolveu. {perdedor}, a culpa é dele.',
  ],
  craque_gol: [
    '{jogador} deixou o dele. Faz parte da lista, {tecnico} agradece.',
    '{jogador} marcou e já pediu aumento ao {tecnico}.',
    'Gol de {jogador}. Simples assim.',
  ],
  bagre_sumido: [
    '{jogador} tem {g} gols na temporada e nesta rodada não deu as caras. {tecnico}, alguém viu?',
    'Procura-se {jogador}: visto pela última vez fazendo gol. Nesta rodada, nada. {tecnico} já registrou o B.O.',
    '{jogador} ({g} gols no ano) passou a rodada em modo avião. Chama no grupo, {tecnico}.',
    'Cadê o {jogador}? O {clube} sentiu falta dos gols dele. {tecnico} também.',
  ],
  bagre_zaga: [
    'A zaga do {clube} levou {n} e ainda pediu desculpa ao atacante. {tecnico}, faz alguma coisa.',
    'Defesa do {clube} na rodada: {n} gols sofridos. Tinha porteiro e ele abriu o portão, {tecnico}.',
    '{n} gols sofridos. A linha de trás do {clube} jogou de chinelo, {tecnico}?',
  ],
  bagre_branco: [
    'O ataque do {clube} passou em branco. {tecnico}, o gol estava lá o tempo todo.',
    'Zero gols do {clube}. Ninguém chutou ou ninguém acertou, {tecnico}?',
    '{clube} sem marcar. O atacante estava de folga, {tecnico}?',
  ],
  // memes (formatos próprios, só texto)
  meme_ninguem: ['Ninguém:\n{perdedor} depois do {placar}: "o time jogou bem, faltou detalhe."', 'Ninguém:\nAbsolutamente ninguém:\n{perdedor} no grupo depois do {placar}: *visualizou*'],
  meme_expectativa: ['EXPECTATIVA: {clube} brigando lá em cima.\nREALIDADE: {pos}º lugar, {pts} pontos. Né, {tecnico}?'],
  meme_plantao: [
    'PLANTÃO INSIDER: {perdedor} foi visto pesquisando "como montar uma defesa" depois do {placar}.',
    'URGENTE: {perdedor} pediu pra trocar o nome do grupo depois do {placar}.',
    'PLANTÃO INSIDER: {perdedor} anunciou que "o importante é competir". O placar foi {placar}.',
  ],
  meme_regra: ['REGRA DO GRUPO: quem perdeu de {placar} não fala hoje. {perdedor}, a palavra está suspensa.', 'Hoje {perdedor} só manda figurinha. Depois do {placar}, texto não é permitido.'],
  meme_sobre: ['Não é sobre ganhar.\nÉ sobre tomar {ga} gols em {j} jogos e seguir sorrindo. Força, {tecnico}.'],
} as const;

export type Situation = keyof typeof BANK;

/** Maiúscula no início de cada frase (o fallback \"técnico do X\" pode abrir a frase). */
export const capitalize = (t: string) => t.replace(/(^|[.!?:]\s+|\n)([a-zà-ú])/g, (_, a: string, b: string) => a + b.toLocaleUpperCase('pt-BR'));

/** PRNG pequeno e determinístico (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Picker {
  /** Sorteia uma frase da situação, evitando as recentes, e preenche as variáveis. */
  line(s: Situation, vars: Record<string, string | number>): string;
  /** Sorteia um item cru (sem variáveis), também sem repetir. */
  raw(s: Situation): string;
  /** Mesmo sorteio para um banco externo (ex.: Resenha do dia). */
  lineAny(key: string, list: readonly string[], vars: Record<string, string | number>): string;
  /** Ids das frases usadas neste conteúdo (vão para data.phrases). */
  used: string[];
  rand(): number;
}

export function makePicker(seed: number, avoid: readonly string[] = []): Picker {
  const r = rng(seed);
  const recent = new Set(avoid);
  const used: string[] = [];
  const choose = (s: string, list: readonly string[] = BANK[s as Situation] as readonly string[]): string => {
    const ids = list.map((_, i) => `${s}:${i}`);
    let pool = ids.filter((id) => !recent.has(id) && !used.includes(id));
    if (!pool.length) pool = ids.filter((id) => !used.includes(id));
    if (!pool.length) pool = ids;
    // entre as recentes, prefere a mais antiga (fim da lista avoid = mais antiga)
    const id = pool[Math.floor(r() * pool.length)]!;
    used.push(id);
    return list[Number(id.split(':')[1])]!;
  };
  const fill = (t: string, vars: Record<string, string | number>) => capitalize(t.replace(/\{(\w+)\}/g, (_, k: string) => (vars[k] !== undefined ? String(vars[k]) : `{${k}}`)));
  return { line: (s, vars) => fill(choose(s), vars), raw: (s) => choose(s), lineAny: (k, list, vars) => fill(choose(k, list), vars), used, rand: r };
}

/** "@Técnico" quando o clube tem técnico vinculado; senão "o técnico do Clube". */
/**
 * "@Técnico" do clube, ou "técnico do Clube" quando não há técnico ativo.
 * Com `onDate` (data de um jogo), só marca o técnico atual se o jogo for do período dele:
 * resultado de antes da troca não é atribuído ao técnico novo.
 */
export function who(league: LeagueView, smClubId: string, club: string, onDate?: string | null): string {
  const c = league.coaches.find((x) => x.smClubId === smClubId);
  if (!c) return `técnico do ${club}`;
  if (onDate && c.since && onDate.slice(0, 10) < c.since) return `técnico do ${club}`;
  return `@${c.name}`;
}

/** Sequência de derrotas mais recente (forma em ordem cronológica). */
export function losingStreak(r: StandingRow | undefined): number {
  if (!r) return 0;
  let n = 0;
  for (let i = r.form.length - 1; i >= 0 && r.form[i] === 'D'; i--) n++;
  return n;
}

/** Provocação para um resultado. */
export function resultJab(p: Picker, league: LeagueView, div: DivisionView, m: Match): string {
  const hg = m.homeGoals ?? 0;
  const ag = m.awayGoals ?? 0;
  const placar = `${hg}×${ag}`;
  if (hg === ag) {
    return p.line('empate', { a: who(league, m.homeId, m.home, m.date), b: who(league, m.awayId, m.away, m.date), clube_a: m.home, clube_b: m.away, placar });
  }
  const homeWon = hg > ag;
  const [wId, wName, lId, lName] = homeWon ? [m.homeId, m.home, m.awayId, m.away] : [m.awayId, m.away, m.homeId, m.home];
  const wRow = rowOf(div, wId);
  const lRow = rowOf(div, lId);
  const vars = {
    vencedor: who(league, wId, wName, m.date),
    perdedor: who(league, lId, lName, m.date),
    clube_v: wName,
    clube_p: lName,
    placar: homeWon ? placar : `${ag}×${hg}`,
    gols_v: Math.max(hg, ag),
    pos_v: wRow?.position ?? '?',
    pos_p: lRow?.position ?? '?',
    n: losingStreak(lRow),
  };
  const diff = Math.abs(hg - ag);
  const zebra = wRow && lRow && wRow.position - lRow.position >= 4;
  const streak = losingStreak(lRow);
  if (lRow?.position === 1 && p.rand() < 0.7) return p.line('lider_tropeca', vars);
  if (zebra && p.rand() < 0.8) return p.line('zebra', vars);
  if (streak >= 3 && p.rand() < 0.6) return p.line('sequencia', vars);
  if (diff >= 3) return p.line('goleada', vars);
  if (!homeWon && p.rand() < 0.6) return p.line('derrota_casa', vars);
  return p.line('derrota', vars);
}

/** Provocação para um jogo que ainda vai acontecer. */
export function fixtureJab(p: Picker, league: LeagueView, div: DivisionView, m: Match): string {
  const h = rowOf(div, m.homeId);
  const a = rowOf(div, m.awayId);
  const base = { a: who(league, m.homeId, m.home), b: who(league, m.awayId, m.away), clube_a: m.home, clube_b: m.away, pos_a: h?.position ?? '?', pos_b: a?.position ?? '?' };
  if (!h || !a) return p.line('jogo', base);
  const n = div.standings.length;
  if (h.position <= 4 && a.position <= 4) return p.line('confronto_direto', base);
  if (h.position > n - 3 && a.position > n - 3) return p.line('fundo', base);
  const dif = Math.abs(h.points - a.points);
  if (dif >= 6) {
    const homeFav = h.points > a.points;
    return p.line('favorito', {
      ...base,
      fav: homeFav ? base.a : base.b,
      zebra: homeFav ? base.b : base.a,
      clube_fav: homeFav ? m.home : m.away,
      clube_zebra: homeFav ? m.away : m.home,
      dif,
    });
  }
  return p.line('jogo', base);
}

/** Uma pergunta para cada técnico do confronto (antes ou depois do jogo). */
export function matchQuestions(p: Picker, league: LeagueView, m: Match): string {
  const A = who(league, m.homeId, m.home, m.played ? m.date : null);
  const B = who(league, m.awayId, m.away, m.played ? m.date : null);
  if (!m.played) {
    return `❓ ${p.line('pergunta_pre', { a: A, clube_b: m.away })}\n❓ ${p.line('pergunta_pre', { a: B, clube_b: m.home })}`;
  }
  const hg = m.homeGoals ?? 0;
  const ag = m.awayGoals ?? 0;
  if (hg === ag) return `❓ ${p.line('pergunta_empate', { a: A, b: B, clube_b: m.away })}\n❓ ${p.line('pergunta_empate', { a: B, b: A, clube_b: m.home })}`;
  const homeWon = hg > ag;
  const v = homeWon ? A : B;
  const l = homeWon ? B : A;
  const vars = { v, p: l, clube_v: homeWon ? m.home : m.away, clube_p: homeWon ? m.away : m.home };
  return `❓ ${p.line('pergunta_derrota', vars)}\n❓ ${p.line('pergunta_vitoria', vars)}`;
}

/** Linha de manchete em caixa alta para um resultado. */
export function headline(p: Picker, div: DivisionView, m: Match): string {
  const hg = m.homeGoals ?? 0;
  const ag = m.awayGoals ?? 0;
  const up = (s: string) => s.toLocaleUpperCase('pt-BR');
  if (hg === ag) return `${up(m.home)} E ${up(m.away)} FICAM NO ${hg}×${ag}`;
  const homeWon = hg > ag;
  const [w, l, wId, lId] = homeWon ? [m.home, m.away, m.homeId, m.awayId] : [m.away, m.home, m.awayId, m.homeId];
  const wRow = rowOf(div, wId);
  const lRow = rowOf(div, lId);
  const d = Math.abs(hg - ag);
  const verb = wRow && lRow && wRow.position - lRow.position >= 4 ? p.raw('verbo_zebra') : d >= 3 ? p.raw('verbo_goleada') : d === 2 ? p.raw('verbo_vitoria') : p.raw('verbo_sufoco');
  return `${up(w)} ${verb} ${up(l)}: ${Math.max(hg, ag)}×${Math.min(hg, ag)}`;
}
