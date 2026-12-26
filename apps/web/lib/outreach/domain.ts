import { Resolver } from "node:dns/promises";

import {
  domainOk,
  domainWeak,
  type DkimState,
  type DmarcState,
  type DomainHealth,
  type SpfState,
} from "./health";

/**
 * What a founder's domain says in DNS about mail that Google sends for it: SPF, DKIM, DMARC. Only DNS is asked, never a
 * host. The domain is the one Google said the mailbox has; the names inside an SPF record are anybody's, so the number of
 * lookups is capped. `domain.check.ts` runs it on a made-up DNS.
 */

/** The TXT records of a name; [] when there are none. Throws when DNS did not answer: that is not a no. */
export type Txt = (name: string) => Promise<string[]>;

export function dnsTxt(): Txt {
  const resolver = new Resolver({ timeout: 2_000, tries: 2 });
  return async (name) => {
    try {
      // A long record comes in pieces that belong together.
      return (await resolver.resolveTxt(name)).map((parts) => parts.join(""));
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "ENOTFOUND" || code === "ENODATA") return [];
      throw error;
    }
  };
}

/** RFC 7208 §4.6.4: past ten lookups a server stops and the check fails. */
const SPF_LOOKUPS = 10;
const GOOGLE = /^(_spf|_netblocks\d*)\.google\.com$/;
const isSpf = (record: string) => /^v=spf1(\s|$)/i.test(record.trim());

/**
 * Whether SPF gets to Google the way a mail server reads it: left to right, into each include, `redirect` last, stopping
 * at `all` and at the tenth lookup.
 */
export async function readSpf(domain: string, txt: Txt): Promise<SpfState> {
  let lookups = 0;
  // "none": this record says nothing about Google.
  const walk = async (name: string): Promise<"google" | "none" | "too_many"> => {
    const records = (await txt(name)).filter(isSpf);
    if (records.length !== 1) return "none";
    const terms = records[0]!.trim().toLowerCase().split(/\s+/).slice(1);
    const redirect = terms.find((t) => t.startsWith("redirect="));
    for (const term of terms) {
      const bare = term.replace(/^[+?~-]/, "");
      if (bare === "all") return "none";
      if (!/^(include:|a$|a[:/]|mx$|mx[:/]|ptr$|ptr:|exists:)/.test(bare))
        continue;
      if (++lookups > SPF_LOOKUPS) return "too_many";
      if (!bare.startsWith("include:")) continue;
      const next = bare.slice("include:".length);
      if (GOOGLE.test(next)) return /^[?~-]/.test(term) ? "none" : "google";
      if (!isName(next)) continue;
      const found = await walk(next);
      if (found !== "none") return found;
    }
    if (!redirect) return "none";
    if (++lookups > SPF_LOOKUPS) return "too_many";
    const next = redirect.slice("redirect=".length);
    if (GOOGLE.test(next)) return "google";
    return isName(next) ? walk(next) : "none";
  };
  try {
    const own = (await txt(domain)).filter(isSpf);
    if (own.length === 0) return "missing";
    if (own.length > 1) return "two_records";
    const found = await walk(domain);
    return found === "google" ? "ok" : found === "none" ? "no_google" : found;
  } catch {
    return "unknown";
  }
}

/** Google's own prefix is `google`. A founder who chose another one reads as missing, and the page says so. */
export async function readDkim(domain: string, txt: Txt): Promise<DkimState> {
  try {
    const records = await txt(`google._domainkey.${domain}`);
    // `p=` with nothing after it is a key that was taken back.
    return records.some((r) => /(^|;)\s*p=\s*[a-z0-9+/]/i.test(r))
      ? "ok"
      : "missing";
  } catch {
    return "unknown";
  }
}

/** The domain's own record, else the nearest one above it. */
export async function readDmarc(domain: string, txt: Txt): Promise<DmarcState> {
  try {
    const labels = domain.split(".");
    for (let i = 0; i <= labels.length - 2 && i < 5; i++) {
      const records = (
        await txt(`_dmarc.${labels.slice(i).join(".")}`)
      ).filter((r) => /^v=dmarc1\s*(;|$)/i.test(r.trim()));
      if (records.length > 1) return "two_records";
      if (records.length === 1) return "ok";
    }
    return "missing";
  } catch {
    return "unknown";
  }
}

const isName = (name: string) =>
  name.length <= 253 && /^([a-z0-9_-]{1,63}\.)+[a-z0-9-]{2,63}$/i.test(name);

export async function readDomain(
  address: string,
  txt: Txt = dnsTxt(),
): Promise<DomainHealth | null> {
  const domain = address.split("@")[1]?.toLowerCase() ?? "";
  if (domain === "gmail.com" || domain === "googlemail.com")
    return { kind: "gmail" };
  if (!isName(domain)) return null;
  const [spf, dkim, dmarc] = await Promise.all([
    readSpf(domain, txt),
    readDkim(domain, txt),
    readDmarc(domain, txt),
  ]);
  // Nothing at all: some resolvers say "no such name" to everything when they are cut off. One that does not know
  // Google's own record is not believed, or it would hold every mailbox at the first step.
  if (
    spf === "missing" &&
    dkim === "missing" &&
    (await txt("_spf.google.com").catch(() => [])).length === 0
  )
    return { kind: "domain", spf: "unknown", dkim: "unknown", dmarc: "unknown" };
  return { kind: "domain", spf, dkim, dmarc };
}

/** The service-role client, or a fake in checks. */
export type DomainDb = {
  rpc(
    name: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{
    data: unknown;
    error: { message: string; code?: string } | null;
  }>;
};

/** Reads one mailbox's domain and keeps the answer. */
export async function checkDomain(
  db: DomainDb,
  userId: string,
  address: string,
  txt?: Txt,
): Promise<void> {
  const health = await readDomain(address, txt);
  if (!health) return;
  const { error } = await db.rpc("outreach_domain_save", {
    p_user: userId,
    p_address: address,
    p_domain: { ...health, ok: domainOk(health) },
    p_weak: domainWeak(health),
  });
  if (error)
    throw new Error(`outreach_domain_save: ${error.code ?? error.message}`);
}

/** The hourly part: domains not read for a week, or for a day while something is wrong. Never throws. */
export async function checkDueDomains(db: DomainDb, txt?: Txt): Promise<number> {
  const { data, error } = await db.rpc("outreach_domains_due", { p_limit: 50 });
  if (error) {
    console.error("[outreach] domains not read", error.code ?? error.message);
    return 0;
  }
  const due = (data ?? []) as { user_id: string; address: string }[];
  let read = 0;
  for (let i = 0; i < due.length; i += 10) {
    const done = await Promise.allSettled(
      due.slice(i, i + 10).map((d) => checkDomain(db, d.user_id, d.address, txt)),
    );
    for (const r of done) {
      if (r.status === "fulfilled") read++;
      else console.warn("[outreach] a domain was not read", r.reason instanceof Error ? r.reason.message : r.reason);
    }
  }
  return read;
}
