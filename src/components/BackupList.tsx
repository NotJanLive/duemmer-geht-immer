"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, History, RefreshCw } from "lucide-react";
import { Button, Spinner } from "@/components/ui";
import { api } from "@/lib/adminApi";
import { cn } from "@/lib/utils";
import { BackupPoint, BackupShow } from "@/types/backup";
import { SCREEN_LABELS } from "@/types/game";

const clock = (ms: number) => new Date(ms).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
const day = (ms: number) => new Date(ms).toLocaleString("de-DE", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

// Every saved point of the last shows (admin) or of the running show (host
// dialog). Jumping saves the current state first, so it can be undone from
// the same list ("vor dem Sprung").
export function BackupList({ liveOnly = false, onJumped }: { liveOnly?: boolean; onJumped?: () => void }) {
  const [shows, setShows] = useState<BackupShow[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    try {
      setShows((await api<{ shows: BackupShow[] }>("backup")).shows);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Laden fehlgeschlagen");
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const jump = async (show: BackupShow, p: BackupPoint) => {
    const text = show.isLive
      ? `Die Show springt auf „${p.label}“ (${clock(p.savedAt)}) zurück. Der jetzige Stand wird vorher gespeichert. Fortfahren?`
      : `Diese Show wird mit „${p.label}“ wieder live geschaltet. Läuft gerade eine andere Show, wird sie ersetzt. Fortfahren?`;
    if (!confirm(text)) return;
    setBusy(p.id);
    setDone("");
    try {
      await api("backup/restore", "POST", { id: p.id });
      setDone("Gesprungen. Alle offenen Tabs treten automatisch wieder bei.");
      await load();
      onJumped?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Springen fehlgeschlagen");
    } finally {
      setBusy(null);
    }
  };

  const list = shows?.filter((s) => !liveOnly || s.isLive) ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Anfang und Ende jeder Runde sind gespeichert. Vor einem Sprung wird der jetzige Stand gesichert.</p>
        <Button variant="secondary" size="sm" onClick={load}>
          <RefreshCw /> Aktualisieren
        </Button>
      </div>
      {error && <p className="rounded-xl border border-bad/50 bg-bad-soft px-3 py-2 text-sm text-bad">{error}</p>}
      {done && <p className="rounded-xl border border-good/50 px-3 py-2 text-sm text-good">{done}</p>}
      {!shows && !error && <Spinner />}
      {shows && list.length === 0 && (
        <p className="text-sm text-muted">{liveOnly ? "Für diese Show gibt es noch keinen Stand. Er wird ab dem ersten Spiel gespeichert." : "Noch keine Backups. Sie werden ab dem ersten Spiel einer Show angelegt."}</p>
      )}
      {list.map((show) => (
        <section key={show.showId} className="space-y-2">
          {!liveOnly && (
            <h3 className="flex flex-wrap items-center gap-2 font-bold">
              Show vom {day(show.startedAt)}
              {show.isLive && <span className="rounded bg-blue-600 px-1.5 py-0.5 text-xs font-bold text-white">läuft gerade</span>}
              <span className="text-sm font-normal text-muted">{show.plan.map((m) => SCREEN_LABELS[m]).join(" → ")}</span>
            </h3>
          )}
          <ol className="space-y-1.5">
            {show.points.map((p) => (
              <Point key={p.id} point={p} busy={busy === p.id} disabled={!!busy} onJump={() => jump(show, p)} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}

function Point({ point: p, busy, disabled, onJump }: { point: BackupPoint; busy: boolean; disabled: boolean; onJump: () => void }) {
  const [open, setOpen] = useState(false);
  const leader = p.players[0];
  return (
    <li className={cn("rounded-xl border p-2.5", p.kind === "jump" ? "border-yellow-500/50" : "border-line")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="w-12 shrink-0 font-mono text-sm text-muted tabular-nums">{clock(p.savedAt)}</span>
        <button type="button" onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-2 text-left" title="Punktestand anzeigen">
          <span className="min-w-0">
            <span className="block font-bold break-words">
              {p.label}
              {p.kind === "end" && <span className="ml-2 inline-block rounded bg-raised px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap text-muted">Ende, mit Punkten</span>}
              {p.kind === "jump" && <span className="ml-2 inline-block rounded bg-yellow-500/20 px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap text-yellow-400">vor dem Sprung</span>}
            </span>
            <span className="block text-xs text-muted">
              {p.game}
              {leader && ` · vorne ${leader.name} (${leader.total + leader.mode})`}
            </span>
          </span>
          <ChevronDown className={cn("size-4 shrink-0 text-muted transition-transform", open && "rotate-180")} />
        </button>
        <Button size="sm" variant="secondary" onClick={onJump} disabled={disabled}>
          {busy ? <Spinner className="size-4" /> : <History />} Hierhin
        </Button>
      </div>
      {open && (
        <table className="mt-2 w-full text-sm">
          <thead>
            <tr className="text-left text-faint">
              <th className="py-1 font-medium">Spieler</th>
              <th className="py-1 text-right font-medium">Gesamt</th>
              <th className="py-1 text-right font-medium">im Spiel</th>
            </tr>
          </thead>
          <tbody>
            {p.players.map((pl) => (
              <tr key={pl.id} className="border-t border-line">
                <td className="py-1">{pl.name}</td>
                <td className="py-1 text-right font-mono tabular-nums">{pl.total + pl.mode}</td>
                <td className="py-1 text-right font-mono tabular-nums text-muted">{pl.mode}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </li>
  );
}
