import { describe, expect, it } from 'vitest';
import { artworkSvg } from './art.js';
import { clubesBody, parseClubList, splitPolls } from './clubesEnquete.js';

const LISTA = `🇮🇹 *Itália* \n1\\. Milan\n2\\. Roma\n3\\. Atalanta\n4\\. Lazio\n5\\. Como\n\n🇪🇸 *Espanha*\n6\\. Athletic Bilbao \n7\\. Real Betis\n8\\. Real Sociedad\n\n🏴 *Inglaterra*\n 9\\. Newcastle \n10\\. Brighton \n11\\. Crystal Palace \n12\\. Bournemouth \n\n🇩🇪 *Alemanha*\n13\\. Borussia Dortmund \n14\\. Bayer Leverkusen \n15\\. RB Leipzig`;

describe('enquete dos clubes', () => {
  it('lê a lista colada do WhatsApp (bandeira, asterisco e número escapado)', () => {
    const g = parseClubList(LISTA);
    expect(g.map((x) => x.country)).toEqual(['Itália', 'Espanha', 'Inglaterra', 'Alemanha']);
    expect(g[0]!.clubs).toEqual(['Milan', 'Roma', 'Atalanta', 'Lazio', 'Como']);
    expect(g[3]!.clubs[2]).toBe('RB Leipzig');
  });
  it('divide em enquetes de até 12 sem quebrar país e equilibra o tamanho', () => {
    const p = splitPolls(parseClubList(LISTA));
    expect(p.map((x) => x.reduce((n, g) => n + g.clubs.length, 0))).toEqual([8, 7]);
  });
  it('mensagem numerada e arte gerada', () => {
    const g = parseClubList(LISTA);
    const body = clubesBody('Escolha dos clubes', 'Vocês decidem.', g, 5, 2);
    expect(body).toContain('15. RB Leipzig');
    expect(body).toContain('Vote nas 2 enquetes');
    const svg = artworkSvg({ kind: 'clubes', title: 'x', pick: 5, polls: 2, groups: g } as never);
    expect(svg).toContain('<svg');
  });
});
