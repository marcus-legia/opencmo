import Link from "next/link";

/**
 * Post's pages under one row of tabs (owner, 2026-11-29): the drafts, the calendar, the composer to write one by hand,
 * and the plan that decides what Ferreto writes. Before, the plan lived in three places (the bottom of the Calendar, a
 * Feed icon and Your business) and the calendar hid behind a "List / Week / Month" switch the founder did not read as a
 * page.
 */
export function PostTabs({ current }: { current: "drafts" | "calendar" | "composer" | "plan" }) {
  const tab = (id: typeof current, label: string, href: string) => (
    <Link href={href} aria-current={current === id ? "page" : undefined} scroll={false}>
      {label}
    </Link>
  );
  return (
    <nav aria-label="Post" className="ui-tabs pt-tabs" data-testid="post-tabs">
      {tab("drafts", "Drafts", "/app/writer")}
      {tab("calendar", "Calendar", "/app/schedule")}
      {tab("composer", "Composer", "/app/compose")}
      {tab("plan", "Plan", "/app/plan")}
    </nav>
  );
}
