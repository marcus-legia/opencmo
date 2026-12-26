/**
 * The People tab: everyone the founder deals with in one list, whoever found them, each with the one thing that comes next.
 * The rules live in SQL (`outreach_book`, `outreach_people_add`); this file reads the answers defensively and words them,
 * for the page and for the founder's own Claude (`packages/mcp-server/src/groups/customers.ts`). Pure: `book.check.ts`.
 */

import { CURRENCIES, type Currency, type Money } from "./numbers";

export const BOOK_VIEWS = ["todo", "open", "won", "closed", "all"] as const;
export type BookView = (typeof BOOK_VIEWS)[number];
export const BOOK_VIEW_LABEL: Record<BookView, string> = { todo: "Your turn", open: "In progress", won: "Won", closed: "Closed", all: "Everyone" };

export const STAGES = ["answer", "back", "follow_up", "ready", "talking", "sent", "later", "writing", "checking", "won", "declined", "bounced",
  "closed", "skipped", "not_fit", "set_aside", "no_address"] as const;
export type Stage = (typeof STAGES)[number];

export type BookPerson = {
  id: string;
  /** The business. */
  name: string;
  site: string;
  person: string | null;
  email: string | null;
  stage: Stage;
  /** The day that goes with the stage: to write again, or when the next follow-up is due. */
  nextOn: string | null;
  /** The last thing said, and by whom. */
  lastAt: string | null;
  lastBy: "you" | "them" | null;
  /** The start of their latest reply: a stranger's words. */
  said: string | null;
  about: string | null;
  why: string | null;
  subject: string | null;
  /** What the founder wrote about them when they added them. */
  note: string | null;
  /** The founder added them; else the radar found them. */
  added: boolean;
  worth: Money | null;
};

export type Book = {
  /** False before the first top-up: the list is locked, not empty. */
  open: boolean;
  people: BookPerson[];
  total: number;
  counts: Record<BookView, number>;
  /** A search for new people is running. */
  searching: boolean;
};

export type BookEntry = { at: string; by: "you" | "them" | "ferreto"; kind: string; text: string | null };
export type BookDetail = BookPerson & { draft: { subject: string; body: string } | null; history: BookEntry[] };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const text = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

function readPerson(raw: unknown): BookPerson | null {
  const r = obj(raw);
  const id = text(r.id);
  const site = text(r.site);
  const stage = STAGES.find((s) => s === r.stage);
  if (!id || !site || !stage) return null;
  const currency = CURRENCIES.find((c) => c === r.won_currency) as Currency | undefined;
  return {
    id, site, stage,
    name: text(r.name) ?? site,
    person: text(r.person),
    email: text(r.email),
    nextOn: text(r.next_on),
    lastAt: text(r.last_at),
    lastBy: r.last_by === "you" || r.last_by === "them" ? r.last_by : null,
    said: text(r.said),
    about: text(r.about),
    why: text(r.why),
    subject: text(r.subject),
    note: text(r.note),
    added: r.added === true,
    worth: currency && typeof r.won_cents === "number" ? { currency, cents: r.won_cents } : null,
  };
}

/** `outreach_book`'s jsonb. */
export function readBook(raw: unknown): Book {
  const r = obj(raw);
  const c = obj(r.counts);
  return {
    open: r.open === true,
    people: list(r.people).flatMap((p) => readPerson(p) ?? []),
    total: count(r.total),
    counts: { todo: count(c.todo), open: count(c.open), won: count(c.won), closed: count(c.closed), all: count(c.all) },
    searching: r.searching === true,
  };
}

/** `outreach_book_person`'s jsonb; null when there is no such person. */
export function readBookPerson(raw: unknown): BookDetail | null {
  const person = readPerson(raw);
  if (!person) return null;
  const r = obj(raw);
  const draft = obj(r.draft);
  const subject = text(draft.subject);
  const body = text(draft.body);
  return {
    ...person,
    draft: subject && body ? { subject, body } : null,
    history: list(r.history).flatMap((h) => {
      const e = obj(h);
      const at = text(e.at);
      const by = e.by === "you" || e.by === "them" || e.by === "ferreto" ? e.by : null;
      return at && by ? [{ at, by, kind: text(e.kind) ?? "", text: text(e.text) }] : [];
    }),
  };
}

// ---------------------------------------------------------------------------------------------------------- the next step

const day = (iso: string | null, timeZone?: string): string =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(timeZone ? { timeZone } : {}) }) : "";

/** Where they stand, in a few words. */
export function stageText(p: Pick<BookPerson, "stage" | "nextOn">, timeZone?: string): string {
  switch (p.stage) {
    case "answer": return "Wrote back";
    case "back": return "Time to write again";
    case "follow_up": return "Follow-up due";
    case "ready": return "First email ready";
    case "talking": return "You answered";
    case "sent": return p.nextOn ? `Follow-up on ${day(p.nextOn, timeZone)}` : "Waiting for a reply";
    case "later": return p.nextOn ? `Write again on ${day(p.nextOn, timeZone)}` : "Not now";
    case "writing": return "Writing the first email";
    case "checking": return "Finding a working address";
    case "won": return "Customer";
    case "declined": return "Said no";
    case "bounced": return "Address does not work";
    case "closed": return "Closed";
    case "skipped": return "Skipped";
    case "not_fit": return "Not a fit";
    case "set_aside": return "Set aside";
    case "no_address": return "No working address";
  }
}

const EMAIL = "/app/agents/email";
/** The founder's next move with this person, as one button; null when it is not their turn. Sending is always theirs, on that page. */
export function nextStep(p: Pick<BookPerson, "id" | "stage">): { label: string; href: string } | null {
  switch (p.stage) {
    case "answer": return { label: "Answer", href: `${EMAIL}/replies?person=${p.id}` };
    case "back": return { label: "Write again", href: `${EMAIL}/replies?person=${p.id}` };
    case "follow_up": return { label: "Follow up", href: `${EMAIL}/replies?tab=follow_ups&person=${p.id}` };
    case "ready": return { label: "Read and send", href: `${EMAIL}?person=${p.id}` };
    default: return null;
  }
}

/** The line under a name: their words first, then why they are worth an email. */
export function bookLine(p: BookPerson): string {
  if (p.said && (p.stage === "answer" || p.stage === "back" || p.stage === "later" || p.stage === "declined"))
    return `“${p.said.replace(/\s+/g, " ").trim()}”`;
  if (p.stage === "ready" && p.subject) return p.subject;
  return p.why ?? p.about ?? p.note ?? p.email ?? "";
}

const KIND_TEXT: Record<string, string> = {
  first: "You wrote first", follow_up: "You followed up", answer: "You answered", reply: "They wrote back", no: "They said no",
  auto: "Automatic reply", bounce: "The email came back", unsubscribe: "They asked to stop", added: "You added them", found: "Ferreto found them", won: "Became a customer",
};
export const entryText = (e: Pick<BookEntry, "kind">): string => KIND_TEXT[e.kind] ?? "Email";

// --------------------------------------------------------------------------------------------------- adding businesses

export const ADD_MAX = 50;
export type NewPerson = { website?: string; email?: string; name?: string; person?: string; note?: string };

/**
 * What the founder pasted, one business per line or separated by commas: websites, addresses, or both ("acme.com ana@acme.com").
 * Other words on a line are left out. The database decides what each one is.
 */
export function readPasted(pasted: string): NewPerson[] {
  const out: NewPerson[] = [];
  const seen = new Set<string>();
  for (const line of pasted.split(/[\n\r]+/)) {
    const words = line.split(/[\s,;<>()"]+/).filter(Boolean);
    const emails = words.filter((w) => /^(mailto:)?[^@\s]+@[^@\s]+\.[a-z]{2,}\.?$/i.test(w)).map((w) => w.replace(/^mailto:/i, "").replace(/\.$/, "").toLowerCase());
    const sites = words.filter((w) => !w.includes("@") && /^(https?:\/\/)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}([/?#:].*)?$/i.test(w));
    // One of each is one business; any other mix is one business per word.
    const found: NewPerson[] = sites.length === 1 && emails.length === 1 ? [{ website: sites[0], email: emails[0] }]
      : [...sites.map((website) => ({ website })), ...emails.map((email) => ({ email }))];
    for (const p of found) {
      const key = `${(p.website ?? "").toLowerCase()}|${p.email ?? ""}`;
      if (!seen.has(key)) out.push(p);
      seen.add(key);
    }
  }
  return out;
}

export type AddStatus = "added" | "already" | "blocked" | "bad_address" | "needs_website" | "invalid" | "later";
export type AddResult = { input: string; site: string | null; id: string | null; status: AddStatus };
const ADD_STATUSES: AddStatus[] = ["added", "already", "blocked", "bad_address", "needs_website", "invalid", "later"];

/** `outreach_people_add`'s jsonb. */
export function readAdded(raw: unknown): { added: number; people: AddResult[]; task: string | null } {
  const r = obj(raw);
  return {
    added: count(r.added),
    task: text(r.task),
    people: list(r.people).map((p) => {
      const row = obj(p);
      return { input: text(row.input) ?? "", site: text(row.site), id: text(row.id), status: ADD_STATUSES.find((s) => s === row.status) ?? "invalid" };
    }),
  };
}

/** What became of one that was not added. */
export function addedText(r: Pick<AddResult, "status">): string {
  switch (r.status) {
    case "added": return "Added";
    case "already": return "Already on your list";
    case "blocked": return "On your block list";
    case "bad_address": return "That address does not exist";
    case "needs_website": return "Add their website too: anyone can have this kind of address";
    case "later": return "200 a day is the most. Add it tomorrow";
    case "invalid": return "Not a website or an email address";
  }
}

export type BookPrices = { search: number; add: number };
/** `outreach_book_prices`' jsonb, in thousandths of a credit. */
export function readPrices(raw: unknown): BookPrices | null {
  const r = obj(raw);
  return typeof r.search === "number" && typeof r.add === "number" ? { search: r.search, add: r.add } : null;
}
