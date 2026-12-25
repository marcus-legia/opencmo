"use client";

import Link from "next/link";
import { useState } from "react";

import { api, ApiError, jsonBody } from "@/components/clipping/api";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";
import { readyOn, type Ingredient } from "@/lib/cmo/ingredients";

import { Count, useListMotion } from "./motion";

/** Ideas a topic shows before "Show all": a phone fits three. */
const SHOWN = 3;

/** Who said it, in the founder's words. */
const saidBy = (row: Ingredient): string => (row.url.includes("youtube.com") ? "From a YouTube video" : row.url.includes("reddit.com") ? "Someone on Reddit said" : "A customer said");

/** The ideas posts are written from, on the shelves of the founder's pillars (owner, 2026-12-23). */
export function IngredientLibrary({ pillars, rows, sample }: { pillars: string[]; rows: Ingredient[]; sample: boolean }) {
  const [list, setList] = useState(rows);
  if (!pillars.length) {
    return (
      <Card data-testid="ingredients-empty">
        <CardHeader>
          <CardTitle>No topics yet</CardTitle>
          <CardDescription>Pick what your posts are about first. Ideas for each topic show up here.</CardDescription>
        </CardHeader>
        <CardFooter>
          <Button asChild>
            <Link href="/app/business?d=post_plan">Choose topics</Link>
          </Button>
        </CardFooter>
      </Card>
    );
  }
  return (
    <>
      <p className="m-0 text-sm text-muted-foreground">Your agents turn these ideas into posts. New ones come every Sunday from Reddit and YouTube.</p>
      {pillars.map((pillar, i) => (
        <Shelf
          key={pillar}
          number={i + 1}
          pillar={pillar}
          ready={readyOn(list, pillar)}
          sample={sample}
          onSaved={(row) => setList((was) => [row, ...was.filter((r) => r.id !== row.id)])}
        />
      ))}
    </>
  );
}

function Shelf({ number, pillar, ready, sample, onSaved }: { number: number; pillar: string; ready: Ingredient[]; sample: boolean; onSaved: (row: Ingredient) => void }) {
  const [line, setLine] = useState("");
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function send(key: string, work: () => Promise<Ingredient>): Promise<boolean> {
    setBusy(key);
    setError(null);
    try {
      onSaved(await work());
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Not saved. Try again.");
      return false;
    } finally {
      setBusy(null);
    }
  }
  const act = (row: Ingredient, action: "pin" | "unpin" | "remove") =>
    void send(row.id, async () =>
      sample ? { ...row, pinned: action === "pin", status: action === "remove" ? "removed" : row.status } : api<Ingredient>(`/library/ingredients/${row.id}`, jsonBody({ action })),
    );
  const add = async () => {
    const text = line.replace(/\s+/g, " ").trim();
    if (!text) return;
    const saved = await send("add", async () =>
      sample
        ? { id: `sample-${Date.now()}`, pillar, line: text, kind: "tip", quote: "", url: "", place: "", score: null, origin: "founder", status: "new", pinned: false, used_at: null, created_at: new Date().toISOString() }
        : api<Ingredient>("/library/ingredients", jsonBody({ pillar, line: text })),
    );
    if (saved) setLine("");
  };

  const listRef = useListMotion<HTMLUListElement>();
  const shown = all ? ready : ready.slice(0, SHOWN);
  return (
    <Card role="region" aria-label={pillar} className="min-w-0 gap-4 py-5" data-testid="ingredient-shelf">
      <CardHeader className="px-5">
        <CardDescription>Topic {number}</CardDescription>
        <CardTitle className="min-w-0 leading-snug [overflow-wrap:anywhere]">
          <h2 className="m-0 text-base font-semibold">{pillar}</h2>
        </CardTitle>
        <CardAction>
          <Badge variant="secondary" className="tabular-nums">
            <Count value={ready.length} /> {ready.length === 1 ? "idea" : "ideas"}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-2 px-5">
        {ready.length ? (
          <ul ref={listRef} className="relative m-0 grid list-none p-0">
            {shown.map((row) => (
              <li key={row.id} className={cn("grid min-w-0 gap-1.5 border-t py-3.5", row.pinned && "-mx-5 bg-primary-wash px-5")} data-motion={row.id} data-testid="ingredient">
                <p className="m-0 text-sm leading-normal font-medium [overflow-wrap:anywhere]">{row.line}</p>
                {row.quote ? (
                  <p className="m-0 text-sm leading-normal text-muted-foreground [overflow-wrap:anywhere]">
                    {saidBy(row)}: “{row.quote}”
                  </p>
                ) : null}
                <div className="flex min-w-0 items-center gap-1">
                  <span className="min-w-0 flex-auto truncate text-[13px] text-muted-foreground">
                    {row.quote ? (
                      row.url ? (
                        <a className="text-primary-text underline underline-offset-4" href={row.url} target="_blank" rel="noopener noreferrer nofollow">
                          {row.url.includes("youtube.com") ? "See the video" : "See the post"}
                        </a>
                      ) : null
                    ) : row.origin === "founder" ? (
                      "Added by you"
                    ) : (
                      "From your content plan"
                    )}
                  </span>
                  <Button type="button" variant={row.pinned ? "default" : "outline"} size="sm" aria-pressed={row.pinned} aria-label={`Use next: ${row.line}`} disabled={busy !== null} onClick={() => act(row, row.pinned ? "unpin" : "pin")}>
                    {row.pinned ? "Up next ✓" : "Use next"}
                  </Button>
                  <Button type="button" variant="ghost" size="icon-sm" className="text-muted-foreground" title="Remove" aria-label={`Remove: ${row.line}`} disabled={busy !== null} onClick={() => act(row, "remove")}>
                    <svg viewBox="0 0 24 24" className="size-4 fill-none stroke-current [stroke-linecap:round] [stroke-width:2]" aria-hidden="true">
                      <path d="M18 6 6 18M6 6l12 12" />
                    </svg>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-sm text-muted-foreground">No ideas left for this topic. Add one below.</p>
        )}
        {ready.length > SHOWN ? (
          <Button type="button" variant="ghost" size="sm" className="justify-self-start" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show less" : `Show all ${ready.length}`}
          </Button>
        ) : null}
      </CardContent>
      <CardFooter className="flex-col items-stretch gap-2 border-t px-5 pt-4 [.border-t]:pt-4">
        <form
          className="flex min-w-0 gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <Input value={line} maxLength={300} onChange={(e) => setLine(e.target.value)} placeholder="Add your own idea" aria-label={`Add your own idea to ${pillar}`} />
          <Button type="submit" variant="outline" disabled={busy !== null || !line.trim()}>
            {busy === "add" ? "Adding…" : "Add"}
          </Button>
        </form>
        {error ? (
          <p role="alert" className="m-0 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </CardFooter>
    </Card>
  );
}
