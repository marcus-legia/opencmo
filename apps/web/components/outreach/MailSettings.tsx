"use client";

import { useOptionalShellState } from "@/components/shell-v2/ShellState";
import { priceLabel } from "@/lib/billing/credits";
import { useEffect, useState } from "react";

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
import { Switch } from "@/components/shadcn/switch";
import { Label } from "@/components/shadcn/label";
import { Textarea } from "@/components/shadcn/textarea";
import { InboxHealth } from "./InboxHealth";
import { STOP_LINE, senderMissing, type RadarView } from "@/lib/outreach/view";

/**
 * The Email agent's Settings tab (cold outreach spec 05): the founder's own Gmail, the signature and
 * postal address under a cold email, the email that says someone wrote back, the line every email ends with (always there), and the founder's own block list.
 */
export function MailSettings({
  view,
  busy,
  connectGmail,
  disconnectGmail,
  checkDomain,
  resumeSending,
  saveSender,
  setReplyAlerts,
  setBlock,
}: {
  view: RadarView;
  busy: boolean;
  connectGmail: () => void;
  disconnectGmail: () => void;
  checkDomain: () => void;
  resumeSending: () => void;
  saveSender: (sender: { signature: string; postalAddress: string }) => void;
  setReplyAlerts: (on: boolean) => void;
  setBlock: (value: string, blocked: boolean) => Promise<boolean>;
}) {
  const dayPrice = useOptionalShellState()?.wallet.prices.mailbox_day;
  const [signature, setSignature] = useState(view.signature ?? "");
  const [address, setAddress] = useState(view.postalAddress ?? "");
  const changed =
    signature.trim() !== (view.signature ?? "") ||
    address.trim() !== (view.postalAddress ?? "");
  const missing = senderMissing(view);
  // "Add it" on a card links to `#signature`, which is not on the page yet when the browser looks for it.
  useEffect(() => {
    const asked = window.location.hash.slice(1);
    if (asked === "signature" || asked === "inbox")
      document.getElementById(asked)?.scrollIntoView();
  }, []);
  const [block, setBlockValue] = useState("");
  const box = view.mailbox;

  return (
    <div className="flex max-w-[720px] min-w-0 flex-col gap-5">
      <Card data-testid="mail-gmail">
        <CardHeader>
          <CardTitle>Gmail</CardTitle>
          <CardDescription>
            Emails go from your own Gmail, one at a time, when you press Send.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-3">
          {box ? (
            <>
              <Icon name="mail" size={16} />
              <span
                className="font-medium [overflow-wrap:anywhere]"
                data-testid="mail-address"
              >
                {box.address}
              </span>
              {box.disconnected ? (
                <Badge variant="destructive">Lost its connection</Badge>
              ) : (
                <Badge variant="secondary">Connected</Badge>
              )}
              <span className="text-sm text-muted-foreground">
                {view.sending.sent} of {view.sending.cap} new emails sent today
              </span>
              <div className="ml-auto flex gap-2">
                {box.disconnected ? (
                  <Button size="sm" disabled={busy} onClick={connectGmail}>
                    Reconnect
                  </Button>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={disconnectGmail}
                  data-testid="mail-disconnect"
                >
                  Disconnect
                </Button>
              </div>
            </>
          ) : (
            <Button
              disabled={busy}
              onClick={connectGmail}
              data-testid="mail-connect"
            >
              <Icon name="mail" size={16} /> Connect Gmail{dayPrice ? `, ${priceLabel(dayPrice)} a day` : ""}
            </Button>
          )}
        </CardContent>
      </Card>

      {box && !box.disconnected ? (
        <InboxHealth
          address={box.address}
          sending={view.sending}
          busy={busy}
          check={checkDomain}
          resume={resumeSending}
        />
      ) : null}

      <Card id="signature" className="scroll-mt-6" data-testid="mail-signature">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            Signature and address
            {missing ? <Badge variant="outline">Needed to send</Badge> : null}
          </CardTitle>
          <CardDescription>
            Added under every first email and follow-up. Answers carry only the
            signature.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mail-signature-text">Signature</Label>
            <Textarea
              id="mail-signature-text"
              rows={3}
              maxLength={1000}
              placeholder={"Your name\nYour company"}
              value={signature}
              onChange={(e) => setSignature(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="mail-address-text">Postal address</Label>
            <Input
              id="mail-address-text"
              maxLength={300}
              autoComplete="street-address"
              placeholder="PO Box 12, Austin, TX 78701, USA"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              data-testid="mail-postal"
            />
            <p className="text-xs text-muted-foreground">
              US law asks for one in every cold email, to businesses too. It
              does not have to be your home: a PO box or a registered private
              mailbox is fine.
            </p>
          </div>
          {changed ? (
            <div>
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  saveSender({
                    signature: signature.trim(),
                    postalAddress: address.trim(),
                  })
                }
                data-testid="mail-sender-save"
              >
                Save
              </Button>
            </div>
          ) : null}
          <div className="flex flex-col gap-1.5">
            <Label className="text-muted-foreground">
              Every email ends with
            </Label>
            <p
              className="rounded-md bg-muted px-3 py-2 text-sm"
              data-testid="mail-stop-line"
            >
              {STOP_LINE}
            </p>
          </div>
        </CardContent>
      </Card>

      <Card data-testid="mail-alerts">
        <CardHeader>
          <CardTitle>When someone writes back</CardTitle>
          <CardDescription>
            Ferreto emails you their reply at once. Notices like an out of
            office never count.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <Switch
            id="mail-alerts-on"
            checked={view.replyAlerts}
            disabled={busy}
            onCheckedChange={setReplyAlerts}
          />
          <Label htmlFor="mail-alerts-on">Email me every reply</Label>
        </CardContent>
      </Card>

      <Card data-testid="mail-blocks">
        <CardHeader>
          <CardTitle>Never email</CardTitle>
          <CardDescription>
            An address, or a whole domain. Ferreto never writes to them.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!block.trim()) return;
              void setBlock(block.trim(), true).then(
                (ok) => ok && setBlockValue(""),
              );
            }}
          >
            <Input
              aria-label="Address or domain"
              placeholder="name@acme.com or acme.com"
              value={block}
              onChange={(e) => setBlockValue(e.target.value)}
              data-testid="mail-block-input"
            />
            <Button
              type="submit"
              variant="outline"
              disabled={busy || !block.trim()}
            >
              Add
            </Button>
          </form>
          {view.blocks.length > 0 ? (
            <ul className="flex list-none flex-wrap gap-2 p-0">
              {view.blocks.map((b) => (
                <li key={b}>
                  <Badge variant="outline" className="gap-1 pr-1">
                    {b}
                    <button
                      type="button"
                      aria-label={`Remove ${b}`}
                      disabled={busy}
                      onClick={() => void setBlock(b, false)}
                      className="rounded-sm p-0.5 hover:bg-muted"
                    >
                      <Icon name="x" size={12} />
                    </button>
                  </Badge>
                </li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
