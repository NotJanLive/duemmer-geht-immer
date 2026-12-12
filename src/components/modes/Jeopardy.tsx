"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, Bell, BellOff, Check, RotateCcw, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useGame, useRoomStore } from "@/lib/store";
import { hostAction, playerAction } from "@/lib/socket";
import { JeoQuestion, JeoState, Player } from "@/types/game";
import { Avatar } from "@/components/stats";
import { Button, Panel, Pill } from "@/components/ui";
import { ModeHeading, ModeLayout, Scoreboard, StatusBanner } from "@/components/room/Shell";

export default function Jeopardy() {
  const game = useGame();
  const role = useRoomStore((s) => s.role);
  const meId = useRoomStore((s) => s.playerId);
  const jeo = game.jeo!;
  const active = jeo.active;
  const isHost = role === "host";
  const name = (id: string | null) => game.players.find((p) => p.id === id)?.name ?? "";
  const remaining = jeo.categories.reduce((n, c) => n + c.questions.filter((q) => q.status === "open").length, 0);
  // Who answered the open question wrong: red cam and an X next to the name.
  const activeQuestion = active ? jeo.categories[active.categoryIndex].questions[active.questionIndex] : null;
  const wrongNow = new Set((activeQuestion?.attempts ?? []).filter((a) => !a.correct).map((a) => a.playerId));

  // Answered right: that cam turns green for a moment after the question closes.
  const [rightId, setRightId] = useState<string | null>(null);
  const lastActive = useRef<{ c: number; q: number } | null>(null);
  useEffect(() => {
    const prev = lastActive.current;
    lastActive.current = active ? { c: active.categoryIndex, q: active.questionIndex } : null;
    if (active || !prev) return;
    const last = jeo.categories[prev.c]?.questions[prev.q]?.attempts?.at(-1);
    if (!last?.correct) return;
    setRightId(last.playerId);
  }, [active, jeo]);
  useEffect(() => {
    if (!rightId) return;
    const t = setTimeout(() => setRightId(null), 1800);
    return () => clearTimeout(t);
  }, [rightId]);

  const canBuzz = !isHost && !!meId && !!active?.buzzerOpen && !active.answeringId && !active.tried.includes(meId);
  useEffect(() => {
    if (!canBuzz) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.code === "Enter") {
        e.preventDefault();
        playerAction({ type: "jeo.buzz" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canBuzz]);

  return (
    <ModeLayout
      board={
        <Scoreboard
          players={game.players}
          meId={meId}
          turnId={active ? active.answeringId : jeo.chooserId}
          buzzedId={active && !active.firstAttempt ? active.answeringId : null}
          rightId={rightId}
          tone={(p) => (wrongNow.has(p.id) ? "bad" : null)}
          tag={(p) => (wrongNow.has(p.id) ? <X className="size-3.5" strokeWidth={3} /> : null)}
        />
      }
      actions={
        isHost &&
        (active ? <HostQuestionActions jeo={jeo} /> : remaining === 0 ? (
          <Button onClick={() => hostAction({ type: "showLeaderboard" })}>
            Zum Punktestand <ArrowRight />
          </Button>
        ) : undefined)
      }
    >
      <ModeHeading eyebrow="Jeopardy" title={active ? jeo.categories[active.categoryIndex].name : "Spielbrett"} meta={<Pill>{remaining} Fragen offen</Pill>} />

      {!active ? (
        <>
          {remaining === 0 ? (
            <StatusBanner tone="good">Alle Fragen sind gespielt</StatusBanner>
          ) : jeo.chooserId === meId ? (
            <StatusBanner tone="accent">Du bist dran. Sag dem Spielleiter, welche Frage du willst.</StatusBanner>
          ) : (
            <StatusBanner>{name(jeo.chooserId)} wählt eine Frage</StatusBanner>
          )}
          <Board jeo={jeo} isHost={isHost} name={name} players={game.players} />
        </>
      ) : (
        <ActiveQuestion jeo={jeo} isHost={isHost} meId={meId} canBuzz={canBuzz} name={name} />
      )}
    </ModeLayout>
  );
}

// A played field: who picked it first, then everyone who answered, each with
// a check or an X below. A picker who never answered gets a dash.
function Attempts({ q, players, discarded }: { q: JeoQuestion; players: Player[]; discarded: boolean }) {
  const attempts = q.attempts ?? [];
  const list = q.chooserId && !attempts.some((a) => a.playerId === q.chooserId) ? [{ playerId: q.chooserId, correct: null as boolean | null }, ...attempts] : attempts;
  if (!list.length) return discarded ? <X className="size-5 text-red-500/70" /> : <Check className="size-5" />;
  return (
    <span className="flex flex-wrap items-center justify-center gap-1.5">
      {list.slice(0, 5).map((a, i) => {
        const p = players.find((pl) => pl.id === a.playerId);
        return (
          <span key={i} className="flex flex-col items-center gap-0.5" title={p?.name}>
            <Avatar name={p?.name ?? "?"} src={p?.avatar ?? null} className="size-6 text-[10px] lg:size-7" />
            {a.correct === true ? (
              <Check className="size-3.5 text-green-500" strokeWidth={3} />
            ) : a.correct === false ? (
              <X className="size-3.5 text-red-500" strokeWidth={3} />
            ) : (
              <span className="text-xs leading-none text-faint">–</span>
            )}
          </span>
        );
      })}
    </span>
  );
}

function Board({ jeo, isHost, name, players }: { jeo: JeoState; isHost: boolean; name: (id: string | null) => string; players: Player[] }) {
  const rows = Math.max(...jeo.categories.map((c) => c.questions.length));
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <div className="grid min-w-[520px] gap-1.5 sm:gap-2" style={{ gridTemplateColumns: `repeat(${jeo.categories.length}, minmax(0, 1fr))` }}>
        {jeo.categories.map((cat) => (
          <div
            key={cat.name}
            className="mb-1 flex min-h-12 items-center justify-center rounded-lg border border-red-400/60 bg-gradient-to-b from-red-600 to-red-800 px-2 py-2 text-center text-xs leading-tight font-black uppercase shadow-[0_0_16px_rgba(220,38,38,0.45)] sm:text-sm lg:text-base"
          >
            {cat.name}
          </div>
        ))}
        {Array.from({ length: rows }, (_, qi) =>
          jeo.categories.map((cat, ci) => {
            const q = cat.questions[qi];
            if (!q) return <div key={`${ci}-${qi}`} />;
            const open = q.status === "open";
            return (
              <button
                key={q.id}
                disabled={!isHost || !open}
                onClick={() => hostAction({ type: "jeo.select", categoryIndex: ci, questionIndex: qi })}
                title={q.answeredBy ? `Beantwortet von ${name(q.answeredBy)}` : undefined}
                className={cn(
                  // Height follows the screen so the whole board fits above the cams.
                  "headline grid h-[clamp(40px,8vh,84px)] place-items-center rounded-lg border text-xl tabular-nums transition-all sm:text-3xl",
                  open
                    ? "border-blue-400/70 bg-gradient-to-b from-blue-600 to-blue-900 text-white shadow-[0_0_14px_rgba(59,130,246,0.4)]"
                    : q.status === "discarded"
                      ? "border-red-900/50 bg-bad-soft text-red-500/70"
                      : "border-line bg-zinc-900/60 text-line-strong",
                  open && isHost && "hover:brightness-125 active:scale-95",
                )}
              >
                {open ? q.points : <Attempts q={q} players={players} discarded={q.status === "discarded"} />}
              </button>
            );
          }),
        )}
      </div>
    </div>
  );
}

function ActiveQuestion({
  jeo,
  isHost,
  meId,
  canBuzz,
  name,
}: {
  jeo: JeoState;
  isHost: boolean;
  meId: string | null;
  canBuzz: boolean;
  name: (id: string | null) => string;
}) {
  const active = jeo.active!;
  const question = jeo.categories[active.categoryIndex].questions[active.questionIndex];
  const last = question.attempts?.at(-1);

  let status;
  if (active.answeringId === meId) status = <StatusBanner tone="accent">Du antwortest jetzt!</StatusBanner>;
  else if (!active.answeringId && last && !last.correct)
    status = (
      <StatusBanner tone="bad">
        {last.playerId === meId ? "Du lagst" : `${name(last.playerId)} lag`} falsch, −{active.penalty} · {active.buzzerOpen ? "Buzzer ist offen" : "Buzzer ist zu"}
      </StatusBanner>
    );
  else if (active.answeringId) status = <StatusBanner>{name(active.answeringId)} {active.firstAttempt ? "darf zuerst antworten" : "hat gebuzzert"}</StatusBanner>;
  else if (active.buzzerOpen) status = <StatusBanner tone="good">Buzzer ist offen</StatusBanner>;
  else status = <StatusBanner>Buzzer ist geschlossen</StatusBanner>;

  return (
    <>
      <Panel key={question.id} className="stripe animate-pop border-blue-800 bg-gradient-to-br from-blue-900 to-black p-6 text-center sm:p-10">
        <div className="mb-4 flex justify-center">
          <span className="headline inline-flex items-baseline gap-2 rounded-lg border-2 border-yellow-500/80 bg-black/40 px-3 py-1 text-xl text-yellow-400 shadow-[0_0_14px_rgba(234,179,8,0.25)]">
            {active.points < active.originalPoints && <span className="text-base text-yellow-200/50 line-through decoration-2">{active.originalPoints}</span>}
            {active.points} Punkte
          </span>
        </div>
        <p className="text-2xl font-bold leading-snug sm:text-4xl">{question.question}</p>
        {isHost && (
          <p className="mt-6 inline-block rounded-xl border border-good/50 bg-good-soft px-4 py-2 font-bold text-good">Lösung: {question.answer}</p>
        )}
      </Panel>

      {status}

      {!!meId && (active.buzzerOpen || active.tried.includes(meId ?? "")) && (
        <button
          disabled={!canBuzz}
          onPointerDown={() => canBuzz && playerAction({ type: "jeo.buzz" })}
          className={cn(
            "headline mx-auto grid aspect-square w-full max-w-64 place-items-center rounded-full border-4 text-4xl transition-transform select-none",
            canBuzz ? "border-red-400 bg-red-600 text-white shadow-[0_0_70px_-5px_rgba(220,38,38,0.7)] active:scale-95 active:bg-red-700" : "border-line bg-surface text-base text-faint",
          )}
        >
          {canBuzz ? "BUZZ" : "Schon geraten"}
        </button>
      )}
    </>
  );
}

function HostQuestionActions({ jeo }: { jeo: JeoState }) {
  const active = jeo.active!;
  if (active.answeringId) {
    return (
      <>
        <Button variant="ghost" onClick={() => hostAction({ type: "jeo.discard" })}>
          <Trash2 /> Verwerfen
        </Button>
        <Button variant="bad" onClick={() => hostAction({ type: "jeo.judge", correct: false })}>
          <X /> Falsch
        </Button>
        <Button variant="good" onClick={() => hostAction({ type: "jeo.judge", correct: true })}>
          <Check /> Richtig (+{active.points})
        </Button>
      </>
    );
  }
  return (
    <>
      <Button variant="ghost" onClick={() => hostAction({ type: "jeo.discard" })}>
        <Trash2 /> Verwerfen
      </Button>
      <Button variant="secondary" onClick={() => hostAction({ type: "jeo.resetBuzzer" })}>
        <RotateCcw /> Alle dürfen wieder
      </Button>
      <Button variant={active.buzzerOpen ? "secondary" : "primary"} onClick={() => hostAction({ type: "jeo.buzzer", open: !active.buzzerOpen })}>
        {active.buzzerOpen ? <><BellOff /> Buzzer schließen</> : <><Bell /> Buzzer öffnen</>}
      </Button>
    </>
  );
}
