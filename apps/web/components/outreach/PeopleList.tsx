"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/icons";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadcn/select";
import { Textarea } from "@/components/shadcn/textarea";
import { useListMotion } from "@/components/today/motion";
import {
  ALL_PEOPLE,
  NOT_FIT_LABEL,
  NOT_FIT_REASONS,
  PEOPLE_TABS,
  PEOPLE_TAB_LABEL,
  tabCount,
  emailTail,
  filterPeople,
  senderMissing,
  siteNotUsed,
  type NotFitReason,
  type PeopleFilter,
  type RadarPerson,
  type RadarView,
} from "@/lib/outreach/view";
import { unclearWarning, type Money } from "@/lib/outreach/numbers";

import { cn } from "@/lib/utils";

import { ConfirmSent } from "./ConfirmSent";
import { SendingPaused } from "./InboxHealth";
import { DESK_ACTIONS, Desk, DeskEmpty, DeskHeader, DeskRow, DeskTabs, SHEET, SHEET_FIELD, SHEET_LINE } from "./Desk";

export type PersonAction =
  | { action: "skip" }
  | { action: "not_fit"; reason: NotFitReason | null }
  | { action: "back" }
  | { action: "use_email"; email: string }
  | { action: "edit"; subject: string; body: string }
  | { action: "redo" }
  | { action: "send"; subject: string; body: string }
  | { action: "follow_up"; body: string }
  | { action: "answer"; body: string; replyId?: string }
  | { action: "close" }
  | { action: "later"; on: string }
  | { action: "won"; worth: Money | null }
  | { action: "draft_answer" }
  | { action: "reopen" }
  | { action: "settle"; wentOut: boolean };

/**
 * The Drafts tab (cold outreach specs 03 and 04): the people the radar found, one open card at a time, newest on top
 * as #1, each with the first email Ferreto wrote. Skip and Not a fit take a person off the list at once; both can be
 * undone. How the radar found someone is never shown (owner, 2026-12-22: "bí mật"). Send (spec 05) sends exactly what
 * the card shows, from the founder's own Gmail.
 */
export function PeopleList({
  view,
  busy,
  act,
  connectGmail,
  resume,
}: {
  view: RadarView;
  busy: boolean;
  act: (id: string, body: PersonAction) => void;
  connectGmail: () => void;
  resume: () => void;
}) {
  const [filter, setFilter] = useState<PeopleFilter>(ALL_PEOPLE);
  const [openId, setOpenId] = useState<string | null>(null);
  // The Feed links to one person (`?person=`).
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("person");
    if (asked) setOpenId(asked);
  }, []);
  // Rows glide when a decision moves them; another filter is another list, shown at once. New people ring once.
  const listRef = useListMotion<HTMLUListElement>({
    scope: `${filter.tab}|${filter.zone}|${filter.label}`,
    glow: true,
  });
  const rows = useMemo(
    () => filterPeople(view.people, filter),
    [view.people, filter],
  );
  const open = rows.find((r) => r.person.id === openId) ?? rows[0] ?? null;
  const zones = view.zones.filter((z) =>
    view.people.some((p) => p.zoneId === z.id),
  );

  // Spec 07: Unclear addresses bounce too often from this Gmail lately. A warning, never a block: the founder decides.
  const unclear = unclearWarning(view.numbers["30"]);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <SendingPaused sending={view.sending} busy={busy} resume={resume} />
      {unclear && !view.sending.pause ? (
        <p
          className="m-0 rounded-md border border-destructive/40 bg-destructive-wash px-3 py-2 text-sm"
          role="status"
          data-testid="unclear-warning"
        >
          {unclear}
        </p>
      ) : null}
      <Desk
        head={
          <>
            <DeskTabs
              label="Which people"
              testId="people-tab"
              current={filter.tab}
              // Set aside has no label filter, so none stays on out of sight.
              choose={(tab) => setFilter({ ...filter, tab, label: tab === "set_aside" ? "all" : filter.label })}
              tabs={PEOPLE_TABS.map((tab) => ({ id: tab, label: PEOPLE_TAB_LABEL[tab], count: tabCount(view.counts, tab) }))}
            />
            {/* A short list needs no filters. */}
            {view.people.length > 8 || filter.zone !== "all" || filter.label !== "all" ? (
        <div className="flex gap-1 px-2 py-2 max-sm:w-full" data-demo="ok" data-testid="people-filters">
          <Select
            value={filter.zone}
            onValueChange={(zone) => setFilter({ ...filter, zone })}
          >
            <SelectTrigger
              size="sm"
              className="w-[150px] max-sm:w-auto max-sm:flex-auto"
              aria-label="Zone"
              data-testid="people-zone"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All zones</SelectItem>
              {zones.map((z) => (
                <SelectItem key={z.id} value={z.id}>
                  {z.who}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {filter.tab === "set_aside" ? null : (
            <Select
              value={filter.label}
              onValueChange={(label) =>
                setFilter({ ...filter, label: label as PeopleFilter["label"] })
              }
            >
              <SelectTrigger
                size="sm"
                className="w-[120px] max-sm:w-auto max-sm:flex-auto"
                aria-label="Label"
                data-testid="people-label"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All labels</SelectItem>
                <SelectItem value="sure">Sure</SelectItem>
                <SelectItem value="unclear">Unclear</SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>
            ) : null}
          </>
        }
        list={
          rows.length > 1 ? (
            <ul ref={listRef} className="relative m-0 flex list-none flex-col p-0 [&>li+li]:border-t" data-testid="people-rows">
              {rows.map(({ n, person: p }) => (
                <li key={p.id} data-motion={p.id}>
                  <DeskRow
                    n={n}
                    name={p.name || p.site}
                    site={p.site}
                    line={rowLine(p)}
                    mark={p.label === "unclear" ? <LabelBadge label="unclear" /> : null}
                    open={open?.person.id === p.id}
                    onOpen={() => setOpenId(p.id)}
                    testId="people-row"
                  />
                </li>
              ))}
            </ul>
          ) : null
        }
      >
        {open ? (
        <PersonCard
          key={`${open.person.id}:${open.person.draft?.subject ?? ""}:${open.person.draft?.body ?? ""}`}
          n={open.n}
          person={open.person}
          busy={busy}
          drafting={view.drafting}
          mail={{
            mailbox: view.mailbox,
            tail: emailTail(view, true),
            missing: senderMissing(view),
            capReached: view.sending.sent >= view.sending.cap,
            cap: view.sending.cap,
            paused: view.sending.pause !== null,
          }}
          act={act}
          connectGmail={connectGmail}
        />
        ) : (
          <DeskEmpty testId="people-empty">{emptyLine(filter, view)}</DeskEmpty>
        )}
      </Desk>
    </div>
  );
}

/** The line under a name on the list: why they are off it, else why they are worth an email. */
function rowLine(p: RadarPerson): string {
  if (p.state === "set_aside" && p.fitReason) return p.fitReason;
  if (p.state === "dropped") return "No email address that works";
  if (p.state === "not_fit") return p.notFitReason ? `Not a fit: ${NOT_FIT_LABEL[p.notFitReason].toLowerCase()}` : "Not a fit";
  return p.why ?? p.about ?? p.draft?.subject ?? p.email ?? "";
}

function emptyLine(filter: PeopleFilter, view: RadarView): string {
  if (filter.zone !== "all" || filter.label !== "all")
    return "Nobody here with these filters.";
  switch (filter.tab) {
    case "waiting":
      if (view.settings.enabled && PEOPLE_TABS.every((tab) => !view.counts[tab]))
        return "The first people show up here once the radar has searched.";
      return view.settings.enabled
        ? "Nobody waiting. The radar searches every morning."
        : "Nobody waiting. The radar is off.";
    case "set_aside":
      return "Nobody set aside. People who are not a fit, or have no address that works, land here.";
    default:
      return "Nobody skipped. People you skip or mark not a fit land here.";
  }
}

function LabelBadge({ label }: { label: "sure" | "unclear" }) {
  return (
    <Badge
      variant={label === "sure" ? "secondary" : "outline"}
      className="shrink-0"
    >
      {label === "sure" ? "Sure" : "Unclear"}
    </Badge>
  );
}

function PersonCard({
  n,
  person: p,
  busy,
  drafting,
  mail,
  act,
  connectGmail,
}: {
  n: number;
  person: RadarPerson;
  busy: boolean;
  drafting: boolean;
  mail: {
    mailbox: RadarView["mailbox"];
    /** What goes under the email, and what is still missing before one may go out. */
    tail: string;
    missing: string | null;
    capReached: boolean;
    cap: number;
    /** Cold emails are stopped; the line above the list says why. */
    paused: boolean;
  };
  act: (id: string, body: PersonAction) => void;
  connectGmail: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [backup, setBackup] = useState<string>("");
  const [subject, setSubject] = useState(p.draft?.subject ?? "");
  const [body, setBody] = useState(p.draft?.body ?? "");
  const waiting = p.state === "waiting" || p.state === "unchecked";
  const usableBackups = p.backups.filter((e) => e !== p.email);
  const changed =
    p.draft !== null &&
    (subject.trim() !== p.draft.subject || body.trim() !== p.draft.body);

  const address = p.email ? (
          <div className={cn(SHEET_LINE, "py-1.5")}>
            <span className="w-14 shrink-0 text-muted-foreground">To</span>
            <span
              className="min-w-0 font-medium break-words max-sm:flex-[1_1_0]"
              data-testid="person-email"
            >
              {/* A long address breaks after its @, not in the middle of a word. */}
              {p.email.slice(0, p.email.indexOf("@") + 1)}
              <wbr />
              {p.email.slice(p.email.indexOf("@") + 1)}
            </span>
            {p.label ? <LabelBadge label={p.label} /> : null}
            {waiting && usableBackups.length > 0 ? (
              <div className="ml-auto flex items-center gap-2">
                <Select value={backup} onValueChange={setBackup}>
                  <SelectTrigger
                    size="sm"
                    className="w-[220px] max-w-full"
                    aria-label="Another address"
                    data-testid="person-backup"
                  >
                    <SelectValue
                      placeholder={`${usableBackups.length} other ${usableBackups.length === 1 ? "address" : "addresses"}`}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {usableBackups.map((e) => (
                      <SelectItem key={e} value={e}>
                        {e}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || !backup}
                  onClick={() =>
                    act(p.id, { action: "use_email", email: backup })
                  }
                >
                  Use
                </Button>
              </div>
            ) : null}
          </div>
        ) : null;

  return (
    <article data-testid="person-card" aria-label={p.name || p.site}>
      <DeskHeader
        n={n}
        name={p.name || p.site}
        site={p.site}
        title={p.personName ? `${p.personName}, ${p.name || p.site}` : p.name || p.site}
      >
        <a
          href={`https://${p.site}`}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="underline-offset-2 hover:underline"
        >
          {p.site}
        </a>
        {p.zone ? (
          <>
            <span className="max-sm:hidden" aria-hidden="true">·</span>
            <span>{p.zone}</span>
          </>
        ) : null}
      </DeskHeader>
      <div className="flex flex-col gap-4 px-6 pt-4 pb-6 max-sm:px-4">
        {/* The reason comes before the email: it is what the founder checks first. */}
        {p.about || p.why ? (
          <dl className="m-0 flex flex-col gap-3" data-testid="person-look">
            {p.about ? (
              <div>
                <dt className="sr-only">What they do</dt>
                <dd className="m-0 text-sm text-pretty">{p.about}</dd>
              </div>
            ) : null}
            {p.why ? (
              <div className="rounded-lg bg-primary-wash px-4 py-3">
                <dt className="text-[13px] font-medium text-primary-text">Why them</dt>
                <dd className="m-0 mt-0.5 text-base leading-snug text-pretty">{p.why}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}

        {siteNotUsed(p) ? (
          <p className="rounded-lg bg-muted/50 px-4 py-3 text-sm text-pretty" data-testid="person-general">
            Ferreto found nothing to use on their website, so this email is
            general and it could not tell if they fit. Look at their site
            before you send it.
          </p>
        ) : null}

        {p.state === "dropped" ? (
          <p className="text-sm text-muted-foreground" data-testid="dropped-reason">
            Ferreto found no email address that works for them, so there is
            nothing to send.
          </p>
        ) : null}

        {p.state === "set_aside" ? (
          <div className="flex flex-col gap-0.5 text-sm" data-testid="set-aside-reason">
            <p className="font-medium">Ferreto set them aside</p>
            <p className="text-muted-foreground">
              {p.fitReason ?? "Their website shows they are not a fit."}
            </p>
          </div>
        ) : null}

        {waiting ? (
          <div className={SHEET}>
            {address}
            {p.draft ? (
              <div data-testid="person-draft">
                <div className={SHEET_LINE}>
                  <Label htmlFor={`subject-${p.id}`} className="w-14 shrink-0 font-normal text-muted-foreground">
                    Subject
                  </Label>
                  <Input
                    id={`subject-${p.id}`}
                    maxLength={150}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className={cn(SHEET_FIELD, "h-11 w-auto flex-1 font-semibold")}
                    data-testid="draft-subject"
                  />
                </div>
                <div className="px-4 pt-3 pb-4">
                  <Label htmlFor={`body-${p.id}`} className="sr-only">
                    Email
                  </Label>
                  <Textarea
                    id={`body-${p.id}`}
                    maxLength={5000}
                    rows={6}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    className={cn(SHEET_FIELD, "resize-none py-0 leading-relaxed md:text-[15px]")}
                    data-testid="draft-body"
                  />
                  <pre className="m-0 mt-4 font-sans text-[13px] leading-relaxed whitespace-pre-wrap text-muted-foreground" data-testid="draft-tail">
                    {mail.tail}
                  </pre>
                  {changed ? (
                    <div className="mt-4 flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy || !subject.trim() || !body.trim()}
                        onClick={() =>
                          act(p.id, {
                            action: "edit",
                            subject: subject.trim(),
                            body: body.trim(),
                          })
                        }
                        data-testid="draft-save"
                      >
                        Save changes
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          setSubject(p.draft!.subject);
                          setBody(p.draft!.body);
                        }}
                      >
                        Undo
                      </Button>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3 px-4 py-8 text-sm text-muted-foreground" data-testid="draft-pending">
                <span>{drafting ? "Writing this email…" : "No email yet."}</span>
                {drafting ? null : (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => act(p.id, { action: "redo" })}>
                    Write it
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : p.email ? (
          <div className="overflow-hidden rounded-lg border [&>div]:border-b-0">{address}</div>
        ) : null}

        {p.state === "not_fit" && p.notFitReason ? (
          <p className="text-sm text-muted-foreground">
            Not a fit: {NOT_FIT_LABEL[p.notFitReason].toLowerCase()}.
          </p>
        ) : null}

      </div>

      {p.state === "dropped" ? null : (
      <div className={DESK_ACTIONS}>
        {waiting && p.unconfirmed ? (
          <ConfirmSent
            email={p.email}
            mailbox={mail.mailbox?.address ?? null}
            busy={busy}
            settle={(body) => act(p.id, body)}
          />
        ) : waiting && asking ? (
          <div className="flex flex-col gap-2" data-testid="not-fit-reasons">
            <p className="text-sm">Why not? (optional)</p>
            <div className="flex flex-wrap gap-2">
              {NOT_FIT_REASONS.map((r) => (
                <Button
                  key={r}
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => act(p.id, { action: "not_fit", reason: r })}
                >
                  {NOT_FIT_LABEL[r]}
                </Button>
              ))}
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => act(p.id, { action: "not_fit", reason: null })}
                data-testid="not-fit-no-reason"
              >
                No reason
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => setAsking(false)}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : waiting ? (
          <div className="flex flex-wrap items-center gap-2">
            {mail.missing && mail.mailbox && !mail.mailbox.disconnected ? (
              <div
                className="mb-1 flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border px-3.5 py-3 text-sm"
                role="status"
                data-testid="sender-missing"
              >
                <span>
                  Add your {mail.missing} before you send. It goes under every
                  first email.
                </span>
                <Button variant="outline" size="sm" asChild>
                  <Link href="/app/agents/email/settings#signature">
                    Add {mail.missing.includes(" and ") ? "them" : "it"}
                  </Link>
                </Button>
              </div>
            ) : null}
            {!mail.mailbox || mail.mailbox.disconnected ? (
              <Button
                variant="brand"
                disabled={busy}
                onClick={connectGmail}
                data-testid="person-connect"
              >
                <Icon name="mail" size={16} className="max-sm:hidden" />{" "}
                {mail.mailbox ? "Reconnect Gmail" : <span>Connect Gmail<span className="max-sm:sr-only"> to send</span></span>}
              </Button>
            ) : (
              <Button
                variant="brand"
                className="px-6"
                disabled={
                  busy ||
                  !p.draft ||
                  p.state !== "waiting" ||
                  mail.capReached ||
                  mail.paused ||
                  mail.missing !== null ||
                  !subject.trim() ||
                  !body.trim()
                }
                onClick={() =>
                  act(p.id, {
                    action: "send",
                    subject: subject.trim(),
                    body: body.trim(),
                  })
                }
                data-testid="person-send"
              >
                <Icon name="mail" size={16} /> Send
              </Button>
            )}
            <Button
              variant="outline"
              className="max-sm:px-3"
              disabled={busy}
              onClick={() => act(p.id, { action: "skip" })}
              data-testid="person-skip"
            >
              Skip
            </Button>
            <Button
              variant="outline"
              className="max-sm:px-3"
              disabled={busy}
              onClick={() => setAsking(true)}
              data-testid="person-not-fit"
            >
              Not a fit
            </Button>
            {p.draft ? (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto max-sm:px-2"
                disabled={busy || drafting}
                onClick={() => act(p.id, { action: "redo" })}
                data-testid="draft-redo"
              >
                <Icon name="refresh-cw" size={16} /> <span className="max-sm:sr-only">Write it again</span>
              </Button>
            ) : null}
            {mail.mailbox && !mail.mailbox.disconnected ? (
              <p
                className="w-full text-xs text-muted-foreground"
                data-testid="send-note"
              >
                {p.state === "unchecked"
                  ? "This address is still being checked."
                  : mail.paused
                    ? "New emails are paused. See the note above."
                  : mail.capReached
                    ? `Today's ${mail.cap} new emails are sent. The rest wait for tomorrow.`
                    : `From ${mail.mailbox.address}`}
              </p>
            ) : null}
          </div>
        ) : p.state === "skipped" ||
          p.state === "not_fit" ||
          p.state === "set_aside" ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => act(p.id, { action: "back" })}
              data-testid="person-back"
            >
              Put back on the list
            </Button>
            {p.state === "set_aside" ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => act(p.id, { action: "not_fit", reason: null })}
                data-testid="set-aside-agree"
              >
                Agree, not a fit
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      )}
    </article>
  );
}
