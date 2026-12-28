import { describe, expect, it } from 'vitest';
import { parseAllTransfers, playerLabel, reforcosBody, shortPos } from './reforcos.js';

describe('reforços', () => {
  it('posição resumida', () => {
    expect(shortPos('<acronym title="x">D,MD,M(D)</acronym>')).toBe('LAT');
    expect(shortPos('D(C)')).toBe('ZAG');
    expect(shortPos('D,MD,M(C)')).toBe('VOL');
    expect(shortPos('MA(DEC),A(DE)')).toBe('PNT');
    expect(shortPos('M,MA(C)')).toBe('MEI');
    expect(shortPos('A(C)')).toBe('ATA');
    expect(shortPos('G')).toBe('GOL');
  });
  it('nome do jogador', () => {
    expect(playerLabel('V.OSIMHEN')).toBe('Osimhen');
    expect(playerLabel('C.RONALDO')).toBe('C. Ronaldo');
    expect(playerLabel('S.MILINKOVIĆ-SAVIĆ')).toBe('Milinković-Savić');
    expect(playerLabel('G.DE ARRASCAETA')).toBe('De Arrascaeta');
  });
  it('lê a lista do SM e monta o post', () => {
    const rows = parseAllTransfers({ Transfers: [
      { TransferID: '1', PlayerName: 'M.OLISE', PlayerRating: '95', ClubToID: '10', ClubToName: 'Arsenal', ClubFromID: '20', ClubFromName: 'Bayern', Amount: 0, Value: 56e6, Status: 9, AcceptDate: 'Dec 27', PositionDis: 'MA(DC),A(D)', PlayerOffer1Name: 'B.SAKA', PlayerOffer2Name: 'K.HAVERTZ' },
      { TransferID: '2', PlayerName: 'X.Y', Status: 1 },
    ] }, new Date('2026-12-28T12:00:00Z'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sm_ref: 'at:1', status: 'concluida', offers: ['B.SAKA', 'K.HAVERTZ'], deal_date: '2026-12-27' });
    const body = reforcosBody([
      { smId: '10', name: 'Arsenal', division: '2', coach: { id: 'c', name: 'Rafael' }, departures: 0, spent: 0, arrivals: [{ id: 'at:1', player: 'M.OLISE', label: 'Olise', pos: 'PNT', rating: 95, age: 25, from: 'Bayern', fromLeague: true, fee: 0, value: 56e6, offers: ['Saka', 'Havertz'], status: 'concluida', disputed: false, date: '2026-12-27' }] },
      { smId: '11', name: 'Chelsea', division: '2', coach: null, departures: 0, spent: 0, arrivals: [] },
    ], { division: '2', compName: 'Europa League', mode: 'completo', tags: true, from: '2026-12-26', to: '2026-12-28', vote: true });
    expect(body).toContain('*Arsenal* (@Rafael) — 1 reforço');
    expect(body).toContain('• Olise (PNT, 95) — Bayern · troca por Saka + Havertz');
    expect(body).toContain('Ainda sem reforço: *Chelsea* (sem técnico)');
    expect(body).toContain('Mercado de 26/12 a 28/12');
  });
});
