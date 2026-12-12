import { Mode } from './game';

// One saved point of a show: the start of a round, a leaderboard, the
// finale, or the moment before a jump back.
export interface BackupPoint {
  id: string; // "<showId>/<savedAt>", what restore takes
  savedAt: number;
  label: string; // "Higher or Lower · Runde 2 von 3"
  game: string; // "Spiel 3 von 4"
  // start = a round began; end = right before the host moved on (that
  // round's points included); jump = right before a jump (undo for it)
  kind: 'start' | 'end' | 'jump';
  players: { id: string; name: string; total: number; mode: number }[];
}

// All saved points of one show, newest first.
export interface BackupShow {
  showId: string;
  startedAt: number;
  plan: Mode[];
  isLive: boolean; // the show running right now
  points: BackupPoint[];
}
