import { matchClubs, parseNewsSitemap } from '@sm/core';
import { describe, expect, it } from 'vitest';
import { linksOf, newsBody, newsQuestions } from './uefaNews.js';

const XML = `<?xml version="1.0"?><urlset xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"><url><loc>https://pt.uefa.com/uefachampionsleague/news/02aa--kane-vence/</loc><image:image><image:loc>https://img/x.jpg</image:loc></image:image><news:news><news:publication><news:name>UEFA</news:name></news:publication><news:publication_date>2026-10-26T23:37:00Z</news:publication_date><news:title>Kane vence a Bola de Ouro &amp; o Bayern festeja</news:title><news:keywords>Bayern München, Harry Kane</news:keywords></news:news></url><url><loc>https://pt.uefa.com/uefachampionsleague/news/02aa--kane-vence/</loc><news:news><news:title>dup</news:title></news:news></url><url><loc>https://pt.uefa.com/uefaeuropaleague/news/0231--golos/</loc><news:news><news:publication_date>2027-05-31T23:00:00Z</news:publication_date><news:title>Golos mais rápidos na Europa League</news:title></news:news></url></urlset>`;
const CLUBS = [
  { smClubId: '1', name: 'Bayern de Munique' }, { smClubId: '2', name: 'Inter de Milão' }, { smClubId: '3', name: 'Milan' },
  { smClubId: '4', name: 'Como' }, { smClubId: '5', name: 'Paris Saint-Germain' }, { smClubId: '6', name: 'Manchester City' }, { smClubId: '7', name: 'Atlético de Madrid' },
];

describe('notícias UEFA', () => {
  it('lê o sitemap de notícias, sem repetir e filtrando a competição', () => {
    const ucl = parseNewsSitemap(XML, '/uefachampionsleague/');
    expect(ucl).toHaveLength(1);
    expect(ucl[0]!.title).toBe('Kane vence a Bola de Ouro & o Bayern festeja');
    expect(ucl[0]!.keywords).toContain('Harry Kane');
    expect(parseNewsSitemap(XML, '/uefaeuropaleague/')[0]!.title).toContain('Europa League');
  });

  it('liga a notícia aos clubes da liga pelo nome que a imprensa usa', () => {
    const ids = (t: string, k?: string) => matchClubs(t, k, CLUBS).map((m) => m.smClubId).sort();
    expect(ids('Kane decide e o Bayern vence')).toEqual(['1']);
    expect(ids('Inter bate o Milan no dérbi')).toEqual(['2', '3']);
    expect(ids('Como o PSG virou o jogo')).toEqual(['5']); // "Como" no início da frase não é o clube
    expect(ids('Fàbregas e o Como sonham alto')).toEqual(['4']);
    expect(ids('Man City e Atlético empatam')).toEqual(['6', '7']);
  });

  it('monta o post com clube, técnico e uma pergunta por técnico sem repetir', () => {
    const coaches = new Map([['1', { id: 'c1', name: 'Lucas Pereira' }], ['2', { id: 'c2', name: 'Tavinho' }]]);
    const links = linksOf({ clubs: [{ smClubId: '2', club: 'Inter de Milão' }], matches: [{ player: 'Harry Kane', smClubId: '1', club: 'Bayern de Munique' }] }, coaches, new Map([['1', '2'], ['2', '1']]));
    expect(links.map((l) => l.coach)).toEqual(['Tavinho', 'Lucas Pereira']);
    const qs = newsQuestions('n1', links);
    expect(new Set(qs.map((q) => q.text)).size).toBe(2);
    expect(qs[1]!.text).toContain('Harry Kane');
    const body = newsBody('ucl', 'Kane vence', 'https://pt.uefa.com/x', links, qs, 'tecnicos');
    expect(body).toContain('CHAMPIONS LEAGUE · VIDA REAL');
    expect(body).toContain('*Bayern de Munique* · @Lucas Pereira _(2ª divisão · Europa League)_');
    expect(body).toContain('🎙️ @Tavinho, ');
    expect(body).toContain('Fonte: UEFA.com');
  });
});
