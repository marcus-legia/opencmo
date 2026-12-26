/**
 * What the Email agent is doing this minute, from the rows its jobs write as they go: the radar's count of people found
 * and the draft run's own steps. Nothing here is guessed: a job that says nothing shows nothing. Pure, so
 * `work.check.ts` reads every line.
 */

import type { RadarPerson, RadarView } from "./view";

export type WorkTarget = { name: string; site: string };

export type RadarWork = {
  /** The search of today. `queued`: asked for, not started yet. */
  searching: { queued: boolean; found: number; need: number } | null;
  /** Reading the founder's own website into zones. */
  reading: boolean;
  /** First emails: whose turn it is, and how many people still wait for one, theirs included. */
  writing: { step: "starting" | "reading" | "writing"; target: WorkTarget | null; left: number } | null;
};

type Step = { label: string; status: string };

/** The draft job's step labels; the job and the reader of its steps share them, so neither can drift. */
export const readStep = (name: string): string => `Read ${name}'s website`;
export const writeStep = (name: string): string => `Write to ${name}`;

/** Who the run is on, from its last step. Between two people it is "starting". */
export function writingNow(steps: unknown, waiting: WorkTarget[], left: number): NonNullable<RadarWork["writing"]> {
  const last = Array.isArray(steps) ? (steps.at(-1) as Partial<Step> | undefined) : undefined;
  if (last?.status === "running" && typeof last.label === "string") {
    for (const person of waiting) {
      const name = person.name || person.site;
      if (last.label === readStep(name)) return { step: "reading", target: { ...person, name }, left };
      if (last.label === writeStep(name)) return { step: "writing", target: { ...person, name }, left };
    }
  }
  return { step: "starting", target: null, left };
}

export const isWorking = (work: RadarWork): boolean => work.searching !== null || work.reading || work.writing !== null;

/** Changes when something landed (a person, an email) or a job ended: the page then reads its lists again. */
export const landedKey = (work: RadarWork): string =>
  [work.searching?.found ?? "-", work.reading, work.writing?.left ?? "-"].join("|");

const people = (n: number): string => `${n} ${n === 1 ? "business" : "businesses"}`;

/** The two lines beside the picture: what it does now, and how far it is. Writing comes first: it is what lands next. */
export function workLines(work: RadarWork): { now: string; far: string } {
  const { writing, searching } = work;
  if (writing) {
    const after = writing.left - 1;
    const far = writing.left === 0 ? "Finishing up." : after > 0 ? `${after} more to write after this one.` : "The last one for now.";
    if (writing.step === "reading") return { now: `Reading ${writing.target!.name}'s website`, far };
    if (writing.step === "writing") return { now: `Writing to ${writing.target!.name}`, far };
    return { now: "Getting the next email ready", far: writing.left > 0 ? `${writing.left} to write.` : far };
  }
  if (work.reading) return { now: "Working out who buys from you", far: "From your website, then the search starts." };
  if (searching?.queued) return { now: "Your search starts in a moment", far: `Up to ${people(searching.need)}.` };
  if (searching) {
    return {
      now: "Looking for businesses to email",
      far: searching.found > 0 ? `${people(searching.found)} found so far, of ${searching.need}.` : `None yet. It stops at ${searching.need}.`,
    };
  }
  return { now: "", far: "" };
}

/** The email a new account sees first: the newest one written, still unsent. */
export const firstEmail = (view: Pick<RadarView, "people">): RadarPerson | null =>
  view.people.find((p) => p.draft !== null && (p.state === "waiting" || p.state === "unchecked")) ?? null;

export type EmailStep = { id: "find" | "write"; label: string; state: "waiting" | "running" | "done" | "failed"; note?: string };

/**
 * What setup's last two lines say: finding businesses, then writing to them. `ready`: the zones they come from exist.
 * Empty while the radar is off, because then neither will happen.
 */
export function emailSteps(view: RadarView | null, work: RadarWork | null, ready: boolean): EmailStep[] {
  if (view && (!view.settings.enabled || view.settings.status === "off")) return [];
  const found = view ? view.people.length + view.conversations.length : 0;
  const written = view ? view.conversations.length > 0 || firstEmail(view) !== null : false;
  const status = view?.settings.status;
  // The running job is asked more often than the lists, so its word comes first.
  const searching = work ? work.searching !== null : status === "running";
  const stopped = status === "failed" || status === "no_credits" || status === "short" || status === "enough";
  const find: EmailStep = { id: "find", label: "Finding your first businesses", state: "waiting" };
  if (ready && searching) find.state = "running";
  // Someone is being written to, so someone was found: a demo's list holds a person only once their email is there.
  else if (found > 0 || work?.writing || view?.drafting) find.state = "done";
  else if (ready && stopped) Object.assign(find, { state: "failed", note: status === "failed" ? "did not finish" : status === "no_credits" ? "out of credits" : "nobody yet" });
  const write: EmailStep = { id: "write", label: "Writing your first email", state: written ? "done" : work?.writing || view?.drafting ? "running" : "waiting" };
  return [find, write];
}
