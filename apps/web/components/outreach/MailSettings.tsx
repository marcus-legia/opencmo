"use client";

import { useState } from "react";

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
import { Textarea } from "@/components/shadcn/textarea";
import { STOP_LINE, type RadarView } from "@/lib/outreach/view";

/**
 * The Email agent's Settings tab (cold outreach spec 05): the founder's own Gmail, the signature under every email,
 * the line every email ends with (always there), and the founder's own block list.
 */
export function MailSettings({
  view,
  busy,
  connectGmail,
  disconnectGmail,
  saveSignature,
  setBlock,
}: {
  view: RadarView;
  busy: boolean;
  connectGmail: () => void;
  disconnectGmail: () => void;
  saveSignature: (signature: string) => void;
  setBlock: (value: string, blocked: boolean) => Promise<boolean>;
}) {
  const [signature, setSignature] = useState(view.signature ?? "");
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
                {view.sending.sent} of {view.sending.cap} sent today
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
              <Icon name="mail" size={16} /> Connect Gmail
            </Button>
          )}
        </CardContent>
      </Card>

      <Card data-testid="mail-signature">
        <CardHeader>
          <CardTitle>Signature</CardTitle>
          <CardDescription>Added under every email you send.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <Textarea
            aria-label="Signature"
            rows={3}
            maxLength={1000}
            placeholder={"Marcus\nFerreto"}
            value={signature}
            onChange={(e) => setSignature(e.target.value)}
          />
          {signature.trim() !== (view.signature ?? "") ? (
            <div>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => saveSignature(signature.trim())}
              >
                Save signature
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
