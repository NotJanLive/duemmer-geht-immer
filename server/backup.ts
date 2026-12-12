import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import { SCREEN_LABELS, ShowHost } from '../src/types/game';
import { BackupPoint, BackupShow } from '../src/types/backup';
import { Game } from './game';
import { DATA_DIR } from './pool';
import { Show } from './show';

// Every round start (and every leaderboard and the finale) of the live show
// is saved as its own file, so the host can jump back to ANY earlier point,
// also after skipping a round by mistake or after a crash. Before a jump the
// current state is saved too, so a jump can be undone. The last KEEP_SHOWS
// shows are kept: DATA_DIR/backups/<showId>/<savedAt>.json.

const DIR = path.join(DATA_DIR, 'backups');
const LEGACY = path.join(DATA_DIR, 'backup.json'); // single file before 2026-12-11
const KEEP_SHOWS = 3;
const SHOW_ID = /^[\w-]{1,64}$/;

interface BackupFile {
  version: 1;
  savedAt: number;
  label: string;
  beforeJump?: boolean; // old files; now kind 'jump'
  kind?: 'start' | 'end' | 'jump';
  show: { id: string; host: ShowHost; startedAt: number; game: Game };
}

// Changes whenever a new round starts. Lobby and slot machine are left out,
// so opening a new show does not save anything yet.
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

export function describe(game: Game): string {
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

function write(file: string, data: BackupFile) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, file);
}

function read(file: string): BackupFile | null {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8')) as BackupFile;
    return data.version === 1 && data.show?.game ? data : null;
  } catch (err) {
    console.error('Backup unreadable:', file, err);
    return null;
  }
}

// The old single backup.json becomes the first point of its show's folder.
function migrate() {
  if (!existsSync(LEGACY)) return;
  const old = read(LEGACY);
  if (old && SHOW_ID.test(old.show.id)) {
    const file = path.join(DIR, old.show.id, `${old.savedAt}.json`);
    if (!existsSync(file)) write(file, old);
  }
  renameSync(LEGACY, `${LEGACY}.migrated`);
}

// Show folders, newest activity first.
function showDirs(): string[] {
  if (!existsSync(DIR)) return [];
  return readdirSync(DIR)
    .filter((d) => SHOW_ID.test(d) && statSync(path.join(DIR, d)).isDirectory())
    .map((d) => ({ d, last: Math.max(0, ...pointFiles(d).map((f) => Number(f.slice(0, -5)))) }))
    .sort((a, b) => b.last - a.last)
    .map((x) => x.d);
}

function pointFiles(showId: string): string[] {
  return readdirSync(path.join(DIR, showId)).filter((f) => /^\d+\.json$/.test(f));
}

// kind: 'start' = a round just started, 'end' = the game right before the host
// moved on (scores of that round included), 'jump' = right before a jump.
export function saveBackup(show: Show, kind: 'start' | 'end' | 'jump' = 'start', game: Game = show.game) {
  try {
    migrate();
    if (!SHOW_ID.test(show.id)) return;
    let savedAt = Date.now();
    const dir = path.join(DIR, show.id);
    while (existsSync(path.join(dir, `${savedAt}.json`))) savedAt++;
    write(path.join(dir, `${savedAt}.json`), {
      version: 1,
      savedAt,
      label: describe(game),
      kind,
      show: { id: show.id, host: show.host, startedAt: show.startedAt, game },
    });
    for (const old of showDirs().slice(KEEP_SHOWS)) rmSync(path.join(DIR, old), { recursive: true, force: true });
  } catch (err) {
    // A failed backup must never stop the show.
    console.error('Backup failed:', err);
  }
}

// server.ts registers how a restore reaches the sockets; the admin API calls it.
let restoreHandler: ((id: string) => boolean) | null = null;
export const onRestore = (fn: (id: string) => boolean) => (restoreHandler = fn);
export const restoreBackup = (id: string) => restoreHandler?.(id) ?? false;

function pointInfo(b: BackupFile): BackupPoint {
  const { game } = b.show;
  return {
    id: `${b.show.id}/${b.savedAt}`,
    savedAt: b.savedAt,
    label: b.label,
    game: `Spiel ${Math.min(game.modeIndex + 1, game.plan.length)} von ${game.plan.length}`,
    kind: b.kind ?? (b.beforeJump ? 'jump' : 'start'),
    players: [...game.players]
      .sort((x, y) => y.totalScore + y.modeScore - (x.totalScore + x.modeScore))
      .map((p) => ({ id: p.id, name: p.name, total: p.totalScore, mode: p.modeScore })),
  };
}

export function listBackups(liveShowId: string | null): BackupShow[] {
  try {
    migrate();
  } catch (err) {
    console.error('Backup migration failed:', err);
  }
  const shows: BackupShow[] = [];
  for (const id of showDirs()) {
    const files = pointFiles(id).sort((a, b) => Number(b.slice(0, -5)) - Number(a.slice(0, -5)));
    const points = files.map((f) => read(path.join(DIR, id, f))).filter((b): b is BackupFile => !!b);
    if (!points.length) continue;
    shows.push({
      showId: id,
      startedAt: points[0].show.startedAt,
      plan: points[0].show.game.plan,
      isLive: id === liveShowId,
      points: points.map(pointInfo),
    });
  }
  return shows;
}

// A saved game made ready to run again: timers start fresh, nobody plays a
// song. Used for backups and for "Rückgängig".
export function freshen(game: Game) {
  const now = Date.now();
  if (game.geo && !game.geo.revealed) game.geo.endsAt = now + game.geo.seconds * 1000;
  if (game.pic && game.pic.current.status === 'running') game.pic.current.runningSince = now;
  if (game.song) game.song.current.play = null;
  if (game.screen === 'finale') game.finaleStartedAt = null;
}

// The stored show of point `id`, made ready to run again: nobody is online
// yet, timers start fresh.
export function loadBackup(id: string): BackupFile['show'] | null {
  const [showId, at] = id.split('/');
  if (!showId || !SHOW_ID.test(showId) || !/^\d+$/.test(at ?? '')) return null;
  const file = path.join(DIR, showId, `${at}.json`);
  if (!existsSync(file)) return null;
  const b = read(file);
  if (!b) return null;
  const { game } = b.show;
  for (const p of game.players) {
    p.connected = false;
    p.camOn = false;
  }
  freshen(game);
  return { ...b.show, host: { ...b.show.host, camOn: false } };
}
