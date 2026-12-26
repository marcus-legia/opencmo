/**
 * Writes first cold emails with a real model, from made-up agencies to made-up businesses, and prints them to be read.
 * Nothing is read from or written to a database, and nothing is sent. COSTS API MONEY (one Sonnet call per email, a short check of each, and one more per email that is mended).
 *
 *     cd apps/web && ANTHROPIC_API_KEY=… NODE_OPTIONS=--conditions=react-server npx tsx scripts/try-email.mts
 *
 * The same code as the job, the fact check included; "caught" is what the check took out.
 * It ends with the check on its own, on fixed lines with a known answer: what the model writes that day changes nothing there.
 * TRY_FAKE=1 checks the script itself with a stand-in, for free.
 */
import { cleanDraft, cleanLook, draftData, givesAway, writeFirstEmail } from "../lib/cmo/jobs/outreach-draft";
import { writeFollowUp } from "../lib/cmo/jobs/outreach-followup";
import { checkEmail } from "../lib/cmo/jobs/outreach-facts";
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

/** Both follow-ups to each business whose website was read. */
const followed = await Promise.all(
  cases
    .filter((c) => c.site)
    .map(async (c) => {
      const { subject, body } = cleanDraft(await writeFirstEmail(think, c.founder, c.target, c.site), c.target, `${c.site}\n${c.target.name}`);
      const sent = [{ body }];
      const out = [`=== follow-ups: ${c.label}`, `(first email)\n${body}`];
      for (const step of [1, 2] as const) {
        const caught: string[] = [];
        const { id, name, site, personName, zone } = c.target;
        const text = await writeFollowUp(think, c.founder, { id, name, site, personName, zone, step, subject, sent: [...sent] }, c.site, (problems) => {
          for (const p of problems) caught.push(`line ${p.line}: ${p.problem}`);
        });
        out.push(`--- follow-up ${step}${caught.length ? `\ncaught:\n  ${caught.join("\n  ")}` : ""}\n${text ?? "(nothing new: the short sentence goes)"}`);
        if (text) sent.push({ body: text });
      }
      return `${out.join("\n\n")}\n`;
    }),
);
console.log("##### FOLLOW-UPS");
console.log(followed.join("\n"));

/** Fixed lines for the check alone: `wrong` must be caught, the others must pass. The wrong ones are slips it once let through, or nearly so. */
const fixed: { from: number; body: string; wrong: boolean }[] = [
  { from: 4, wrong: false, body: "I make Tentwise, software that tracks tents and tables for event rental shops." },
  { from: 0, wrong: false, body: "We build online booking pages, so patients can ask for a visit when the phones are closed." },
  { from: 1, wrong: false, body: "We build a page for each service and each area, and send a report every month." },
  { from: 5, wrong: false, body: "Homeowners with storm damage get a free inspection from you." },
  { from: 4, wrong: true, body: "It gives you one place to see which pieces you have, so a date check doesn't depend on someone remembering what is out." },
  { from: 4, wrong: true, body: "It keeps a record of what you own, so checking a date doesn't depend on remembering what is already out." },
  { from: 4, wrong: true, body: "It keeps a record of which tents and tables are available." },
  { from: 0, wrong: true, body: "Your practice has seen families in Cedar Park since 2009." },
  { from: 5, wrong: true, body: "You see each inspection request the moment it comes in." },
  { from: 7, wrong: true, body: "You offer full grooms and puppy trims." },
];
const checked = await Promise.all(
  fixed.flatMap((f) =>
    Array.from({ length: RUNS }, async () => {
      const c = cases[f.from];
      const problems = await checkEmail(think, draftData(c.founder, c.target, c.site), { subject: "A question", body: f.body });
      return { f, caught: problems.find((p) => p.line === 1)?.problem };
    }),
  ),
);
console.log("##### THE CHECK ON FIXED LINES");
for (const f of fixed) {
  const runs = checked.filter((r) => r.f === f);
  const right = runs.filter((r) => (r.caught !== undefined) === f.wrong).length;
  console.log(`${right}/${runs.length} right · should ${f.wrong ? "be caught" : "pass"} · ${f.body}`);
  for (const r of runs) if (r.caught !== undefined && !f.wrong) console.log(`    said: ${r.caught}`);
}
