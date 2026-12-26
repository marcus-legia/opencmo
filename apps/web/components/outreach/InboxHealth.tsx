"use client";

import Link from "next/link";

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
import {
  MAILBOX_START,
  domainRows,
  pauseText,
  rampLine,
  type DomainRow,
  type SendingHealth,
} from "@/lib/outreach/health";

/** Cold sending stopped: why, what to do, and the way back. Shown where the founder would press Send, and in Settings. */
export function SendingPaused({
  sending,
  busy,
  resume,
  inSettings = false,
}: {
  sending: SendingHealth;
  busy: boolean;
  resume: () => void;
  inSettings?: boolean;
}) {
  const { pause } = sending;
  if (!pause) return null;
  const { title, line } = pauseText(pause);
  const until = new Date(pause.until).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-lg border border-warning/40 bg-warning-wash px-4 py-3"
      role="status"
      data-testid="sending-paused"
    >
      <div className="min-w-0 flex-1 basis-80">
        <p className="m-0 text-sm font-medium">
          {title} until {until}
        </p>
        <p className="m-0 mt-0.5 text-sm text-muted-foreground">
          {line} The mailbox starts again at {MAILBOX_START} a day. Answers
          still go.
        </p>
      </div>
      <div className="flex gap-2">
        {inSettings ? null : (
          <Button variant="ghost" size="sm" asChild>
            <Link href="/app/agents/email/settings#inbox">Settings</Link>
          </Button>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={resume}
          data-testid="sending-resume"
        >
          Start again
        </Button>
      </div>
    </div>
  );
}

const STATE: Record<
  DomainRow["state"],
  { label: string; variant: "secondary" | "outline"; className?: string }
> = {
  ok: { label: "On", variant: "secondary" },
  fix: { label: "To fix", variant: "outline", className: "border-warning/40 bg-warning-wash" },
  unknown: { label: "Not read", variant: "outline" },
};

/** Settings: whether this mailbox's cold email reaches the Inbox. */
export function InboxHealth({
  address,
  sending,
  busy,
  check,
  resume,
}: {
  address: string;
  sending: SendingHealth;
  busy: boolean;
  check: () => void;
  resume: () => void;
}) {
  const { domain } = sending;
  return (
    <Card id="inbox" className="scroll-mt-6" data-testid="mail-inbox">
      <CardHeader>
        <CardTitle>Reaching the Inbox</CardTitle>
        <CardDescription>{rampLine(sending)}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <SendingPaused sending={sending} busy={busy} resume={resume} inSettings />
        {domain?.kind === "gmail" ? (
          <p className="m-0 flex items-center gap-2 text-sm">
            <Icon name="check" size={16} className="text-success" />
            Google signs every email from a gmail.com address. Nothing to set up.
          </p>
        ) : domain ? (
          <ul className="m-0 flex list-none flex-col p-0 [&>li+li]:border-t">
            {domainRows(domain, address.split("@")[1] ?? "").map((row) => (
              <li
                key={row.key}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0"
                data-testid={`domain-${row.key}`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="m-0 text-sm font-medium">{row.title}</p>
                    <p className="m-0 mt-0.5 text-sm text-muted-foreground">
                      {row.line}
                      {row.help ? (
                        <>
                          {" "}
                          <a
                            href={row.help}
                            target="_blank"
                            rel="noreferrer"
                            data-demo="ok"
                            className="whitespace-nowrap text-foreground underline underline-offset-4"
                          >
                            Google&apos;s steps
                          </a>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <Badge variant={STATE[row.state].variant} className={STATE[row.state].className}>
                    {STATE[row.state].label}
                  </Badge>
                </div>
                {row.record ? (
                  <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 rounded-md bg-muted px-3 py-2 text-[13px]">
                    <dt className="text-muted-foreground">Name</dt>
                    <dd className="m-0 font-mono [overflow-wrap:anywhere] select-all">
                      {row.record.name}
                    </dd>
                    <dt className="text-muted-foreground">Value</dt>
                    <dd className="m-0 font-mono [overflow-wrap:anywhere] select-all">
                      {row.record.value}
                    </dd>
                  </dl>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">
            Ferreto has not read your domain&apos;s records yet.
          </p>
        )}
        {domain?.kind === "gmail" ? null : (
          <div>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={check}
              data-testid="domain-check"
            >
              <Icon name="refresh-cw" size={16} /> Check{domain ? " again" : ""}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
