import { Button } from "@/components/shadcn/button";

import type { PersonAction } from "./PeopleList";

/**
 * Gmail never confirmed an email, and it is too late to resume it safely: only the founder can tell if it went out.
 * Nothing else goes to this person until they answer, so nobody gets the same email twice.
 */
export function ConfirmSent({
  email,
  mailbox,
  busy,
  settle,
}: {
  email: string | null;
  mailbox: string | null;
  busy: boolean;
  settle: (body: PersonAction) => void;
}) {
  const sentFolder = `https://mail.google.com/mail/?${new URLSearchParams({ ...(mailbox ? { authuser: mailbox } : {}) })}#sent`;
  return (
    <div
      className="flex w-full flex-col gap-3 rounded-md border bg-muted/40 p-3 text-sm"
      role="status"
      data-testid="confirm-sent"
    >
      <div className="flex flex-col gap-1">
        <p className="font-medium">Did your last email go out?</p>
        <p className="text-muted-foreground">
          Gmail never confirmed it. Look for {email ?? "this person"} in{" "}
          <a
            href={sentFolder}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline underline-offset-2"
          >
            your Sent folder
          </a>{" "}
          so they never get it twice.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy}
          onClick={() => settle({ action: "settle", wentOut: true })}
          data-testid="confirm-sent-yes"
        >
          Yes, it was sent
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => settle({ action: "settle", wentOut: false })}
          data-testid="confirm-sent-no"
        >
          No, it is not there
        </Button>
      </div>
    </div>
  );
}
