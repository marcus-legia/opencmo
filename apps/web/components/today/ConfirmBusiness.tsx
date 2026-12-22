"use client";

import { useEffect, useRef, useState } from "react";

import { isPlanRequired } from "@/components/billing/PlanSheet";
import { api, jsonBody } from "@/components/clipping/api";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import { Label } from "@/components/shadcn/label";
import { Textarea } from "@/components/shadcn/textarea";
import { BUSINESS_FIELDS, type Business } from "@/lib/cmo/business";

export type Scan = { site: string; business: Business };
/** "https://www.acme.com/about" and "acme.com" are one website. */
const host = (site: string) => site.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[/?#]/)[0]!.toLowerCase();
export const scanSite = (site: string) => api<Scan>("/cmo/onboarding/scan", jsonBody({ site }));

/**
 * "Does this look right?" (owner, 2026-12-22): the five lines Ferreto read, after every scan, whoever asked for it.
 * Each line is edited where it stands. Nothing is written until Confirm.
 */
export function ConfirmBusiness({ site, initial, note, error, onConfirm, onCancel }: { site: string; initial: Business; note?: string; error?: string | null; onConfirm: (business: Business) => void; onCancel: () => void }) {
  const [value, setValue] = useState(initial);
  const missing = BUSINESS_FIELDS.some((f) => f.required && !value[f.key].trim());
  return (
    <Card className="max-w-[560px] gap-4 p-5" data-testid="confirm-business">
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!missing) onConfirm(value);
        }}
      >
        <div>
          <h2 className="m-0 text-lg font-semibold">Does this look right?</h2>
          <p className="m-0 mt-1 text-sm text-muted-foreground">From {host(site)}</p>
        </div>
        <div className="flex flex-col gap-1">
          {BUSINESS_FIELDS.map((f) => (
            <div key={f.key} className="grid grid-cols-[108px_minmax(0,1fr)] items-start gap-2 max-sm:grid-cols-1 max-sm:gap-0.5">
              <Label htmlFor={`confirm-${f.key}`} className="pt-2.5 text-muted-foreground max-sm:pt-1">
                {f.label}
              </Label>
              <Textarea
                id={`confirm-${f.key}`}
                rows={1}
                maxLength={f.max}
                required={f.required}
                placeholder={f.hint || "Fill this in"}
                className="min-h-10 resize-none"
                value={value[f.key]}
                onChange={(event) => setValue({ ...value, [f.key]: event.target.value.replace(/\n/g, " ") })}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }}
              />
            </div>
          ))}
        </div>
        {note ? <p className="m-0 text-sm text-muted-foreground">{note}</p> : null}
        {error ? <p role="alert" className="m-0 text-sm text-destructive">{error}</p> : null}
        <div className="flex gap-2">
          <Button type="submit" disabled={missing}>Confirm</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </form>
    </Card>
  );
}

/**
 * A scan of a website that already has documents: read, confirm, write again. The screen around it only waits.
 * `onFile`: the website the documents come from. Another one is named first and read on a click, because the address
 * can arrive in a link.
 */
export function Rescan({ site, onFile, note, onDone, onCancel, onPlanRequired }: { site: string; onFile?: string; note?: string; onDone: () => void; onCancel: () => void; onPlanRequired?: () => void }) {
  const [scan, setScan] = useState<Scan | null>(null);
  const [go, setGo] = useState(onFile === undefined || host(onFile) === host(site));
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One scan per mount: React's development double run must not read the website twice.
  const started = useRef(false);

  useEffect(() => {
    if (!go || started.current) return;
    started.current = true;
    scanSite(site)
      .then(setScan)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not read your website. Try again in a minute."));
  }, [go, site]);

  async function confirm(business: Business) {
    if (!scan) return;
    setScan({ ...scan, business });
    setWriting(true);
    setError(null);
    try {
      await api("/cmo/onboarding", jsonBody({ site: scan.site, business }));
      onDone();
    } catch (err) {
      if (isPlanRequired(err) && onPlanRequired) onPlanRequired();
      else setError(err instanceof Error ? err.message : "Could not write your plan. Try again in a minute.");
      setWriting(false);
    }
  }

  if (!go) {
    return (
      <Card className="max-w-[560px] gap-3 p-5" data-testid="rescan-ask">
        <h2 className="m-0 text-lg font-semibold [overflow-wrap:anywhere]">Read {host(site)}?</h2>
        {onFile ? <p className="m-0 text-sm text-muted-foreground">Your documents come from {host(onFile)}.</p> : null}
        <div className="flex gap-2">
          <Button type="button" onClick={() => setGo(true)}>Read it</Button>
          <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
      </Card>
    );
  }
  if (scan && !writing) return <ConfirmBusiness site={scan.site} initial={scan.business} note={note} error={error} onConfirm={(b) => void confirm(b)} onCancel={onCancel} />;
  return (
    <Card className="max-w-[560px] gap-3 p-5" data-testid="rescan-status">
      {error ? <p role="alert" className="m-0 text-sm text-destructive">{error}</p> : <p role="status" className="m-0 text-sm">{writing ? "Planning your content. About two minutes." : "Reading your website…"}</p>}
      {error ? (
        <Button type="button" variant="outline" className="self-start" onClick={onCancel}>
          Close
        </Button>
      ) : null}
    </Card>
  );
}
