/** Fixture no formato real de sm_snapshots.payload (reduzido). */
const row = (id: string, name: string, pos: number, pts: number, games: number, w: number, d: number, l: number, gf: number, ga: number, form: number[]) => ({ id, name, pos, pts, games, wins: w, draws: d, losses: l, gf, ga, form });

export const payload = {
  waGroup: 'ignorado',
  coachRoster: [
    { name: 'Rafa', club: 'Arsenal', contact: '+55 11 90000-0001' },
    { name: 'Beto', club: 'Chelsea', contact: '+55 11 90000-0002' },
    { name: 'Sem Contato', club: 'Bayern', contact: '' },
  ],
  db: {
    '468069': {
      'Divisão 1': {
        currentRound: 9,
        resultDate: '2026-12-03',
        rows: [
          row('92072016', 'Arsenal', 1, 21, 8, 7, 0, 1, 20, 11, [3, 0, 3, 3, 3, 3]),
          row('92072124', 'Internazionale', 2, 17, 8, 5, 2, 1, 15, 6, [3, 1, 3, 0, 3, 1]),
          row('92072406', 'Bayern', 3, 7, 8, 1, 4, 3, 7, 14, [1, 1, 3, 0, 1, 1]),
          row('92072036', 'Chelsea', 4, 7, 8, 2, 1, 5, 9, 15, [0, 3, 0, 0, 1, 3]),
        ],
        history: [
          {
            importedAt: '2026-12-03T01:45:46.056Z',
            rows: [
              row('92072016', 'Arsenal', 1, 18, 7, 6, 0, 1, 16, 11, [3, 3, 0, 3, 3, 3]),
              row('92072124', 'Internazionale', 2, 16, 7, 5, 1, 1, 13, 5, [3, 1, 3, 0, 3, 3]),
              row('92072406', 'Bayern', 3, 6, 7, 1, 3, 3, 6, 13, [0, 1, 1, 3, 0, 1]),
              row('92072036', 'Chelsea', 4, 4, 7, 1, 1, 5, 6, 8, [0, 0, 3, 0, 0, 1]),
            ],
          },
        ],
        results: [
          { id: '379319067', home: 'Chelsea', away: 'Bayern', homeId: '92072036', awayId: '92072406', hs: 1, as: 1, round: 7, date: '2026-11-29', played: true, goals: [{ club: '92072036', name: 'Robert ANDRICH', minute: '43' }] },
          { id: '379319070', home: 'Chelsea', away: 'Arsenal', homeId: '92072036', awayId: '92072016', hs: 3, as: 0, round: 8, date: '2026-12-03', played: true, goals: [] },
          { id: '379319071', home: 'Internazionale', away: 'Bayern', homeId: '92072124', awayId: '92072406', hs: 1, as: 1, round: 8, date: '2026-12-03', played: true, goals: [] },
        ],
        fixtures: [
          { id: '379319077', home: 'Arsenal', away: 'Internazionale', homeId: '92072016', awayId: '92072124', hs: null, as: null, round: 9, date: '2026-12-06', played: false, goals: [] },
          { id: '379319078', home: 'Bayern', away: 'Chelsea', homeId: '92072406', awayId: '92072036', hs: null, as: null, round: 9, date: '2026-12-06', played: false, goals: [] },
        ],
        players: [
          { id: '88100', club: 'Arsenal', name: 'Erling HAALAND', games: 8, goals: 7, rating: 8.71429 },
          { id: '82491', club: 'Internazionale', name: 'Lautaro MARTÍNEZ', games: 8, goals: 6, rating: 9 },
          { id: '1', club: 'Chelsea', name: 'Um JOGO', games: 1, goals: 1, rating: 9.5 },
        ],
      },
    },
  },
};
