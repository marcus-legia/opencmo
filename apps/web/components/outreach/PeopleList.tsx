"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { Icon } from "@/components/icons";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadcn/select";
import { Separator } from "@/components/shadcn/separator";
import { Textarea } from "@/components/shadcn/textarea";
import { Count, useListMotion } from "@/components/today/motion";
import { cn } from "@/lib/utils";
import {
  ALL_PEOPLE,
  NOT_FIT_LABEL,
  NOT_FIT_REASONS,
  PEOPLE_TABS,
  PEOPLE_TAB_LABEL,
  emailTail,
  filterPeople,
  senderMissing,
  siteNotUsed,
  type NotFitReason,
  type PeopleFilter,
  type RadarPerson,
  type RadarView,
} from "@/lib/outreach/view";
import { unclearWarning } from "@/lib/outreach/numbers";

import { ConfirmSent } from "./ConfirmSent";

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
  | { action: "won" }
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
}: {
  view: RadarView;
  busy: boolean;
  act: (id: string, body: PersonAction) => void;
  connectGmail: () => void;
}) {
  const [filter, setFilter] = useState<PeopleFilter>(ALL_PEOPLE);
  const [openId, setOpenId] = useState<string | null>(null);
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
    <div className="flex max-w-[860px] min-w-0 flex-col gap-4">
      {unclear ? (
        <p
          className="rounded-md border border-destructive/40 px-3 py-2 text-sm"
          role="status"
          data-testid="unclear-warning"
        >
          {unclear}
        </p>
      ) : null}
      <div
        className="flex flex-wrap items-end justify-between gap-3"
        data-testid="people-filters"
      >
        <div
          role="tablist"
          aria-label="Which people"
          className="inline-flex h-9 max-w-full items-center overflow-x-auto rounded-lg bg-muted p-[3px] [scrollbar-width:none]"
        >
          {PEOPLE_TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={filter.tab === tab}
              data-testid={`people-tab-${tab}`}
              onClick={() => setFilter({ ...filter, tab })}
              className={cn(
                "inline-flex h-full items-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground",
                "hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
                filter.tab === tab && "bg-background text-foreground shadow-sm",
              )}
            >
              {PEOPLE_TAB_LABEL[tab]}
              <Count value={view.counts[tab]} className="font-mono text-xs" />
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Select
            value={filter.zone}
            onValueChange={(zone) => setFilter({ ...filter, zone })}
          >
            <SelectTrigger
              size="sm"
              className="w-[180px]"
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
          {filter.tab === "dropped" ? null : (
            <Select
              value={filter.label}
              onValueChange={(label) =>
                setFilter({ ...filter, label: label as PeopleFilter["label"] })
              }
            >
              <SelectTrigger
                size="sm"
                className="w-[140px]"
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
      </div>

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
          }}
          act={act}
          connectGmail={connectGmail}
        />
      ) : (
        <Card>
          <CardContent
            className="py-8 text-center text-sm text-muted-foreground"
            data-testid="people-empty"
          >
            {emptyLine(filter, view)}
          </CardContent>
        </Card>
      )}

      {rows.length > 1 ? (
        <Card className="py-2" data-testid="people-rows">
          <ul ref={listRef} className="relative flex list-none flex-col p-0">
            {rows.map(({ n, person: p }) => (
              <li key={p.id} data-motion={p.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(p.id)}
                  aria-current={open?.person.id === p.id ? "true" : undefined}
                  data-testid="people-row"
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none",
                    open?.person.id === p.id && "bg-muted",
                  )}
                >
                  <span className="w-8 shrink-0 font-mono text-xs text-muted-foreground tabular-nums">
                    #{n}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {p.name || p.site}
                  </span>
                  <span className="hidden max-w-[45%] min-w-0 truncate text-muted-foreground sm:block">
                    {p.state === "set_aside"
                      ? (p.fitReason ?? "")
                      : (p.about ?? p.draft?.subject ?? p.email ?? "")}
                  </span>
                  {p.label ? <LabelBadge label={p.label} /> : null}
                </button>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

function emptyLine(filter: PeopleFilter, view: RadarView): string {
  if (filter.zone !== "all" || filter.label !== "all")
    return "Nobody here with these filters.";
  switch (filter.tab) {
    case "waiting":
      return view.settings.enabled
        ? "Nobody waiting. The radar searches every morning."
        : "Nobody waiting. The radar is off.";
    case "set_aside":
      return "Nobody set aside. People whose website shows they are not a fit land here.";
    case "skipped":
      return "Nobody skipped.";
    case "not_fit":
      return "Nobody marked not a fit.";
    default:
      return "Nobody dropped.";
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

  return (
    <Card data-testid="person-card">
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground tabular-nums">
            #{n}
          </span>
          <CardTitle className="[overflow-wrap:anywhere]">
            {p.personName
              ? `${p.personName}, ${p.name || p.site}`
              : p.name || p.site}
          </CardTitle>
        </div>
        <CardDescription className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <a
            href={`https://${p.site}`}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="underline-offset-2 hover:underline"
          >
            {p.site}
          </a>
          {p.zone ? (
            <Badge variant="outline" className="text-muted-foreground">
              {p.zone}
            </Badge>
          ) : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {p.about || p.why ? (
          <dl
            className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-lg bg-muted/50 px-3.5 py-3 text-sm max-sm:grid-cols-1 max-sm:gap-y-0.5"
            data-testid="person-look"
          >
            {p.about ? (
              <>
                <dt className="text-muted-foreground">What they do</dt>
                <dd className="m-0 max-sm:mb-1.5">{p.about}</dd>
              </>
            ) : null}
            {p.why ? (
              <>
                <dt className="text-muted-foreground">Why them</dt>
                <dd className="m-0">{p.why}</dd>
              </>
            ) : null}
          </dl>
        ) : null}

        {siteNotUsed(p) ? (
          <p
            className="rounded-lg bg-muted/50 px-3.5 py-3 text-sm"
            data-testid="person-general"
          >
            Ferreto found nothing to use on their website, so this email is
            general and it could not tell if they fit. Look at their site
            before you send it.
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

        {p.email ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">To</span>
            <span
              className="font-medium [overflow-wrap:anywhere]"
              data-testid="person-email"
            >
              {p.email}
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
        ) : null}

        {waiting ? (
          p.draft ? (
            <div className="flex flex-col gap-3" data-testid="person-draft">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`subject-${p.id}`}>Subject</Label>
                <Input
                  id={`subject-${p.id}`}
                  maxLength={150}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  data-testid="draft-subject"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`body-${p.id}`}>Email</Label>
                <Textarea
                  id={`body-${p.id}`}
                  maxLength={5000}
                  rows={10}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  data-testid="draft-body"
                />
              </div>
              <pre
                className="font-sans text-sm whitespace-pre-wrap text-muted-foreground"
                data-testid="draft-tail"
              >
                {mail.tail}
              </pre>
              {changed ? (
                <div className="flex gap-2">
                  <Button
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
          ) : (
            <div
              className="flex items-center justify-between gap-3 rounded-md border border-dashed px-3 py-6 text-sm text-muted-foreground"
              data-testid="draft-pending"
            >
              <span>{drafting ? "Writing this email…" : "No email yet."}</span>
              {drafting ? null : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => act(p.id, { action: "redo" })}
                >
                  Write it
                </Button>
              )}
            </div>
          )
        ) : null}

        {p.state === "not_fit" && p.notFitReason ? (
          <p className="text-sm text-muted-foreground">
            Not a fit: {NOT_FIT_LABEL[p.notFitReason].toLowerCase()}.
          </p>
        ) : null}

        <Separator />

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
                size="sm"
                disabled={busy}
                onClick={connectGmail}
                data-testid="person-connect"
              >
                <Icon name="mail" size={16} />{" "}
                {mail.mailbox ? "Reconnect Gmail" : "Connect Gmail to send"}
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={
                  busy ||
                  !p.draft ||
                  p.state !== "waiting" ||
                  mail.capReached ||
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
              size="sm"
              disabled={busy}
              onClick={() => act(p.id, { action: "skip" })}
              data-testid="person-skip"
            >
              Skip
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => setAsking(true)}
              data-testid="person-not-fit"
            >
              <Icon name="x" size={16} /> Not a fit
            </Button>
            {p.draft ? (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto"
                disabled={busy || drafting}
                onClick={() => act(p.id, { action: "redo" })}
                data-testid="draft-redo"
              >
                <Icon name="refresh-cw" size={16} /> Write it again
              </Button>
            ) : null}
            {mail.mailbox && !mail.mailbox.disconnected ? (
              <p
                className="w-full text-xs text-muted-foreground"
                data-testid="send-note"
              >
                {p.state === "unchecked"
                  ? "This address is still being checked."
                  : mail.capReached
                    ? `Today's ${mail.cap} emails are sent. The rest wait for tomorrow.`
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
      </CardContent>
    </Card>
  );
}
