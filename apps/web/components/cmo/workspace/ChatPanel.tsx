"use client";

/**
 * The chat column: the one agent of the CMO layer (scope `cmo` on the existing Assistant loop). It answers from the
 * documents and hands work to the workflows with `create_task`; when that tool runs, the screen refreshes so the card or
 * the calendar shows up.
 *
 * With no model on the server (`live.chat` false), the demo chat says plainly that it is a demo; otherwise the box is
 * disabled and says why.
 */

import { usePathname, useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { readStream } from "@/components/clipping/agent-stream";
import { PlanSheet, isPlanRequired } from "@/components/billing/PlanSheet";
import { useLive } from "@/components/clipping/useLive";
import { Markdown } from "@/components/editor/assistant/Markdown";
import { Icon } from "@/components/icons";
import { panelHref, screenOfPath, targetIds, type ScreenContext } from "@/lib/agent/panel";
import { isFinished, runLine, runStepLine, startedRunIds, type RunRow } from "@/lib/agent/run-line";
import { createClient } from "@/lib/supabase/client";
import type { ChatMessage, Workspace } from "@/lib/cmo/workspace";

import { ago } from "./time";

const SUGGESTIONS = ["Plan my week", "Draft a post for X about what we shipped", "What should I post today?", "Who is my ideal customer?"];

/** A decision the founder confirms in the chat (plan 2026-11-02-cmo-chat-decisions): one line per change. */
type ConfirmCard = { id: string; name: string; changes: string[]; credits?: number };
type PendingCall = { id: string; name: string; card?: { changes?: unknown; credits?: unknown } };
type TurnView = {
  number: number;
  prompt: string;
  status: string;
  pause_reason?: string | null;
  error: string | null;
  reply: string;
  actions: { name: string; ok: boolean; summary: string; view?: { open?: { ids?: unknown } } }[];
  pending?: PendingCall[];
  runs?: RunRow[];
  rating?: "up" | "down" | null;
};

/** A chat bubble and the turn it belongs to: ratings and finished-run lines are keyed by turn number. */
type Msg = ChatMessage & { turn?: number; note?: boolean };
/** A run this conversation started, under the turn that started it. */
type TrackedRun = RunRow & { turn: number };

/** Past this many turns the next message opens a new conversation (agent_open_cmo_session does the same in SQL). */
const MAX_TURNS = 200;

/** Pending calls that carry a confirmation card (others are browser tools of the clip Assistant). */
function confirmCards(pending: PendingCall[] | undefined): ConfirmCard[] {
  return (pending ?? []).flatMap((call) => {
    const changes = call.card?.changes;
    if (!Array.isArray(changes)) return [];
    const credits = typeof call.card?.credits === "number" ? call.card.credits : undefined;
    return [{ id: call.id, name: call.name, changes: changes.map(String), ...(credits ? { credits } : {}) }];
  });
}
type SessionView = { id: string; turns: TurnView[] };
type PastSession = { id: string; title: string; created_at: string };
type Loaded = { available: boolean; session: SessionView | null; sessions: PastSession[] };
type Done = { status?: string; reason?: string; extend?: number; error?: string | null };

function toMessages(session: SessionView | null): Msg[] {
  if (!session) return [];
  return session.turns.flatMap((turn) => [
    { id: `${turn.number}-u`, role: "user" as const, text: turn.prompt, turn: turn.number },
    {
      id: `${turn.number}-c`,
      role: "cmo" as const,
      turn: turn.number,
      // A turn that failed after some text keeps both, as it showed live.
      text:
        turn.status === "failed" && turn.reply && turn.error
          ? `${turn.reply}\n\n${turn.error}`
          : turn.reply || (turn.status === "failed" ? (turn.error ?? "Something went wrong. Please try again.") : turn.actions.map((a) => a.summary).join(". ")),
    },
  ]);
}

/** Nhãn "đang làm" theo tool CMO đang gọi (research đọc mạng xã hội, create_task giao việc). */
function workingLabel(tool: string): string {
  if (tool === "create_task") return "Handing it to an agent…";
  if (tool === "read_site") return "Reading the website…";
  if (tool === "search_hackernews") return "Reading Hacker News…";
  if (tool === "read_skill") return "Reading a playbook…";
  if (tool === "get_run_result") return "Checking on the team…";
  if (tool === "wait_for_run") return "Waiting for the result…";
  if (tool === "list_projects" || tool === "list_clips") return "Finding your videos…";
  if (tool === "open_editor") return "Opening the editor…";
  if (tool === "get_export" || tool === "list_versions") return "Checking your video…";
  if (tool === "update_document") return "Updating your document…";
  if (tool === "remember") return "Saving to memory…";
  if (tool === "set_week_goal") return "Proposing a goal…";
  if (tool === "open_screen") return "Opening it on the right…";
  if (/reddit|subreddit/.test(tool)) return "Reading Reddit…";
  if (tool === "x_profile" || tool === "find_outliers") return "Reading X…";
  if (tool === "search_videos" || tool === "get_transcript") return "Watching videos…";
  if (tool === "search_threads") return "Reading Threads…";
  return "Reading your plan…";
}

// Tools whose result is a new card, calendar item or document version; the workspace reloads so it shows up.
const CARD_TOOLS = new Set(["create_task", "set_week_goal", "update_document"]);

/** What the chat reads of the workspace; the v2 Dashboard's ask sheet passes only this. */
export type ChatSource = Pick<Workspace, "chat" | "chatTitle" | "demo"> & { live: Pick<Workspace["live"], "chat"> };

/**
 * `drivesPanel`: the chat sits in the v2 shell, so a tool's `view.open` opens that screen in column 3 and each turn says
 * which screen is open. Off elsewhere (the classic workspace, the Dashboard's ask sheet), where there is no panel.
 */
export function ChatPanel({
  ws,
  onToast,
  onWorkStarted,
  drivesPanel = false,
  onOpenPanel,
}: {
  ws: ChatSource;
  onToast: (message: string) => void;
  onWorkStarted: () => void | Promise<void>;
  drivesPanel?: boolean;
  /** Called with the path when the chat itself moves the founder to another screen: the shell keeps the chat open there. */
  onOpenPanel?: (path: string) => void;
}) {
  const live = ws.live.chat;
  const router = useRouter();
  const pathname = usePathname();
  // Read inside the stream callback, which outlives the render it was made in.
  const pathRef = useRef(pathname);
  pathRef.current = pathname;
  // The rows the last `view.open` put on screen; sent back with the next turn while that screen is still open.
  const shown = useRef<{ path: string; ids: string[] } | null>(null);
  const [planSheet, setPlanSheet] = useState(false);
  const [messages, setMessages] = useState<Msg[]>(ws.chat);
  const [title, setTitle] = useState(ws.chatTitle);
  const [session, setSession] = useState<SessionView | null>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState<string | null>(null);
  const [extend, setExtend] = useState<number | null>(null);
  // Cards waiting for the founder's Approve or Cancel; they survive a reload through the session's pending calls.
  const [confirm, setConfirm] = useState<ConfirmCard[]>([]);
  // Thumbs by turn number, kept in agent_turn_ratings.
  const [rated, setRated] = useState<Record<number, "up" | "down">>({});
  // Runs this conversation started: a line shows under their turn when they finish (plan 2026-11-02-cmo-chat-live).
  const [runs, setRuns] = useState<TrackedRun[]>([]);
  const [past, setPast] = useState<PastSession[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  // A session whose last turn paused on time or steps before a reload: continued once the stream is ready.
  const [resume, setResume] = useState<string | null>(null);
  // Lần tải đầu: khung chờ thay cho lời chào, để lời chào không nháy rồi bị thay bằng cuộc chat cũ.
  const [loading, setLoading] = useState(live);
  const listRef = useRef<HTMLOListElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const enabled = live || ws.demo;

  const load = useCallback(async (sessionId?: string) => {
    const loaded = await api<Loaded>(`/agent/sessions?scope=cmo${sessionId ? `&session_id=${sessionId}` : ""}`);
    setSession(loaded.session);
    setMessages(toMessages(loaded.session));
    setTitle(loaded.session?.turns[0]?.prompt.slice(0, 60) ?? null);
    setPast(loaded.sessions ?? []);
    setRuns((loaded.session?.turns ?? []).flatMap((turn) => (turn.runs ?? []).map((run) => ({ ...run, turn: turn.number }))));
    setRated(Object.fromEntries((loaded.session?.turns ?? []).flatMap((turn) => (turn.rating ? [[turn.number, turn.rating]] : []))));
    // A pause outlives a reload: 'budget' needs the founder's Continue, 'time' and 'steps' go on by themselves.
    const last = loaded.session?.turns.at(-1);
    const paused = last?.status === "awaiting_continue" ? last.pause_reason : null;
    setExtend(paused === "budget" ? 10 : null);
    setConfirm(last?.status === "awaiting_approval" ? confirmCards(last.pending) : []);
    if (loaded.session && (paused === "time" || paused === "steps")) setResume(loaded.session.id);
  }, []);

  useEffect(() => {
    if (!live) return;
    load()
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [live, load]);

  // Bấm ra ngoài hoặc Esc thì đóng danh sách lịch sử.
  useEffect(() => {
    if (!historyOpen) return;
    const away = (event: PointerEvent) => {
      if (!historyRef.current?.contains(event.target as Node)) setHistoryOpen(false);
    };
    const esc = (event: KeyboardEvent) => event.key === "Escape" && setHistoryOpen(false);
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", esc);
    };
  }, [historyOpen]);

  async function openPast(id: string) {
    setHistoryOpen(false);
    if (id === session?.id) return;
    try {
      await load(id);
    } catch (error) {
      onToast(error instanceof ApiError ? error.message : "Could not open that conversation.");
    }
  }

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, working]);

  /** Opens a tool's screen in column 3; true when the result named a screen, so that screen reloads. */
  const openPanel = useCallback(
    (open: unknown, asked = false): boolean => {
      const href = panelHref(open);
      if (!href) return false;
      const path = href.split("?")[0]!;
      // On the feed a finished draft is already in front of the founder: its card arrives in the list. Moving them to
      // Writer on its own took them off the page they approve on (owner, 2026-11-10: fewer jumps). The run line's
      // "Open" still goes there when they ask.
      if (!asked && pathRef.current === "/app" && path.startsWith("/app/agents/")) return true;
      shown.current = { path, ids: targetIds(open) };
      // The editor with a request always opens, even on the same clip: the request is new.
      if (pathRef.current !== path || href.includes("?ask=")) {
        onOpenPanel?.(path);
        router.push(href);
      }
      return true;
    },
    [router, onOpenPanel],
  );

  // Runs still working: realtime (with useLive's fallback poll) re-reads them under RLS; the payload is never trusted.
  const openRunIds = runs.filter((run) => !isFinished(run.status)).map((run) => run.id);
  const runsRef = useRef(runs);
  runsRef.current = runs;
  const refreshRuns = useCallback(async () => {
    const ids = runsRef.current.filter((run) => !isFinished(run.status)).map((run) => run.id);
    if (!ids.length) return;
    const client = createClient();
    const { data } = await client.from("cmo_runs").select("id, kind, status, steps").in("id", ids);
    const loaded = (data ?? []) as RunRow[];
    // The draft a finished `post_draft` just wrote: its line names the platform and its Open button opens that card.
    const drafted = loaded.filter((row) => row.kind === "post_draft" && isFinished(row.status)).map((row) => row.id);
    const { data: items } = drafted.length
      ? await client.from("content_items").select("id, run_id, platform").eq("department", "post").in("run_id", drafted)
      : { data: [] };
    const draftOf = new Map(((items ?? []) as { id: string; run_id: string | null; platform: string | null }[]).flatMap((row) => (row.run_id ? [[row.run_id, row] as const] : [])));
    const rows = new Map(loaded.map((row) => [row.id, { ...row, post: draftOf.get(row.id)?.id ?? null, platform: draftOf.get(row.id)?.platform ?? null }]));
    const finished = runsRef.current.flatMap((run) => {
      const row = rows.get(run.id);
      return row && !isFinished(run.status) && isFinished(row.status) ? [row] : [];
    });
    setRuns((list) => list.map((run) => (rows.has(run.id) ? { ...run, ...rows.get(run.id)! } : run)));
    // A run that just finished moves column 3 to what it made; it never starts a model turn.
    if (finished.length) {
      void onWorkStarted();
      const open = finished.map((row) => runLine(row)?.open).find(Boolean);
      if (open && drivesPanel) openPanel(open);
    }
  }, [onWorkStarted, drivesPanel, openPanel]);
  useLive("cmo_runs", openRunIds.length ? `id=in.(${openRunIds.join(",")})` : null, () => void refreshRuns(), live && openRunIds.length > 0, true, "chat");

  async function rate(turn: number, value: "up" | "down") {
    if (!session) return;
    const next = rated[turn] === value ? null : value;
    setRated((r) => {
      const rest = { ...r };
      delete rest[turn];
      return next ? { ...rest, [turn]: next } : rest;
    });
    try {
      await api(`/agent/sessions/${session.id}/ratings`, jsonBody({ turn, rating: next }));
    } catch (error) {
      onToast(error instanceof ApiError ? error.message : "Could not save the rating.");
    }
  }

  const stream = useCallback(
    async (sessionId: string, path: string, body: unknown, prompt: string | null) => {
      setBusy(true);
      setExtend(null);
      const replyId = `${Date.now()}-c`;
      if (prompt !== null) {
        setMessages((m) => [...m, { id: `${Date.now()}-u`, role: "user", text: prompt }, { id: replyId, role: "cmo", text: "" }]);
      } else {
        // A continuation writes into the bubble it continues, so an empty one is not left saying "Thinking…".
        setMessages((m) => {
          const last = m.at(-1);
          return last?.role === "cmo" ? [...m.slice(0, -1), { ...last, id: replyId }] : [...m, { id: replyId, role: "cmo", text: "" }];
        });
      }
      const append = (more: string) => setMessages((m) => m.map((msg) => (msg.id === replyId ? { ...msg, text: msg.text + more } : msg)));
      let done: Done = {};
      let turnNumber = 0;
      let afterTool = false;
      try {
        const response = await fetch(`/api/v1/agent/sessions/${sessionId}/${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        await readStream(response, (event, data) => {
          if (event === "turn") {
            turnNumber = Number(data.number) || 0;
            setMessages((m) => {
              const at = m.findIndex((msg) => msg.id === replyId);
              if (at < 0) return m;
              return m.map((msg, i) => (i === at || (i === at - 1 && prompt !== null && msg.role === "user") ? { ...msg, turn: turnNumber } : msg));
            });
          }
          if (event === "text") {
            const more = String(data.text);
            // Text written after a tool ran is a new paragraph: without the break it ran into the line before it
            // ("…trimming.The writer is drafting", E2E 2026-11-22).
            if (afterTool && more.trim()) {
              afterTool = false;
              setMessages((m) => m.map((msg) => (msg.id === replyId ? { ...msg, text: msg.text && !/\s$/.test(msg.text) ? `${msg.text}\n\n${more.trimStart()}` : msg.text + more } : msg)));
            } else append(more);
          }
          if (event === "tool_start") {
            afterTool = true;
            setWorking(workingLabel(String(data.name)));
          }
          if (event === "tool_result") {
            setWorking(null);
            const opened = data.ok && drivesPanel ? openPanel((data.view as { open?: unknown } | undefined)?.open) : false;
            if (data.ok && (opened || CARD_TOOLS.has(String(data.name)))) void onWorkStarted();
            const started = startedRunIds([data as { name: string; ok: boolean; view?: { open?: { ids?: unknown } } }]);
            if (started.length && turnNumber) {
              setRuns((list) => [...list.filter((run) => !started.includes(run.id)), ...started.map((id) => ({ id, kind: "", status: "queued", turn: turnNumber }))]);
            }
          }
          if (event === "approval_request") {
            const [card] = confirmCards([data as PendingCall]);
            if (card) setConfirm((list) => [...list.filter((c) => c.id !== card.id), card]);
          }
          if (event === "done") done = data as Done;
        });
      } catch (error) {
        // The free first run is over (CMO review 3, 3.1): the chat answers with the plan sheet, not an error.
        if (isPlanRequired(error)) {
          append("What Ferreto found and wrote for free stays here. Pick a plan to keep asking Ferreto.");
          setPlanSheet(true);
        } else append(error instanceof ApiError ? error.message : "Connection lost. Check your internet and try again.");
      } finally {
        setWorking(null);
        setBusy(false);
      }
      if (done.status === "awaiting_continue" && (done.reason === "time" || done.reason === "steps")) {
        await stream(sessionId, "continue", {}, null);
        return;
      }
      if (done.status === "awaiting_continue" && done.reason === "budget") setExtend(done.extend ?? 10);
      if (done.status === "failed" && done.error) append(`\n\n${done.error}`);
    },
    [onWorkStarted, drivesPanel, openPanel],
  );

  /** The screen in column 3, and the rows a tool put there if it is still the same screen. */
  function screenAttachment(): { attachments: { screen: ScreenContext } } | Record<string, never> {
    const name = screenOfPath(pathname);
    if (!name) return {};
    const ids = shown.current?.path === pathname ? shown.current.ids : [];
    return { attachments: { screen: { name, ...(ids.length ? { ids } : {}) } } };
  }

  useEffect(() => {
    if (!resume || busy) return;
    setResume(null);
    void stream(resume, "continue", {}, null);
  }, [resume, busy, stream]);

  /** Approve or Cancel every waiting card; the turn then continues on the same stream. */
  async function decide(approved: boolean) {
    if (!session || !confirm.length) return;
    const decisions = confirm.map((card) => ({ tool_use_id: card.id, approved }));
    setConfirm([]);
    await stream(session.id, "approvals", { decisions }, null);
  }

  async function send(text: string) {
    const value = text.trim();
    if (!value || !enabled || busy) return;
    setDraft("");
    setTitle((t) => t ?? value.slice(0, 60));
    if (!live) {
      const id = String(Date.now());
      setMessages((m) => [
        ...m,
        { id: `${id}-u`, role: "user", text: value },
        { id: `${id}-c`, role: "cmo", text: "This is demo data, so I can't answer for real yet. Once the chat is connected, I'll answer from your documents and plan the work." },
      ]);
      return;
    }
    let current = session;
    // A full conversation hands over to a new one; the SQL side refuses to reuse it too.
    const full = Math.max(0, ...messages.map((m) => m.turn ?? 0)) >= MAX_TURNS;
    try {
      if (!current || full) {
        const opened = await api<SessionView>("/agent/sessions", jsonBody({ scope: "cmo" }));
        if (current && opened.id !== current.id) {
          setRuns([]);
          setRated({});
          setMessages([{ id: `${Date.now()}-n`, role: "cmo", note: true, text: "Started a new conversation. The old one is in Past conversations." }]);
        }
        current = opened;
        setSession(current);
      }
    } catch (error) {
      onToast(error instanceof ApiError ? error.message : "Ferreto is not available right now.");
      return;
    }
    await stream(current.id, "turns", { prompt: value, ...(drivesPanel ? screenAttachment() : {}) }, value);
  }

  async function newChat() {
    if (!live) {
      setMessages([]);
      setTitle(null);
      return;
    }
    try {
      const fresh = await api<SessionView>("/agent/sessions", jsonBody({ scope: "cmo", new: true }));
      setSession(fresh);
      setConfirm([]);
      setRuns([]);
      setRated({});
      setMessages([]);
      setTitle(null);
      setExtend(null);
    } catch (error) {
      onToast(error instanceof ApiError ? error.message : "Could not start a new chat.");
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      onToast("Copied");
    } catch {
      onToast("Could not copy. Select the text and copy it");
    }
  }

  return (
    <section className="cmo-panel cmo-chat" aria-labelledby="cmo-chat-title">
      <PlanSheet open={planSheet} onClose={() => setPlanSheet(false)} action="keep asking Ferreto" />
      <header className="cmo-chat-head">
        <span className="cmo-chat-tab">
          <Icon name="message-circle" size={15} />
          <h2 id="cmo-chat-title">{title ?? "Ask Ferreto"}</h2>
        </span>
        <span className={`cmo-gem ${enabled ? "is-on" : ""}`} title={enabled ? "Connected" : "Not connected yet"} />
        <button type="button" className="cmo-icon-btn" aria-label="New conversation" title="New conversation" disabled={!enabled || busy || messages.length === 0} onClick={() => void newChat()}>
          <Icon name="plus" size={16} />
        </button>
        {live ? (
          <div className="cmo-history" ref={historyRef}>
            <button
              type="button"
              className="cmo-icon-btn"
              aria-label="Past conversations"
              title="Past conversations"
              aria-expanded={historyOpen}
              aria-controls="cmo-history-list"
              disabled={busy}
              onClick={() => {
                if (historyOpen) return setHistoryOpen(false);
                setHistoryOpen(true);
                // Danh sách lấy lại mỗi lần mở: server là nguồn thật (gồm cả cuộc ở tab khác).
                void api<Pick<Loaded, "sessions">>("/agent/sessions?scope=cmo&list=1")
                  .then((loaded) => setPast(loaded.sessions ?? []))
                  .catch(() => undefined);
              }}
            >
              <Icon name="history" size={16} />
            </button>
            {historyOpen ? (
              <div id="cmo-history-list" className="cmo-menu cmo-history-menu" role="menu" aria-label="Past conversations">
                <p className="cmo-menu-label">Past conversations</p>
                {past.length ? (
                  past.map((item) => (
                    <button key={item.id} type="button" role="menuitem" className={`cmo-menu-item${item.id === session?.id ? " is-current" : ""}`} onClick={() => void openPast(item.id)}>
                      <span className="cmo-history-title">{item.title}</span>
                      <time dateTime={item.created_at} suppressHydrationWarning>{ago(item.created_at)}</time>
                    </button>
                  ))
                ) : (
                  <p className="cmo-muted cmo-history-empty">No conversations yet.</p>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </header>

      <ol className="cmo-messages" aria-live="polite" ref={listRef}>
        {loading ? (
          <li className="cmo-skeleton" aria-label="Loading conversation">
            <span />
            <span />
            <span />
          </li>
        ) : messages.length === 0 ? (
          enabled ? null : (
            <li className="cmo-msg is-cmo">
              <div className="cmo-msg-body">
                <p>Chat is not connected on this server yet.</p>
              </div>
            </li>
          )
        ) : (
          messages.map((m) =>
            m.note ? (
              <li key={m.id} className="cmo-msg is-note">
                <p>{m.text}</p>
              </li>
            ) : (
            <Fragment key={m.id}>
            <li className={`cmo-msg is-${m.role}`}>
              <div className="cmo-msg-body">
                {m.role === "cmo" ? (m.text ? <Markdown text={m.text} className="cmo-md" /> : <p className="cmo-muted">Thinking…</p>) : <p>{m.text}</p>}
              </div>
              {m.role === "cmo" && m.text ? (
                <div className="cmo-msg-tools">
                  <button type="button" className="cmo-icon-btn" aria-label="Copy" onClick={() => copy(m.text)}>
                    <Icon name="copy" size={14} />
                  </button>
                  {m.turn && live ? (
                    <>
                      <button type="button" className="cmo-icon-btn" aria-label="Good answer" aria-pressed={rated[m.turn] === "up"} onClick={() => void rate(m.turn!, "up")}>
                        <Icon name="thumbs-up" size={14} />
                      </button>
                      <button type="button" className="cmo-icon-btn" aria-label="Bad answer" aria-pressed={rated[m.turn] === "down"} onClick={() => void rate(m.turn!, "down")}>
                        <Icon name="thumbs-down" size={14} />
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </li>
            {m.role === "cmo" && m.turn
              ? runs
                  .filter((run) => run.turn === m.turn)
                  .flatMap((run) => {
                    const line = runLine(run);
                    // Still working: the step it is on, so the wait shows progress instead of one unchanging line.
                    if (!line) {
                      const step = runStepLine(run);
                      return step ? [<li key={`run-${run.id}`} className="cmo-msg is-note" data-testid="run-step"><p className="cmo-muted">{step}…</p></li>] : [];
                    }
                    const href = line.open && drivesPanel ? panelHref(line.open) : null;
                    return [
                      <li key={`run-${run.id}`} className={`cmo-msg is-note${line.status === "failed" ? " is-failed" : ""}`} data-testid="run-line">
                        <p>{line.text}</p>
                        {href ? (
                          <button type="button" className="cmo-note-open" onClick={() => openPanel(line.open, true)}>
                            Open
                          </button>
                        ) : null}
                      </li>,
                    ];
                  })
              : null}
            </Fragment>
            ),
          )
        )}
        {working ? <li className="cmo-msg is-cmo"><p className="cmo-muted">{working}</p></li> : null}
      </ol>

      {confirm.length && session ? (
        <div className="cmo-confirm" role="group" aria-label="Confirm">
          {confirm.map((card) => (
            <div key={card.id} className="cmo-confirm-card">
              <ul>
                {card.changes.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
              {/* Scans and research are included work (wave 2: one fair-use bar, no price per click). */}
              {card.credits && card.name !== "create_task" ? <p className="cmo-muted">{card.credits} {card.credits === 1 ? "credit" : "credits"}</p> : null}
            </div>
          ))}
          <div className="cmo-confirm-actions">
            <button type="button" className="primary-button" disabled={busy} onClick={() => void decide(true)} data-testid="cmo-confirm-approve">
              {confirm.length > 1 ? `Approve all ${confirm.length}` : "Approve"}
            </button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => void decide(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {extend !== null && session ? (
        <div className="cmo-extend">
          <p>This answer used the credits held for it.</p>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => void stream(session.id, "continue", { extend: true }, null)}>
            Continue for {extend} credits
          </button>
        </div>
      ) : null}

      {messages.length === 0 && !loading ? (
        <div className="cmo-suggest">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" disabled={!enabled || busy} onClick={() => void send(s)}>{s}</button>
          ))}
        </div>
      ) : null}

      <form
        className="cmo-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void send(draft);
        }}
      >
        <label htmlFor="cmo-ask-input" className="sr-only">Ask Ferreto</label>
        <textarea
          id="cmo-ask-input"
          rows={3}
          placeholder={enabled ? "Ask Ferreto…" : "Chat is not connected yet"}
          value={draft}
          disabled={!enabled}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(draft);
            }
          }}
        />
        <div className="cmo-ask-bar">
          <span className="cmo-muted">{!enabled ? "" : busy ? "Ferreto is answering…" : "Enter to send"}</span>
          <button type="submit" className="cmo-send" aria-label="Send" disabled={!enabled || busy || !draft.trim()}>
            <Icon name="arrow-up" size={18} />
          </button>
        </div>
      </form>
    </section>
  );
}
