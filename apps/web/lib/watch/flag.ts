import { isProduction } from "@/lib/production";

/**
 * Competitor watch and customer notes, and their tools for Claude: off in production until the owner turns them on
 * (built 2026-12-27; the launch does not wait for them). `OPENCMO_WATCH=1` turns them on there.
 */
export const watchLive = (): boolean => !isProduction() || process.env.OPENCMO_WATCH === "1";
