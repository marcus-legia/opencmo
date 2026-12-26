/**
 * What waits on the founder in the Email agent (owner, 2026-12-25): people to answer, people whose day has come,
 * follow-ups due, and emails ready to send. Counted once in SQL (`outreach_todo_for`), worded once here, so the Feed,
 * the morning email and the weekly report say the same thing. Pure; `todo.check.ts` reads every line.
 */

export type TodoPerson = {
  id: string;
  /** The business. */
  name: string;
  person: string | null;
  kind: "reply" | "back";
  replyId: string | null;
  /** The start of their latest reply. */
  text: string;
  at: string | null;
};

/** An email that is ready: the business and its subject line. */
export type TodoDraft = { name: string; subject: string };

export type OutreachTodo = {
  replies: number;
  /** "Not now" people whose day has come. */
  back: number;
  followUps: number;
  ready: number;
  /** Of `ready`, written since the last morning email. */
  fresh: number;
  /** At most five: people to answer first, then the ones who are back. */
  people: TodoPerson[];
  /** The newest three of `ready`, for the morning email. */
  drafts: TodoDraft[];
};

const count = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** The database's jsonb, made safe to use: anything missing is nothing waiting. */
export function readTodo(raw: unknown): OutreachTodo {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  return {
    replies: count(r.replies),
    back: count(r.back),
    followUps: count(r.followUps),
    ready: count(r.ready),
    fresh: count(r.fresh),
    drafts: (Array.isArray(r.drafts) ? r.drafts : []).flatMap((d) => {
      const row = (d && typeof d === "object" ? d : {}) as Record<string, unknown>;
      const line = (v: unknown) => text(v).replace(/\s+/g, " ").trim();
      return line(row.name) ? [{ name: line(row.name), subject: line(row.subject) }] : [];
    }),
    people: (Array.isArray(r.people) ? r.people : []).flatMap((p) => {
      const row = (p && typeof p === "object" ? p : {}) as Record<
        string,
        unknown
      >;
      if (typeof row.id !== "string") return [];
      return [
        {
          id: row.id,
          name: text(row.name),
          person: text(row.person) || null,
          kind: row.kind === "back" ? ("back" as const) : ("reply" as const),
          replyId: text(row.replyId) || null,
          text: text(row.text).replace(/\s+/g, " ").trim(),
          at: text(row.at) || null,
        },
      ];
    }),
  };
}

export const EMPTY_TODO: OutreachTodo = readTodo(null);

/** "Ana Lee, One Studio", or the business alone. */
export function whoIs(p: Pick<TodoPerson, "name" | "person">): string {
  return p.person ? `${p.person}, ${p.name}` : p.name;
}

export type TodoLine = {
  id: "replies" | "back" | "follow_ups" | "ready";
  title: string;
  detail: string | null;
  href: string;
  /** What the button says. */
  label: string;
};

const REPLIES = "/app/agents/email/replies";
const cut = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;

function names(people: TodoPerson[], total: number): string | null {
  const shown = people.slice(0, 2).map((p) => p.person ?? p.name);
  if (shown.length === 0) return null;
  const more = total - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(" and ");
}

/** One line for each kind of work waiting, the most urgent first. */
export function todoLines(todo: OutreachTodo): TodoLine[] {
  const lines: TodoLine[] = [];
  const replied = todo.people.filter((p) => p.kind === "reply");
  const back = todo.people.filter((p) => p.kind === "back");
  if (todo.replies > 0) {
    const one = todo.replies === 1 ? replied[0] : undefined;
    lines.push({
      id: "replies",
      title: one
        ? `${cut(whoIs(one), 120)} wrote back`
        : `${todo.replies} ${todo.replies === 1 ? "person" : "people"} wrote back`,
      detail: one
        ? one.text
          ? `“${cut(one.text, 160)}”`
          : null
        : names(replied, todo.replies),
      href: REPLIES,
      label: "Answer",
    });
  }
  if (todo.back > 0) {
    const one = todo.back === 1 ? back[0] : undefined;
    lines.push({
      id: "back",
      title: one
        ? `Time to write to ${cut(whoIs(one), 120)} again`
        : `Time to write to ${todo.back} people again`,
      detail: one ? "They said not now. This is the day you picked." : names(back, todo.back),
      href: REPLIES,
      label: "Write",
    });
  }
  if (todo.followUps > 0)
    lines.push({
      id: "follow_ups",
      title: `${todo.followUps} ${todo.followUps === 1 ? "follow-up is" : "follow-ups are"} ready to send`,
      detail: null,
      href: `${REPLIES}?tab=follow_ups`,
      label: "Review",
    });
  if (todo.ready > 0)
    lines.push({
      id: "ready",
      title: `${todo.ready} ${todo.ready === 1 ? "first email is" : "first emails are"} ready to send`,
      detail: null,
      href: "/app/agents/email",
      label: "Review",
    });
  return lines;
}

/** Worth an email of its own this morning: someone to answer or write to again, or emails written since the last one. */
export function todoIsNews(todo: OutreachTodo): boolean {
  return todo.replies > 0 || todo.back > 0 || todo.fresh > 0;
}
