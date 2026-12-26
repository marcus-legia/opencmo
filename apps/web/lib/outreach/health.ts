/**
 * Whether a founder's cold email reaches the Inbox (2026-12-26): how many a mailbox may send today, why it was stopped,
 * and what its domain's DNS says. The database decides the first two (`outreach_ramp`, `outreach_sender_judge`) and
 * `domain.ts` reads the third; this file reads their answers defensively and words them. No Node imports: the page uses it.
 */

/** The most cold emails a day from one mailbox: the last step of `outreach_ramp_step`. */
export const MAILBOX_MAX = 50;
/** The first step, and where a mailbox with neither SPF nor DKIM stays. */
export const MAILBOX_START = 10;

export type SpfState =
  "ok" | "missing" | "no_google" | "two_records" | "too_many" | "unknown";
export type DkimState = "ok" | "missing" | "unknown";
export type DmarcState = "ok" | "missing" | "two_records" | "unknown";

/** `gmail`: an @gmail.com address, which Google signs itself. */
export type DomainHealth =
  | { kind: "gmail" }
  | { kind: "domain"; spf: SpfState; dkim: DkimState; dmarc: DmarcState };

export type PauseReason = "bounces" | "refused" | "unsubscribes";
export type SendingPause = {
  reason: PauseReason;
  count: number;
  sent: number;
  until: string;
};

export type SendingHealth = {
  /** Cold emails today, and the most that may go today. */
  sent: number;
  cap: number;
  /** What the mailbox may send, whatever the founder asked for; null: no mailbox. */
  ramp: number | null;
  pause: SendingPause | null;
  /** Null: not read yet. */
  domain: DomainHealth | null;
};

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const count = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T): T =>
  all.includes(v as T) ? (v as T) : or;

const SPF = ["ok", "missing", "no_google", "two_records", "too_many", "unknown"] as const;
const DKIM = ["ok", "missing", "unknown"] as const;
const DMARC = ["ok", "missing", "two_records", "unknown"] as const;

function readDomain(raw: unknown): DomainHealth | null {
  const d = obj(raw);
  if (d.kind === "gmail") return { kind: "gmail" };
  if (d.kind !== "domain") return null;
  return {
    kind: "domain",
    spf: oneOf(d.spf, SPF, "unknown"),
    dkim: oneOf(d.dkim, DKIM, "unknown"),
    dmarc: oneOf(d.dmarc, DMARC, "unknown"),
  };
}

/** `outreach_send_today()`, made safe to use. */
export function readSending(raw: unknown): SendingHealth {
  const r = obj(raw);
  const p = obj(r.pause);
  const until = typeof p.until === "string" ? p.until : null;
  return {
    sent: count(r.sent),
    cap: count(r.cap),
    ramp: count(r.ramp) || null,
    pause: until
      ? {
          reason: oneOf(p.reason, ["bounces", "refused", "unsubscribes"] as const, "bounces"),
          count: count(p.count),
          sent: count(p.sent),
          until,
        }
      : null,
    domain: readDomain(r.domain),
  };
}

/** Everything is in place. An answer DNS did not give is not a yes. */
export function domainOk(d: DomainHealth): boolean {
  return (
    d.kind === "gmail" ||
    (d.spf === "ok" && d.dkim === "ok" && d.dmarc === "ok")
  );
}

/**
 * Neither SPF nor DKIM vouches for the mail, and Gmail asks every sender for one of them. The mailbox stays at
 * `MAILBOX_START` a day. Only what DNS really said counts: a lookup that failed never holds anyone back.
 */
export function domainWeak(d: DomainHealth): boolean {
  return (
    d.kind === "domain" &&
    d.spf !== "ok" &&
    d.spf !== "unknown" &&
    d.dkim === "missing"
  );
}

export type DomainRow = {
  key: "spf" | "dkim" | "dmarc";
  title: string;
  state: "ok" | "fix" | "unknown";
  line: string;
  /** A DNS record to add: its name and its value. */
  record?: { name: string; value: string };
  help?: string;
};

const HELP = "https://knowledge.workspace.google.com/admin/security/";
const UNREAD = "DNS did not answer. Check again in a few minutes.";

/** The three records, each with what to do about it. */
export function domainRows(
  d: Extract<DomainHealth, { kind: "domain" }>,
  domain: string,
): DomainRow[] {
  const spf: Record<SpfState, Omit<DomainRow, "key" | "title">> = {
    ok: { state: "ok", line: "Google may send for your domain." },
    missing: {
      state: "fix",
      line: "Nothing says Google may send for your domain. Add this TXT record.",
      record: { name: domain, value: "v=spf1 include:_spf.google.com ~all" },
    },
    no_google: {
      state: "fix",
      line: "Your SPF record leaves Google out. Add include:_spf.google.com to it, right after v=spf1.",
    },
    two_records: {
      state: "fix",
      line: "Your domain has two SPF records, so servers ignore both. Merge them into one.",
    },
    too_many: {
      state: "fix",
      line: "Your SPF record looks up more than 10 names before it gets to Google, so it fails. Remove the services you no longer use.",
    },
    unknown: { state: "unknown", line: UNREAD },
  };
  const dkim: Record<DkimState, Omit<DomainRow, "key" | "title">> = {
    ok: { state: "ok", line: "Google signs your emails with your domain." },
    missing: {
      state: "fix",
      line: "No Google signature found. In the Google Admin console, open Apps, Google Workspace, Gmail, Authenticate email, and turn it on. If you chose your own prefix there, you can ignore this.",
    },
    unknown: { state: "unknown", line: UNREAD },
  };
  const dmarc: Record<DmarcState, Omit<DomainRow, "key" | "title">> = {
    ok: { state: "ok", line: "Servers know what to do with mail that fakes your domain." },
    missing: {
      state: "fix",
      line: "Add this TXT record once SPF and DKIM are on. It only watches: no email of yours is held back.",
      record: { name: `_dmarc.${domain}`, value: "v=DMARC1; p=none" },
    },
    two_records: {
      state: "fix",
      line: "Your domain has two DMARC records, so servers ignore both. Keep one.",
    },
    unknown: { state: "unknown", line: UNREAD },
  };
  const row = (
    key: DomainRow["key"],
    title: string,
    say: Omit<DomainRow, "key" | "title">,
  ): DomainRow => ({
    key,
    title,
    ...say,
    ...(say.state === "fix" ? { help: `${HELP}set-up-${key}` } : {}),
  });
  return [
    row("spf", "SPF", spf[d.spf]),
    row("dkim", "DKIM", dkim[d.dkim]),
    row("dmarc", "DMARC", dmarc[d.dmarc]),
  ];
}

/** How many this mailbox may send, and how that changes. */
export function rampLine(s: Pick<SendingHealth, "ramp" | "domain">): string {
  if (s.ramp === null) return "";
  if (s.domain && domainWeak(s.domain))
    return `This mailbox stays at ${s.ramp} new emails a day until SPF or DKIM is on.`;
  if (s.ramp >= MAILBOX_MAX)
    return `This mailbox may send ${s.ramp} new emails a day, the most Ferreto sends from one.`;
  return `This mailbox may send ${s.ramp} new emails a day. It goes up with the days you send, up to ${MAILBOX_MAX}. Answers never count.`;
}

/** Why cold sending stopped: what happened, then what to do before starting again. */
export function pauseText(p: SendingPause): { title: string; line: string } {
  const of = p.sent > 0 ? ` of your last ${p.sent}` : "";
  switch (p.reason) {
    case "refused":
      return {
        title: "New emails are paused",
        line: `Mail servers refused ${p.count}${of} because of the sender, not the address. Check your domain in Settings before you start again.`,
      };
    case "unsubscribes":
      return {
        title: "New emails are paused",
        line: `${p.count}${of} people unsubscribed. The next step after that is Report spam. Look at who you write to, and why, before you start again.`,
      };
    default:
      return {
        title: "New emails are paused",
        line: `${p.count}${of} emails came back. More of that puts your mail in Spam. Send to Sure addresses first.`,
      };
  }
}
