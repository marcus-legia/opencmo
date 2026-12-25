import type { SupabaseClient } from "@supabase/supabase-js";

import { founderClock } from "@/lib/time-zone";

/**
 * The founder's date (`YYYY-MM-DD`) in the time zone they have in Settings, the one the database's `user_today` uses.
 * A profile that cannot be read counts as UTC: this only chooses which day to show.
 */
export async function founderToday(supabase: SupabaseClient, now = new Date()): Promise<string> {
  return (await founderDay(supabase, now)).today;
}

/** The same date with the time zone it was read in, for a caller that also needs the moment a day starts. */
export async function founderDay(supabase: SupabaseClient, now = new Date()): Promise<{ today: string; timezone: string }> {
  const { data } = await supabase.from("profiles").select("timezone").maybeSingle<{ timezone: string | null }>();
  const timezone = data?.timezone ?? "UTC";
  return { today: founderClock(now, timezone).today, timezone };
}
