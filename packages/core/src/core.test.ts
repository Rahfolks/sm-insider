import { describe, expect, it } from 'vitest';
import { buildPapo, zonedToUtc } from './papo.js';
import { memeIdeas } from './memefab.js';
import { matchClub, parseMarket, premium } from './mercado.js';
import { payload } from './fixture.test-data.js';
import { parseSnapshot, extractContacts, SnapshotError } from './snapshot.js';
import { powerRankingWithDelta, biggestUpset, nextRound, lastPlayedRound, bestRated, positionDelta } from './stats.js';
import { generate } from './generators.js';
import { canPublish, dedupeKey } from './guards.js';
import { dueRules, autopilotAction } from './autopilot.js';

const league = parseSnapshot(payload, 468069);
const d1 = league.divisions[0]!;

describe('snapshot', () => {
  it('lê divisões, tabela, jogos e jogadores no formato da extensão', () => {
    expect(league.divisions.map((d) => d.name)).toEqual(['Divisão 1']);
    expect(d1.standings[0]).toMatchObject({ name: 'Arsenal', points: 21, played: 8 });
    expect(d1.matches).toHaveLength(5);
    expect(d1.players[0]?.smClubId).toBe('92072016');
  });
  it('converte forma 3/1/0 em V/E/D, do mais antigo ao mais recente', () => {
    expect(d1.standings[0]!.form).toEqual(['V', 'D', 'V', 'V', 'V', 'V']);
  });
  it('não expõe telefones na visão da liga', () => {
    expect(JSON.stringify(league)).not.toContain('90000');
    expect(league.coaches.find((c) => c.name === 'Rafa')?.smClubId).toBe('92072016');
    expect(extractContacts(payload)).toHaveLength(2);
  });
  it('falha com mensagem clara quando o game world não existe', () => {
    expect(() => parseSnapshot(payload, 1)).toThrow(SnapshotError);
  });
  it('converte minuto de gol em número', () => {
    expect(d1.matches[0]!.goals[0]!.minute).toBe(43);
  });
});

describe('estatísticas', () => {
  it('identifica a última e a próxima rodada', () => {
    expect(lastPlayedRound(d1)).toBe(8);
    expect(nextRound(d1)).toBe(9);
  });
  it('calcula Power Ranking com variação em relação à tabela anterior', () => {
    const pr = powerRankingWithDelta(d1);
    expect(pr[0]!.row.name).toBe('Arsenal');
    expect(pr.every((e) => e.delta !== null)).toBe(true);
  });
  it('acha a zebra: Chelsea (4º) venceu o Arsenal (1º)', () => {
    const up = biggestUpset(d1, 8);
    expect(up?.match.smId).toBe('379319070');
    expect(up?.gap).toBe(3);
  });
  it('ignora jogador com poucos jogos na melhor média', () => {
    expect(bestRated(d1.players)?.name).toBe('Lautaro MARTÍNEZ');
  });
  it('variação de posição usa o snapshot anterior', () => {
    expect(positionDelta(d1, '92072036')).toBe(0);
  });
});

describe('geradores', () => {
  it('Cara a Cara faz perguntas para os dois treinadores, com nome quando vinculado', () => {
    const r = generate(league, 'cara_a_cara', { matchId: '379319077' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.keys(r.questions ?? {})).toEqual(['@Rafa', 'técnico do Internazionale']);
    expect(r.missing.map((m) => m.key)).toContain('coach');
    expect(r.body).not.toMatch(/NaN|undefined|\{\w+\}/);
    const [qa, qb] = Object.values(r.questions ?? {}).map((x) => x[0]!);
    expect(qa).toMatch(/^@Rafa, /);
    expect(qb).toMatch(/^Técnico do Internazionale, /);
    expect(qa).not.toBe(qb);
  });

  it('Cara a Cara pós-jogo e direito de resposta (só com fala real)', () => {
    const div = league.divisions[0]!;
    const played = div.matches.filter((m) => m.played);
    for (const m of played) {
      const r = generate(league, 'cara_a_cara', { matchId: m.smId, mode: 'pos' });
      expect(r.ok, m.smId).toBe(true);
      if (!r.ok) continue;
      expect(r.body).toContain('PÓS-JOGO');
      expect(r.body).not.toMatch(/NaN|undefined|\{\w+\}/);
      const qs = Object.values(r.questions ?? {}).map((x) => x[0]!);
      expect(qs[0]).not.toBe(qs[1]);
      // só os dois técnicos do confronto podem ser marcados
      const tags = (r.body.match(/@[\p{L} ]+?(?=,|:|\.|\s{2}|$)/gu) ?? []).map((t) => t.trim());
      const allowed = league.coaches.filter((c) => c.smClubId === m.homeId || c.smClubId === m.awayId).map((c) => `@${c.name}`);
      for (const t of tags) expect(allowed).toContain(t);
    }
    const m = played[0]!;
    const none = generate(league, 'cara_a_cara', { matchId: m.smId, mode: 'resposta' });
    expect(none.ok).toBe(false);
    const said = generate(league, 'cara_a_cara', { matchId: m.smId, mode: 'resposta', duelQuotes: [{ id: '9', smClubId: m.awayId, text: 'Esse jogo tá no bolso', at: '2026-11-01T12:00:00Z' }] });
    expect(said.ok).toBe(true);
    if (said.ok) {
      expect(said.body).toContain('Esse jogo tá no bolso');
      expect(said.body).toContain('DIREITO DE RESPOSTA');
    }
    expect(generate(league, 'cara_a_cara', { matchId: m.smId, mode: 'pre' }).ok).toBe(false);
  });
  it('todos os programas com dados geram texto sem NaN/undefined', () => {
    for (const k of ['craques_bagres', 'jornal_da_rodada', 'manchetes', 'memes', 'resultados', 'previa', 'power_ranking', 'sem_filtro', 'cadeira_quente', 'bolao_insider', 'raio_x', 'craque']) {
      const r = generate(league, k, { division: 'Divisão 1' });
      expect(r.ok, k).toBe(true);
      if (r.ok) expect(r.title + r.body, k).not.toMatch(/NaN|undefined|null/);
    }
    const res = generate(league, 'resultados', { division: 'Divisão 1' });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.body).toMatch(/×/);
    const m = generate(league, 'microfone_aberto', { division: '*' });
    expect(m.ok).toBe(true);
  });
  it('recusa programas sem dados em vez de inventar', () => {
    for (const k of ['selecao_da_rodada', 'mercado_da_bola', 'giro_europeu', 'central_das_copas', 'tomou_uma_facada']) {
      const r = generate(league, k, { division: 'Divisão 1' });
      expect(r.ok, k).toBe(false);
      expect(r.missing.length, k).toBeGreaterThan(0);
    }
  });
  it('Resenha exige ao menos 2 falas', () => {
    expect(generate(league, 'resenha_da_rodada', { quotes: [{ coach: 'A', club: 'X', text: 'oi' }] }).ok).toBe(false);
    expect(generate(league, 'resenha_da_rodada', { quotes: [{ coach: 'A', club: 'X', text: 'oi' }, { coach: 'B', club: 'Y', text: 'olá' }] }).ok).toBe(true);
  });
  it('divisão inexistente vira erro explícito', () => {
    const r = generate(league, 'power_ranking', { division: 'Divisão 9' });
    expect(r.ok).toBe(false);
  });
});

describe('travas de envio', () => {
  const base = {
    group: { leagueId: 'L', kind: 'test' as const, allowed: true, jid: '123@g.us', name: 'La Liga' },
    content: { leagueId: 'L', status: 'approved' as const },
    mode: 'live' as const,
    allowOfficialSend: false,
    sentToday: 0,
    maxPerDay: 6,
    killSwitch: false,
  };
  it('libera grupo de teste com conteúdo aprovado', () => expect(canPublish(base).ok).toBe(true));
  it('bloqueia rascunho', () => expect(canPublish({ ...base, content: { leagueId: 'L', status: 'draft' } })).toMatchObject({ code: 'not_approved' }));
  it('bloqueia oficial durante homologação', () => expect(canPublish({ ...base, group: { ...base.group, kind: 'official' } })).toMatchObject({ code: 'official_locked' }));
  it('permite simulação no oficial (não envia nada)', () => expect(canPublish({ ...base, mode: 'simulation', group: { ...base.group, kind: 'official' } }).ok).toBe(true));
  it('bloqueia envio real sem o número no grupo', () => expect(canPublish({ ...base, group: { ...base.group, jid: null } })).toMatchObject({ code: 'no_jid' }));
  it('respeita limite diário e kill switch', () => {
    expect(canPublish({ ...base, sentToday: 6 })).toMatchObject({ code: 'rate_limit' });
    expect(canPublish({ ...base, killSwitch: true })).toMatchObject({ code: 'kill_switch' });
  });
  it('dedupe por conteúdo, grupo e versão', () => expect(dedupeKey('c', 'g', 2)).toBe('c:g:v2'));
});

describe('autopilot', () => {
  it('desativado nunca publica', () => {
    expect(autopilotAction('off')).toBe('skip');
    expect(autopilotAction('awaiting_approval')).toBe('draft');
  });
  it('acha regras vencidas no fuso de São Paulo', () => {
    // 2026-12-07 é segunda-feira; 13:05 UTC = 10:05 em São Paulo
    const now = new Date('2026-12-07T13:05:00Z');
    const rules = [{ weekday: 1, run_at: '10:00' }, { weekday: 1, run_at: '11:00' }, { weekday: 2, run_at: '10:00' }];
    expect(dueRules(rules, now, 'America/Sao_Paulo')).toHaveLength(1);
  });
});

describe('zoeira', () => {
  it('provoca nos programas da rodada e não repete frases recentes', () => {
    const a = generate(league, 'resultados', { division: 'Divisão 1', seed: 7 });
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(a.body).toMatch(/💬/);
    const used = a.data.phrases as string[];
    expect(used.length).toBeGreaterThan(0);
    const b = generate(league, 'resultados', { division: 'Divisão 1', seed: 7, avoid: used });
    if (!b.ok) throw new Error('b');
    const again = (b.data.phrases as string[]).filter((x) => used.includes(x));
    expect(again.length).toBeLessThan(used.length);
  });
  it('pós-jogo de um confronto encerrado pergunta aos dois técnicos', () => {
    const m = league.divisions.flatMap((d) => d.matches).find((x) => x.played)!;
    const r = generate(league, 'pos_jogo', { matchId: m.smId, seed: 2 });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.body.match(/❓/g) ?? []).length).toBe(2);
    const future = league.divisions.flatMap((d) => d.matches).find((x) => !x.played);
    if (future) expect(generate(league, 'pos_jogo', { matchId: future.smId }).ok).toBe(false);
  });
  it('jornal, manchetes e memes sem placeholders soltos', () => {
    for (const k of ['jornal_da_rodada', 'manchetes', 'memes', 'craques_bagres']) {
      const r = generate(league, k, { division: '*', seed: 3 });
      expect(r.ok, k).toBe(true);
      if (r.ok) expect(r.body, k).not.toMatch(/\{\w+\}|undefined|NaN/);
    }
  });
});

describe('resenha do dia', () => {
  it('monta a pauta com horários, marcações e sem placeholders', () => {
    const r = buildPapo(league, { seed: 5, today: '2026-12-05' });
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.items.length).toBeLessThanOrEqual(3);
    for (const it of r.items) {
      expect(it.slot).toMatch(/^\d\d:\d\d$/);
      expect(it.text).not.toMatch(/\{\w+\}|undefined|NaN/);
      if (it.poll) expect(it.poll.options.length).toBeGreaterThanOrEqual(2);
    }
    expect(new Set(r.items.map((i) => i.kind)).size).toBe(r.items.length);
    const again = buildPapo(league, { seed: 5, today: '2026-12-05', avoid: r.phrases });
    expect(again.phrases.filter((x) => r.phrases.includes(x)).length).toBeLessThan(r.phrases.length || 1);
  });
});

describe('fuso', () => {
  it('10:30 em São Paulo é 13:30 UTC', () => {
    expect(zonedToUtc('2026-12-07', '10:30', 'America/Sao_Paulo').toISOString()).toBe('2026-12-07T13:30:00.000Z');
  });
});

describe('mercado', () => {
  const clubs = league.divisions.flatMap((d) => d.standings.map((r) => ({ smClubId: r.smClubId, name: r.name })));
  const any = clubs[0]!;
  it('casa nomes do jogo com os clubes da liga', () => {
    expect(matchClub(any.name, clubs)).toBe(any.smClubId);
    expect(matchClub('Clube Que Nao Existe FC', clubs)).toBeNull();
  });
  it('mercado, facada e coletiva com dados reais e sem placeholders', () => {
    const market = { autoMarket: { [league.gameWorldId]: [
      { id: '1', name: 'E.PALACIOS', from: 'Ipswich Town', to: any.name, age: 28, rating: 91, value: 15552000, amount: 18377798, offers: [], status: 9, date: 'Dec 2' },
      { id: '2', name: 'M.OLISE', from: 'Fora da Liga', to: any.name, age: 24, rating: 95, value: 56000000, amount: 6000000, offers: [], status: 9, date: 'Dec 1' },
      { id: '3', name: 'X.ALHEIO', from: 'A', to: 'B', status: 9 },
    ] } };
    const transfers = parseMarket(market, league.gameWorldId, league);
    expect(transfers).toHaveLength(2);
    expect(transfers[0]!.player).toBe('E. Palacios');
    expect(premium(transfers[0]!)).toBe(18);
    const L = { ...league, transfers };
    for (const [k, sc] of [['mercado_da_bola', { club: any.smClubId }], ['mercado_da_bola', {}], ['tomou_uma_facada', {}], ['coletiva', { club: any.smClubId }]] as const) {
      const r = generate(L, k, { ...sc, seed: 4 });
      expect(r.ok, k).toBe(true);
      if (r.ok) expect(r.body, k).not.toMatch(/\{\w+\}|undefined|NaN/);
    }
    expect(generate(league, 'mercado_da_bola', {}).ok).toBe(false);
  });
});

describe('fábrica de memes', () => {
  it('gera ideias com texto, legenda e cena sem placeholders', () => {
    const r = memeIdeas(league, { seed: 3 });
    expect(r.ideas.length).toBeGreaterThan(0);
    for (const i of r.ideas) {
      for (const t of [i.top, i.bottom, i.caption, i.scene, i.legenda]) expect(t).not.toMatch(/\{\w+\}|undefined|NaN/);
      if (i.format === 'comparacao' || i.format === 'duas' || i.format === 'lado') expect(i.scene2).toBeTruthy();
      if (i.format !== 'lado') expect(i.top).toBe(i.top.toLocaleUpperCase('pt-BR'));
      expect(i.legenda).not.toMatch(/\{\w+\}/);
      expect(i.quadro).toBeTruthy();
    }
  });

  it('muda o texto conforme o nível e não repete placeholders em nenhum nível', () => {
    for (const level of ['leve', 'provocativo', 'pesada'] as const) {
      for (let seed = 1; seed < 12; seed++) {
        const r = memeIdeas(league, { seed, level });
        for (const i of r.ideas) for (const t of [i.legenda, i.top, i.bottom, i.caption]) expect(t).not.toMatch(/\{\w+\}|undefined|NaN/);
        expect(r.phrases.some((x) => x.includes(`_${level}:`))).toBe(true);
      }
    }
  });

  it('distribui entre os técnicos e joga para o fim o que já virou meme', () => {
    const base = memeIdeas(league, { seed: 5 });
    const top = base.ideas[0]!;
    const again = memeIdeas(league, { seed: 5, doneIds: [top.id] });
    expect(again.ideas.find((i) => i.id === top.id)?.done ?? true).toBe(true);
    expect(again.ideas[0]!.id).not.toBe(top.id);
    const counts = new Map<string, number>();
    for (const i of base.ideas) counts.set(i.clubId ?? i.id, (counts.get(i.clubId ?? i.id) ?? 0) + 1);
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(2);
  });

  it('transforma a fala de um técnico antes de uma derrota em Falou e Não Bancou / Envelheceu Mal', () => {
    const loser = league.divisions.flatMap((d) => d.matches).find((m) => m.played && m.date && m.homeGoals !== m.awayGoals)!;
    const lost = (loser.homeGoals ?? 0) < (loser.awayGoals ?? 0) ? loser.homeId : loser.awayId;
    const day = new Date(new Date(loser.date!).getTime() - 86400000).toISOString();
    const a = memeIdeas(league, { seed: 2, quotes: [{ id: 'q1', coach: 'X', smClubId: lost, text: 'semana que vem a gente amassa', at: day }], max: 50 });
    const i = a.ideas.find((x) => x.id.endsWith(':q1'))!;
    expect(i).toBeTruthy();
    expect(['envelheceu_mal', 'falou_nao_bancou']).toContain(i.quadro);
    expect(i.legenda).toContain('semana que vem a gente amassa');
  });
});

describe('técnico novo não herda jogos do anterior', () => {
  it('who() só marca o técnico atual em jogos do período dele', async () => {
    const { who } = await import('./zoeira.js');
    const lv = { divisions: [], coaches: [{ name: 'João Marcelo', club: 'AC Milan', smClubId: '1', since: '2026-12-09' }] } as unknown as Parameters<typeof who>[0];
    expect(who(lv, '1', 'AC Milan')).toBe('@João Marcelo');
    expect(who(lv, '1', 'AC Milan', '2026-12-10')).toBe('@João Marcelo');
    expect(who(lv, '1', 'AC Milan', '2026-12-07')).toBe('técnico do AC Milan');
  });
});

describe('Radar da Rodada', () => {
  it('pontua cada jogo com motivos explicados e ordena do maior potencial para o menor', async () => {
    const { roundRadar } = await import('./radar.js');
    const divs = roundRadar(league);
    const items = divs.flatMap((d) => d.items);
    expect(items.length).toBeGreaterThan(0);
    for (const d of divs) for (let i = 1; i < d.items.length; i++) expect(d.items[i - 1]!.potential).toBeGreaterThanOrEqual(d.items[i]!.potential);
    for (const it of items) {
      expect(it.potential).toBeGreaterThanOrEqual(5);
      expect(it.potential).toBeLessThanOrEqual(100);
      expect(it.potential).toBe(Math.min(100, Math.max(5, 5 + it.reasons.reduce((a, r) => a + r.pts, 0))));
      expect(it.recommended[0]!.program).toBe('cara_a_cara');
      expect(it.headline + it.summary).not.toMatch(/NaN|undefined|null/);
    }
    const next = roundRadar(league, { which: 'next' }).flatMap((d) => d.items);
    for (const it of next) expect(it.recommended[0]!.mode).toBe('pre');
  });
});

describe('Central da Zoeira (formatos do mesmo motor)', () => {
  const keys = ['deu_zebra', 'virou_passeio', 'crise_fc', 'var_da_resenha', 'plantao_da_zoeira', 'estacionou_o_onibus', 'desaparecidos_fc', 'opiniao_impopular'];
  it('gera sem placeholder ou explica o que falta; nunca inventa', () => {
    for (const k of keys)
      for (let seed = 1; seed < 6; seed++) {
        const r = generate(league, k, { division: '*', seed });
        if (r.ok) expect(r.title + r.body, k).not.toMatch(/NaN|undefined|null|\{\w+\}/);
        else expect(r.reason.length, k).toBeGreaterThan(10);
      }
  });
  it('Plantão se declara ficção; VAR só existe com fala real; Professor Pardal não inventa tática', () => {
    const p = generate(league, 'plantao_da_zoeira', { division: '*' });
    if (p.ok) expect(p.body).toMatch(/fictícias/);
    expect(generate(league, 'var_da_resenha', {}).ok).toBe(false);
    expect(generate(league, 'professor_pardal', { division: '*' }).ok).toBe(false);
    const op = generate(league, 'opiniao_impopular', { division: '*' });
    if (op.ok) expect(op.poll?.options).toEqual(['Concordo', 'Discordo', 'Depende']);
  });
});

describe('Futebol real × liga', () => {
  it('lê RSS e Atom', async () => {
    const { parseFeed, isFeed } = await import('./news.js');
    const rss = '<?xml version="1.0"?><rss><channel><item><title><![CDATA[Vini Jr marca dois]]></title><link>https://x.com/a</link><pubDate>Tue, 08 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>';
    expect(isFeed(rss)).toBe(true);
    expect(parseFeed(rss)).toEqual([{ url: 'https://x.com/a', title: 'Vini Jr marca dois', published: '2026-12-08T10:00:00.000Z', image: null }]);
    const atom = '<feed><entry><title>Haaland faz hat-trick</title><link href="https://y.com/b"/><updated>2026-12-08T10:00:00Z</updated></entry></feed>';
    expect(parseFeed(atom)[0]!.url).toBe('https://y.com/b');
  });
  it('pega manchetes do HTML e ignora menus', async () => {
    const { extractHeadlines } = await import('./news.js');
    const html = '<a href="/futebol/">Futebol</a><a href="https://www.espn.com.br/futebol/palmeiras/artigo/_/id/1/barboza-revela-mal-estar">Barboza revela mal-estar no vestiário do Palmeiras antes do jogo</a><a href="https://outro.com/x/y/z">Link de outro site com texto bem comprido aqui</a>';
    const h = extractHeadlines(html, 'https://www.espn.com.br/futebol/');
    expect(h.map((x) => x.title)).toEqual(['Barboza revela mal-estar no vestiário do Palmeiras antes do jogo']);
  });
  it('respeita o robots.txt', async () => {
    const { robotsAllows } = await import('./news.js');
    const r = 'User-agent: *\nDisallow: /admin\nAllow: /admin/public\n\nUser-agent: GPTBot\nDisallow: /';
    expect(robotsAllows(r, '/futebol/')).toBe(true);
    expect(robotsAllows(r, '/admin/x')).toBe(false);
    expect(robotsAllows(r, '/admin/public/x')).toBe(true);
    expect(robotsAllows('User-agent: *\nDisallow: /', '/futebol/')).toBe(false);
  });
  it('acha jogadores da liga pelo nome completo ou sobrenome único, sem falso positivo de sobrenome comum', async () => {
    const { matchPlayers } = await import('./news.js');
    const roster = [
      { name: 'Erling Haaland', smClubId: '1', clubName: 'Arsenal' },
      { name: 'Vinícius Júnior', smClubId: '2', clubName: 'Chelsea' },
      { name: 'Thiago Silva', smClubId: '3', clubName: 'Bayern' },
      { name: 'Lucas Silva', smClubId: '4', clubName: 'Inter' },
    ];
    expect(matchPlayers('Haaland faz três e lidera a artilharia', roster).map((m) => m.player)).toEqual(['Erling Haaland']);
    expect(matchPlayers('Vinicius Junior fica no banco do Real', roster).map((m) => m.by)).toEqual(['nome']);
    expect(matchPlayers('Silva renova contrato', roster)).toEqual([]);
    expect(matchPlayers('Thiago Silva renova contrato', roster).map((m) => m.player)).toEqual(['Thiago Silva']);
  });
  it('gera o quadro com fonte, data e link, e avisa que não muda rating', () => {
    const n = [{ title: 'Haaland faz três', url: 'https://x.com/a', source: 'ESPN', published: '2026-12-08T10:00:00Z', matches: [{ player: 'Erling Haaland', smClubId: league.divisions[0]!.standings[0]!.smClubId, club: league.divisions[0]!.standings[0]!.name }] }];
    const r = generate(league, 'giro_europeu', { news: n });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.body).toContain('https://x.com/a');
      expect(r.body).toContain('ESPN');
      expect(r.body).toMatch(/Não muda rating/);
    }
    expect(generate(league, 'giro_europeu', {}).ok).toBe(false);
  });
});

describe('cruzamento: nomes ambíguos', () => {
  it('"Ronaldo" sozinho não vira Cristiano Ronaldo; nome único (Raphinha) continua valendo', async () => {
    const { matchPlayers } = await import('./news.js');
    const roster = [{ name: 'Cristiano RONALDO', smClubId: '1', clubName: 'Barcelona' }, { name: 'RAPHINHA', smClubId: '2', clubName: 'Arsenal' }];
    expect(matchPlayers('Ronaldo Fenômeno elogia seleção', roster)).toEqual([]);
    expect(matchPlayers('Cristiano Ronaldo marca de novo', roster).map((m) => m.by)).toEqual(['nome']);
    expect(matchPlayers('Raphinha decide clássico na Espanha', roster).map((m) => m.player)).toEqual(['RAPHINHA']);
  });
});

describe('miniaturas das manchetes', () => {
  it('junta a foto e o título que apontam para a mesma matéria', async () => {
    const { extractHeadlines } = await import('./news.js');
    const html = '<a href="/futebol/artigo/_/id/1/city-e-chelsea-empatam-por-3-a-3"><img data-src="https://a.espncdn.com/x.jpg"></a><a href="/futebol/artigo/_/id/1/city-e-chelsea-empatam-por-3-a-3">Com o VAR como protagonista, City e Chelsea empatam por 3 a 3</a>';
    const h = extractHeadlines(html, 'https://www.espn.com.br/futebol/');
    expect(h[0]!.image).toBe('https://a.espncdn.com/x.jpg');
  });
});
