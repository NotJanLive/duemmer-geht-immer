import { Mode } from './game';

// What the admin page shows about the stored show backup.
export interface BackupInfo {
  showId: string;
  savedAt: number;
  startedAt: number;
  label: string; // "Higher or Lower · Runde 2 von 3"
  game: string; // "Spiel 3 von 4"
  plan: Mode[];
  players: { id: string; name: string; total: number; mode: number }[];
  isLive: boolean; // the backup belongs to the show running right now
}
