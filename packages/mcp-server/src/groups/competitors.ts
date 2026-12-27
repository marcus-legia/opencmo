/**
 * The founder's competitors: what changed on their public pages, whom they show as customers, and which of those are
 * worth writing to. Bodies: `apps/web/lib/mcp/competitors.ts`; the reading itself is the web app's (`lib/watch`).
 */

import { z } from "zod";

import { competitorCustomers, listCompetitors, openCustomers, stopWatching, watchCompetitor, whatsChanged } from "@/lib/mcp/competitors";
import { watchLive } from "@/lib/watch/flag";

import { errorResult, registerGroup, type McpTool, type McpToolContext } from "../registry";

/** A tool that opens the founder's list first: the rate limit, and the sentence for an account without credits. */
export function customerTool<S extends z.ZodType>(
  tool: Omit<McpTool, "run" | "price" | "inputSchema"> & { inputSchema: S; body: (input: z.infer<S>, ctx: McpToolContext) => Promise<Record<string, unknown> | string> },
): McpTool {
  const { body, ...rest } = tool;
  return {
    ...rest,
    run: async (input, ctx) => {
      await openCustomers(ctx.supabase);
      const out = await body(input as z.infer<S>, ctx);
      return typeof out === "string" ? errorResult(out) : { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out };
    },
  };
}

const READ = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
export const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const competitor = z.uuid().optional().describe("Only this competitor (an id from list_competitors).");

registerGroup({
  live: watchLive,
  tools: [
    customerTool({
      name: "list_competitors",
      title: "List competitors",
      description: "The competitors Ferreto watches for the user, with price, offer and how many of their customers it has seen, and agencies found on the websites of the user's own prospects that are not watched yet.",
      inputSchema: z.object({}),
      annotations: READ,
      body: (_input, ctx) => listCompetitors(ctx.supabase, ctx.userId),
    }),
    customerTool({
      name: "watch_competitor",
      title: "Watch a competitor",
      description: "Start watching a competitor by its website: Ferreto reads its public pages every week. Free. Add one only when the user named it or agreed to it.",
      inputSchema: z.object({ website: z.string().trim().min(3).max(300).describe("Their website, like rival.com.") }),
      annotations: { ...WRITE, openWorldHint: true },
      body: (input, ctx) => watchCompetitor(ctx.supabase, input.website),
    }),
    customerTool({
      name: "stop_watching",
      title: "Stop watching a competitor",
      description: "Take a competitor off the list, with everything that was read about it. Only when the user asks.",
      inputSchema: z.object({ id: z.uuid().describe("The competitor's id, from list_competitors.") }),
      annotations: { ...WRITE, destructiveHint: true },
      body: (input, ctx) => stopWatching(ctx.supabase, input.id),
    }),
    customerTool({
      name: "whats_changed",
      title: "What competitors changed",
      description: "What changed on competitors' public pages: prices, new or removed text, new customers, and customers whose website no longer names them. The newest first, each with the page it was seen on.",
      inputSchema: z.object({ since: z.iso.date().optional().describe("Only from this day on, YYYY-MM-DD."), competitor }),
      annotations: READ,
      body: (input, ctx) => whatsChanged(ctx.supabase, ctx.userId, input),
    }),
    customerTool({
      name: "find_competitor_customers",
      title: "Find competitors' customers",
      description: "Businesses that competitors show as customers, where that was seen, and what their own website shows that an agency could fix. worth_writing keeps only those with a reason to write. 25 a page. To put one on the user's list, ask them first, then call add_customers with its website and could_fix as the note. Free.",
      inputSchema: z.object({ competitor, worth_writing: z.boolean().optional().describe("Only the ones with something to say to them."), cursor: z.string().max(10).optional().describe("next_cursor from the last answer.") }),
      annotations: READ,
      body: (input, ctx) => competitorCustomers(ctx.supabase, ctx.userId, input),
    }),
  ],
});
