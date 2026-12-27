import "server-only";

import { fetchPage, fetchRobots, SiteError } from "@/lib/cmo/site";

import { siteDomain } from "./page";
import { ReadError, robotsAllow } from "./robots";

export type PageRead = { url: string; html: string };
export type ReadPage = (url: string) => Promise<PageRead>;

const PAUSE_MS = 400;

/**
 * Reads public pages for the watch: through the SSRF-checked reader (`lib/cmo/site.ts`), out of what robots.txt closes,
 * and one page at a time per site. One reader per run, so a site's robots.txt is read once.
 */
export function createReader(): ReadPage {
  const robots = new Map<string, Promise<string>>();
  const turns = new Map<string, Promise<unknown>>();
  const allowed = async (url: URL): Promise<void> => {
    if (!robots.has(url.origin)) robots.set(url.origin, fetchRobots(url).catch(() => ""));
    if (!robotsAllow(await robots.get(url.origin)!, url.pathname + url.search)) throw new ReadError("This site asks automated readers to stay out.");
  };
  const read = async (address: string): Promise<PageRead> => {
    const start = new URL(address);
    await allowed(start);
    const page = await fetchPage(start).catch((error: unknown) => {
      if (error instanceof SiteError) throw new ReadError(error.message);
      throw error;
    });
    if (!page) throw new ReadError("The page did not open.");
    if (page.url.origin !== start.origin) await allowed(page.url);
    if (siteDomain(page.url.href) !== siteDomain(start.href)) throw new ReadError(`It now sends visitors to ${page.url.hostname}.`.slice(0, 200));
    return { url: page.url.href, html: page.html };
  };
  return (address) => {
    const host = siteDomain(address) ?? address;
    const turn = (turns.get(host) ?? Promise.resolve()).then(() => read(address));
    turns.set(host, turn.catch(() => undefined).then(() => new Promise((done) => setTimeout(done, PAUSE_MS))));
    return turn;
  };
}
