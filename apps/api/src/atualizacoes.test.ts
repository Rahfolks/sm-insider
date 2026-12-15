import { describe, expect, it } from 'vitest';
import { detectChanges } from './capture.js';
import { groupUpdates, type Upd } from './atualizacoes.js';

describe('atualização dos jogadores', () => {
  it('detecta nota, valor relevante e troca de clube; ignora jogador novo e valor pequeno', () => {
    const before = new Map([
      [1, { rating: 88, value: 50_000_000, club: 'A' }],
      [2, { rating: 80, value: 1_000_000, club: 'A' }],
      [3, { rating: 75, value: 2_000_000, club: 'A' }],
    ]);
    const rows = [
      { sm_player_id: 1, name: 'X', club_id: 'A', sm_rating: 90, value: 52_000_000 },
      { sm_player_id: 2, name: 'Y', club_id: 'B', sm_rating: 80, value: 1_050_000 },
      { sm_player_id: 3, name: 'Z', club_id: 'A', sm_rating: 75, value: 3_000_000 },
      { sm_player_id: 4, name: 'Novo', club_id: 'A', sm_rating: 70, value: 1 },
    ];
    const c = detectChanges(rows, before, new Map());
    expect(c.map((x) => `${x.sm_player_id}:${x.kind}`).sort()).toEqual(['1:rating', '2:club', '3:value']);
    expect(c.find((x) => x.kind === 'rating')).toMatchObject({ old_value: 88, new_value: 90 });
  });
  it('ordena pelos maiores movimentos e acha o técnico que mais ganhou', () => {
    const U = (o: Partial<Upd>): Upd => ({ id: Math.random().toString(), smPlayerId: 1, name: 'n', kind: 'rating', old: 80, new: 81, club: 'c', smClubId: '1', coach: 'A', oldClub: null, oldSmClubId: null, oldCoach: null, at: '', posted: false, ...o });
    const g = groupUpdates([U({ new: 81 }), U({ new: 84, coach: 'B' }), U({ new: 82 }), U({ new: 78, coach: 'C' })]);
    expect(g.up.map((x) => x.new)).toEqual([84, 82, 81]);
    expect(g.down).toHaveLength(1);
    expect(g.bestCoach).toEqual(['A', 2]);
  });
});
