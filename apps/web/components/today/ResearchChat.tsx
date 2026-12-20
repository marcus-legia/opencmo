"use client";

import { useState } from "react";

import { api, jsonBody } from "@/components/clipping/api";
import type { CompetitorIdea } from "@/lib/agent/cmo-competitors";

import { useWorkspace } from "./workspace";

import { buttonVariants } from "@/components/shadcn/button";
import { fieldLabel, surface } from "@/components/shadcn/classes";
import { inputClassName } from "@/components/shadcn/input";
import { cn } from "@/lib/utils";

type Answer = { query: string; ideas: CompetitorIdea[]; failed: string[] };

/** One name people mention, with why and where, and Add: the founder gives its website, then it is read and kept. */
function Idea({ idea, onAdded }: { idea: CompetitorIdea; onAdded: () => void }) {
  const [site, setSite] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  async function add() {
    if (!site?.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api("/research/competitors", jsonBody({ url: site.trim(), name: idea.name, via: "chat" }));
      setAdded(true);
      setSite(null);
      onAdded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add it.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <li data-testid="research-idea" className="flex flex-col gap-1 border-t py-2.5">
      <div className="flex items-center justify-between gap-2 [&_b]:font-semibold">
        <b>{idea.name}</b>
        <span className="text-xs leading-snug text-muted-foreground tabular-nums">
          {idea.mentions} {idea.mentions === 1 ? "mention" : "mentions"}
        </span>
      </div>
      <span className="text-sm leading-normal">{idea.why}</span>
      <a href={idea.where.url} target="_blank" rel="noopener noreferrer nofollow" className="text-xs leading-snug">
        Seen on {idea.where.source}
      </a>
      {added ? (
        <span className="text-xs leading-snug" role="status" style={{ color: "var(--ok)" }}>
          Added to your competitors.
        </span>
      ) : site === null ? (
        <button type="button" className={buttonVariants({ variant: "outline", size: "sm" })} style={{ alignSelf: "flex-start" }} onClick={() => setSite("")}>
          Add
        </button>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
          className="flex flex-wrap items-center gap-1.5 [&>label]:m-0 [&>label]:w-full [&>input]:w-auto [&>input]:min-w-0 [&>input]:flex-[1_1_140px]"
        >
          <label className={fieldLabel} htmlFor={`idea-site-${idea.name}`}>
            Its website
          </label>
          <input id={`idea-site-${idea.name}`} className={inputClassName} type="text" inputMode="url" autoFocus placeholder="theirsite.com" value={site} onChange={(e) => setSite(e.target.value)} />
          <button type="submit" className={buttonVariants({ variant: "default", size: "sm" })} disabled={busy || !site.trim()}>
            {busy ? "Adding…" : "Add"}
          </button>
          {error ? (
            <span role="alert" className="text-xs leading-snug" style={{ width: "100%", color: "var(--danger)" }}>
              {error}
            </span>
          ) : null}
        </form>
      )}
    </li>
  );
}

/**
 * Research's own chat (wave 3, canvas board Research): the founder asks what else their customers use; the answer is
 * names people mention on Reddit, Hacker News and the web, each with why, where and an Add button. Nothing is searched
 * or added on its own (owner, 2026-11-18).
 */
export function ResearchChat({ onAdded }: { onAdded: () => void }) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answers, setAnswers] = useState<Answer[]>([]);
  // The example comes from the founder's own Product document: another product's example ("chase unpaid invoices")
  // read as if Ferreto had mixed up whose business this is (production 28/11).
  const { category } = useWorkspace();
  const example = category ? `e.g. ${category.replace(/[.\s]+$/, "")}` : "what your product does, in a few words";

  async function ask() {
    const q = query.trim();
    if (!q) return;
    setBusy(true);
    setError(null);
    try {
      const answer = await api<Answer>("/research/find", jsonBody({ query: q }));
      setAnswers((all) => [answer, ...all].slice(0, 5));
      setQuery("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not look right now. Try again in a minute.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside aria-label="Find competitors" className={cn(surface, "sticky top-4 flex max-w-[380px] flex-[1_1_300px] flex-col gap-3 @max-[900px]/uip:static @max-[900px]/uip:max-w-none")} data-testid="research-chat">
      <h2 className="m-0 text-[15.5px] font-semibold">Ask what else they use</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
        className="flex min-w-0 flex-col gap-3"
        style={{ gap: "var(--sp-2)" }}
      >
        <label className={fieldLabel} htmlFor="research-ask" style={{ margin: 0 }}>
          What do the tools do, in your customers&apos; words?
        </label>
        <input id="research-ask" className={inputClassName} type="text" placeholder={example} value={query} onChange={(e) => setQuery(e.target.value)} maxLength={120} />
        <button type="submit" className={buttonVariants({ variant: "default" })} disabled={busy || query.trim().length < 2} style={{ alignSelf: "flex-end" }}>
          {busy ? "Looking…" : "Find them"}
        </button>
      </form>
      {error ? (
        <p role="alert" className="text-sm leading-normal m-0" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      ) : null}
      {answers.map((a) => (
        <section key={a.query} aria-label={`Names for ${a.query}`}>
          <div className="text-xs leading-snug text-muted-foreground" style={{ fontWeight: 500 }}>
            “{a.query}”
          </div>
          {a.ideas.length ? (
            <ul className="m-0 list-none p-0">
              {a.ideas.map((idea) => (
                <Idea key={idea.name} idea={idea} onAdded={onAdded} />
              ))}
            </ul>
          ) : (
            <p className="text-sm leading-normal text-muted-foreground m-0" style={{ marginTop: "var(--sp-1)" }}>
              No new names. People did not mention a tool you do not list already.
            </p>
          )}
          {a.failed.length ? (
            <p className="text-xs leading-snug text-muted-foreground m-0" style={{ marginTop: "var(--sp-1)" }}>
              {a.failed.join(" and ")} did not answer.
            </p>
          ) : null}
        </section>
      ))}
    </aside>
  );
}
