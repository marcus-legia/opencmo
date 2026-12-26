"use client";

/**
 * The v2 shell (NEXT_PUBLIC_OPENCMO_UI=v2), built to the "Ferreto Today" canvas (docs/design/today-canvas): no rail and
 * no tab strip. Each screen is one artboard: the root carries the `.k` tokens and the frame (components/today/frame.ts),
 * the top bar is that artboard's, and the CMO chat is the right column on the feed and a drawer everywhere else.
 *
 * Same contract as `WebShell`: rendered by `app/app/layout.tsx`, so it lives across navigation and keeps one Realtime
 * channel for jobs, one toast, the account numbers and the chat, which keeps its draft and session across screens: the
 * chat is always mounted at the same place in the tree, only its class changes.
 */

import { useRouter, useSelectedLayoutSegment } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

import { api } from "@/components/clipping/api";
import { AddCredits } from "@/components/billing/AddCredits";
import { CreditsBar, DemoGate } from "@/components/billing/DemoGate";
import { UNKNOWN_WALLET, type Wallet } from "@/lib/billing/credits";
import { useActiveJobs } from "@/components/clipping/ActiveJobs";
import { Toast } from "@/components/clipping/ui";
import { ShellAccountContext, WebShell, type AccountSummary } from "@/components/clipping/web/WebShell";
import { ChatPanel, type ChatSource } from "@/components/cmo/workspace/ChatPanel";
import { studioItemHref } from "@/components/screens/studio/href";
import { useApplyTheme } from "@/components/theme";
import { CHAT, useTodayColumns } from "@/components/today/columns";
import { WorkspaceSide } from "@/components/today/WorkspaceSide";
import { LogsDrawer } from "@/components/today/LogsDrawer";
import { TopBar, type TopVariant } from "@/components/today/TopBar";
import { WorkspaceProvider } from "@/components/today/workspace";

import type { DepartmentName } from "./nav";
import { Sash } from "./Sash";
import { ShellStateContext, type ShellState } from "./ShellState";
import { iconSm } from "@/components/shadcn/classes";
import { ASSISTANT_COLUMN, CHAT_COLUMN, CHAT_DRAWER, FRAME_ROW, FRAME_WINDOW, LEGACY_COLUMN, VIEW_COLUMN } from "@/components/today/frame";
import { cn } from "@/lib/utils";

type Props = {
  credits?: number | null;
  plan?: string | null;
  email?: string | null;
  userId?: string | null;
  pending?: number | null;
  wallet?: Wallet;
  /** Post > Plan still waits on the founder's two answers: the shell reminds them once a day. */
  planAsks?: boolean;
  /** False when no CMO chat model is configured: the chat says so itself. */
  chatLive: boolean;
  /** Production: hide every screen whose data is not live. */
  hideSample: boolean;
  /** The editor is reachable (`lib/editor-flag.ts`). */
  editorLive: boolean;
  children: ReactNode;
};

/** Segments that keep today's shell. `video` only redirects to the editor. */
const CLASSIC: ReadonlySet<string> = new Set(["video"]);

/** The Post > Plan reminder: its text, and the day it was last shown. */
export const PLAN_ASKS_TOAST = "Ferreto wrote your content plan from your website. Does it look right?";
const PLAN_ASKS_KEY = "ferreto.plan-asks-shown";

/**
 * `view`: one of the four views of the working screen (owner, 2026-11-12). They share one frame: the Context column on
 * the left and the CMO chat on the right stay mounted, and only the centre changes. `page` and `view` name the artboard
 * (the frame's `data-screen`, the centre's `data-view`).
 */
type Screen = { page: string; top: TopVariant | null; chat: "column" | "drawer" | "assistant"; legacy?: boolean; view?: string };

/** Which artboard each route is. Screens the canvas has no artboard for wear the agent page's frame. */
/**
 * What a page's frame adds to the shared one. The editor keeps its own sheet (`pg-editor`, styles/today-app.css): a
 * window-high column with its own top bar. Setup sets its headline as Setup.dc.html does.
 */
const FRAME_SCOPE: Partial<Record<Screen["page"], string>> = {
  editor: "pg-editor",
  setup: "min-h-screen [:where(&)_h1]:m-0 [:where(&)_h1]:text-[28px] [:where(&)_h1]:leading-[1.2] [:where(&)_h1]:font-semibold [:where(&)_h1]:tracking-[-0.6px]",
};

function screenFor(segment: string | null): Screen {
  switch (segment) {
    case null:
      return { page: "main", top: { kind: "home" }, chat: "column" };
    // One channel agent's workspace (owner, 2026-12-19). Until now `agents` fell through to `default:` and wore the
    // legacy Sales frame, which is why the page never felt like part of the app.
    case "agents":
      return { page: "main", view: "agentwriter", top: { kind: "views", current: null }, chat: "column" };
    case "analytics":
      return { page: "main", view: "analytics", top: { kind: "views", current: "analytics" }, chat: "column" };
    case "studio":
    case "projects":
    case "jobs":
      return { page: "projects", top: { kind: "crumbs", trail: [{ label: "Editor" }], credits: true, back: true }, chat: "drawer" };
    case "settings":
    case "billing":
      return { page: "main", view: "settings", top: { kind: "views", current: null }, chat: "column" };
    case "setup":
      // Setup draws its own header with the steps (Setup.dc.html).
      return { page: "setup", top: null, chat: "drawer" };
    case "editor":
      // The editor has its own top bar (Editor.dc.html); its Assistant takes the right column.
      return { page: "editor", top: null, chat: "assistant" };
    default: {
      return { page: "main", view: "agentsales", top: { kind: "views", current: null }, chat: "column", legacy: true };
    }
  }
}

export function ShellV2(props: Props) {
  const segment = useSelectedLayoutSegment();
  // THEME_BOOT sets `html[data-theme]` only on a full page load; a client navigation into /app (after sign-in, from the
  // landing page) needs the hook, or every artboard's dark tokens never apply and "System" ignores a dark Mac.
  useApplyTheme();
  if (segment !== null && CLASSIC.has(segment)) {
    const { hideSample: _hideSample, chatLive: _chatLive, wallet: _wallet, editorLive: _editorLive, planAsks: _planAsks, ...account } = props;
    return <WebShell {...account} />;
  }
  return <TodayFrame {...props} segment={segment} />;
}

function TodayFrame({ credits, plan, email, userId, pending, wallet, planAsks, chatLive, editorLive, children, segment }: Props & { segment: string | null }) {
  const router = useRouter();
  const [account, setAccount] = useState({ credits: credits ?? null, plan: plan ?? null, pending: pending ?? null, wallet: wallet ?? UNKNOWN_WALLET });
  // The feed's queue, once it has reported one: it wins over the server count so every number on screen agrees.
  const [queue, setQueue] = useState<{ pending: number; stuck: DepartmentName[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [asks, setAsks] = useState(planAsks === true);
  const reading = useRef(false);

  const refreshAccount = useCallback(() => {
    if (reading.current) return;
    reading.current = true;
    void api<AccountSummary>("/account")
      .then((summary) => {
        setAccount((was) => ({ credits: summary.credits, plan: summary.plan, pending: summary.cmo_pending, wallet: summary.wallet ?? was.wallet }));
        setAsks(summary.post_plan_asks === true);
      })
      .catch(() => {
        // A hint in the frame only: keep the old numbers rather than cover the page's own errors.
      })
      .finally(() => {
        reading.current = false;
      });
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshAccount();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refreshAccount]);

  // A client navigation from the classic shell lands here without the boot script running again.
  useEffect(() => {
    document.documentElement.dataset.ui = "v2";
  }, []);

  const { active, toast: jobToast, clearToast } = useActiveJobs(userId ?? null, refreshAccount);

  const reportQueue = useCallback((count: number, stuck: DepartmentName[]) => {
    setQueue((was) => (was && was.pending === count && was.stuck.join() === stuck.join() ? was : { pending: count, stuck }));
  }, []);

  const screen = screenFor(segment);
  const [chatOpen, setChatOpen] = useState(false);
  // Off the Feed the chat column starts folded to the "Ask" rail (wave 2, owner 2026-11-19): the view gets the width.
  // Folding only hides the panel, so its draft and session survive.
  const foldsByDefault = screen.chat === "column" && segment !== null;
  const [chatFolded, setChatFolded] = useState(foldsByDefault);
  const folded = foldsByDefault && chatFolded;
  const [logsOpen, setLogsOpen] = useState(false);
  // Phone (wave 4 C1, canvas "Sales on a phone"): the Context column folds into a sheet the top bar opens.
  const [contextOpen, setContextOpen] = useState(false);
  const closeContext = useCallback(() => setContextOpen(false), []);
  useEffect(() => {
    if (contextOpen) requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('#td-context button[aria-label="Close context"]')?.focus());
  }, [contextOpen]);
  const chatColumn = useRef<HTMLElement>(null);
  const focusChat = useCallback(() => {
    setLogsOpen(false);
    setChatOpen(true);
    setChatFolded(false);
    // After the drawer (if any) is shown: a hidden textarea cannot take focus.
    requestAnimationFrame(() =>
      [...(chatColumn.current?.querySelectorAll<HTMLTextAreaElement>("textarea") ?? [])].find((area) => area.offsetParent !== null)?.focus(),
    );
  }, []);
  const openLogs = useCallback(() => {
    setChatOpen(false);
    setLogsOpen(true);
  }, []);
  const closeLogs = useCallback(() => setLogsOpen(false), []);
  const [workVersion, setWorkVersion] = useState(0);
  const workChanged = useCallback(() => setWorkVersion((n) => n + 1), []);
  const chatWidth = useTodayColumns();
  const [clipAssistantSlot, setClipAssistantSlot] = useState<HTMLElement | null>(null);

  // A new screen closes the chat drawer and the logs, unless the chat itself moved there (it opens Writer when a draft
  // is ready, or the screen a request is about): the founder is mid-conversation, and on that screen the chat is a
  // drawer, so it stays open instead of vanishing with the answer.
  const shown = useRef(segment);
  // The path the chat itself last opened: landing there keeps the drawer open; any other screen closes it as usual.
  const chatTarget = useRef<string | null>(null);
  const onChatOpensPanel = useCallback((path: string) => {
    chatTarget.current = path;
  }, []);
  useEffect(() => {
    if (shown.current === segment) return;
    shown.current = segment;
    const chatMovedHere = chatTarget.current === window.location.pathname;
    setChatOpen(chatMovedHere && screen.chat === "drawer");
    // The chat that opened this screen stays open beside it; any other arrival folds it again.
    setChatFolded(!chatMovedHere);
    chatTarget.current = null;
    setLogsOpen(false);
    setContextOpen(false);
  }, [segment, screen.chat]);

  // `?logs=1` (Billing's "Open Logs") opens the drawer over the screen it lands on, then drops the flag.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("logs") !== "1") return;
    setLogsOpen(true);
    url.searchParams.delete("logs");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [segment]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setChatOpen(false);
        setContextOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const chatSource = useMemo<ChatSource>(() => ({ live: { chat: chatLive }, chat: [], chatTitle: null, demo: false }), [chatLive]);

  // Demo mode, until the first top-up. Setup is where a demo starts, so nothing is locked there.
  const demo = !account.wallet.open;
  const [adding, setAdding] = useState<{ action?: string } | null>(null);
  const addCredits = useCallback((action?: string) => setAdding({ action }), []);

  const state = useMemo<ShellState>(
    () => ({
      pending: queue?.pending ?? account.pending,
      stuck: queue?.stuck ?? [],
      reportQueue,
      toast: setMessage,
      focusChat,
      openLogs,
      workVersion,
      workChanged,
      clipAssistantSlot,
      wallet: account.wallet,
      demo,
      addCredits,
    }),
    [queue, account.pending, reportQueue, focusChat, openLogs, workVersion, workChanged, clipAssistantSlot, account.wallet, demo, addCredits],
  );

  // The reminder for Post > Plan's two questions (owner, 2026-12-11). Once a day at most, never on the page it points
  // at, and never during setup; the day it was last shown lives in localStorage, because a nudge is not worth a table.
  // Skipping is not an answer: a founder who ignores it sees it again tomorrow, and it stops for good once answered.
  useEffect(() => {
    if (!asks || demo || segment === "plan" || segment === "setup") return;
    const today = new Date().toISOString().slice(0, 10);
    try {
      if (window.localStorage.getItem(PLAN_ASKS_KEY) === today) return;
      window.localStorage.setItem(PLAN_ASKS_KEY, today);
    } catch {
      // Private mode or storage off: show it this once rather than not at all.
    }
    setMessage(PLAN_ASKS_TOAST);
  }, [asks, demo, segment]);

  const toastText = message ?? jobToast?.text ?? null;
  const jobAction = useMemo(
    () =>
      message === PLAN_ASKS_TOAST
        ? { label: "Take a look", onClick: () => router.push("/app/business?d=post_plan") }
        : !message && jobToast
          ? { label: "Open", onClick: () => router.push(studioItemHref(jobToast.projectId)) }
          : undefined,
    [message, jobToast, router],
  );

  const chatClass = screen.chat === "column" ? CHAT_COLUMN : screen.chat === "assistant" ? ASSISTANT_COLUMN : CHAT_DRAWER;

  return (
    <ShellAccountContext.Provider value={{ credits: account.credits, plan: account.plan, userId: userId ?? null, refreshAccount }}>
      <ShellStateContext.Provider value={state}>
        <WorkspaceProvider>
          <DemoGate className={cn("group/frame k relative bg-background font-ui text-sm leading-[1.45] text-foreground antialiased", FRAME_SCOPE[screen.page] ?? "min-h-screen", screen.chat === "column" && FRAME_WINDOW)} data-chat={chatOpen ? "open" : undefined} data-context={contextOpen ? "open" : undefined} data-screen={screen.page} data-demo={segment === "setup" ? "ok" : undefined}>
            {screen.top ? (
              <TopBar variant={screen.top} email={email ?? null} editor={editorLive} logsOpen={logsOpen} onLogs={openLogs} onChat={focusChat} contextOpen={contextOpen} onContext={screen.chat === "column" ? () => setContextOpen((was) => !was) : undefined} />
            ) : null}
            {screen.top ? <CreditsBar /> : null}
            <div className={screen.chat === "column" ? FRAME_ROW : cn("relative", screen.page === "editor" && "flex min-h-screen")}>
              {screen.chat === "column" ? <WorkspaceSide onClose={closeContext} /> : null}
              {screen.view ? (
                <div className={VIEW_COLUMN} data-view={screen.view}>
                  <div className="k min-h-full bg-background text-foreground">{screen.legacy ? <div className={LEGACY_COLUMN}>{children}</div> : children}</div>
                </div>
              ) : (
                children
              )}
              {screen.chat === "column" && !folded ? (
                <Sash
                  label="Resize the chat"
                  controls="v2-chat"
                  value={chatWidth.columns.chat}
                  min={CHAT.min}
                  max={CHAT.max}
                  invert
                  onLive={(value) => chatWidth.live("chat", value)}
                  onCommit={(value) => chatWidth.commit("chat", value)}
                  onReset={() => chatWidth.commit("chat", CHAT.base)}
                />
              ) : null}
              <aside className={chatClass} id="v2-chat" aria-label={screen.chat === "assistant" ? "Assistant" : "Ask Ferreto"} data-clip={screen.chat === "assistant" ? "" : undefined} data-folded={folded ? "" : undefined} ref={chatColumn}>
                {folded ? (
                  <button type="button" className="flex w-full cursor-pointer flex-col items-center gap-1.5 border-0 bg-transparent py-3.5 text-[12.5px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground focus-visible:shadow-[inset_0_0_0_2px_var(--accent)] focus-visible:outline-none max-[900px]:h-11 max-[900px]:flex-row max-[900px]:justify-center max-[900px]:border-t max-[900px]:p-0" aria-label="Open the chat" aria-expanded="false" aria-controls="v2-chat-panel" onClick={focusChat}>
                    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                    </svg>
                    <span>Ask</span>
                  </button>
                ) : null}
                {foldsByDefault && !folded ? (
                  <button type="button" className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none absolute top-2 right-2 z-[2]" aria-label="Fold the chat" aria-expanded="true" aria-controls="v2-chat-panel" onClick={() => setChatFolded(true)}>
                    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                      <path d="m13 17 5-5-5-5" />
                      <path d="m6 17 5-5-5-5" />
                    </svg>
                  </button>
                ) : null}
                {screen.chat === "drawer" ? (
                  <button type="button" className="inline-flex size-7 cursor-pointer items-center justify-center rounded-sm border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:shadow-[var(--focus)] focus-visible:outline-none absolute top-2 right-2 z-[2]" aria-label="Close the chat" onClick={() => setChatOpen(false)}>
                    <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M18 6 6 18" />
                      <path d="m6 6 12 12" />
                    </svg>
                  </button>
                ) : null}
                {/* Hidden, not unmounted, in the editor: the CMO chat keeps its draft for the way back. */}
                <div className={cn("flex min-h-0 flex-auto flex-col [&[hidden]]:hidden [button+&>section>header]:pr-10", screen.chat === "drawer" && "[&>section>header]:pr-10")} id="v2-chat-panel" hidden={folded}>
                  <ChatPanel ws={chatSource} onToast={setMessage} onWorkStarted={() => setWorkVersion((n) => n + 1)} drivesPanel onOpenPanel={onChatOpensPanel} />
                </div>
                {screen.chat === "assistant" ? <div className="flex min-h-0 flex-1 flex-col [&>.ed2-agent]:text-[var(--ds-text)] [&>.ed2-agent]:[font-family:var(--ds-font-sans)]" ref={setClipAssistantSlot} /> : null}
              </aside>
            </div>
            {chatOpen && screen.chat === "drawer" ? <div className="fixed inset-x-0 top-12 bottom-0 z-44 bg-[rgb(25_24_22/.28)] dark:bg-black/50" aria-hidden="true" onClick={() => setChatOpen(false)} /> : null}
            {contextOpen ? <div className="hidden bg-[rgb(25_24_22/.28)] dark:bg-black/50 max-sm:fixed max-sm:inset-0 max-sm:z-45 max-sm:block" aria-hidden="true" onClick={closeContext} /> : null}
            {logsOpen ? <LogsDrawer onClose={closeLogs} running={active.length} /> : null}
            <AddCredits open={adding !== null} onClose={() => setAdding(null)} action={adding?.action} />
          </DemoGate>
        </WorkspaceProvider>
        <Toast message={toastText} onDone={() => (message ? setMessage(null) : clearToast())} action={jobAction} tone={message ? "info" : jobToast?.tone} />
      </ShellStateContext.Provider>
    </ShellAccountContext.Provider>
  );
}
