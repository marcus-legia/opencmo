"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { Icon } from "@/components/icons";
import { Button, buttonVariants } from "@/components/shadcn/button";
import { Sheet, SheetClose, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/shadcn/sheet";
import { createClient } from "@/lib/supabase/client";

/**
 * Right after a plan is bought (`/app?paid=1&connect=1`, owner 2026-11-24): connect the accounts you post from, so an
 * approved post can go out at its time. Without one, the week's posts are copy and post yourself. Shown once: closing
 * it or going to Settings drops the flag, and an account already connected skips it. It never says the plan is active:
 * `connect=1` is a URL anyone can type, and Creem's webhook may not have landed yet.
 */
export function ConnectSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [connected, setConnected] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void createClient()
      .from("social_accounts")
      .select("id")
      .eq("status", "connected")
      .limit(1)
      .then(({ data, error }) => {
        // A read that fails still shows the sheet: asking once too often beats a founder who never connects.
        if (live) setConnected(!error && Boolean(data?.length));
      });
    return () => {
      live = false;
    };
  }, [open]);

  useEffect(() => {
    if (open && connected) onClose();
  }, [open, connected, onClose]);

  return (
    <Sheet open={open && connected === false} onOpenChange={(next) => !next && onClose()}>
      <SheetContent aria-describedby="connect-sheet-why" data-testid="connect-sheet">
        <SheetHeader>
          <SheetTitle className="flex-auto text-base">Connect the accounts you post from</SheetTitle>
          <SheetClose asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close">
              <Icon name="x" size={16} />
            </Button>
          </SheetClose>
        </SheetHeader>
        <p id="connect-sheet-why" className="p-4 text-sm text-muted-foreground">
          With an account connected, a post you approve goes out at its time from your own account. Until then, you copy each post and post it yourself.
        </p>
        <SheetFooter>
          <SheetClose asChild>
            <Button variant="ghost">Later</Button>
          </SheetClose>
          {/* Drops `connect` first, so Back from Settings does not ask again. */}
          <Link className={buttonVariants()} href="/app/settings#settings-connected-accounts" data-testid="connect-sheet-go" onClick={onClose}>
            Connect accounts
          </Link>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
