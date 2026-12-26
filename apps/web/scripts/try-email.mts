/**
 * Writes first cold emails with a real model, from made-up agencies to made-up businesses, and prints them to be read.
 * Nothing is read from or written to a database, and nothing is sent. COSTS API MONEY (one Sonnet call per email, a short check of each, and one more per email that is mended).
 *
 *     cd apps/web && ANTHROPIC_API_KEY=… NODE_OPTIONS=--conditions=react-server npx tsx scripts/try-email.mts
 *
 * The same code as the job, the fact check included; "caught" is what the check took out.
 * TRY_FAKE=1 checks the script itself with a stand-in, for free.
 */
import { cleanDraft, cleanLook, givesAway, writeFirstEmail } from "../lib/cmo/jobs/outreach-draft";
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
  // Added after the prompts were tuned on the ones above, to see that they hold for others.
  {
    label: "web agency to a roofer (facts about one person and one kind of customer)",
    founder: senders.web,
    target: target("Bluebonnet Roofing", "bluebonnetroofing.test", "Roofers", "office@bluebonnetroofing.test"),
    site: "Bluebonnet Roofing\nRoof repair and replacement in Waco\nRepairs | Replacement | Insurance claims\nOur foreman Dale Pruitt is a certified metal roof installer. Homeowners with storm damage get a free inspection. Commercial jobs are quoted by email within two working days.",
  },
  {
    label: "agency with one line about itself to a restaurant",
    founder: JSON.stringify({ product: { name: "Fernway", category: "Agency", one_liner: "We make short videos for restaurants." }, strategy: { icp: "Independent restaurants in Bristol" } }),
    target: target("Quay Street Kitchen", "quaystreetkitchen.test", "Restaurants", "hello@quaystreetkitchen.test"),
    site: "Quay Street Kitchen\nSmall plates by the harbour\nMenu | Private hire | Find us\nOpen Wednesday to Sunday. The upstairs room seats 24 for private hire. Head chef Imran Qureshi cooked in Lisbon for six years.",
  },
  {
    label: "SEO agency to a dog groomer, no website read",
    founder: senders.seo,
    target: target("Muddy Paws", "muddypaws.test", "Dog groomers", "hi@muddypaws.test"),
    site: "",
  },
];

/** Claims the writer cannot know from a page's words, and words that only fit a software founder. */
const DOUBTFUL = /\b(?:slow(?:ly)?|outdated|old-fashioned|rank(?:s|ing)?|traffic|page speed|losing (?:customers|patients|jobs)|pages I read|(?:did not|didn't) see|patient forms?|(?:free|open|available) (?:for|on) any|founders?|startup|SaaS)\b/i;

/** TRY_RUNS=3 writes every email three times: the model does not make the same mistake each time. */
const RUNS = Math.min(Math.max(Number(process.env.TRY_RUNS) || 1, 1), 5);

for (let run = 1; run <= RUNS; run++) {
  if (RUNS > 1) console.log(`##### RUN ${run}`);
  const texts = await Promise.all(
    cases.map(async (c) => {
      const caught: string[] = [];
      let round = 0;
      const draft = await writeFirstEmail(think, c.founder, c.target, c.site, (problems) => {
        round += 1;
        for (const p of problems) caught.push(`round ${round}, line ${p.line}: ${p.problem}`);
      });
      const { subject, body } = cleanDraft(draft, c.target, `${c.site}\n${c.target.name}`);
      const look = cleanLook(draft, c.target, c.site !== "");
      const flags = [
        givesAway(`${subject}\n${body}`) && "SAYS HOW THEY WERE FOUND",
        DOUBTFUL.exec(body)?.[0] && `check "${DOUBTFUL.exec(body)![0]}"`,
        `${body.split(/\s+/).length} words`,
      ].filter(Boolean);
      return `=== ${c.label}\nfit: ${look.fit ?? "not sure"}${look.fitReason ? ` (${look.fitReason})` : ""}\nwhy: ${look.why ?? "-"}\ncaught: ${caught.length ? `\n  ${caught.join("\n  ")}` : "nothing"}\n[${flags.join(" · ")}]\nSubject: ${subject}\n\n${body}\n`;
    }),
  );
  console.log(texts.join("\n"));
}
