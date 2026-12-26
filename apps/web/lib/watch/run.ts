import { compare, type Line } from "./diff";
import { contactPage, creditOn, customersOn, emailOn, makerOn, MIN_LINES, pageLines, pagesToWatch, signalsOn, storySite } from "./page";
import { ReadError } from "./robots";

/**
 * One round of the competitor watch: claims what is due (`competitor_watch_claim`), reads it, saves what it says. The
 * hourly schedule calls it with a time limit; "Check now" calls it for one competitor. No model, no paid source. A page
 * that fails is noted on its own row and never stops the others. `run.check.ts` runs it on made-up websites.
 */

type Work =
  | { kind: "page"; id: string; user: string; competitor: string; url: string; lines: Line[]; baseline: boolean; claim: string; name: string; domain: string }
  | { kind: "customer"; id: string; user: string; competitor: string; customer: string; site: string | null; how: string; evidenceUrl: string; name: string; domain: string }
  | { kind: "site"; user: string; site: string };

/** The service-role client, or a fake in checks. */
export type WatchDb = {
  rpc(name: string, args?: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>;
};
type Read = (url: string) => Promise<{ url: string; html: string }>;

const WIDTH = 8;

export async function runWatch(
  db: WatchDb,
  read: Read,
  { budgetMs, limit = 60, competitor = null, again = true, graceMs = 10_000, now = () => new Date() }: { budgetMs: number; limit?: number; competitor?: string | null; again?: boolean; graceMs?: number; now?: () => Date },
): Promise<{ read: number; failed: number }> {
  const deadline = Date.now() + budgetMs;
  const save = async (name: string, args: Record<string, unknown>) => {
    const { error } = await db.rpc(name, args);
    if (error) throw new Error(`${name}: ${error.code ?? ""} ${error.message}`);
  };
  const { data, error } = await db.rpc("competitor_watch_claim", { p_limit: limit, p_each: competitor ? limit : 12, p_competitor: competitor, p_again: again });
  if (error) throw new Error(`competitor_watch_claim: ${error.message}`);
  const queue = (data ?? []) as Work[];
  let done = 0;
  let failed = 0;

  const one = async (work: Work): Promise<void> => {
    if (work.kind === "page") return page(work);
    if (work.kind === "customer") return work.site ? customer(work, work.site) : story(work);
    return maker(work);
  };

  /** The page, or the reason it could not be read in words a founder reads. */
  const open = async (url: string): Promise<{ url: string; html: string } | string> => {
    try {
      const got = await read(url);
      done++;
      return got;
    } catch (error) {
      failed++;
      if (error instanceof ReadError) return error.message;
      console.warn("[watch] read failed", error instanceof Error ? error.message : error);
      return "The page did not open.";
    }
  };

  /** A home page: over https, else as the old sites still answer, which is a finding in itself (`no_https`). */
  const home = async (site: string) => {
    const got = await open(`https://${site}/`);
    if (typeof got !== "string") return got;
    const plain = await open(`http://${site}/`);
    return typeof plain === "string" ? got : plain;
  };

  async function page(work: Extract<Work, { kind: "page" }>): Promise<void> {
    const isHome = new URL(work.url).pathname === "/";
    const got = isHome ? await home(new URL(work.url).hostname) : await open(work.url);
    if (typeof got === "string") return save("competitor_page_save", { p_page: work.id, p_error: got, p_claim: work.claim });
    const shown = pageLines(got.html);
    if (shown.length < MIN_LINES) return save("competitor_page_save", { p_page: work.id, p_error: "The page shows almost no text to a reader, so it cannot be watched.", p_claim: work.claim });
    const { lines, changes } = compare(work.lines, shown, work.baseline, now());
    await save("competitor_page_save", {
      p_page: work.id,
      p_error: null,
      p_lines: lines,
      p_events: changes,
      p_more: isHome ? pagesToWatch(got.html, got.url) : [],
      p_customers: customersOn(got.html, got.url),
      p_claim: work.claim,
    });
  }

  async function story(work: Extract<Work, { kind: "customer" }>): Promise<void> {
    const got = await open(work.evidenceUrl);
    if (typeof got === "string") return save("competitor_customer_site", { p_customer: work.id, p_site: null, p_error: got });
    await save("competitor_customer_site", { p_customer: work.id, p_site: storySite(got.html, got.url, work.customer), p_error: null });
  }

  async function customer(work: Extract<Work, { kind: "customer" }>, site: string): Promise<void> {
    const got = await home(site);
    if (typeof got === "string") return save("competitor_customer_save", { p_customer: work.id, p_error: got });
    // An empty shell cannot say that a credit is gone.
    if (pageLines(got.html).length < MIN_LINES) return save("competitor_customer_save", { p_customer: work.id, p_error: "The page shows almost no text to a reader." });
    let email = emailOn(got.html, site);
    const contact = email ? null : contactPage(got.html, got.url);
    if (contact) {
      const more = await open(contact);
      if (typeof more !== "string") email = emailOn(more.html, site);
    }
    await save("competitor_customer_save", {
      p_customer: work.id,
      p_error: null,
      p_credit: creditOn(got.html, got.url, { name: work.name, site: work.domain }),
      p_signals: signalsOn(got.html, got.url, now()),
      p_email: email,
    });
  }

  async function maker(work: Extract<Work, { kind: "site" }>): Promise<void> {
    const got = await home(work.site);
    if (typeof got === "string") return save("site_maker_save", { p_user: work.user, p_site: work.site, p_error: got });
    const found = makerOn(got.html, got.url);
    await save("site_maker_save", { p_user: work.user, p_site: work.site, p_error: null, p_maker_site: found?.site ?? null, p_maker_name: found?.name ?? null, p_evidence: found?.evidence ?? null });
  }

  // What does not fit in the time was claimed for a day, and comes back then. A slow site cannot hold the caller either:
  // ten seconds past the time, what is still being read is left behind.
  const all = Promise.all(
    Array.from({ length: WIDTH }, async () => {
      while (queue.length && Date.now() < deadline) {
        const work = queue.shift()!;
        await one(work).catch((error) => console.error("[watch]", work.kind, error instanceof Error ? error.message : error));
      }
    }),
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([all, new Promise((resolve) => (timer = setTimeout(resolve, budgetMs + graceMs)))]);
  clearTimeout(timer);
  return { read: done, failed };
}
