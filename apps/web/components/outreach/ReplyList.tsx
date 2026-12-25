"use client";

import { useMemo, useState } from "react";

import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/shadcn/card";
import { Label } from "@/components/shadcn/label";
import { Separator } from "@/components/shadcn/separator";
import { Textarea } from "@/components/shadcn/textarea";
import { cn } from "@/lib/utils";
import {
  CLOSED_LABEL,
  REPLY_TABS,
  REPLY_TAB_LABEL,
  filterConversations,
  followUpText,
  gmailThreadUrl,
  replyCounts,
  waitingLine,
  type Conversation,
  type ReplyTab,
} from "@/lib/outreach/replies";
import { STOP_LINE, type RadarView } from "@/lib/outreach/view";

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
        className="inline-flex h-9 w-fit items-center rounded-lg bg-muted p-[3px]"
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
                  {c.state !== "sent" && c.state !== "replied" ? (
                    <Badge variant="outline">{CLOSED_LABEL[c.state]}</Badge>
                  ) : null}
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
  closed: "Nothing closed yet.",
};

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
  busy,
  act,
}: {
  n: number;
  c: Conversation;
  tab: ReplyTab;
  view: RadarView;
  busy: boolean;
  act: (id: string, body: PersonAction) => void;
}) {
  const step = (c.followups + 1) as 1 | 2;
  const [text, setText] = useState(
    tab === "follow_ups" ? followUpText(step, c.personName) : "",
  );
  const mailbox = view.mailbox;
  const capReached = view.sending.sent >= view.sending.cap;
  const sending = c.messages.some((m) => m.sending);
  const blocked = !mailbox || mailbox.disconnected || capReached;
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
          <CardTitle className="truncate">{c.name || c.site}</CardTitle>
          {c.state !== "sent" && c.state !== "replied" ? (
            <Badge variant="outline" data-testid="conversation-closed">
              {CLOSED_LABEL[c.state]}
            </Badge>
          ) : null}
        </div>
        <CardDescription className="truncate">
          {c.personName ? `${c.personName} · ` : ""}
          {c.email ?? c.site}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {c.reply && c.state === "replied" ? (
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
                {[view.signature, tab === "follow_ups" ? STOP_LINE : null]
                  .filter(Boolean)
                  .join("\n\n") ||
                  "Your signature goes here once you add one in Settings."}
              </p>
            </div>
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
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => act(c.id, { action: "close" })}
                data-testid="reply-close"
              >
                {tab === "replies" ? "Done" : "Stop following up"}
              </Button>
              <span
                className="text-xs text-muted-foreground"
                data-testid="reply-note"
              >
                {sending ? "An email to them is still going out." : note}
              </span>
            </div>
          </>
        ) : null}

        {tab === "waiting" && c.state === "sent" ? (
          <div>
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
