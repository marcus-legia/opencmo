/** One video, the code on it, and Export. Everything else is said to Claude. */

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";

import type { View } from "../http.ts";
import type { SceneEffect, SceneProps } from "../scene/types.ts";
import { CodePanel } from "./CodePanel.tsx";
import { changedPart } from "./highlight.ts";
import { Check, Close, Code, Copy, Muted, Pause, Play, Redo, Replay, Sound, Trash, Undo } from "./icons.tsx";
import type { FromPlayer, ToPlayer } from "./messages.ts";

const ASKS = ["Cut the pauses and add an opening title", "Add captions that light up word by word", "Zoom in slowly when I say something important", "Slide my video to the side and show 3 key points"];

/** Characters a second, and how long one piece of code may take: long enough to follow, short enough to film. */
const SPEED = 420;
const LONGEST = 6;

type Typing = { effect: SceneEffect; at: number; from: number; to: number };

const clock = (frame: number) => {
  const seconds = Math.floor(frame / 30);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, body === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const answer = (await response.json().catch(() => null)) as (T & { detail?: string }) | null;
  if (!response.ok || !answer) throw new Error(answer?.detail ?? "The editor did not answer. Ask Claude to open it again.");
  return answer;
}

export function Studio({ id }: { id: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [view, setView] = useState<View | null>(null);
  /** What the player shows. Behind `view` while code is being typed or a cut is being made. */
  const [scene, setScene] = useState<SceneProps | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [typing, setTyping] = useState<Typing | null>(null);
  const [cutting, setCutting] = useState(false);
  const [showCode, setShowCode] = useState(true);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const seen = useRef<View | null>(null);
  /** Where to stop, and the moment to rest on then: an effect has often faded out by its last frame. */
  const stopAt = useRef<{ end: number; rest: number } | null>(null);
  const run = useRef(0);
  const exporting = useRef(false);

  const tell = useCallback((message: ToPlayer) => frame.current?.contentWindow?.postMessage(message, location.origin), []);
  const fail = useCallback((error: unknown) => setNotice({ text: (error as Error).message, bad: true }), []);

  /** Plays one effect from its start and stops when it is over. */
  const show = useCallback((effect: Pick<SceneEffect, "from" | "to">) => {
    stopAt.current = { end: effect.to - 1, rest: Math.round((effect.from + effect.to) / 2) };
    tell({ type: "seek", frame: effect.from });
    tell({ type: "play" });
  }, [tell]);

  /** Types `effect` into the panel over `before`, then puts `next` on screen and plays it. */
  const type = useCallback(async (effect: SceneEffect, before: string, next: SceneProps) => {
    const mine = ++run.current;
    const part = changedPart(before, effect.code);
    setSelected(effect.id);
    tell({ type: "pause" });
    tell({ type: "seek", frame: effect.from });
    const seconds = matchMedia("(prefers-reduced-motion: reduce)").matches || document.hidden ? 0 : Math.min(LONGEST, (part.to - part.from) / SPEED + 0.4);
    if (seconds) {
      const start = performance.now();
      await new Promise<void>((done) => {
        const tick = (now: number) => {
          const p = Math.min(1, (now - start) / 1000 / seconds);
          if (mine !== run.current || p >= 1 || document.hidden) return done();
          setTyping({ effect, at: part.from + Math.round((part.to - part.from) * p), ...part });
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    }
    if (mine !== run.current) return;
    setTyping(null);
    setScene(next);
    // The player gets the scene in the same turn, before it is told to play it.
    tell({ type: "scene", scene: next });
    show(effect);
  }, [show, tell]);

  const take = useCallback(async (next: View, by: "claude" | "user") => {
    const last = seen.current;
    if (last && next.version < last.version) return;
    setView(next);
    if (last?.version === next.version) return;
    seen.current = next;
    if (last && next.scene.footage !== last.scene.footage) {
      setCutting(true);
      try {
        await call(`/projects/${id}/ready`);
      } catch (error) {
        fail(error);
      }
      if (seen.current !== next) return;
      setCutting(false);
    }
    const written = last && by === "claude" ? next.scene.effects.find((effect) => last.scene.effects.find((old) => old.id === effect.id)?.code !== effect.code) : undefined;
    if (written) return type(written, last!.scene.effects.find((old) => old.id === written.id)?.code ?? "", next.scene);
    run.current++;
    setTyping(null);
    setScene(next.scene);
    setSelected((current) => (next.scene.effects.some((effect) => effect.id === current) ? current : (next.scene.effects.at(-1)?.id ?? null)));
  }, [fail, id, type]);

  const refresh = useCallback(() => call<View>(`/projects/${id}`).then((next) => take(next, "claude")).catch(fail), [fail, id, take]);

  useEffect(() => {
    const events = new EventSource(`/api/projects/${id}/events`);
    events.onmessage = () => void refresh();
    return () => events.close();
  }, [id, refresh]);

  useEffect(() => {
    const hear = ({ data, origin, source }: MessageEvent<FromPlayer>) => {
      if (origin !== location.origin || source !== frame.current?.contentWindow) return;
      if (data.type === "ready") setPlayerReady(true);
      else if (data.type === "playing") setPlaying(data.playing);
      else if (data.type === "muted") setMuted(data.muted);
      else if (data.type === "frame") {
        setAt(data.frame);
        const stop = stopAt.current;
        if (stop && data.frame >= stop.end) {
          stopAt.current = null;
          tell({ type: "pause" });
          tell({ type: "seek", frame: stop.rest });
        }
      }
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [tell]);
  useEffect(() => {
    if (playerReady && scene) tell({ type: "scene", scene });
  }, [playerReady, scene, tell]);

  const task = view?.export ?? null;
  const rendering = task?.status === "running";
  useEffect(() => {
    if (rendering) {
      exporting.current = true;
      const timer = setInterval(() => void refresh(), 1000);
      return () => clearInterval(timer);
    }
    // Only an export that ended while this page was open is news.
    if (exporting.current && task) {
      exporting.current = false;
      if (task.status === "done") setNotice({ text: `Saved to ${task.file}` });
      else if (task.status === "failed") setNotice({ text: task.error ?? "The export failed.", bad: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendering, task?.id, task?.status, refresh]);

  const act = (action: string, body: unknown = {}) => call<View>(`/projects/${id}/${action}`, body).then((next) => take(next, "user")).catch(fail);
  const toggle = useCallback(() => {
    stopAt.current = null;
    if (playing) return tell({ type: "pause" });
    if (scene && at >= scene.frames - 1) tell({ type: "seek", frame: 0 });
    tell({ type: "play" });
  }, [at, playing, scene, tell]);
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (event.key !== " " || (event.target as HTMLElement).closest("button, a, input")) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [toggle]);

  const effects = view?.scene.effects ?? [];
  const effect = typing?.effect ?? effects.find((item) => item.id === selected) ?? null;
  const replay = () => {
    if (!view || !effect) return;
    setScene({ ...view.scene, effects: view.scene.effects.filter((item) => item.id !== effect.id) });
    void type(effect, "", view.scene);
  };
  const seek = (to: number) => {
    stopAt.current = null;
    tell({ type: "seek", frame: to });
  };
  const status = typing ? `Writing ${typing.effect.name}` : cutting ? "Cutting the video" : view?.activity?.text;

  return (
    <div className="k pg-editor flex h-screen flex-col overflow-hidden bg-background text-foreground">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
        <a href="/" aria-label="All videos" className="shrink-0 rounded-md"><img src="/icon.svg" alt="" className="size-7" /></a>
        <h1 className="truncate text-sm font-medium">{view?.name}</h1>
        {status ? (
          <span role="status" className="flex items-center gap-2 truncate rounded-full bg-secondary px-3 py-1 text-xs text-muted-foreground">
            <span className="size-1.5 animate-pulse rounded-full bg-primary" />
            {status}
          </span>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <Tool label={view?.can_undo && view.last ? `Undo: ${view.last}` : "Undo"} disabled={!view?.can_undo} onClick={() => act("undo")}><Undo /></Tool>
          <Tool label="Redo" disabled={!view?.can_redo} onClick={() => act("redo")}><Redo /></Tool>
          <Tool label={showCode ? "Hide the code" : "Show the code"} pressed={showCode} onClick={() => setShowCode(!showCode)}><Code /></Tool>
          {rendering ? (
            <div className="relative ml-2 flex h-9 w-44 items-center overflow-hidden rounded-md bg-secondary pl-4 text-sm">
              <div className="absolute inset-y-0 left-0 bg-primary/30 transition-[width] duration-700" style={{ width: `${(task!.progress ?? 0) * 100}%` }} />
              <span className="relative tabular-nums">Exporting {Math.round((task!.progress ?? 0) * 100)}%</span>
              <Button variant="ghost" size="icon-xs" className="relative mr-1.5 ml-auto" aria-label="Stop the export" onClick={() => call(`/projects/${id}/cancel-export`, { export_id: task!.id }).then(refresh).catch(fail)}><Close /></Button>
            </div>
          ) : (
            <Button className="ml-2" disabled={!view} onClick={() => call(`/projects/${id}/export`, {}).then(refresh).catch(fail)}>Export</Button>
          )}
        </div>
      </header>

      <main className="flex min-h-0 flex-1 max-lg:flex-col">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 p-5">
          <div className="grid min-h-0 flex-1 place-items-center [container-type:size]">
            <div
              className="relative overflow-hidden rounded-xl bg-black shadow-2xl"
              style={scene ? { aspectRatio: `${scene.width} / ${scene.height}`, width: `min(100cqw, ${(100 * scene.width) / scene.height}cqh)` } : { width: "100%", aspectRatio: "16 / 9" }}
            >
              <iframe ref={frame} src="/player" title="Video" allow="autoplay" className="pointer-events-none absolute inset-0 size-full" tabIndex={-1} />
              <button type="button" className="absolute inset-0 cursor-pointer" aria-label={playing ? "Pause" : "Play"} onClick={toggle} />
              {cutting ? <div className="absolute inset-0 grid place-items-center bg-background/70 text-sm">Cutting the video…</div> : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <Button variant="secondary" size="icon" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>{playing ? <Pause /> : <Play />}</Button>
            <Track at={at} scene={scene} selected={effect?.id ?? null} onSeek={seek} onPick={(item) => (setSelected(item.id), show(item))} />
            <span className="w-24 text-right text-xs text-muted-foreground tabular-nums">{clock(at)} / {clock(scene?.frames ?? 0)}</span>
            <Tool label={muted ? "Turn the sound on" : "Mute"} onClick={() => tell({ type: "mute", muted: !muted })}>{muted ? <Muted /> : <Sound />}</Tool>
          </div>
        </section>

        {showCode ? (
          <aside className="flex min-h-0 w-[440px] shrink-0 flex-col border-l bg-card max-lg:h-2/5 max-lg:w-full max-lg:border-t max-lg:border-l-0">
            {effect ? (
              <>
                <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b p-3">
                  {(typing && !effects.some((item) => item.id === effect.id) ? [...effects, effect] : effects).map((item) => (
                    <Button key={item.id} size="sm" variant={item.id === effect.id ? "secondary" : "ghost"} aria-pressed={undefined} disabled={typing !== null} className={cn(item.id !== effect.id && "text-muted-foreground")} onClick={() => (setSelected(item.id), show(item))}>
                      {item.name}
                    </Button>
                  ))}
                </div>
                <CodePanel code={effect.code} typed={typing} />
                <div className="flex shrink-0 items-center gap-1 border-t p-2">
                  <Button variant="ghost" size="sm" disabled={typing !== null} onClick={replay}><Replay /> Play it being written</Button>
                  <Button variant="ghost" size="sm" className="ml-auto text-muted-foreground" disabled={typing !== null} onClick={() => act("remove-effect", { effect_id: effect.id })}><Trash /> Remove</Button>
                </div>
              </>
            ) : view ? (
              <Empty />
            ) : null}
          </aside>
        ) : null}
      </main>

      {notice ? (
        <div role={notice.bad ? "alert" : "status"} className="fixed bottom-24 left-1/2 flex max-w-[min(640px,90vw)] -translate-x-1/2 items-center gap-3 rounded-lg border bg-popover px-4 py-3 text-sm shadow-2xl">
          <span className={cn("size-2 shrink-0 rounded-full", notice.bad ? "bg-destructive" : "bg-success")} />
          <span className="min-w-0 break-words">{notice.text}</span>
          <Button variant="ghost" size="icon-xs" aria-label="Close" onClick={() => setNotice(null)}><Close /></Button>
        </div>
      ) : null}
    </div>
  );
}

function Tool({ label, pressed, children, ...props }: { label: string; pressed?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return <Button variant="ghost" size="icon" aria-label={label} title={label} className={cn(pressed === false && "text-muted-foreground")} {...props}>{children}</Button>;
}

/** Where the video is, and where each effect sits on it. */
function Track({ at, scene, selected, onSeek, onPick }: { at: number; scene: SceneProps | null; selected: string | null; onSeek: (frame: number) => void; onPick: (effect: SceneEffect) => void }) {
  const last = Math.max(1, (scene?.frames ?? 1) - 1);
  const drag = (event: React.PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onSeek(Math.round(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * last));
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <div
        role="slider" tabIndex={0} aria-label="Position" aria-valuemin={0} aria-valuemax={last} aria-valuenow={at} aria-valuetext={clock(at)}
        className="group relative flex h-5 cursor-pointer touch-none items-center rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        onPointerDown={(event) => (event.currentTarget.setPointerCapture(event.pointerId), drag(event))}
        onPointerMove={(event) => event.buttons === 1 && drag(event)}
        onKeyDown={(event) => {
          const by = { ArrowLeft: -30, ArrowRight: 30, Home: -last, End: last }[event.key];
          if (by) (event.preventDefault(), onSeek(Math.min(last, Math.max(0, at + by))));
        }}
      >
        <div className="h-1 w-full overflow-hidden rounded-full bg-secondary"><div className="h-full bg-foreground" style={{ width: `${(at / last) * 100}%` }} /></div>
        <div className="absolute size-3 -translate-x-1/2 rounded-full bg-foreground transition-transform group-hover:scale-125" style={{ left: `${(at / last) * 100}%` }} />
      </div>
      {scene?.effects.length ? (
        <div className="relative h-1.5">
          {scene.effects.map((effect) => (
            <button
              key={effect.id} type="button" title={effect.name} aria-label={`Show ${effect.name}`} onClick={() => onPick(effect)}
              className={cn("absolute h-full rounded-full transition-colors before:absolute before:-inset-y-1.5 before:inset-x-0", effect.id === selected ? "z-10 bg-primary" : "bg-primary/35 hover:bg-primary/60")}
              style={{ left: `${(effect.from / last) * 100}%`, width: `max(6px, ${((effect.to - effect.from) / last) * 100}%)` }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

type Look = { id: string; name: string; look: string };

function Empty() {
  const [copied, setCopied] = useState<string | null>(null);
  const [looks, setLooks] = useState<Look[]>([]);
  useEffect(() => void fetch("/styles.json").then((response) => response.json()).then(setLooks, () => undefined), []);
  const copy = (ask: string) => void navigator.clipboard.writeText(ask).then(() => setCopied(ask));
  return (
    <div className="flex flex-1 flex-col gap-6 overflow-auto p-5">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-base font-semibold">Pick a style, or say what you want</h2>
        <p className="text-sm text-muted-foreground">Click to copy, then paste it to Claude. The edit appears here as Claude writes it.</p>
      </div>
      <ul className="grid grid-cols-2 gap-3">
        {looks.map(({ id, name, look }) => {
          const ask = `Edit this video in the ${name} style`;
          return (
            <li key={id}>
              <button type="button" title={look} onClick={() => copy(ask)} className="group flex w-full cursor-pointer flex-col gap-2 rounded-lg text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                <span className="relative block overflow-hidden rounded-lg border">
                  <img src={`/styles/${id}.jpg`} alt="" className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-105" />
                  {copied === ask ? <span className="absolute inset-0 flex items-center justify-center gap-1.5 bg-background/80 text-sm font-medium"><Check /> Copied</span> : null}
                </span>
                <span className="text-sm font-medium">{name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <ul className="flex flex-col gap-2">
        {ASKS.map((ask) => (
          <li key={ask}>
            <Button variant="outline" className="h-auto w-full justify-between gap-4 py-3 text-left font-normal whitespace-normal" onClick={() => copy(ask)}>
              {ask}
              <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">{copied === ask ? <><Check className="size-3.5" /> Copied</> : <><Copy className="size-3.5" /> Copy</>}</span>
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
