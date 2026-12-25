"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { Separator } from "@/components/shadcn/separator";
import { Textarea } from "@/components/shadcn/textarea";
import { cn } from "@/lib/utils";
import {
  CLOSED_LABEL,
  LATER_CHOICES,
  REPLY_TABS,
  REPLY_TAB_LABEL,
  backText,
  dayAfter,
  filterConversations,
  followUpText,
  gmailThreadUrl,
  isBack,
  replyCounts,
  waitingLine,
  type Conversation,
  type ReplyTab,
} from "@/lib/outreach/replies";
import { emailTail, senderMissing, type RadarView } from "@/lib/outreach/view";

import { ConfirmSent } from "./ConfirmSent";
import type { PersonAction } from "./PeopleList";

/**
 * The Replies tab (cold outreach spec 06): everyone the founder wrote to. Replies to read and answer, follow-ups Ferreto
 * wrote that are due, the ones still waiting, and the closed ones. Ferreto sends nothing on its own; every email here
 * goes out when the founder presses Send, in the first email's thread. How the radar found someone is never shown.
 */
export function ReplyList({
  view,
  busy,
  act,
}: {
  view: RadarView;
  busy: boolean;
  act: (id: string, body: PersonAction) => void;
}) {
  const [tab, setTab] = useState<ReplyTab>("replies");
  const [openId, setOpenId] = useState<string | null>(null);
  // The Feed and the emails link to one tab (`?tab=follow_ups`).
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("tab");
    const known = REPLY_TABS.find((t) => t === asked);
    if (known) setTab(known);
  }, []);
  // Read once per load: a follow-up that falls due while the page is open shows on the next refresh.
  const now = useMemo(() => new Date(), [view]);
  const counts = useMemo(
    () => replyCounts(view.conversations, now),
    [view.conversations, now],
  );
  const rows = useMemo(
    () => filterConversations(view.conversations, tab, now),
    [view.conversations, tab, now],
  );
  const open = rows.find((r) => r.c.id === openId) ?? rows[0] ?? null;

  return (
    <div className="flex max-w-[860px] min-w-0 flex-col gap-4">
      <div
        role="tablist"
        aria-label="Which conversations"
        className="inline-flex h-9 w-fit max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] [scrollbar-width:none]"
        data-testid="reply-filters"
      >
        {REPLY_TABS.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            data-testid={`reply-tab-${t}`}
            onClick={() => setTab(t)}
            className={cn(
              "inline-flex h-full items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground",
              "hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              tab === t && "bg-background text-foreground shadow-sm",
            )}
          >
            {REPLY_TAB_LABEL[t]}
            <span className="font-mono text-xs tabular-nums">{counts[t]}</span>
          </button>
        ))}
      </div>

      {open ? (
        <ConversationCard
          key={`${open.c.id}:${open.c.state}:${open.c.messages.length}:${open.c.reply?.receivedAt ?? ""}`}
          n={open.n}
          c={open.c}
          tab={tab}
          view={view}
          now={now}
          busy={busy}
          act={act}
        />
      ) : (
        <Card>
          <CardContent
            className="py-8 text-center text-sm text-muted-foreground"
            data-testid="reply-empty"
          >
            {EMPTY[tab]}
          </CardContent>
        </Card>
      )}

      {rows.length > 1 ? (
        <Card className="py-2" data-testid="reply-rows">
          <ul className="flex list-none flex-col p-0">
            {rows.map(({ n, c }) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(c.id)}
                  aria-current={open?.c.id === c.id ? "true" : undefined}
                  data-testid="reply-row"
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none",
                    open?.c.id === c.id && "bg-muted",
                  )}
                >
                  <span className="w-8 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                    #{n}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {c.name || c.site}
                  </span>
                  <span className="hidden max-w-[45%] min-w-0 truncate text-muted-foreground sm:block">
                    {c.reply?.body.split("\n")[0] ?? c.subject}
                  </span>
                  <StateBadge c={c} now={now} />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

const EMPTY: Record<ReplyTab, string> = {
  replies: "No replies yet. They show here as soon as someone writes back.",
  follow_ups:
    "No follow-ups due. Ferreto writes one three days after a quiet first email.",
  waiting: "Nobody waiting. Send a first email from Drafts.",
  later:
    "Nobody here. When someone says not now, pick a day and they come back to Replies on it.",
  closed: "Nothing closed yet.",
};

/** How it ended, or the day they come back. */
function StateBadge({ c, now }: { c: Conversation; now: Date }) {
  if (c.state === "sent" || c.state === "replied") return null;
  if (c.state === "not_now")
    return (
      <Badge variant={isBack(c, now) ? "secondary" : "outline"} data-testid="conversation-back">
        {isBack(c, now) ? "Back today" : `Back ${day(c.returnAt)}`}
      </Badge>
    );
  return (
    <Badge variant={c.state === "won" ? "secondary" : "outline"} data-testid="conversation-closed">
      {CLOSED_LABEL[c.state]}
    </Badge>
  );
}

const KIND_LABEL: Record<Conversation["messages"][number]["kind"], string> = {
  first: "Your email",
  follow_up: "Your follow-up",
  answer: "Your answer",
};

function day(iso: string | null): string {
  return iso
    ? new Date(iso).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      })
    : "";
}

function ConversationCard({
  n,
  c,
  tab,
  view,
  now,
  busy,
  act,
}: {
  n: number;
  c: Conversation;
  tab: ReplyTab;
  view: RadarView;
  now: Date;
  busy: boolean;
  act: (id: string, body: PersonAction) => void;
}) {
  const back = isBack(c, now);
  const [picking, setPicking] = useState(false);
  const step = (c.followups + 1) as 1 | 2;
  const [text, setText] = useState(
    tab === "follow_ups"
      ? followUpText(step, c.personName)
      : back
        ? backText(c.personName)
        : "",
  );
  const mailbox = view.mailbox;
  const capReached = view.sending.sent >= view.sending.cap;
  const sending = c.messages.some((m) => m.sending);
  // A follow-up is still a cold email: the same rule as the first one.
  const missing = tab === "follow_ups" ? senderMissing(view) : null;
  const blocked =
    !mailbox || mailbox.disconnected || capReached || missing !== null;
  const note = !mailbox
    ? "Connect your Gmail in Settings to send."
    : mailbox.disconnected
      ? "Your Gmail lost its connection. Connect it again in Settings."
      : capReached
        ? `Today's ${view.sending.cap} emails are sent. The rest wait for tomorrow.`
        : tab === "replies" && c.reply?.from && c.reply.from !== c.email
          ? `From ${mailbox.address} to ${c.reply.from}`
          : `From ${mailbox.address}`;

  return (
    <Card data-testid="conversation">
      <CardHeader>
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            #{n}
          </span>
          <CardTitle className="truncate leading-snug">{c.name || c.site}</CardTitle>
          <StateBadge c={c} now={now} />
        </div>
        <CardDescription className="truncate">
          {c.personName ? `${c.personName} · ` : ""}
          {c.email ?? c.site}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {back ? (
          <p className="text-sm" data-testid="back-line">
            You picked today to write to them again.
          </p>
        ) : null}
        {c.reply && c.state !== "declined" ? (
          <div
            className="flex flex-col gap-1.5 rounded-md border bg-muted/40 p-3 text-sm"
            data-testid="their-reply"
          >
            <p
              className="text-xs text-muted-foreground"
              data-testid="reply-from"
            >
              {c.reply.from && c.reply.from !== c.email
                ? `${c.reply.from} wrote`
                : "They wrote"}
              {c.reply.receivedAt ? ` on ${day(c.reply.receivedAt)}` : ""}
            </p>
            <p className="whitespace-pre-wrap">{c.reply.body || "(no text)"}</p>
          </div>
        ) : null}

        <div className="flex flex-col gap-3" data-testid="our-messages">
          <p className="text-sm font-medium">{c.subject}</p>
          {c.messages.map((m, i) => (
            <div key={i} className="flex flex-col gap-1 text-sm">
              <p className="text-xs text-muted-foreground">
                {KIND_LABEL[m.kind]}
                {m.sending
                  ? " · going out"
                  : m.sentAt
                    ? ` · ${day(m.sentAt)}`
                    : ""}
              </p>
              <p className="whitespace-pre-wrap text-muted-foreground">
                {m.body}
              </p>
            </div>
          ))}
        </div>

        {tab === "waiting" ? (
          <p
            className="text-sm text-muted-foreground"
            data-testid="waiting-line"
          >
            {waitingLine(c)}
          </p>
        ) : null}

        {c.messages.some((m) => m.unconfirmed) ? (
          <ConfirmSent
            email={c.email}
            mailbox={mailbox?.address ?? null}
            busy={busy}
            settle={(body) => act(c.id, body)}
          />
        ) : tab === "replies" || tab === "follow_ups" ? (
          <>
            <Separator />
            <div className="flex flex-col gap-2">
              <Label htmlFor={`reply-${c.id}`}>
                {tab === "replies" ? "Your answer" : `Follow-up ${step}`}
              </Label>
              <Textarea
                id={`reply-${c.id}`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={tab === "replies" ? 6 : 3}
                maxLength={5000}
                placeholder={
                  tab === "replies"
                    ? "Write back in your own words."
                    : undefined
                }
                data-testid="reply-text"
              />
              <p
                className="text-xs whitespace-pre-wrap text-muted-foreground"
                data-testid="reply-tail"
              >
                {emailTail(view, tab === "follow_ups") ||
                  "Your signature goes here once you add one in Settings."}
              </p>
            </div>
            {missing ? (
              <p className="text-sm" role="status" data-testid="sender-missing">
                Add your {missing} in{" "}
                <Link
                  href="/app/agents/email/settings#signature"
                  className="underline underline-offset-2"
                >
                  Settings
                </Link>{" "}
                before you send this.
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                disabled={busy || blocked || sending || !text.trim()}
                onClick={() =>
                  act(
                    c.id,
                    tab === "replies"
                      ? { action: "answer", body: text, replyId: c.reply?.id }
                      : { action: "follow_up", body: text },
                  )
                }
                data-testid="reply-send"
              >
                {tab === "replies" ? "Send" : "Send follow-up"}
              </Button>
              {mailbox && c.threadId ? (
                <Button variant="outline" size="sm" asChild>
                  <a
                    href={gmailThreadUrl(mailbox.address, c.threadId)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Open in Gmail
                  </a>
                </Button>
              ) : null}
              {tab === "replies" ? (
                <Outcome busy={busy} c={c} act={act} pick={() => setPicking(!picking)} picking={picking} />
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => act(c.id, { action: "close" })}
                  data-testid="reply-close"
                >
                  Stop following up
                </Button>
              )}
              <span
                className="w-full text-xs text-muted-foreground"
                data-testid="reply-note"
              >
                {sending ? "An email to them is still going out." : note}
              </span>
            </div>
          </>
        ) : null}

        {tab === "waiting" && c.state === "replied" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Outcome busy={busy} c={c} act={act} pick={() => setPicking(!picking)} picking={picking} />
          </div>
        ) : null}

        {tab === "later" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => act(c.id, { action: "reopen" })}
              data-testid="reply-reopen"
            >
              Bring back now
            </Button>
            <Outcome busy={busy} c={c} act={act} pick={() => setPicking(!picking)} picking={picking} />
          </div>
        ) : null}

        {picking ? (
          <LaterPicker busy={busy} choose={(on) => act(c.id, { action: "later", on })} />
        ) : null}

        {c.state === "won" || c.state === "done" ? (
          <div>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => act(c.id, { action: "reopen" })}
              data-testid="reply-reopen"
            >
              Open again
            </Button>
          </div>
        ) : null}

        {tab === "waiting" && c.state === "sent" ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => act(c.id, { action: "won" })}
              data-testid="reply-won"
            >
              Won
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => act(c.id, { action: "close" })}
            >
              Stop following up
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** How a conversation goes on: later, won, or done. All three can be undone. */
function Outcome({
  c,
  busy,
  picking,
  pick,
  act,
}: {
  c: Conversation;
  busy: boolean;
  picking: boolean;
  pick: () => void;
  act: (id: string, body: PersonAction) => void;
}) {
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        aria-expanded={picking}
        onClick={pick}
        data-testid="reply-later"
      >
        {c.state === "not_now" ? "Change the day" : "Not now"}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => act(c.id, { action: "won" })}
        data-testid="reply-won"
      >
        Won
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={busy}
        onClick={() => act(c.id, { action: "close" })}
        data-testid="reply-close"
      >
        Done
      </Button>
    </>
  );
}

function LaterPicker({
  busy,
  choose,
}: {
  busy: boolean;
  choose: (on: string) => void;
}) {
  const [on, setOn] = useState("");
  return (
    <div
      className="flex animate-rise flex-col gap-3 rounded-lg border px-3.5 py-3"
      data-testid="later-picker"
    >
      <p className="text-sm">When should they come back to you?</p>
      <div className="flex flex-wrap items-center gap-2">
        {LATER_CHOICES.map((l) => (
          <Button
            key={l.days}
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => choose(dayAfter(l.days))}
          >
            {l.label}
          </Button>
        ))}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (on) choose(on);
          }}
        >
          <Input
            type="date"
            aria-label="Another day"
            className="h-8 w-[150px]"
            min={dayAfter(1)}
            max={dayAfter(700)}
            value={on}
            onChange={(e) => setOn(e.target.value)}
          />
          <Button type="submit" size="sm" disabled={busy || !on}>
            Set
          </Button>
        </form>
      </div>
    </div>
  );
}
