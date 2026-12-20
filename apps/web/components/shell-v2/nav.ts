/**
 * The v2 rail (Main.dc.html). Each entry names the screen it opens, so the rail can hide a screen that is not live in
 * production instead of showing it as "coming soon".
 */

export type ScreenName =
  | "dashboard"
  | "analytics"
  | "brain"
  | "library"
  | "research"
  | "writer"
  | "studio"
  | "schedule"
  | "settings";

/** Departments that can be stuck; the rail puts a red square next to them. */
export type DepartmentName = "research" | "writer" | "studio" | "schedule" | "publish";

export type NavEntry = {
  /** Null for entries that are not a v2 screen (the editor) and are always shown. */
  screen: ScreenName | null;
  label: string;
  href: string;
  /** Layout segments under `app/app/` that light this entry. */
  segments: (string | null)[];
  department?: DepartmentName;
};

/** The Dashboard (the inbox, where every approval waits) leads. */
export const NAV_MAIN: NavEntry[] = [{ screen: "dashboard", label: "Dashboard", href: "/app", segments: [null, "inbox"] }];

/**
 * The CMO loop in the owner's order (cmo-review-2 §2.1): Writer writes, Studio builds from the approved words,
 * Schedule posts. (Sales ran beside the loop until it was deleted on 2026-12-18.)
 */
export const NAV_DEPARTMENTS: NavEntry[] = [
  // The drafts live on each channel agent now (2026-12-19); standing on one is standing in the Writer.
  { screen: "writer", label: "Posts", href: "/app", segments: ["agents"], department: "writer" },
  { screen: "studio", label: "Studio", href: "/app/studio", segments: ["studio", "projects", "jobs"], department: "studio" },
];

/** Reachable, but they do not lead: the business documents and Brand Kit, research, numbers and memory. */
export const NAV_MORE: NavEntry[] = [
  { screen: "library", label: "Library", href: "/app/library", segments: ["library", "brand"] },
  { screen: "research", label: "Research", href: "/app/research", segments: ["research"], department: "research" },
  { screen: "analytics", label: "Analytics", href: "/app/analytics", segments: ["analytics"] },
  { screen: "brain", label: "Brain", href: "/app/brain", segments: ["brain"] },
];

export const NAV_SETTINGS: NavEntry = { screen: "settings", label: "Settings", href: "/app/settings", segments: ["settings", "billing"] };

export const isCurrent = (entry: NavEntry, segment: string | null) => entry.segments.includes(segment);
