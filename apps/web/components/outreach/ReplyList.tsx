"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { Textarea } from "@/components/shadcn/textarea";
import { Flip } from "@/components/today/flip";
import { cn } from "@/lib/utils";
import {
  CLOSED_LABEL,
  LATER_CHOICES,
  REPLY_TABS,
  REPLY_TAB_LABEL,
  answerBlanks,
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
import { moneyText, type Currency, type Money } from "@/lib/outreach/numbers";
import { emailTail, senderMissing, type RadarView } from "@/lib/outreach/view";

import { ConfirmSent } from "./ConfirmSent";
import { SendingPaused } from "./InboxHealth";
import { DESK_ACTIONS, Desk, DeskEmpty, DeskHeader, DeskRow, DeskTabs, SHEET, SHEET_FIELD } from "./Desk";
import type { PersonAction } from "./PeopleList";
import { Earned, WorthForm } from "./Worth";

/**
 * The Replies tab (cold outreach spec 06): everyone the founder wrote to. Replies to read and answer, follow-ups Ferreto
 * wrote that are due, the ones still waiting, and the closed ones. Ferreto sends nothing on its own; every email here
 * goes out when the founder presses Send, in the first email's thread. How the radar found someone is never shown.
 */
export function ReplyList({
  view,
  busy,
  act,
  resume,
}: {
  view: RadarView;
  busy: boolean;
  act: (id: string, body: PersonAction) => void;
  resume: () => void;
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

  // Won moves them to Closed: the founder goes with them, to what it adds up to.
  const [winning, setWinning] = useState<string | null>(null);
  // The one moment that celebrates: the card turns over and the money counts up, once.
  const [justWon, setJustWon] = useState<string | null>(null);
  useEffect(() => {
    if (!winning || !view.conversations.some((c) => c.id === winning && c.state === "won")) return;
    setWinning(null);
    setJustWon(winning);
    setTab("closed");
    setOpenId(winning);
  }, [winning, view.conversations]);
  useEffect(() => {
    if (!justWon) return;
    const timer = setTimeout(() => setJustWon(null), 4_000);
    return () => clearTimeout(timer);
  }, [justWon]);
  const won = (id: string, worth: Money | null) => {
    setWinning(id);
    act(id, { action: "won", worth });
  };

  return (
    <div className="flex min-w-0 flex-col gap-4">
    {tab === "follow_ups" ? <SendingPaused sending={view.sending} busy={busy} resume={resume} /> : null}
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
          won={won}
          justWon={justWon === open.c.id}
        />
      ) : (
        <DeskEmpty testId="reply-empty">{EMPTY[tab]}</DeskEmpty>
      )}
    </Desk>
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
      {c.state === "won" && c.worth ? ` · ${moneyText(c.worth)}` : ""}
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
  won,
  justWon,
}: {
  n: number;
  c: Conversation;
  tab: ReplyTab;
  view: RadarView;
  now: Date;
  busy: boolean;
  act: (id: string, body: PersonAction) => void;
  won: (id: string, worth: Money | null) => void;
  justWon: boolean;
}) {
  const back = isBack(c, now);
  // One question at a time under the email: the day they come back, or what they are worth.
  const [asking, setAsking] = useState<"later" | "won" | null>(null);
  const ask = (what: "later" | "won") => setAsking(asking === what ? null : what);
  // A reply waits for an answer: Ferreto's draft of it, unless the founder picked today to write to them again.
  const answering = tab === "replies" && !back;
  const step = (c.followups + 1) as 1 | 2;
  const draft = answering
    ? (c.reply?.draft ?? null)
    : tab === "follow_ups" && c.followUpDraft
      ? { body: c.followUpDraft, at: `follow-up ${step}` }
      : null;
  const [text, setText] = useState(
    tab === "follow_ups"
      ? (draft?.body ?? followUpText(step, c.personName))
      : back
        ? backText(c.personName)
        : (draft?.body ?? ""),
  );
  // The draft on the sheet. A newer one takes its place only while the founder has not typed.
  const [shown, setShown] = useState(draft?.at ?? null);
  const typed = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const takeDraft = () => {
    if (!draft) return;
    typed.current = false;
    setText(draft.body);
    setShown(draft.at);
  };
  useEffect(() => {
    if (draft && draft.at !== shown && !typed.current) takeDraft();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new draft moves the text
  }, [draft?.at]);
  const blanks = answerBlanks(text);
  const lastCurrency: Currency = view.conversations.find((x) => x.worth)?.worth?.currency ?? "USD";
  const mailbox = view.mailbox;
  // Only a follow-up is a cold email: the day's limit and a stop never hold an answer.
  const cold = tab === "follow_ups";
  const capReached = cold && view.sending.sent >= view.sending.cap;
  const paused = cold && view.sending.pause !== null;
  const sending = c.messages.some((m) => m.sending);
  const missing = cold ? senderMissing(view) : null;
  const blocked =
    !mailbox || mailbox.disconnected || capReached || paused || missing !== null;
  const note = !mailbox
    ? "Connect your Gmail in Settings to send."
    : mailbox.disconnected
      ? "Your Gmail lost its connection. Connect it again in Settings."
      : blanks.length > 0
        ? "Fill in the blanks and it is ready to send."
        : paused
        ? "New emails are paused. See the note above."
        : capReached
        ? `Today's ${view.sending.cap} new emails are sent. The rest wait for tomorrow.`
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
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-1.5">
              <Label htmlFor={`reply-${c.id}`} className="font-medium">
                {tab === "replies" ? "Your answer" : `Follow-up ${step}`}
                {draft && text === draft.body ? <span className="font-normal text-muted-foreground max-sm:hidden">drafted by Ferreto</span> : null}
              </Label>
              {answering && c.reply ? (
                c.reply.writing ? (
                  <span className="animate-pulse text-[13px] text-muted-foreground motion-reduce:animate-none" role="status" data-testid="answer-writing">
                    Ferreto is drafting an answer…
                  </span>
                ) : draft && draft.at !== shown ? (
                  <Button variant="ghost" size="sm" onClick={takeDraft} data-testid="answer-use">
                    Use Ferreto&apos;s draft
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      typed.current = false;
                      act(c.id, { action: "draft_answer" });
                    }}
                    data-testid="answer-again"
                  >
                    {draft ? "Write it again" : "Draft it for me"}
                  </Button>
                )
              ) : null}
            </div>
            {blanks.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 border-b bg-brand-wash px-4 py-2.5 text-sm" role="status" data-testid="answer-blanks">
                <span>Only you know this:</span>
                {blanks.map((b, i) => (
                  <Button
                    key={`${b.start}-${i}`}
                    variant="outline"
                    size="sm"
                    className="h-7 bg-card"
                    onClick={() => {
                      field.current?.focus();
                      field.current?.setSelectionRange(b.start, b.end);
                    }}
                  >
                    {b.what}
                  </Button>
                ))}
              </div>
            ) : null}
            <div className="px-4 pt-3 pb-4">
              <Textarea
                id={`reply-${c.id}`}
                ref={field}
                value={text}
                onChange={(e) => {
                  typed.current = true;
                  setText(e.target.value);
                }}
                rows={tab === "replies" || draft ? 5 : 3}
                maxLength={5000}
                placeholder={tab === "replies" ? (c.reply?.writing ? "The draft lands here. You can also start typing." : "Write back in your own words.") : undefined}
                className={cn(SHEET_FIELD, "resize-none py-0 leading-relaxed md:text-[15px]", tab === "replies" && "min-h-28")}
                data-testid="reply-text"
              />
              <p className="m-0 mt-3 text-[13px] leading-relaxed whitespace-pre-wrap text-muted-foreground" data-testid="reply-tail">
                {emailTail(view, tab === "follow_ups") || "Your signature goes here once you add one in Settings."}
              </p>
            </div>
          </div>
        ) : null}

        {c.state === "won" ? (
          <Flip
            on={justWon && view.numbers.all.total.earned.length > 0}
            back={<span className="flex size-full items-center justify-center rounded-lg bg-primary text-xl font-semibold text-primary-foreground">You won a customer</span>}
          >
            <Earned
              total={view.numbers.all.total}
              when="All customers so far, by the amounts you entered."
              className="rounded-lg bg-primary-wash px-4 py-4"
              added={justWon ? c.worth : null}
            />
          </Flip>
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
        {asking === "later" ? (
          <LaterPicker busy={busy} choose={(on) => act(c.id, { action: "later", on })} />
        ) : asking === "won" ? (
          <WorthForm
            worth={c.worth}
            currency={lastCurrency}
            busy={busy}
            submit={c.state === "won" ? "Save" : "Mark as won"}
            cancel={() => setAsking(null)}
            save={(worth) => {
              setAsking(null);
              won(c.id, worth);
            }}
          />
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
                disabled={busy || blocked || sending || !text.trim() || blanks.length > 0}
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
                <Outcome busy={busy} c={c} act={act} ask={ask} asking={asking} />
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
            <Outcome busy={busy} c={c} act={act} ask={ask} asking={asking} />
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
            <Outcome busy={busy} c={c} act={act} ask={ask} asking={asking} />
          </div>
        ) : null}

        {c.state === "won" || c.state === "done" ? (
          <div className="flex flex-wrap gap-2">
            {c.state === "won" ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-expanded={asking === "won"}
                onClick={() => ask("won")}
                data-testid="worth-edit"
              >
                {c.worth ? "Change the amount" : "Add what they are worth"}
              </Button>
            ) : null}
            <Button
              variant={c.state === "won" ? "ghost" : "outline"}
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
              aria-expanded={asking === "won"}
              onClick={() => ask("won")}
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
  asking,
  ask,
  act,
}: {
  c: Conversation;
  busy: boolean;
  asking: "later" | "won" | null;
  ask: (what: "later" | "won") => void;
  act: (id: string, body: PersonAction) => void;
}) {
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        aria-expanded={asking === "later"}
        onClick={() => ask("later")}
        data-testid="reply-later"
      >
        {c.state === "not_now" ? "Change the day" : "Not now"}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        aria-expanded={asking === "won"}
        onClick={() => ask("won")}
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
