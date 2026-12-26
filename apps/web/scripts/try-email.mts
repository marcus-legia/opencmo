/**
 * Writes first cold emails with a real model, from made-up agencies to made-up businesses, and prints them to be read.
 * Nothing is read from or written to a database, and nothing is sent. COSTS API MONEY (one Sonnet call per email).
 *
 *     cd apps/web && ANTHROPIC_API_KEY=… NODE_OPTIONS=--conditions=react-server npx tsx scripts/try-email.mts
 *
 * TRY_FAKE=1 checks the script itself with a stand-in, for free.
 */
import { DRAFT_SYSTEM, DraftSchema, cleanDraft, cleanLook, draftPrompt, givesAway } from "../lib/cmo/jobs/outreach-draft";
import { think } from "../lib/cmo/jobs/think";
import type { OutreachDraftTarget } from "../lib/cmo/jobs/types";

process.env.OPENCMO_AGENT_FAKE = process.env.TRY_FAKE === "1" ? "1" : "";

const agency = (name: string, one_liner: string, icp: string, features: string[]) =>
  JSON.stringify({ product: { name, category: "Agency", one_liner, features }, strategy: { icp } });

const senders = {
  web: agency("Oakline Studio", "We build and look after websites for trades and clinics.", "Local trades and clinics in Texas", ["New websites", "Online booking pages", "Monthly care"]),
  seo: agency("Northgate SEO", "We help local firms get found in search.", "Independent local firms in Leeds and York", ["Service and area pages", "Monthly reports"]),
  ads: agency("Brightlane Ads", "We run search ads for home service companies.", "Home service companies in Ohio", ["Ad campaigns", "Landing pages", "Call tracking"]),
  // Not an agency: the prompt must still read any business.
  software: JSON.stringify({ product: { name: "Tentwise", category: "Software", one_liner: "Tracks tents and tables for event rental shops." }, strategy: { icp: "Event rental shops" } }),
};

const target = (name: string, site: string, zone: string, email: string): OutreachDraftTarget => ({ id: site, name, site, zone, email, signal: "Local business", personName: null });

const cases: { label: string; founder: string; target: OutreachDraftTarget; site: string }[] = [
  {
    label: "web agency to a dentist",
    founder: senders.web,
    target: target("Cedar Park Family Dental", "cedarparkdental.test", "Dental clinics", "hello@cedarparkdental.test"),
    site: "Cedar Park Family Dental\nFamily dentist in Cedar Park\nCleanings | Crowns | Emergency visits\nDr. Lena Ortiz has seen families here since 2009. Same-day emergency visits. To book, call us between 9 and 4, Monday to Thursday. New patients: print the form and bring it with you.",
  },
  {
    label: "SEO agency to a locksmith",
    founder: senders.seo,
    target: target("Headrow Locksmiths", "headrowlocks.test", "Locksmiths", "info@headrowlocks.test"),
    site: "Headrow Locksmiths\nLocks changed and doors opened across Leeds\nServices | Areas | Contact\nWe cover Headingley, Roundhay, Morley and Pudsey. uPVC door repairs, lockouts, landlord lock changes. Family run by Sam and Priya.",
  },
  {
    label: "ads agency to a plumber, no website read",
    founder: senders.ads,
    target: target("Maple Run Plumbing", "maplerun.test", "Plumbers", "office@maplerun.test"),
    site: "",
  },
  {
    label: "web agency to another web agency (should not fit)",
    founder: senders.web,
    target: target("Pixel Barn", "pixelbarn.test", "Local businesses", "hi@pixelbarn.test"),
    site: "Pixel Barn\nWebsites for Texas small businesses\nWork | Pricing | Contact\nWe design and host websites for contractors and clinics in Austin and Round Rock.",
  },
  {
    label: "software to a tent rental shop",
    founder: senders.software,
    target: target("Lakeside Party Rentals", "lakesideparty.test", "Event rental shops", "rent@lakesideparty.test"),
    site: "Lakeside Party Rentals\nTents, tables and chairs\nWe set up 20 by 40 frame tents for weddings and reunions around Lake Travis. Call to check what is free on your date.",
  },
];

/** Claims the writer cannot know from a page's words, and words that only fit a software founder. */
const DOUBTFUL = /\b(?:slow(?:ly)?|outdated|old-fashioned|rank(?:s|ing)?|traffic|page speed|losing (?:customers|patients|jobs)|pages I read|(?:did not|didn't) see|patient forms?|(?:free|open|available) (?:for|on) any|founders?|startup|SaaS)\b/i;

await Promise.all(
  cases.map(async (c) => {
    const draft = await think({
      title: "A first cold email to one business",
      agent: "sales",
      system: DRAFT_SYSTEM,
      prompt: draftPrompt(c.founder, c.target, c.site),
      schema: DraftSchema,
      maxTokens: 1100,
      label: "outreach_draft",
      failure: "No email was written.",
      fake: () => ({ about: "A clinic", fit: "yes" as const, fit_reason: "", why: "They book by phone", greeting_name: "", subject: "Booking by phone", body: "Your patients book by phone.\n\nWould an online form help?" }),
    });
    const { subject, body } = cleanDraft(draft, c.target, `${c.site}\n${c.target.name}`);
    const look = cleanLook(draft, c.target, c.site !== "");
    const flags = [
      givesAway(`${subject}\n${body}`) && "SAYS HOW THEY WERE FOUND",
      DOUBTFUL.exec(body)?.[0] && `check "${DOUBTFUL.exec(body)![0]}"`,
      `${body.split(/\s+/).length} words`,
    ].filter(Boolean);
    return `=== ${c.label}\nfit: ${look.fit ?? "not sure"}${look.fitReason ? ` (${look.fitReason})` : ""}\nwhy: ${look.why ?? "-"}\n[${flags.join(" · ")}]\nSubject: ${subject}\n\n${body}\n`;
  }),
).then((texts) => console.log(texts.join("\n")));
