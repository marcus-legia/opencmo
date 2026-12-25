import type { Metadata } from "next";

import { EmailAgent } from "@/components/outreach/EmailAgent";
import { requireUiV2 } from "@/lib/screens/flag";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Email agent · Radar" };

/**
 * The Email agent (cold outreach, 2026-12-22): its own workspace, like the channel agents, in the same frame. A static
 * segment, so `[channel]`'s layout (social channels only) never wraps it. Drafts (the people list, spec 03) here;
 * Radar at `radar/`. Drafting and sending come with specs 04 and 05.
 */
export default function EmailRadarPage() {
  requireUiV2();
  return (
    <main
      className="flex min-w-0 flex-[999_1_520px] flex-col"
      data-testid="agent-email"
    >
      <div className="relative mx-auto min-h-0 w-full max-w-[1240px] flex-auto overflow-auto px-6 pt-6 pb-10 [container-type:inline-size] max-sm:px-4 max-sm:pt-4 max-sm:pb-8">
        <EmailAgent tab="radar" />
      </div>
    </main>
  );
}
