"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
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
import { DESK_ACTIONS, Desk, DeskEmpty, DeskHeader, DeskRow, DeskTabs, SHEET, SHEET_FIELD } from "./Desk";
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
    const query = new URLSearchParams(window.location.search);
    const asked = query.get("tab");
    const known = REPLY_TABS.find((t) => t === asked);
    // One person (`?person=`), from the Feed's "Answer".
    if (query.get("person")) setOpenId(query.get("person"));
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
    <Desk
      head={
        <DeskTabs
          label="Which conversations"
          testId="reply-tab"
          current={tab}
          choose={setTab}
          tabs={REPLY_TABS.map((t) => ({ id: t, label: REPLY_TAB_LABEL[t], count: counts[t] }))}
        />
      }
      list={
        rows.length > 1 ? (
          <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:border-t" data-testid="reply-rows">
            {rows.map(({ n, c }) => (
              <li key={c.id}>
                <DeskRow
                  n={n}
                  name={c.name || c.site}
                  site={c.site}
                  line={c.reply?.body.split("\n")[0] ?? c.subject}
                  mark={c.state === "sent" || c.state === "replied" ? null : <StateBadge c={c} now={now} />}
                  open={open?.c.id === c.id}
                  onOpen={() => setOpenId(c.id)}
                  testId="reply-row"
                />
              </li>
            ))}
          </ul>
        ) : null
      }
    >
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
        <DeskEmpty testId="reply-empty">{EMPTY[tab]}</DeskEmpty>
      )}
    </Desk>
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

  const unconfirmed = c.messages.some((m) => m.unconfirmed);
  const writing = !unconfirmed && (tab === "replies" || tab === "follow_ups");

  return (
    <article data-testid="conversation" aria-label={c.name || c.site}>
      <DeskHeader n={n} name={c.name || c.site} site={c.site} title={c.personName ? `${c.personName}, ${c.name || c.site}` : c.name || c.site}>
        <span className="[overflow-wrap:anywhere]">{c.email ?? c.site}</span>
        <StateBadge c={c} now={now} />
      </DeskHeader>
      <div className="flex flex-col gap-4 px-6 pt-4 pb-6 max-sm:px-4">
        {back ? (
          <p className="m-0 text-sm" data-testid="back-line">
            You picked today to write to them again.
          </p>
        ) : null}
        {/* What they said comes first and largest, then the answer; the emails before it are below. */}
        {c.reply && c.state !== "declined" ? (
          <div className="rounded-lg bg-brand-wash px-4 py-3.5" data-testid="their-reply">
            <p className="m-0 text-[13px] text-muted-foreground" data-testid="reply-from">
              {c.reply.from && c.reply.from !== c.email
                ? `${c.reply.from} wrote`
                : "They wrote"}
              {c.reply.receivedAt ? ` on ${day(c.reply.receivedAt)}` : ""}
            </p>
            <p className="m-0 mt-1 text-base leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{c.reply.body || "(no text)"}</p>
          </div>
        ) : null}

        {tab === "waiting" ? (
          <p className="m-0 text-sm" data-testid="waiting-line">
            {waitingLine(c)}
          </p>
        ) : null}

        {writing ? (
          <div className={SHEET}>
            <Label htmlFor={`reply-${c.id}`} className="border-b px-4 py-2.5 font-medium">
              {tab === "replies" ? "Your answer" : `Follow-up ${step}`}
            </Label>
            <div className="px-4 pt-3 pb-4">
              <Textarea
                id={`reply-${c.id}`}
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={tab === "replies" ? 5 : 3}
                maxLength={5000}
                placeholder={tab === "replies" ? "Write back in your own words." : undefined}
                className={cn(SHEET_FIELD, "resize-none py-0 leading-relaxed md:text-[15px]", tab === "replies" && "min-h-28")}
                data-testid="reply-text"
              />
              <p className="m-0 mt-3 text-[13px] leading-relaxed whitespace-pre-wrap text-muted-foreground" data-testid="reply-tail">
                {emailTail(view, tab === "follow_ups") || "Your signature goes here once you add one in Settings."}
              </p>
            </div>
          </div>
        ) : null}

        <div className="flex flex-col gap-3" data-testid="our-messages">
          <p className="m-0 text-sm font-medium">{c.subject}</p>
          {c.messages.map((m, i) => (
            <div key={i} className="flex flex-col gap-1 text-sm">
              <p className="m-0 text-[13px] text-muted-foreground">
                {KIND_LABEL[m.kind]}
                {m.sending ? " · going out" : m.sentAt ? ` · ${day(m.sentAt)}` : ""}
              </p>
              <p className="m-0 leading-relaxed whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{m.body}</p>
            </div>
          ))}
        </div>
      </div>

      {tab === "closed" && c.state !== "won" && c.state !== "done" ? null : (
        <div className={cn(DESK_ACTIONS, "flex flex-col gap-3")}>
        {picking ? (
          <LaterPicker busy={busy} choose={(on) => act(c.id, { action: "later", on })} />
        ) : null}
        {unconfirmed ? (
          <ConfirmSent
            email={c.email}
            mailbox={mailbox?.address ?? null}
            busy={busy}
            settle={(body) => act(c.id, body)}
          />
        ) : writing ? (
          <>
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
                variant="brand"
                className="px-6"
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
        </div>
      )}
    </article>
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
      className="flex animate-rise flex-col gap-3"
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
