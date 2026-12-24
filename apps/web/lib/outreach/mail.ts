/**
 * The founder's own Gmail, through Zernio (cold outreach spec 05). Connect, check the mailbox is this founder's, send
 * one email, let go of the mailbox. Zernio API v1, the same as posting (`departments/publish/zernio.ts`); v1 runs until
 * 2027-03-07 and the move to v2 is an open task.
 *
 * Which one runs: `OPENCMO_MAIL_FAKE=1` picks the fake (local, checks): connect and send work and nothing leaves the
 * machine. Zernio runs only when both `ZERNIO_API_KEY` and `OPENCMO_MAIL_LIVE=1` are set: the key alone (it sits in
 * `.env.local`, which points at production) never sends a real email.
 */

import { createHash } from "node:crypto";

import { ZERNIO_BASE_URL } from "@/lib/departments/publish/zernio";

import { addressOf, headerMap } from "./replies";

export type MailErrorKind =
  "not_configured" | "disconnected" | "cap" | "invalid" | "unavailable";

export class MailError extends Error {
  constructor(
    readonly kind: MailErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export type OutgoingEmail = {
  accountId: string;
  /** The founder's mailbox: where "unsubscribe" replies go. */
  from: string;
  to: string;
  subject: string;
  text: string;
  /** The message row's id: a retried send is the same email at Zernio, never a second one. */
  idempotencyKey: string;
};

/** A follow-up or an answer (spec 06): a reply in the first email's thread. */
export type ThreadReply = {
  accountId: string;
  from: string;
  /** Our last message (a follow-up) or theirs (an answer), at Zernio. */
  messageId: string;
  /**
   * Set for a follow-up: it answers our own email, and a reply goes to the original sender by default (Zernio's docs),
   * which would be the founder. An answer leaves it out and goes to whoever wrote.
   */
  to?: string;
  text: string;
  /** Follow-ups carry the List-Unsubscribe header like the first email; answers do not. */
  unsubscribe: boolean;
  idempotencyKey: string;
};

/** One email read back from Zernio: who sent it, its own words, its headers (lower-case names). */
export type ReadEmail = {
  id: string;
  threadId: string | null;
  from: string | null;
  subject: string | null;
  text: string | null;
  headers: Record<string, string>;
};

export type MailAdapter = {
  name: "zernio" | "fake";
  /** The founder's Zernio profile id, made the first time. */
  profile(userId: string, known: string | null): Promise<string>;
  /** Where the founder goes to allow Gmail. */
  connectLink(profileId: string, returnUrl: string): Promise<string>;
  /** The mailbox Zernio sent back, only when Zernio lists it as a Google mailbox under this founder's profile. */
  mailbox(
    profileId: string,
    accountId: string,
  ): Promise<{ accountId: string; address: string } | null>;
  send(email: OutgoingEmail): Promise<{ id: string; threadId: string | null }>;
  reply(email: ThreadReply): Promise<{ id: string; threadId: string | null }>;
  readMessage(accountId: string, messageId: string): Promise<ReadEmail>;
  /** Who wrote each message of a thread, oldest first; null when Zernio's answer has no list to read. */
  threadSenders(
    accountId: string,
    threadId: string,
  ): Promise<{ id: string; from: string | null }[] | null>;
  /** Mail with the subject "unsubscribe" since a time (the List-Unsubscribe mailto opens a new one). */
  findUnsubscribes(
    accountId: string,
    since: Date,
  ): Promise<{ id: string; from: string | null; subject: string | null }[]>;
  /** Deletes the mailbox at Zernio (each one is billed); already gone counts as done. */
  disconnect(accountId: string): Promise<void>;
};

/** Every email carries this header: "unsubscribe" comes back as a reply to the founder (handled in spec 06). */
export function unsubscribeHeaders(from: string): Record<string, string> {
  return { "List-Unsubscribe": `<mailto:${from}?subject=unsubscribe>` };
}

export function mailAdapter(
  env: Record<string, string | undefined> = process.env,
): MailAdapter {
  if (env.OPENCMO_MAIL_FAKE === "1") return fakeMail();
  const apiKey = env.ZERNIO_API_KEY?.trim();
  if (apiKey && env.OPENCMO_MAIL_LIVE === "1") return zernioMail({ apiKey });
  throw new MailError(
    "not_configured",
    "Sending from Gmail is not switched on yet.",
  );
}

type Fetch = typeof fetch;
const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;

/** Zernio's answer as the founder reads it. */
export function mailError(status: number, body: unknown): MailError {
  const b = obj(body);
  const code =
    `${str(b.code) ?? ""} ${str(obj(b.error).code) ?? ""} ${str(b.error) ?? ""}`.toLowerCase();
  if (
    status === 401 ||
    status === 412 ||
    /disconnect|auth_failed|scope|reconnect/.test(code)
  ) {
    return new MailError(
      "disconnected",
      "Your Gmail lost its connection. Connect it again in Settings.",
    );
  }
  if (status === 429)
    return new MailError(
      "cap",
      "Gmail's limit for today is reached. The rest wait for tomorrow.",
    );
  if (status === 402 || status === 403)
    return new MailError(
      "not_configured",
      "Sending is paused on our side. Try again later.",
    );
  if (status === 400 || status === 422)
    return new MailError(
      "invalid",
      "Gmail did not accept this email. Check the address and the text.",
    );
  return new MailError(
    "unavailable",
    "Gmail did not answer. Try again in a minute.",
  );
}

export function zernioMail({
  apiKey,
  baseUrl = ZERNIO_BASE_URL,
  fetch: doFetch = fetch,
}: {
  apiKey: string;
  baseUrl?: string;
  fetch?: Fetch;
}): MailAdapter {
  const base = baseUrl.replace(/\/+$/, "");
  async function call(
    method: "GET" | "POST" | "DELETE",
    path: string,
    init: { body?: unknown; idempotencyKey?: string; ok?: number[] } = {},
  ) {
    let res: Response;
    try {
      res = await doFetch(`${base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...(init.idempotencyKey
            ? { "Idempotency-Key": init.idempotencyKey }
            : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new MailError(
        "unavailable",
        "Gmail did not answer. Try again in a minute.",
      );
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (res.ok || init.ok?.includes(res.status)) return body;
    throw mailError(res.status, body);
  }

  return {
    name: "zernio",
    async profile(userId, known) {
      if (known) return known;
      // Found again by our user id, so a retried connect never makes a second profile (as in posting).
      const externalId = `opencmo:${userId}`;
      const found = obj(
        await call(
          "GET",
          `/profiles?externalId=${encodeURIComponent(externalId)}`,
        ),
      );
      const existing = (Array.isArray(found.profiles) ? found.profiles : [])
        .map(obj)
        .find((p) => p.externalId === externalId);
      if (existing && str(existing._id)) return str(existing._id)!;
      const name = `opencmo-${createHash("sha256").update(userId).digest("hex").slice(0, 16)}`;
      const made = obj(
        await call("POST", "/profiles", {
          body: { name, externalId },
          idempotencyKey: `profile:${userId}`,
          ok: [409],
        }),
      );
      const id =
        str(obj(made.profile)._id) ?? str(obj(made.details).existingProfileId);
      if (!id)
        throw new MailError(
          "unavailable",
          "Your Gmail could not be connected. Try again.",
        );
      return id;
    },
    async connectLink(profileId, returnUrl) {
      const q = new URLSearchParams({
        profileId,
        scopes: "email",
        redirect_url: returnUrl,
      });
      const url = str(obj(await call("GET", `/connect/google?${q}`)).authUrl);
      if (!url || !url.startsWith("https://"))
        throw new MailError(
          "unavailable",
          "The Gmail page could not be opened. Try again.",
        );
      return url;
    },
    async mailbox(profileId, accountId) {
      const body = obj(
        await call(
          "GET",
          `/accounts?profileId=${encodeURIComponent(profileId)}`,
        ),
      );
      const rows = (Array.isArray(body.accounts) ? body.accounts : []).map(obj);
      const row = rows.find((a) => str(a._id) === accountId);
      if (!row || str(row.platform) !== "google" || row.isActive === false)
        return null;
      const profile = str(row.profileId) ?? str(obj(row.profileId)._id);
      const address = str(row.username)?.toLowerCase() ?? null;
      if (profile !== profileId || !address || !address.includes("@"))
        return null;
      return { accountId, address };
    },
    async send(email) {
      const body = obj(
        await call("POST", "/email/messages", {
          idempotencyKey: email.idempotencyKey,
          body: {
            accountId: email.accountId,
            to: [{ email: email.to }],
            subject: email.subject,
            text: email.text,
            headers: unsubscribeHeaders(email.from),
            // Spec 06: Zernio's email.thread_replied fires only for mail sent with this (free).
            trackReplies: true,
          },
        }),
      );
      return sentMessage(body);
    },
    async reply(email) {
      const body = obj(
        await call(
          "POST",
          `/email/messages/${encodeURIComponent(email.messageId)}/reply`,
          {
            idempotencyKey: email.idempotencyKey,
            body: {
              accountId: email.accountId,
              ...(email.to ? { to: [{ email: email.to }] } : {}),
              text: email.text,
              ...(email.unsubscribe
                ? { headers: unsubscribeHeaders(email.from) }
                : {}),
              trackReplies: true,
            },
          },
        ),
      );
      return sentMessage(body);
    },
    async readMessage(accountId, messageId) {
      const q = new URLSearchParams({
        accountId,
        clean: "true",
        includeHeaders: "true",
      });
      const body = obj(
        await call(
          "GET",
          `/email/messages/${encodeURIComponent(messageId)}?${q}`,
        ),
      );
      const m = unwrap(body);
      return {
        id: str(m.id) ?? messageId,
        threadId: str(m.threadId),
        from: addressOf(m.from) ?? addressOf(m.sender),
        subject: str(m.subject),
        // The words they added, without the quoted email (Zernio's `clean`), else the whole text.
        text: str(obj(m.clean).text) ?? str(m.text),
        headers: headerMap(m.headers),
      };
    },
    async threadSenders(accountId, threadId) {
      const q = new URLSearchParams({ accountId });
      const body = obj(
        await call(
          "GET",
          `/email/threads/${encodeURIComponent(threadId)}?${q}`,
        ),
      );
      const t = unwrap(body);
      const list = Array.isArray(t.messages)
        ? t.messages
        : Array.isArray(obj(t.thread).messages)
          ? (obj(t.thread).messages as unknown[])
          : null;
      if (!list) return null;
      return list
        .map(obj)
        .map((m) => ({ id: str(m.id) ?? "", from: addressOf(m.from) }))
        .filter((m) => m.id);
    },
    async findUnsubscribes(accountId, since) {
      const q = new URLSearchParams({
        accountId,
        subject: "unsubscribe",
        after: since.toISOString(),
        limit: String(UNSUBSCRIBE_PAGE),
      });
      const body = obj(await call("GET", `/email/messages?${q}`));
      const rows = Array.isArray(body.data)
        ? body.data
        : Array.isArray(body.messages)
          ? body.messages
          : [];
      return rows
        .map(obj)
        .map((m) => ({
          id: str(m.id) ?? "",
          from: addressOf(m.from),
          subject: str(m.subject),
        }))
        .filter((m) => m.id);
    },
    async disconnect(accountId) {
      await call("DELETE", `/accounts/${encodeURIComponent(accountId)}`, {
        ok: [404],
      });
    },
  };
}

/** One search for "unsubscribe" mail returns at most this many: a full page means there may be more. */
export const UNSUBSCRIBE_PAGE = 50;

/** v1 wraps an object in `data`; v2 does not. */
function unwrap(body: Record<string, unknown>): Record<string, unknown> {
  const data = obj(body.data);
  return Object.keys(data).length > 0 ? data : body;
}

function sentMessage(body: Record<string, unknown>): {
  id: string;
  threadId: string | null;
} {
  const message = unwrap(body);
  const id = str(message.id) ?? str(message._id);
  if (!id)
    throw new MailError(
      "unavailable",
      "Gmail did not confirm the email. Check your Sent folder before sending again.",
    );
  return { id, threadId: str(message.threadId) };
}

/**
 * The fake's inbox: a reply's id carries the reply itself, so a signed webhook made by hand (local, checks) reads back
 * as that reply. `fake-in:` + base64url of `{ from, subject, text, headers }`.
 */
export function fakeReplyId(reply: {
  from: string;
  subject?: string;
  text: string;
  headers?: Record<string, string>;
}): string {
  return `fake-in:${Buffer.from(JSON.stringify(reply)).toString("base64url")}`;
}

/** Local and checks: everything answers, nothing leaves the machine. "[fake:down]" in a subject fails the send. */
export function fakeMail(): MailAdapter {
  const sent = new Map<string, { id: string; threadId: string | null }>();
  return {
    name: "fake",
    profile: async (userId, known) =>
      known ??
      `fake-profile-${createHash("sha256").update(userId).digest("hex").slice(0, 12)}`,
    async connectLink(profileId, returnUrl) {
      const back = new URL(returnUrl);
      back.searchParams.set("connected", "google");
      back.searchParams.set("profileId", profileId);
      back.searchParams.set("accountId", `fake-gmail-${profileId}`);
      back.searchParams.set("username", "you@gmail.test");
      return back.toString();
    },
    mailbox: async (profileId, accountId) =>
      accountId === `fake-gmail-${profileId}`
        ? { accountId, address: "you@gmail.test" }
        : null,
    async send(email) {
      if (email.subject.includes("[fake:down]"))
        throw new MailError(
          "unavailable",
          "Gmail did not answer. Try again in a minute.",
        );
      const known = sent.get(email.idempotencyKey);
      if (known) return known;
      const done = {
        id: `fake-msg-${email.idempotencyKey}`,
        threadId: `fake-thread-${email.idempotencyKey}`,
      };
      sent.set(email.idempotencyKey, done);
      return done;
    },
    async reply(email) {
      if (email.text.includes("[fake:down]"))
        throw new MailError(
          "unavailable",
          "Gmail did not answer. Try again in a minute.",
        );
      const known = sent.get(email.idempotencyKey);
      if (known) return known;
      const done = { id: `fake-msg-${email.idempotencyKey}`, threadId: null };
      sent.set(email.idempotencyKey, done);
      return done;
    },
    async readMessage(_accountId, messageId) {
      if (!messageId.startsWith("fake-in:"))
        throw new MailError("invalid", "That email is not in the mailbox.");
      const r = obj(
        JSON.parse(
          Buffer.from(messageId.slice(8), "base64url").toString("utf8"),
        ),
      );
      return {
        id: messageId,
        threadId: null,
        from: addressOf(r.from),
        subject: str(r.subject),
        text: str(r.text),
        headers: headerMap(r.headers),
      };
    },
    threadSenders: async () => [],
    findUnsubscribes: async () => [],
    disconnect: async () => undefined,
  };
}
