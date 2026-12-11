import { matchContext } from './confronto.js';
import { lastPlayedRound } from './stats.js';
import type { LeagueView, Match } from './types.js';
import { who } from './zoeira.js';

/*
 * Craque da Rodada: candidatos escolhidos só com o que foi capturado (gols por jogo).
 * Cada ponto tem motivo explicado; no máximo um jogador por clube; tenta ter as duas divisões.
 */

export interface CraqueCandidate {
  player: string;
  smClubId: string;
  club: string;
  division: string;
  round: number;
  goals: number;
  matchId: string;
  score: string;
  coach: string;
  reasons: string[];
  points: number;
}

function analyse(view: LeagueView, divName: string, m: Match): CraqueCandidate[] {
  const div = view.divisions.find((d) => d.name === divName)!;
  const c = matchContext(view, div, m);
  const byPlayer = new Map<string, { smClubId: string; minutes: Array<number | null> }>();
  for (const g of m.goals) {
    const e = byPlayer.get(`${g.smClubId}|${g.player}`) ?? { smClubId: g.smClubId, minutes: [] };
    e.minutes.push(g.minute);
    byPlayer.set(`${g.smClubId}|${g.player}`, e);
  }
  const hg = m.homeGoals ?? 0;
  const ag = m.awayGoals ?? 0;
  const out: CraqueCandidate[] = [];
  for (const [key, e] of byPlayer) {
    const player = key.split('|').slice(1).join('|');
    const home = e.smClubId === m.homeId;
    const mine = home ? hg : ag;
    const theirs = home ? ag : hg;
    const won = mine > theirs;
    const goals = e.minutes.length;
    const reasons: string[] = [];
    let pts = goals * 3;
    if (goals >= 3) {
      reasons.push(`hat-trick (${goals} gols)`);
      pts += 4;
    } else if (goals === 2) reasons.push('2 gols no jogo');

    if (won && mine - theirs === 1) {
      // gol que fez a diferença: o último gol do vencedor que deixou o placar com 1 de vantagem
      const teamGoals = m.goals.filter((g) => g.smClubId === e.smClubId).sort((a, b) => (a.minute ?? 0) - (b.minute ?? 0));
      const decisive = teamGoals[theirs];
      if (decisive && decisive.player === player) {
        reasons.push(mine === 1 ? 'gol único da vitória' : 'gol da vitória');
        pts += 4;
      }
    }
    if (!won && mine === theirs && goals > 0) {
      reasons.push('garantiu o empate');
      pts += 1;
    }
    const fav = c.favorite;
    if (won && fav && ((fav === 'home' && !home) || (fav === 'away' && home))) {
      reasons.push('vitória de zebra');
      pts += 3;
    }
    const rival = home ? c.away : c.home;
    if (won && (rival.before ?? rival.row)?.position === 1) {
      reasons.push('venceu o líder');
      pts += 3;
    }
    if (won && mine - theirs >= 3) {
      reasons.push(`goleada de ${mine}×${theirs}`);
      pts += 1;
    }
    if (!won && mine < theirs) pts -= 2; // gol em derrota vale menos
    if (!reasons.length) reasons.push(mine < theirs ? 'gol na derrota' : 'marcou');
    const club = home ? m.home : m.away;
    out.push({
      player,
      smClubId: e.smClubId,
      club,
      division: divName,
      round: m.round,
      goals,
      matchId: m.smId,
      score: `${m.home} ${hg}×${ag} ${m.away}`,
      coach: who(view, e.smClubId, club, m.date),
      reasons,
      points: pts,
    });
  }
  return out;
}

/** Todos os goleadores da última rodada disputada de cada divisão, do mais forte para o mais fraco. */
export function roundScorers(view: LeagueView): { rounds: Record<string, number>; scorers: CraqueCandidate[] } {
  const rounds: Record<string, number> = {};
  const scorers: CraqueCandidate[] = [];
  for (const d of view.divisions) {
    const r = lastPlayedRound(d);
    if (r === null) continue;
    rounds[d.name] = r;
    for (const m of d.matches.filter((x) => x.round === r && x.played)) scorers.push(...analyse(view, d.name, m));
  }
  scorers.sort((a, b) => b.points - a.points || b.goals - a.goals || a.player.localeCompare(b.player));
  return { rounds, scorers };
}

/** 4 candidatos: melhores pontuações, 1 por clube, pelo menos 1 de cada divisão quando houver. */
export function craqueCandidates(view: LeagueView, n = 4): { rounds: Record<string, number>; candidates: CraqueCandidate[]; scorers: CraqueCandidate[] } {
  const { rounds, scorers } = roundScorers(view);
  const picked: CraqueCandidate[] = [];
  const clubs = new Set<string>();
  const take = (c: CraqueCandidate) => {
    if (picked.length >= n || clubs.has(c.smClubId)) return;
    picked.push(c);
    clubs.add(c.smClubId);
  };
  // garante a melhor opção de cada divisão
  for (const d of Object.keys(rounds)) {
    const best = scorers.find((s) => s.division === d && !clubs.has(s.smClubId));
    if (best) take(best);
  }
  for (const s of scorers) take(s);
  picked.sort((a, b) => b.points - a.points);
  return { rounds, candidates: picked, scorers };
}

/** Texto da opção na enquete do WhatsApp (até 100 caracteres). */
export const pollLabel = (c: { player: string; club: string }) => `${c.player} (${c.club})`.slice(0, 100);
