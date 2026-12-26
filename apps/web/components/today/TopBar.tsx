"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import type { ReactNode } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { buttonVariants } from "@/components/shadcn/button";
import { prefetchScreen, useScreen } from "@/components/screens/useScreen";
import { useOptionalShellState } from "@/components/shell-v2/ShellState";
import type { PlanUsage } from "@/lib/billing/usage";
import type { ScreenName } from "@/lib/screens/registry";
import type { Autopilot } from "@/lib/screens/settings";
import { cn } from "@/lib/utils";

import { publishAutopilot, useAutopilotChanges } from "./autopilot";

import { CompanyLogo } from "./company-logo";
import { siteLabel, useWorkspace } from "./workspace";
import { Icon } from "@/components/icons";
import { iconSm } from "@/components/shadcn/classes";

/** The bar's buttons: shadcn's small outline button. */
const pill = buttonVariants({ variant: "outline", size: "sm" });

/** What each view reads: hovering or focusing its link reads it ahead, so the click lands on data, not "Loading…". */
const VIEW_SCREENS: Record<string, ScreenName[]> = {
  feed: ["schedule"],
  post: ["writer", "schedule"],
  analytics: ["analytics", "dashboard", "research"],
};
const readAhead = (view: string) => () => VIEW_SCREENS[view]?.forEach((name) => prefetchScreen(name));

const AUTOPILOT_LABEL: Record<Autopilot["platforms"][number], string> = { x: "X", threads: "Threads", linkedin: "LinkedIn" };

const BoltIcon = () => (
  <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />
  </svg>
);

/**
 * Autopilot's switch (owner, 2026-11-13), on every view: on, posts on the chosen platforms go out at their time unless
 * the founder changes them; off, every post waits for Approve and the platforms are kept for the way back. Hidden for a
 * founder who never chose a platform, so the bar is unchanged for them.
 */
function AutopilotSwitch() {
  const [screen, reload] = useScreen("settings");
  const shell = useOptionalShellState();
  const [changed, setChanged] = useState<Autopilot | null>(null);
  const [busy, setBusy] = useState(false);
  useAutopilotChanges(useCallback((value: Autopilot) => setChanged(value), []));
  const ready = screen.status === "ready" ? screen : null;
  const value = changed ?? ready?.data.autopilot ?? null;
  if (!value || value.platforms.length === 0) return null;
  const on = !value.paused;
  const names = value.platforms.map((id) => AUTOPILOT_LABEL[id]).join(", ");

  async function flip() {
    if (!value) return;
    setBusy(true);
    try {
      // Sample settings change only on this page, like the Settings block.
      const next = ready?.live.autopilot
        ? await api<Autopilot>("/cmo/autopilot", jsonBody({ paused: on }, "PATCH"))
        : { ...value, paused: on };
      setChanged(next);
      publishAutopilot(next);
      reload();
      shell?.workChanged();
      shell?.toast(next.paused ? "Autopilot is off. Every post waits for your Approve." : `Autopilot is on for ${names}.`);
    } catch (err) {
      shell?.toast(err instanceof ApiError ? err.message : "Could not change autopilot. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      className={cn(pill, "shrink-0 whitespace-nowrap disabled:cursor-progress disabled:opacity-60 [&_.live]:bg-success", !on && "border-dashed text-subtle")}
      aria-pressed={on}
      disabled={busy}
      title={on ? `Autopilot is on for ${names}. Press to turn it off: every post waits for your Approve.` : `Autopilot is off. Press to turn it back on for ${names}.`}
      onClick={() => void flip()}
      data-testid="autopilot-switch"
    >
      <BoltIcon />
      <span className="max-sm:sr-only">{on ? "Autopilot on" : "Autopilot off"}</span>
      {on ? <span className="relative inline-block size-1.5 rounded-full bg-success after:absolute after:-inset-[3px] after:animate-live after:rounded-full after:bg-success after:opacity-35 after:content-[''] motion-reduce:after:animate-none" aria-hidden="true"></span> : null}
    </button>
  );
}

/**
 * The top bars of the Today canvas (docs/design/today-canvas). Each artboard has its own: `home` (Main), `views`
 * (Calendar, Analytics), `crumbs` (agent pages, Settings, Projects) and `logs`, drawn in Tailwind on the `.k` tokens.
 */
export type TopVariant =
  | { kind: "home" }
  | { kind: "views"; current: "feed" | "post" | "analytics" | null }
  | { kind: "crumbs"; trail: { label: string; href?: string }[]; logs?: boolean; chat?: boolean; credits?: boolean; back?: boolean };

const Chevron = () => (
  <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
    <path d="m6 9 6 6 6-6" />
  </svg>
);

export const ChatIcon = () => (
  <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </svg>
);

const LogsIcon = () => (
  <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
    <polyline points="4 17 10 11 4 5" />
    <line x1="12" x2="20" y1="19" y2="19" />
  </svg>
);

/**
 * The fair-use chip (wave 2): the plan and how much of this period's allowance is used, never a credit balance. Free
 * accounts get the way to the plans. On a phone the plan's name goes; the link keeps the whole sentence for readers.
 */
function UsageChip({ usage }: { usage: PlanUsage }) {
  if (usage.plan !== "pro") {
    return (
      // The bar's one filled button, in the accent, not a grey pill (owner, 2026-11-23: "I can't see the Upgrade button anywhere").
      <Link href="/app/billing#billing-plans" className={cn(buttonVariants({ size: "sm" }), "shrink-0 font-semibold whitespace-nowrap [&_svg]:size-3.5 max-sm:min-h-11")} aria-label="Free plan: upgrade" data-testid="usage-chip">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M12 19V5M5 12l7-7 7 7" />
        </svg>
        <span className="max-sm:sr-only">Free · </span>
        <span>Upgrade</span>
      </Link>
    );
  }
  return (
    <Link
      href="/app/billing"
      className={cn(pill, "group/usage shrink-0 gap-2 whitespace-nowrap text-muted-foreground no-underline")}
      aria-label={`Pro plan: ${usage.percent}% of this month's allowance used`}
      data-testid="usage-chip"
      data-paused={usage.paused ? "" : undefined}
    >
      <span className="inline-block h-1 w-9 overflow-hidden rounded-xs bg-border max-sm:hidden [&>span]:block [&>span]:h-full [&>span]:bg-primary group-data-[paused]/usage:[&>span]:bg-destructive" aria-hidden="true">
        <span style={{ width: `${usage.percent}%` }} />
      </span>
      <span className="max-sm:sr-only">Pro · </span>
      <span>{usage.percent}% used</span>
    </Link>
  );
}

/** People who wrote back and wait for an answer, on the Email view's link. */
function ToAnswer() {
  const [dash] = useScreen("dashboard");
  const n = dash.status === "ready" ? (dash.data.today.email?.toAnswer ?? 0) : 0;
  if (n === 0) return null;
  return (
    <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-brand px-1 text-xs leading-none font-semibold text-brand-foreground tabular-nums" data-testid="view-email-count">
      {n}
      <span className="sr-only"> to answer</span>
    </span>
  );
}

/** The business switcher: the product's initial and name, a menu with what has no other place in the frame. */
function Project({ menu }: { menu: ReactNode }) {
  const ws = useWorkspace();
  // Blank until the workspace loads, like the context column: no placeholder name flashing first.
  const name = ws.ready ? (ws.name ?? siteLabel(ws.site) ?? "Your business") : "";
  const ref = useRef<HTMLDetailsElement>(null);
  return (
    <details className="relative [&>summary::-webkit-details-marker]:hidden [&:not([open])>div]:hidden" ref={ref} onClick={(e) => (e.target as HTMLElement).closest("a") && ref.current?.removeAttribute("open")}>
      {/* Named for screen readers: on a phone the name is hidden and the logo is decorative. */}
      <summary className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "list-none gap-2 border-0 px-2 text-foreground")} aria-label={name || "Business menu"}>
        <CompanyLogo name={name} site={ws.site} size={24} />
        <span className="font-semibold max-sm:inline-block max-sm:max-w-[16vw] max-sm:truncate max-[420px]:group-has-[[data-testid=autopilot-switch]]/bar:hidden">{name}</span>
        <Chevron />
      </summary>
      <div className="absolute top-[calc(100%+6px)] left-0 z-50 flex min-w-[200px] flex-col gap-0.5 rounded-lg border bg-card p-1.5 shadow-[var(--shadow-pop)] max-sm:max-w-[calc(100vw-24px)] [&_form]:m-0 [&_hr]:my-1 [&_hr]:border-0 [&_hr]:border-t [&_:is(a,button)]:flex [&_:is(a,button)]:h-8 [&_:is(a,button)]:w-full [&_:is(a,button)]:cursor-pointer [&_:is(a,button)]:items-center [&_:is(a,button)]:rounded-sm [&_:is(a,button)]:border-0 [&_:is(a,button)]:bg-transparent [&_:is(a,button)]:px-2 [&_:is(a,button)]:text-left [&_:is(a,button)]:text-sm [&_:is(a,button)]:text-foreground [&_:is(a,button)]:no-underline [&_:is(a,button):hover]:bg-accent [&_:is(a,button):focus-visible]:shadow-[inset_0_0_0_2px_var(--accent)] [&_:is(a,button):focus-visible]:outline-none">{menu}</div>
    </details>
  );
}

function Avatar({ email, editor }: { email: string | null; editor: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  return (
    <details className="relative [&>summary::-webkit-details-marker]:hidden [&:not([open])>div]:hidden [&>div]:right-0 [&>div]:left-auto" ref={ref} onClick={(e) => (e.target as HTMLElement).closest("a") && ref.current?.removeAttribute("open")}>
      <summary aria-label="Account" className="inline-flex size-7 cursor-pointer list-none items-center justify-center rounded-full border border-input bg-muted text-[13px] font-semibold text-foreground">
        {(email ?? "?").charAt(0).toUpperCase()}
      </summary>
      <div className="absolute top-[calc(100%+6px)] left-0 z-50 flex min-w-[200px] flex-col gap-0.5 rounded-lg border bg-card p-1.5 shadow-[var(--shadow-pop)] max-sm:max-w-[calc(100vw-24px)] [&_form]:m-0 [&_hr]:my-1 [&_hr]:border-0 [&_hr]:border-t [&_:is(a,button)]:flex [&_:is(a,button)]:h-8 [&_:is(a,button)]:w-full [&_:is(a,button)]:cursor-pointer [&_:is(a,button)]:items-center [&_:is(a,button)]:rounded-sm [&_:is(a,button)]:border-0 [&_:is(a,button)]:bg-transparent [&_:is(a,button)]:px-2 [&_:is(a,button)]:text-left [&_:is(a,button)]:text-sm [&_:is(a,button)]:text-foreground [&_:is(a,button)]:no-underline [&_:is(a,button):hover]:bg-accent [&_:is(a,button):focus-visible]:shadow-[inset_0_0_0_2px_var(--accent)] [&_:is(a,button):focus-visible]:outline-none">
        <span className="truncate px-2 py-1.5 text-[12.5px] text-subtle">{email ?? "Signed in"}</span>
        {editor ? <a href="/app/studio" target="_blank" rel="noopener">Editor ↗</a> : null}
        <Link href="/app/settings">Settings</Link>
        <Link href="/app/billing">Billing</Link>
        {/* The setup tour again: the business, what to post, where Sales looks (hard paywall, owner 2026-11-30). */}
        <Link href="/app/setup?again=1" data-testid="setup-again">Set up again</Link>
        <form action="/auth/signout" method="post">
          <button type="submit">Sign out</button>
        </form>
      </div>
    </details>
  );
}

/** Pages the canvas reaches from the business menu rather than from a rail. */
const MORE = (
  <>
    <Link href="/app/business">Your business</Link>
    <Link href="/app/research">Research: competitors</Link>
    <Link href="/app/business?d=post_plan">What to write</Link>
    <Link href="/app/business?d=post_plan&tab=context">How you write</Link>
    <Link href="/app/settings">Settings</Link>
  </>
);

export function TopBar({
  variant,
  usage,
  email,
  logsOpen,
  onLogs,
  onChat,
  contextOpen = false,
  onContext,
  editor = false,
}: {
  variant: TopVariant;
  usage: PlanUsage;
  email: string | null;
  /** Show the "Editor" link: false while the editor is off in production (`lib/editor-flag.ts`). */
  editor?: boolean;
  logsOpen: boolean;
  onLogs: () => void;
  onChat: () => void;
  /** Phone only (wave 4 C1): the Context column is a sheet, opened from here. */
  contextOpen?: boolean;
  onContext?: () => void;
}) {
  // Feed and Analytics share one bar (owner, 2026-11-10; Post folded into the agent pages 2026-12-19): the business and its accounts on the left, the three
  // views in the middle as links (prefetched, so a switch is instant), credits, Logs and the chat on the right. On the
  // feed the chat is a column, so its button is not needed there.
  const onEmail = (usePathname() ?? "").startsWith("/app/agents/email");
  if (variant.kind === "home" || variant.kind === "views") {
    const current = onEmail ? "email" : variant.kind === "home" ? "feed" : variant.current;
    const views = [
      {
        id: "feed",
        label: "Feed",
        href: "/app",
        icon: (
          <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
            <polyline points="22 12 16 12 14 15 10 15 8 12 2 12" />
            <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
          </svg>
        ),
      },
      // The Email agent is the product's main work (owner, 2026-12-26), so it is a view of its own, one press from anywhere.
      {
        id: "email",
        label: "Email",
        href: "/app/agents/email",
        icon: <Icon name="mail" size={14} />,
      },
      {
        id: "analytics",
        label: "Analytics",
        href: "/app/analytics",
        icon: (
          <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 3v16a2 2 0 0 0 2 2h16" />
            <path d="M18 17V9" />
            <path d="M13 17V5" />
            <path d="M8 17v-3" />
          </svg>
        ),
      },
    ] as const;
    return (
      <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b bg-[var(--top,var(--panel))] px-3 [&_summary:focus-visible]:shadow-[var(--focus)] [&_summary:focus-visible]:outline-none max-sm:h-auto max-sm:min-h-12 max-sm:flex-wrap max-sm:gap-x-1 max-sm:gap-y-1.5 max-sm:px-2 max-sm:py-2 max-sm:[&>*]:min-w-0 max-sm:[&_summary]:min-h-11 max-sm:[&_summary]:min-w-11 max-sm:[&_summary]:justify-center group/bar max-sm:[&>details:first-child]:mr-auto max-sm:[&>details:first-child>summary]:px-1!">
        <Project menu={MORE} />
        <div className="flex-auto max-sm:hidden" />
        <nav className="inline-flex gap-1 max-sm:rounded-md max-sm:border max-sm:bg-muted max-sm:p-0.5 max-sm:order-10 max-sm:flex-auto max-sm:basis-full max-[480px]:max-w-full max-[480px]:min-w-0 max-[480px]:justify-start max-[480px]:overflow-x-auto max-[480px]:[scrollbar-width:none] [&>a]:relative [&>a]:inline-flex [&>a]:h-8 [&>a]:items-center [&>a]:gap-1.5 [&>a]:rounded-sm [&>a]:px-2.5 [&>a]:text-[13.5px] [&>a]:font-medium [&>a]:text-muted-foreground [&>a]:no-underline [&>a:hover]:bg-accent [&>a:hover]:text-foreground [&>a:focus-visible]:shadow-[var(--focus)] [&>a:focus-visible]:outline-none [&>a[aria-current=page]]:font-semibold [&>a[aria-current=page]]:text-foreground sm:[&>a[aria-current=page]]:after:absolute sm:[&>a[aria-current=page]]:after:right-2.5 sm:[&>a[aria-current=page]]:after:-bottom-2 sm:[&>a[aria-current=page]]:after:left-2.5 sm:[&>a[aria-current=page]]:after:h-0.5 sm:[&>a[aria-current=page]]:after:rounded-xs sm:[&>a[aria-current=page]]:after:bg-primary sm:[&>a[aria-current=page]]:after:content-[''] max-sm:[&>a[aria-current=page]]:bg-card max-sm:[&>a[aria-current=page]]:shadow-[0_0_0_1px_var(--line-2)] max-[480px]:[&>a]:flex-none max-[480px]:[&>a]:px-[9px] max-[480px]:[&>a_svg]:hidden" aria-label="View">
          {views.map((v) => (
            <Link key={v.id} href={v.href} aria-current={current === v.id ? "page" : undefined} onMouseEnter={readAhead(v.id)} onFocus={readAhead(v.id)}>
              {v.icon}
              {v.label}
              {v.id === "email" ? <ToAnswer /> : null}
            </Link>
          ))}
        </nav>
        <div className="flex-auto max-sm:hidden" />
        <AutopilotSwitch />
        <UsageChip usage={usage} />
        {onContext ? (
          <button type="button" className={cn(pill, "hidden max-sm:inline-flex")} aria-expanded={contextOpen} aria-controls="td-context" onClick={onContext}>
            <svg className={iconSm} viewBox="0 0 24 24" aria-hidden="true">
              <rect width="18" height="18" x="3" y="3" rx="2" />
              <path d="M9 3v18" />
            </svg>
            <span className="max-sm:sr-only">Context</span>
          </button>
        ) : null}
        <button type="button" className={pill} aria-pressed={logsOpen} onClick={onLogs}>
          <LogsIcon />
          <span className="max-sm:sr-only">Logs</span>
        </button>
        <Avatar email={email} editor={editor} />
      </header>
    );
  }

  return (
    <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b bg-[var(--top,var(--panel))] px-3 [&_summary:focus-visible]:shadow-[var(--focus)] [&_summary:focus-visible]:outline-none max-sm:h-auto max-sm:min-h-12 max-sm:flex-wrap max-sm:gap-x-1 max-sm:gap-y-1.5 max-sm:px-2 max-sm:py-2 max-sm:[&>*]:min-w-0 max-sm:[&_summary]:min-h-11 max-sm:[&_summary]:min-w-11 max-sm:[&_summary]:justify-center">
      <Project menu={MORE} />
      {variant.trail.map((step, index) => (
        <span key={step.label} className={index === variant.trail.length - 1 ? "contents" : "contents max-sm:hidden"}>
          <span className="text-[12.5px] text-subtle">/</span>
          {step.href ? (
            <Link href={step.href} style={{ display: "inline-flex", alignItems: "center", gap: "4px", color: "var(--muted)", textDecoration: "none", fontSize: "13.5px" }}>
              {step.label}
            </Link>
          ) : (
            <span style={{ fontSize: "13.5px", fontWeight: "500" }}>{step.label}</span>
          )}
        </span>
      ))}
      <div className="flex-auto" />
      {variant.credits ? <UsageChip usage={usage} /> : null}
      {variant.logs ? (
        <button type="button" className={pill} aria-pressed={logsOpen} onClick={onLogs}>
          <LogsIcon />
          <span className="max-sm:sr-only">Logs</span>
        </button>
      ) : null}
      {variant.back ? (
        <Link href="/app" className={pill}>
          <span>
            Back<span className="max-sm:sr-only"> to today</span>
          </span>
        </Link>
      ) : null}
      {variant.chat ? (
        <button type="button" className={pill} onClick={onChat}>
          <ChatIcon />
          <span className="max-sm:sr-only">Chat</span>
        </button>
      ) : null}
      <Avatar email={email} editor={editor} />
    </header>
  );
}

