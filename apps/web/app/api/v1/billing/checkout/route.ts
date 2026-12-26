import { randomUUID } from "node:crypto";

import { z } from "zod";

import { ApiError, rpcOrThrow, withApi } from "@/lib/api/handler";
import { creemPost } from "@/lib/creem";
import { parseWallet } from "@/lib/billing/credits";
import { absoluteUrl } from "@/lib/site";

export const dynamic = "force-dynamic";

const body = z.object({ product: z.string().min(1).max(64) });

/**
 * Starts a Creem checkout for one top-up and returns its URL (owner, 2026-12-23: credits, no subscription). The client
 * names a catalogue slug, never a Creem product id, and RLS only shows rows on sale, so a retired price cannot be
 * bought. `topup_check` holds a new account to a few top-ups a day.
 *
 * `metadata.user_id` is what the webhook matches on. The redirect back is only for the user: credits come from the webhook,
 * never from query params on the return URL.
 */
export const POST = withApi(
  { body, demo: "allowed", rateLimit: { bucket: "billing_checkout", limit: 20, windowSeconds: 3600 } },
  async ({ supabase, user, body }) => {
    const [catalog, wallet] = await Promise.all([
      supabase.from("billing_catalog").select("creem_product_id").eq("slug", body.product).eq("kind", "pack").maybeSingle<{ creem_product_id: string }>(),
      rpcOrThrow<unknown>(supabase, "my_credits", {}),
      rpcOrThrow<null>(supabase, "topup_check", {}),
    ]);
    if (catalog.error) throw catalog.error;
    if (!catalog.data) throw new ApiError(422, "This amount is not on sale.");

    const session = await creemPost<{ checkout_url?: unknown }>("/v1/checkouts", {
      product_id: catalog.data.creem_product_id,
      request_id: `${user.id}:${randomUUID()}`,
      metadata: { user_id: user.id },
      ...(user.email ? { customer: { email: user.email } } : {}),
      // The first top-up opens the app: back on the feed, which asks to connect the accounts you post from. Creem
      // refuses 127.0.0.1 as a URL, which is where the local stack runs.
      success_url: absoluteUrl(parseWallet(wallet)?.open ? "/app/billing?paid=1" : "/app?paid=1&connect=1").replace("//127.0.0.1", "//localhost"),
    });
    if (typeof session.checkout_url !== "string") throw new ApiError(502, "Could not start the checkout. Please try again.");
    return { checkout_url: session.checkout_url };
  },
);
