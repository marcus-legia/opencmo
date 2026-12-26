/**
 * The editor's prices that both the browser and the server need, in thousandths of a credit (`lib/billing/credits.ts`).
 * Each must equal its SQL function.
 */

/** A minute of uploaded video. SQL settles a job at this. */
export const CREDITS_PER_MINUTE = 125;

/** Held when a job is made: `job_hold_credits()` in SQL. */
export const JOB_HOLD_CREDITS = 1250;
