import { z } from "zod";

import { rpcOrThrow, withApi } from "@/lib/api/handler";
import { mcpEndpoint } from "@/lib/cmo/connect";
import { wakeWorker } from "@/lib/modal";
import { ADD_MAX, BOOK_VIEWS, readAdded, readBook, readPrices } from "@/lib/outreach/book";
import { watchLive } from "@/lib/watch/flag";

export const dynamic = "force-dynamic";

const PAGE = 25;
const Query = z.object({
  view: z.enum(BOOK_VIEWS).catch("todo"),
  q: z.string().trim().max(100).catch(""),
  offset: z.coerce.number().int().min(0).max(100_000).catch(0),
});

/** The People tab: one page of the founder's people, what adding one costs, and where their own Claude connects. */
export const GET = withApi({}, async ({ supabase, request }) => {
  const { view, q, offset } = Query.parse(Object.fromEntries(request.nextUrl.searchParams));
  const [book, prices] = await Promise.all([
    rpcOrThrow<unknown>(supabase, "outreach_book", { p_view: view, p_query: q || null, p_limit: PAGE, p_offset: offset }),
    rpcOrThrow<unknown>(supabase, "outreach_book_prices", {}),
  ]);
  return { ...readBook(book), price: readPrices(prices)?.add ?? null, claude: mcpEndpoint(), notes: watchLive() };
});

const AddBody = z.object({
  people: z
    .array(
      z.object({
        website: z.string().trim().max(500).optional(),
        email: z.string().trim().max(254).optional(),
      }),
    )
    .min(1, "Add at least one website or email address.")
    .max(ADD_MAX, `Add at most ${ADD_MAX} at a time.`),
});

/** Businesses the founder names. `outreach_people_add` decides each one and holds the credits. */
export const POST = withApi(
  { body: AddBody, rateLimit: { bucket: "presets", limit: 60, windowSeconds: 3600 } },
  async ({ supabase, body }) => {
    const { task, ...added } = readAdded(await rpcOrThrow<unknown>(supabase, "outreach_people_add", { p_people: body.people }));
    if (task) await wakeWorker({ task_id: task });
    return added;
  },
);
