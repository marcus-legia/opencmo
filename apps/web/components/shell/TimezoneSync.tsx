"use client";

import { useEffect } from "react";

import { createClient } from "@/lib/supabase/client";

/**
 * Keeps `profiles.timezone` on this device's time zone while the founder leaves it on automatic (owner, 2026-12-23):
 * every loop, slot and email runs on that clock. `saved` is what the server has; nothing is sent when they agree, or
 * when the founder chose a zone in Settings, which `profile_timezone_detect` also refuses to overwrite. Nothing is
 * shown: a failure tries again on the next load.
 */
export function TimezoneSync({ saved, chosen }: { saved: string; chosen: boolean }) {
  useEffect(() => {
    if (chosen) return;
    let zone: string | undefined;
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return;
    }
    if (!zone || zone === saved) return;
    void createClient()
      .rpc("profile_timezone_detect", { p_timezone: zone })
      .then(({ error }) => {
        if (error) console.warn("[timezone] not saved", error.message);
      });
  }, [saved, chosen]);
  return null;
}
