import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs';
import path from 'path';
import { SCREEN_LABELS, ShowHost } from '../src/types/game';
import { BackupInfo } from '../src/types/backup';
import { Game } from './game';
import { DATA_DIR } from './pool';
import { Show } from './show';

// One backup of the live show, written at the start of every round (and on
// every leaderboard and the finale). Only the newest is kept, so after a
// crash, a restart or a botched round the host can jump back to that point
// from the admin page. It stays after the show ends: it is the last show.

const FILE = path.join(DATA_DIR, 'backup.json');

interface BackupFile {
  version: 1;
  savedAt: number;
  label: string;
  show: { id: string; host: ShowHost; startedAt: number; game: Game };
}

// Changes whenever a new round starts. Lobby and slot machine are left out,
// so opening a new show does not overwrite the last show's backup yet.
export function roundKey(game: Game): string | null {
  const s = game.screen;
  if (s === 'lobby' || s === 'draw') return null;
  const part = (() => {
    switch (s) {
      case 'lastManStanding':
        return game.lms?.roundIndex;
      case 'millionaire':
        return game.wwm?.index;
      case 'higherLower':
        return game.hol?.roundIndex;
      case 'geo':
        return game.geo?.index;
      case 'pictures':
        return game.pic && `${game.pic.current.roundIndex}.${game.pic.current.itemIndex}`;
      case 'songs':
        return game.song && `${game.song.current.roundIndex}.${game.song.current.itemIndex}`;
      case 'jeopardy':
        return game.jeo?.categories.flatMap((c) => c.questions).filter((q) => q.status !== 'open').length;
      default:
        return '';
    }
  })();
  return `${game.modeIndex}:${s}:${part ?? ''}`;
}

function describe(game: Game): string {
  const mode = SCREEN_LABELS[game.screen];
  switch (game.screen) {
    case 'lastManStanding':
      return `${mode} · Runde ${game.lms!.roundIndex + 1} von ${game.lms!.rounds.length}`;
    case 'millionaire':
      return `${mode} · Frage ${game.wwm!.index + 1} von ${game.wwm!.questions.length}`;
    case 'higherLower':
      return `${mode} · Runde ${game.hol!.roundIndex + 1} von ${game.hol!.rounds.length}`;
    case 'geo':
      return `${mode} · Ort ${game.geo!.index + 1} von ${game.geo!.places.length}`;
    case 'pictures': {
      const c = game.pic!.current;
      return `${mode} · Runde ${c.roundIndex + 1}, Bild ${c.itemIndex + 1}`;
    }
    case 'songs': {
      const c = game.song!.current;
      return `${mode} · Runde ${c.roundIndex + 1}, Song ${c.itemIndex + 1}`;
    }
    case 'jeopardy': {
      const all = game.jeo!.categories.flatMap((c) => c.questions);
      return `${mode} · ${all.filter((q) => q.status !== 'open').length} von ${all.length} Feldern gespielt`;
    }
    case 'leaderboard':
      return `Punktestand nach ${SCREEN_LABELS[game.plan[game.modeIndex]] ?? 'dem Spiel'}`;
    default:
      return mode;
  }
}

// Atomic write (temp file + rename), like the pool and the stats.
export function saveBackup(show: Show) {
  const file: BackupFile = {
    version: 1,
    savedAt: Date.now(),
    label: describe(show.game),
    show: { id: show.id, host: show.host, startedAt: show.startedAt, game: show.game },
  };
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${FILE}.tmp`;
    writeFileSync(tmp, JSON.stringify(file));
    renameSync(tmp, FILE);
  } catch (err) {
    // A failed backup must never stop the show.
    console.error('Backup failed:', err);
  }
}

// server.ts registers how a restore reaches the sockets; the admin API calls it.
let restoreHandler: (() => boolean) | null = null;
export const onRestore = (fn: () => boolean) => (restoreHandler = fn);
export const restoreBackup = () => restoreHandler?.() ?? false;

function readBackup(): BackupFile | null {
  if (!existsSync(FILE)) return null;
  try {
    const data = JSON.parse(readFileSync(FILE, 'utf8')) as BackupFile;
    return data.version === 1 && data.show?.game ? data : null;
  } catch (err) {
    console.error('Backup unreadable:', err);
    return null;
  }
}

export function backupInfo(liveShowId: string | null): BackupInfo | null {
  const b = readBackup();
  if (!b) return null;
  const { game } = b.show;
  return {
    showId: b.show.id,
    savedAt: b.savedAt,
    startedAt: b.show.startedAt,
    label: b.label,
    game: `Spiel ${Math.min(game.modeIndex + 1, game.plan.length)} von ${game.plan.length}`,
    plan: game.plan,
    players: [...game.players]
      .sort((a, b) => b.totalScore + b.modeScore - (a.totalScore + a.modeScore))
      .map((p) => ({ id: p.id, name: p.name, total: p.totalScore, mode: p.modeScore })),
    isLive: b.show.id === liveShowId,
  };
}

// The stored show, made ready to run again: nobody is online yet, timers
// start fresh. Snapshots are taken at round starts, so nothing is mid-way.
export function loadBackup(): BackupFile['show'] | null {
  const b = readBackup();
  if (!b) return null;
  const { game } = b.show;
  const now = Date.now();
  for (const p of game.players) {
    p.connected = false;
    p.camOn = false;
  }
  if (game.geo && !game.geo.revealed) game.geo.endsAt = now + game.geo.seconds * 1000;
  if (game.pic && game.pic.current.status === 'running') game.pic.current.runningSince = now;
  if (game.song) game.song.current.play = null;
  if (game.screen === 'finale') game.finaleStartedAt = null;
  return { ...b.show, host: { ...b.show.host, camOn: false } };
}
