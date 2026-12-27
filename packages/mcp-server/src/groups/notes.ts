/** Notes: what the founder wants to remember about a person. `get_customer` (`customers.ts`) reads them back. */

import { z } from "zod";

import { rpcOrThrow } from "@/lib/api/handler";
import { readBookPerson } from "@/lib/outreach/book";
import { watchLive } from "@/lib/watch/flag";

import { registerGroup } from "../registry";
import { customerTool, WRITE } from "./competitors";

registerGroup({
  live: watchLive,
  tools: [
    customerTool({
      name: "add_note",
      title: "Remember something about them",
      description: "Keep a note about one person for later: what they need, whom they work with, when to call. Only the user sees it and no email is written from it. Write what the user told you or what the person wrote, not guesses. Free.",
      inputSchema: z.object({ who: z.string().trim().min(3).max(254).describe("Their id, website or email address."), note: z.string().trim().min(1).max(1000) }),
      annotations: { ...WRITE, idempotentHint: false },
      async body({ who, note }, ctx) {
        const person = readBookPerson(await rpcOrThrow<unknown>(ctx.supabase, "outreach_book_person", { p_who: who }));
        if (!person) return "Nobody on the list matches that. Use find_customers to look them up.";
        await rpcOrThrow(ctx.supabase, "outreach_note_add", { p_person: person.id, p_body: note, p_via: "claude" });
        return { saved: true, business: person.name };
      },
    }),
  ],
});
