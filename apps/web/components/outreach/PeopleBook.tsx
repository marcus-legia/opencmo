"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { ApiError, api, jsonBody } from "@/components/clipping/api";
import { Skeleton } from "@/components/clipping/Skeleton";
import { Icon } from "@/components/icons";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { cardSurfaceClassName } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import { Label } from "@/components/shadcn/label";
import { Sheet, SheetClose, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/shadcn/sheet";
import { Textarea } from "@/components/shadcn/textarea";
import { useShellState } from "@/components/shell-v2/ShellState";
import { CompanyLogo } from "@/components/today/company-logo";
import { priceLabel } from "@/lib/billing/credits";
import {
  ADD_MAX,
  BOOK_VIEWS,
  BOOK_VIEW_LABEL,
  addedText,
  bookLine,
  entryText,
  nextStep,
  readPasted,
  stageText,
  type AddResult,
  type Book,
  type BookDetail,
  type BookPerson,
  type BookView,
} from "@/lib/outreach/book";
import { moneyText } from "@/lib/outreach/numbers";
import { cn } from "@/lib/utils";

import { DeskEmpty, DeskTabs } from "./Desk";
import { PersonNotes } from "./PersonNotes";

type Page = Book & { price: number | null; claude: string | null; notes: boolean };

const POLL_MS = 8000;
const EMPTY: Record<BookView, string> = {
  todo: "Nobody waits for you right now.",
  open: "Nobody is in progress yet.",
  won: "No customers yet. When someone says yes, mark them as won in Replies and they show here.",
  closed: "Nobody here yet.",
  all: "Nobody yet. Add a business above, or let the radar find some every morning.",
};

const said = (err: unknown, otherwise: string) => (err instanceof ApiError ? err.message : otherwise);
const dayText = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/**
 * The People tab: one list of everyone the founder deals with, whoever found them, and one button on a row when it is the
 * founder's turn. The button opens Drafts or Replies, where they read the email and send it. Adding is one box to paste into.
 */
export function PeopleBook() {
  const { demo } = useShellState();
  const [view, setView] = useState<BookView | null>(null);
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<Page | null>(null);
  const [more, setMore] = useState<BookPerson[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [claude, setClaude] = useState(false);
  const [openPerson, setOpenPerson] = useState<BookPerson | null>(null);
  const asked = useRef(0);

  const load = useCallback(async (which: BookView | null, q: string) => {
    const turn = ++asked.current;
    const read = (v: BookView) => api<Page>(`/outreach/book?${new URLSearchParams({ view: v, q })}`);
    try {
      let next = await read(which ?? "todo");
      // The first visit opens on "Your turn"; with nobody there, on everyone.
      const first = which ?? (next.total > 0 || next.counts.all === 0 ? "todo" : "all");
      if (which === null && first === "all") next = await read("all");
      if (turn !== asked.current) return;
      setPage(next);
      if (which === null) setView(next.counts.all === 0 ? "all" : first);
      setError(null);
    } catch (err) {
      if (turn === asked.current) setError(said(err, "The list did not load. Try again in a moment."));
    }
  }, []);

  useEffect(() => {
    void load(null, "");
  }, [load]);

  const show = (next: BookView, q = query) => {
    setView(next);
    setQuery(q);
    setMore([]);
    void load(next, q);
  };

  // Typing searches everyone, a moment after the last key.
  useEffect(() => {
    const q = typed.trim();
    if (q === query || view === null) return;
    const timer = setTimeout(() => show(q ? "all" : view, q), 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  const people = useMemo(() => {
    const first = page?.people ?? [];
    const ids = new Set(first.map((p) => p.id));
    return [...first, ...more.filter((p) => !ids.has(p.id))];
  }, [page, more]);

  // While addresses are checked or emails written, the rows follow the work.
  const working = page?.searching || people.some((p) => p.stage === "checking" || p.stage === "writing");
  useEffect(() => {
    if (!working || view === null) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load(view, query);
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [working, view, query, load]);

  const showMore = async () => {
    try {
      const next = await api<Page>(`/outreach/book?${new URLSearchParams({ view: view ?? "all", q: query, offset: String(people.length) })}`);
      setMore((all) => [...all, ...next.people]);
    } catch (err) {
      setError(said(err, "The rest did not load. Try again in a moment."));
    }
  };

  if (!page)
    return error ? (
      <Alert>{error}</Alert>
    ) : (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton height={36} radius={10} />
        <Skeleton height={320} radius={12} />
      </div>
    );

  if (!page.open)
    return (
      <div className={cn(cardSurfaceClassName, "flex flex-col items-center gap-4 px-6 py-14 text-center")} data-testid="people-locked">
        <p className="m-0 max-w-[46ch] text-sm text-balance text-muted-foreground">
          Everyone you write to, in one list: who wrote back, who to follow up with, who said no. Add credits to open it.
        </p>
        <Button asChild variant="brand">
          <Link href="/app/billing">Add credits</Link>
        </Button>
      </div>
    );

  const tabs = BOOK_VIEWS.map((id) => ({ id, label: BOOK_VIEW_LABEL[id], count: page.counts[id] }));

  return (
    <div className="flex min-w-0 flex-col gap-4" data-testid="people-book">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-[1_1_220px] max-sm:basis-full">
          <Icon name="search" size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search your people"
            placeholder="Search a business, person or address"
            className="pl-9"
            value={typed}
            maxLength={100}
            onChange={(e) => setTyped(e.target.value)}
            data-testid="people-search"
          />
        </div>
        {page.claude ? (
          <Button variant="outline" className="max-sm:flex-auto" onClick={() => setClaude(true)} data-testid="people-claude">
            Use in Claude
          </Button>
        ) : null}
        <Button variant="brand" className="max-sm:flex-auto" onClick={() => setAdding(true)} data-testid="people-add">
          <Icon name="plus" size={16} /> Add businesses
        </Button>
      </div>

      {error ? <Alert>{error}</Alert> : null}

      <div className={cn(cardSurfaceClassName, "min-w-0 gap-0 overflow-hidden py-0")}>
        <div className="border-b px-2 max-sm:px-1">
          <DeskTabs label="Which people" tabs={tabs} current={view ?? "all"} choose={(v) => show(v)} testId="people-view" />
        </div>
        {people.length === 0 ? (
          <DeskEmpty testId="people-empty">{query ? `Nobody matches “${query}”.` : EMPTY[view ?? "all"]}</DeskEmpty>
        ) : (
          <ul className="m-0 list-none p-0">
            {people.map((p) => (
              <Row key={p.id} person={p} onOpen={() => setOpenPerson(p)} />
            ))}
          </ul>
        )}
        {people.length > 0 && people.length < page.total ? (
          <div className="border-t p-2 text-center">
            <Button variant="ghost" size="sm" onClick={() => void showMore()} data-testid="people-more">
              Show more
            </Button>
          </div>
        ) : null}
      </div>

      <Sheet open={adding && !demo} onOpenChange={setAdding}>
        <SheetContent aria-describedby={undefined} className="sm:w-[440px]" data-testid="people-add-sheet">
          <AddBusinesses price={page.price} done={() => show("all", "")} close={() => setAdding(false)} />
        </SheetContent>
      </Sheet>
      <Sheet open={openPerson !== null} onOpenChange={(on) => (on ? undefined : setOpenPerson(null))}>
        <SheetContent aria-describedby={undefined} className="sm:w-[460px]" data-testid="people-sheet">
          {openPerson ? <Person key={openPerson.id} person={openPerson} notes={page.notes} /> : null}
        </SheetContent>
      </Sheet>
      <Sheet open={claude} onOpenChange={setClaude}>
        <SheetContent aria-describedby={undefined} className="sm:w-[440px]" data-testid="people-claude-sheet">
          {page.claude ? <InClaude url={page.claude} /> : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Alert({ children }: { children: string }) {
  return (
    <p className="m-0 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">
      {children}
    </p>
  );
}

function Stage({ person: p }: { person: BookPerson }) {
  const busy = p.stage === "checking" || p.stage === "writing";
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium text-muted-foreground", p.stage === "answer" && "text-foreground")}>
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          nextStep(p) ? "bg-brand" : p.stage === "won" ? "bg-success" : busy ? "animate-pulse bg-warning motion-reduce:animate-none" : "bg-border",
        )}
      />
      {stageText(p)}
      {p.worth ? ` · ${moneyText(p.worth)}` : null}
    </Badge>
  );
}

function Row({ person: p, onOpen }: { person: BookPerson; onOpen: () => void }) {
  const next = nextStep(p);
  return (
    <li
      className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-accent/50 @min-[720px]:grid-cols-[minmax(0,1fr)_200px_120px] [&+&]:border-t"
      data-testid="people-row"
      data-stage={p.stage}
    >
      <button
        type="button"
        onClick={onOpen}
        data-demo="ok"
        // The whole row opens them; the next-step button sits above it.
        className="col-span-2 flex min-w-0 items-center gap-3 border-0 bg-transparent p-0 text-left text-foreground outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:shadow-[inset_0_0_0_2px_var(--accent)] @min-[720px]:col-span-1"
      >
        <CompanyLogo name={p.name} site={p.site} size={32} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm font-semibold">
            {p.name}
            {p.person ? <span className="font-normal text-muted-foreground"> · {p.person}</span> : null}
          </span>
          <span className="truncate text-[13px] text-muted-foreground">{bookLine(p) || p.site}</span>
        </span>
      </button>
      <span className="pl-11 @min-[720px]:pl-0">
        <Stage person={p} />
      </span>
      <span className="flex justify-end">
        {next ? (
          <Button asChild size="sm" variant="outline" className="relative z-[1] no-underline">
            <Link href={next.href} data-testid="people-next">
              {next.label}
            </Link>
          </Button>
        ) : null}
      </span>
    </li>
  );
}

/** One person: who they are, then everything said so far, oldest first. */
function Person({ person, notes }: { person: BookPerson; notes: boolean }) {
  const [detail, setDetail] = useState<BookDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    api<BookDetail>(`/outreach/book/${person.id}`).then(
      (d) => alive && setDetail(d),
      (err) => alive && setError(said(err, "This did not load. Try again in a moment.")),
    );
    return () => {
      alive = false;
    };
  }, [person.id]);
  const p = detail ?? person;
  const next = nextStep(p);
  return (
    <>
      <SheetHeader className="items-start gap-3 py-4">
        <CompanyLogo name={p.name} site={p.site} size={40} />
        <div className="min-w-0 flex-auto">
          <SheetTitle className="m-0 text-base [overflow-wrap:anywhere]">{p.name}</SheetTitle>
          <a href={`https://${p.site}`} target="_blank" rel="noreferrer" className="text-sm text-muted-foreground underline-offset-2 hover:underline">
            {p.site}
          </a>
        </div>
        <CloseButton />
      </SheetHeader>
      <div className="flex min-h-0 flex-auto flex-col gap-5 overflow-auto px-4 py-4 text-sm">
        <div>
          <Stage person={p} />
        </div>
        <dl className="m-0 grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-2 [&_dd]:m-0 [&_dd]:[overflow-wrap:anywhere] [&_dt]:text-muted-foreground">
          {p.person ? <><dt>Contact</dt><dd>{p.person}</dd></> : null}
          {p.email ? <><dt>Email</dt><dd>{p.email}</dd></> : null}
          {p.about ? <><dt>About</dt><dd>{p.about}</dd></> : null}
          {p.why ? <><dt>Why</dt><dd>{p.why}</dd></> : null}
          {p.note ? <><dt>Your note</dt><dd>{p.note}</dd></> : null}
        </dl>
        {notes ? <PersonNotes personId={person.id} /> : null}
        {error ? <Alert>{error}</Alert> : null}
        {detail ? (
          <ol className="m-0 flex list-none flex-col gap-4 border-t p-0 pt-5" data-testid="people-history">
            {detail.history.map((h, i) => (
              <li key={`${h.at}-${i}`} className="flex flex-col gap-1.5">
                <span className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">{entryText(h)}</span>
                  <time dateTime={h.at} className="shrink-0 text-xs text-muted-foreground tabular-nums">{dayText(h.at)}</time>
                </span>
                {h.text ? (
                  <p className={cn("m-0 rounded-lg border px-3 py-2 leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]", h.by === "them" && "bg-muted")}>{h.text}</p>
                ) : null}
              </li>
            ))}
          </ol>
        ) : error ? null : (
          <Skeleton height={120} radius={12} />
        )}
      </div>
      {next ? (
        <SheetFooter>
          <Button asChild variant="brand" className="max-sm:w-full">
            <Link href={next.href}>{next.label}</Link>
          </Button>
        </SheetFooter>
      ) : null}
    </>
  );
}

/** Paste, see what it costs at most, add. */
function AddBusinesses({ price, done, close }: { price: number | null; done: () => void; close: () => void }) {
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ added: number; people: AddResult[] } | null>(null);
  const found = useMemo(() => readPasted(pasted), [pasted]);
  const tooMany = found.length > ADD_MAX;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || found.length === 0 || tooMany) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await api<{ added: number; people: AddResult[] }>("/outreach/book", jsonBody({ people: found }, "POST")));
      done();
    } catch (err) {
      setError(said(err, "They were not added. Try again in a moment."));
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const left = result.people.filter((p) => p.status !== "added");
    return (
      <>
        <SheetHeader>
          <SheetTitle className="m-0 flex-auto text-base">{result.added === 0 ? "Nothing added" : `${result.added} added`}</SheetTitle>
          <CloseButton />
        </SheetHeader>
        <div className="flex min-h-0 flex-auto flex-col gap-4 overflow-auto px-4 py-4 text-sm" data-testid="people-added">
          {result.added > 0 ? (
            <p className="m-0 text-muted-foreground">
              Ferreto is finding and checking their addresses, then it writes each first email. They move to Your turn when one is ready to read.
            </p>
          ) : null}
          {left.length > 0 ? (
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {left.map((p) => (
                <li key={p.input} className="flex flex-col">
                  <span className="font-medium [overflow-wrap:anywhere]">{p.input}</span>
                  <span className="text-muted-foreground">{addedText(p)}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <SheetFooter>
          <Button variant="outline" onClick={() => { setResult(null); setPasted(""); }}>Add more</Button>
          <Button onClick={close}>Done</Button>
        </SheetFooter>
      </>
    );
  }

  return (
    <form className="flex min-h-0 flex-auto flex-col" onSubmit={(e) => void submit(e)}>
      <SheetHeader>
        <SheetTitle className="m-0 flex-auto text-base">Add businesses</SheetTitle>
        <CloseButton />
      </SheetHeader>
      <div className="flex min-h-0 flex-auto flex-col gap-3 overflow-auto px-4 py-4 text-sm">
        <Label htmlFor="people-paste">Websites or email addresses, one per line</Label>
        <Textarea
          id="people-paste"
          autoFocus
          className="min-h-44"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          placeholder={"acme.com\nhello@oakdental.com"}
          spellCheck={false}
          autoCapitalize="none"
          data-testid="people-paste"
        />
        <p className="m-0 text-muted-foreground">
          A website is enough. Ferreto finds an address there, checks that it works and writes a first email for you to read.
        </p>
        {tooMany ? <Alert>{`Add at most ${ADD_MAX} at a time. You have ${found.length}.`}</Alert> : null}
        {pasted.trim() && found.length === 0 ? <p className="m-0 text-muted-foreground">No website or email address in there yet.</p> : null}
        {error ? <Alert>{error}</Alert> : null}
      </div>
      <SheetFooter className="items-center">
        {price !== null && found.length > 0 && !tooMany ? (
          <span className="mr-auto text-[13px] text-muted-foreground tabular-nums" data-testid="people-price">
            Up to {priceLabel(price * found.length)}. No working address, no charge.
          </span>
        ) : null}
        <Button type="submit" variant="brand" disabled={busy || found.length === 0 || tooMany} data-testid="people-add-submit">
          {busy ? "Adding…" : found.length > 0 ? `Add ${found.length}` : "Add"}
        </Button>
      </SheetFooter>
    </form>
  );
}

const ASK = [
  "Who should I contact today?",
  "May I write to ana@acme.com?",
  "Find the customers acme.com names on its website, and let me pick which to add.",
];

function InClaude({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(url).then(() => setCopied(true), () => setCopied(false));
  return (
    <>
      <SheetHeader>
        <SheetTitle className="m-0 flex-auto text-base">Use your people in Claude</SheetTitle>
        <CloseButton />
      </SheetHeader>
      <div className="flex min-h-0 flex-auto flex-col gap-6 overflow-auto px-4 py-4 text-sm">
        <ol className="m-0 flex list-decimal flex-col gap-4 pl-5">
          <li>
            Copy this address.
            <span className="mt-2 flex gap-2">
              <Input readOnly value={url} aria-label="Ferreto's address for Claude" className="font-mono text-[13px]" onFocus={(e) => e.target.select()} />
              <Button variant="outline" onClick={copy} data-testid="people-claude-copy">{copied ? "Copied" : "Copy"}</Button>
            </span>
          </li>
          <li>In Claude, open Settings, then Connectors, and add a custom connector with it.</li>
          <li>Sign in to Ferreto and allow it.</li>
        </ol>
        <div className="flex flex-col gap-2 border-t pt-5">
          <span className="font-medium">Then ask, for example</span>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {ASK.map((line) => (
              <li key={line} className="rounded-lg bg-muted px-3 py-2">{line}</li>
            ))}
          </ul>
          <p className="m-0 mt-1 text-muted-foreground">
            Claude shows you the price before anything that costs credits. It cannot send an email: you read each one and send it here.
          </p>
        </div>
      </div>
    </>
  );
}

function CloseButton() {
  return (
    <SheetClose asChild>
      <Button variant="ghost" size="icon-sm" aria-label="Close" className="-mr-1 shrink-0">
        <Icon name="x" size={16} />
      </Button>
    </SheetClose>
  );
}
