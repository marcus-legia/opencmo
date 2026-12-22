/**
 * Who the founder is, in five lines they confirm after every scan (owner, 2026-12-22): Ferreto sells to any business
 * that needs sales and marketing, so the field and the customers are never assumed. Everything after the scan is built
 * on these lines, and nothing is written before the founder confirms them.
 *
 * Shared by the server and the screens. No model runs here.
 */

import { z } from "zod";

import type { OnboardingDrafts } from "./documents";

/** `customers` is 160 because `cmo_onboarding_answers` takes no more. */
export const BUSINESS_FIELDS = [
  { key: "name", label: "Business", max: 80, required: true, hint: "" },
  { key: "offer", label: "What you do", max: 160, required: true, hint: "" },
  { key: "field", label: "Field", max: 60, required: true, hint: "" },
  { key: "customers", label: "Customers", max: 160, required: true, hint: "" },
  { key: "area", label: "Area", max: 80, required: false, hint: "Empty if you sell everywhere" },
] as const;
export type BusinessKey = (typeof BUSINESS_FIELDS)[number]["key"];
export type Business = Record<BusinessKey, string>;

const line = (max: number) => z.string().trim().min(1).max(max);
export const BusinessSchema = z.object({ name: line(80), offer: line(160), field: line(60), customers: line(160), area: z.string().trim().max(80).default("") });

/** One line, cut at a word. */
function oneLine(value: unknown, max: number): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.lastIndexOf(" ");
  return (space > 0 ? cut.slice(0, space) : text.slice(0, max)).replace(/[\s,;:.]+$/, "");
}

/** What the scan read, as the form takes it. A line it could not read stays empty for the founder to fill in. */
export function clampBusiness(raw: Partial<Record<BusinessKey, unknown>>): Business {
  return Object.fromEntries(BUSINESS_FIELDS.map((f) => [f.key, oneLine(raw[f.key], f.max)])) as Business;
}

/**
 * The confirmed lines in the documents, word for word: the model cannot reword what the founder confirmed. The
 * ideal customer is exactly their answer, or `cmo_onboarding_answers` would write the Strategy a second time.
 */
export function applyBusiness(drafts: OnboardingDrafts, business: Business): OnboardingDrafts {
  return {
    ...drafts,
    product: { ...drafts.product, name: business.name, category: business.field, one_liner: business.offer, audience: business.customers, area: business.area },
    strategy: { ...drafts.strategy, icp: business.customers },
  };
}

/** "https://www.acme.com/about" and "acme.com" are one website. */
export const siteHost = (site: string): string => site.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").split(/[/?#]/)[0]!.toLowerCase();

/**
 * Still the business the documents are about, so what was read for it is still theirs: the same website, or the same
 * field. The field alone does not tell: every scan words it again ("House cleaning", "Cleaning services").
 */
export function sameBusiness(was: { site: string | null; field: unknown }, now: { site: string; business: Business }): boolean {
  const plain = (v: unknown) => (typeof v === "string" ? v.trim().toLowerCase() : "");
  if (was.site && siteHost(was.site) === siteHost(now.site)) return true;
  return plain(was.field) !== "" && plain(was.field) === plain(now.business.field);
}
