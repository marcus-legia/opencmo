import { EMAILS_EACH } from "@/lib/billing/estimate";

/** The made-up month on the landing page: who said yes, to what, and for how much. */
export const WINS = [
  { id: "harbor", who: "Harbor Family Dental", what: "New website, two clinics", worth: 12000 },
  { id: "cedar", who: "Cedar & Sons Roofing", what: "Website and quote form", worth: 6500 },
  { id: "oakline", who: "Oakline Kitchens", what: "A year of SEO", worth: 14500 },
  { id: "juniper", who: "Juniper Physio", what: "Website and booking", worth: 9000 },
  { id: "summit", who: "Summit HVAC", what: "Search ads for the season", worth: 8000 },
] as const;
export const SOLD = WINS.reduce((sum, w) => sum + w.worth, 0);
export type Month = { emails: number; clients: number; worth: number };
export const EXAMPLE: Month = { emails: 2000, clients: WINS.length, worth: SOLD / WINS.length };

/** Of the businesses written to, the share that answers a sales sequence (Hunter, 2025; linked under the panel). */
const ANSWER = 0.03;
/** About how many businesses answer: each one gets a first email and two follow-ups. */
export const answers = (emails: number): number => Math.round((emails / EMAILS_EACH) * ANSWER);

export const usd = (n: number): string => `$${n.toLocaleString("en-US")}`;
