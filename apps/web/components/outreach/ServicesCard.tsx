"use client";

import { useState } from "react";

import { Button } from "@/components/shadcn/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/shadcn/card";
import { Label } from "@/components/shadcn/label";
import { Textarea } from "@/components/shadcn/textarea";
import { toServices } from "@/lib/cmo/services";

/**
 * Asked only when the website named nothing the business sells: an email written without it makes services up
 * (`outreach_draft` waits for this). Saved into the Product document, then the waiting emails are written.
 */
export function ServicesCard({ busy, save }: { busy: boolean; save: (services: string[]) => void }) {
  const [text, setText] = useState("");
  const services = toServices(text);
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
