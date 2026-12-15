import { describe, expect, it } from 'vitest';
import { dealStatus, hookLines, leagueLink, marketBody, parseMarketTable } from './mercadoBola.js';

const html = `<h2>Mercado</h2><table><thead><tr><th>Jogador</th><th>Clube</th><th>Clube interessado</th><th>Status</th></tr></thead>
<tbody><tr><td><strong>Carrascal</strong></td><td>Flamengo</td><td>Krasnodar</td><td>Interessado</td></tr>
<tr><td>Keno</td><td>Coritiba</td><td>Fluminense</td><td>Fechado</td></tr>
<tr><td>Bustos</td><td>Coritiba</td><td>Sem clube</td><td>Livre</td></tr>
<tr><td>Thiago Mendes</td><td>Vasco</td><td>Al-Ettifaq</td><td>Proposta recusada</td></tr>
<tr><td>Julián Álvarez</td><td>Atlético de Madrid</td><td>Barcelona</td><td>Em negociação</td></tr></tbody></table>`;

describe('mercado da bola', () => {
  it('lê a tabela e classifica a situação', () => {
    const d = parseMarketTable(html);
    expect(d.map((x) => [x.player, x.from, x.to, x.status])).toEqual([
      ['Carrascal', 'Flamengo', 'Krasnodar', 'interesse'],
      ['Keno', 'Coritiba', 'Fluminense', 'fechado'],
      ['Bustos', 'Coritiba', null, 'livre'],
      ['Thiago Mendes', 'Vasco', 'Al-Ettifaq', 'melou'],
      ['Julián Álvarez', 'Atlético de Madrid', 'Barcelona', 'negociando'],
    ]);
    expect(dealStatus('Cancelado')).toBe('melou');
    expect(dealStatus('Renovou contrato')).toBe('renovou');
  });
  it('cruza com a liga: jogador no elenco e clube com o mesmo nome', () => {
    const roster = [{ name: 'Julián Álvarez', smClubId: '9', clubName: 'Arsenal' }, { name: 'Richard Ríos', smClubId: '8', clubName: 'Chelsea' }];
    const clubs = [{ smClubId: '1', name: 'Barcelona' }];
    const coach = (id: string) => ({ '1': 'Jeff', '9': 'Gui' })[id] ?? null;
    const l = leagueLink({ player: 'Julián Álvarez', from_club: 'Atlético de Madrid', to_club: 'Barcelona' }, roster, clubs, coach);
    expect(l.players.map((p) => p.coach)).toEqual(['Gui']);
    expect(l.clubs).toEqual([{ side: 'to', club: 'Barcelona', smClubId: '1', coach: 'Jeff' }]);
    expect(leagueLink({ player: 'Richard', from_club: 'Coritiba', to_club: null }, roster, clubs, coach).players).toEqual([]);
    expect(leagueLink({ player: 'Álvarez', from_club: 'River', to_club: null }, roster, clubs, coach).players).toEqual([]);
    const rows = [{ player: 'Julián Álvarez', from_club: 'Atlético de Madrid', to_club: 'Barcelona', status: 'negociando' as const, link: l }];
    const hooks = hookLines(rows, (c) => `@${c}`);
    expect(hooks.join('\n')).toContain('@Gui');
    expect(hooks.join('\n')).toContain('@Jeff');
    const body = marketBody(rows, hooks, [{ name: '365Scores', url: 'https://x' }]);
    expect(body).toContain('🤝 *Julián Álvarez* · Atlético de Madrid → Barcelona _(negociando)_');
    expect(body).toContain('Fonte: 365Scores');
  });
});
