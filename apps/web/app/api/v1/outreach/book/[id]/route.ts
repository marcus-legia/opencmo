import { z } from "zod";

import { notFound, rpcOrThrow, withApi } from "@/lib/api/handler";
import { readBookPerson } from "@/lib/outreach/book";

export const dynamic = "force-dynamic";

/** One person on the People tab, with every email both ways. */
export const GET = withApi({}, async ({ supabase, params }) => {
  const id = z.uuid().safeParse(params.id);
  if (!id.success) throw notFound();
  const person = readBookPerson(await rpcOrThrow<unknown>(supabase, "outreach_book_person", { p_who: id.data }));
  if (!person) throw notFound();
  return person;
});
