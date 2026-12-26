/**
 * Credits: the founder's balance, so a client can check before a priced tool.
 * Bodies: `apps/web/lib/mcp/credits.ts`.
 */

import { z } from "zod";

import { UNITS_PER_CREDIT, creditsText } from "@/lib/billing/credits";
import { balance, BILLING_URL } from "@/lib/mcp/credits";

import { errorResult, registerGroup } from "../registry";

registerGroup({
  tools: [
    {
      name: "get_credits",
      title: "Get credits",
      description: "The user's credit balance (1 credit is $1). Check it before a priced tool when the balance may be short. Free.",
      inputSchema: z.object({}),
      outputSchema: z.object({ message: z.string(), credits: z.number(), billing_url: z.string() }),
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
      async run(_input, { supabase, userId }) {
        const account = await balance(supabase, userId);
        if (!account) return errorResult("Could not read the credit balance. Try again in a minute.");
        // The database counts in thousandths of a credit.
        const message = `${creditsText(account.credits)} credits left. Top up: ${BILLING_URL}`;
        return { content: [{ type: "text", text: message }], structuredContent: { message, credits: account.credits / UNITS_PER_CREDIT, billing_url: BILLING_URL } };
      },
    },
  ],
});
