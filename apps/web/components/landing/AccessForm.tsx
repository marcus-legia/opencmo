"use client";

import { useState, type FormEvent } from "react";

import { SUPPORT_EMAIL } from "@/lib/site";

/** Asks for early access (`POST /api/v1/early-access`). The answer is a person writing back, so no account is made. */
export function AccessForm({ id }: { id: string }) {
  const [state, setState] = useState<"idle" | "sending" | "done" | "failed">("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state === "sending") return;
    const data = new FormData(event.currentTarget);
    setState("sending");
    try {
      const res = await fetch("/api/v1/early-access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: data.get("email"), site: data.get("site"), company: data.get("company") }),
      });
      setState(res.ok ? "done" : "failed");
    } catch {
      setState("failed");
    }
  }

  if (state === "done") return <p className="ln-access-done" role="status">Got it. Marcus, who builds Ferreto, will write back to you.</p>;
  return (
    <form className="ln-access" onSubmit={submit}>
      <div className="ln-pill">
        <label htmlFor={`${id}-email`} className="ln-sr">Your work email</label>
        <input id={`${id}-email`} name="email" type="email" autoComplete="email" required maxLength={200} placeholder="you@youragency.com" />
        <label htmlFor={`${id}-site`} className="ln-sr">Your agency&rsquo;s website</label>
        <input id={`${id}-site`} name="site" type="text" inputMode="url" autoComplete="url" required maxLength={200} placeholder="youragency.com" />
        <button type="submit" disabled={state === "sending"}>{state === "sending" ? "Sending…" : "Get early access"}</button>
      </div>
      {/* Hidden from people; a script that fills every field gives itself away. */}
      <input className="ln-sr" name="company" type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      {state === "failed" ? <p className="ln-access-failed" role="alert">That didn&rsquo;t go through. Try again, or write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.</p> : null}
    </form>
  );
}
