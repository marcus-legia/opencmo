"use client";

import { useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/shadcn/card";
import { Label } from "@/components/shadcn/label";
import { Textarea } from "@/components/shadcn/textarea";
import { toServices } from "@/lib/cmo/services";

/**
 * Asked only when the website named nothing the business sells: an email written without it makes services up
 * (`outreach_draft` waits for this). `folded`: emails are ready to read below, so it asks in one line. Saved into the Product document, then the waiting emails are written.
 */
export function ServicesCard({ busy, folded, save }: { busy: boolean; folded: boolean; save: (services: string[]) => void }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const services = toServices(text);
  if (folded && !open) {
    return (
      <Card className="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 py-3" data-testid="services-card">
        <p className="m-0 min-w-0 flex-[1_1_16rem] text-sm">
          <span className="font-semibold">What do you sell?</span> <span className="text-muted-foreground">New emails wait until you say.</span>
        </p>
        <Button variant="outline" size="sm" className="max-sm:h-11" aria-expanded={false} onClick={() => setOpen(true)}>
          Add your services
        </Button>
      </Card>
    );
  }
  return (
    <Card data-testid="services-card">
      <CardHeader>
        <CardTitle>What do you sell?</CardTitle>
        <CardDescription>Your website did not list your services. Emails mention only what you write here.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (services.length) save(services);
          }}
        >
          <Label htmlFor="services">One service per line</Label>
          <Textarea id="services" rows={4} value={text} placeholder={"New websites\nOnline booking pages\nMonthly care"} onChange={(event) => setText(event.target.value)} />
          <Button type="submit" className="self-start" disabled={busy || services.length === 0}>
            Save and write my emails
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
