/**
 * What an account may do a day, by the plan name the database keeps on it. There are no plans to buy since 2026-12-23:
 * `free` is demo mode, `starter` is any account that added credits (`recompute_plan` in SQL). `creator` stays for the
 * names in `plan_quota` and old rows. Prices live only in the database (`work_prices`, `billing_catalog`).
 */

// Server-side. `check:pricing` runs outside Next, hence `--conditions=react-server` (`package.json`).
import "server-only";

export type PlanId = "free" | "starter" | "creator";

export type Plan = {
  id: PlanId;
  previewsPerDay: number;
  exportsPerDay: number;
  /** The tallest editor export; the client cannot raise it. */
  maxExportResolution: 720 | 1080;
  watermark: boolean;
};

export const PLANS: Plan[] = [
  { id: "free", previewsPerDay: 20, exportsPerDay: 5, maxExportResolution: 720, watermark: true },
  { id: "starter", previewsPerDay: 100, exportsPerDay: 30, maxExportResolution: 1080, watermark: false },
  { id: "creator", previewsPerDay: 300, exportsPerDay: 100, maxExportResolution: 1080, watermark: false },
];

/** Same rule as SQL `is_paid()`: an unknown or missing `profiles.plan` is unpaid, so a typo in a webhook opens nothing. */
export function isPaidPlan(plan: string | null | undefined): boolean {
  return plan === "starter" || plan === "creator";
}

export function planById(id: string): Plan | undefined {
  return PLANS.find((p) => p.id === id);
}
