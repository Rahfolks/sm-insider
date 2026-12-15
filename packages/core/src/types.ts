/** Resultado de um jogo do ponto de vista de um clube. */
export type FormResult = 'V' | 'E' | 'D';

export interface StandingRow {
  smClubId: string;
  name: string;
  position: number;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  points: number;
  /** Do mais antigo para o mais recente. */
  form: FormResult[];
}

export interface Goal {
  smClubId: string;
  player: string;
  minute: number | null;
}

export interface Match {
  smId: string;
  division: string;
  round: number;
  /** YYYY-MM-DD */
  date: string | null;
  homeId: string;
  awayId: string;
  home: string;
  away: string;
  homeGoals: number | null;
  awayGoals: number | null;
  played: boolean;
  goals: Goal[];
}

export interface Player {
  smId: string;
  name: string;
  clubName: string;
  smClubId: string | null;
  games: number;
  goals: number;
  /** Média de notas nas partidas (escala do SMW). */
  rating: number | null;
}

export interface StandingsSnapshot {
  /** Rodada a que a tabela corresponde (maior número de jogos entre os clubes). */
  round: number;
  capturedAt: string | null;
  standings: StandingRow[];
}

export interface DivisionView {
  name: string;
  currentRound: number | null;
  resultDate: string | null;
  standings: StandingRow[];
  /** Tabelas anteriores, da mais antiga para a mais recente. */
  history: StandingsSnapshot[];
  matches: Match[];
  players: Player[];
}

export interface CoachEntry {
  name: string;
  /** Nome do clube como aparece no roster. */
  club: string;
  smClubId: string | null;
  /** Início do vínculo atual (YYYY-MM-DD). Jogos anteriores não são atribuídos a este técnico. */
  since?: string | null;
}

export interface LeagueView {
  gameWorldId: string;
  divisions: DivisionView[];
  coaches: CoachEntry[];
  /** Transferências envolvendo clubes da liga (quando capturadas). */
  transfers?: import('./mercado.js').Transfer[];
  /** Clubes cujo técnico pediu para não ser citado (fica fora de boatos e zoeiras inventadas). */
  optOutClubs?: string[];
}

/** Dado que um gerador precisou e não encontrou. Nunca é preenchido por suposição. */
export interface MissingField {
  key: string;
  label: string;
}
