/**
 * Creem, the payment provider: the API URL, its webhook signature and event envelope.
 *
 * Plain `fetch` and `node:crypto` instead of an SDK: the path money comes in stays readable.
 *
 * The signature is a hex HMAC-SHA256 of the raw body, keyed with the whole secret as UTF-8 (`whsec_` included), checked
 * against real deliveries. The body MUST be the raw one: parsing and stringifying again changes it. It has no timestamp,
 * so the route caps an event's age itself.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { ApiError } from "@/lib/api/errors";

/** The URL follows the key, so a test key can never reach production and a live key can never reach the sandbox. */
export function creemApiBase(apiKey: string): string {
  return apiKey.startsWith("creem_test_") ? "https://test-api.creem.io" : "https://api.creem.io";
}

/** A server call to Creem. The key stays on the server; a failure reaches the user as a retryable message, without details. */
export async function creemPost<T>(path: string, body: unknown): Promise<T> {
  const apiKey = process.env.CREEM_API_KEY?.trim();
  if (!apiKey) throw new ApiError(503, "Payments are not set up on this server.");
  let response: Response;
  try {
    response = await fetch(`${creemApiBase(apiKey)}${path}`, {
      method: "POST",
      headers: { "x-api-key": apiKey, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    console.error("[creem] could not reach", path);
    throw new ApiError(502, "Could not reach the payment provider. Please try again.");
  }
  if (!response.ok) {
    console.error("[creem] refused", path, response.status);
    throw new ApiError(502, "The payment provider refused this request. Please try again.");
  }
  return (await response.json()) as T;
}

/** Creem's answer to a charge of a saved card (docs.creem.io, "Charge a customer"). */
export type ChargeAnswer = { state: "charged" | "pending" | "failed"; chargeId: string | null; orderId: string | null; reason: string | null };

/** What a charge's HTTP status and body mean; null: nothing was decided, ask again with the same key. */
export function readCharge(status: number, body: unknown): ChargeAnswer | null {
  const o = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" && value ? value : null);
  const code = text(o.decline_category) ?? text(o.code) ?? text(o.error);
  const base = { chargeId: text(o.id), orderId: text(o.order_id) };
  if (o.state === "charged") return { ...base, state: "charged", reason: null };
  if (o.state === "declined" || o.state === "expired" || status === 402) return { ...base, state: "failed", reason: code ?? "card_declined" };
  if (o.state === "reserved" || o.state === "charging" || o.state === "needs_attention" || status === 202) return { ...base, state: "pending", reason: null };
  // Refused before the card was touched: the store, the product, the card or a ceiling. The same request cannot pass later.
  if (status === 403 || status === 404 || status === 422) return { ...base, state: "failed", reason: code ?? "refused" };
  return null;
}

/**
 * Charges a customer's saved card, or asks how an earlier charge ended. `id` is our own row and Creem's
 * Idempotency-Key, so calling again never charges twice. Null when Creem did not decide (unreachable, busy, a key that
 * is wrong): the next run asks again.
 */
export async function chargeSavedCard(
  charge: { id: string; customerId: string; productId: string; cents: number; chargeId: string | null },
  doFetch: typeof fetch = fetch,
): Promise<ChargeAnswer | null> {
  const apiKey = process.env.CREEM_API_KEY?.trim();
  if (!apiKey) return null;
  const base = creemApiBase(apiKey);
  try {
    const response = charge.chargeId
      ? await doFetch(`${base}/v1/saved-card-charges/${encodeURIComponent(charge.chargeId)}`, { headers: { "x-api-key": apiKey }, signal: AbortSignal.timeout(15_000) })
      : await doFetch(`${base}/v1/customers/${encodeURIComponent(charge.customerId)}/charge`, {
          method: "POST",
          headers: { "x-api-key": apiKey, "content-type": "application/json", "idempotency-key": charge.id },
          body: JSON.stringify({ product_id: charge.productId, currency: "USD", amount: charge.cents }),
          signal: AbortSignal.timeout(30_000),
        });
    const answer = readCharge(response.status, await response.json().catch(() => null));
    // A failed look-up says nothing about the charge itself.
    if (charge.chargeId && !response.ok && answer?.state === "failed") return null;
    if (!answer) console.error("[creem] charge not decided", charge.id, response.status);
    return answer;
  } catch {
    console.error("[creem] could not reach the charge", charge.id);
    return null;
  }
}

export function verifySignature(body: string, signature: string | null, secret: string): { ok: true } | { ok: false; reason: string } {
  if (!signature) return { ok: false, reason: "missing creem-signature header" };
  const expected = createHmac("sha256", Buffer.from(secret, "utf8")).update(body).digest();
  const given = Buffer.from(signature, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: "signature mismatch" };
  }
  return { ok: true };
}

export type CreemEvent = { id: string; type: string; createdAt: Date; object: Record<string, unknown> };

/** The envelope, or null when any part of it is missing. `created_at` is epoch milliseconds. */
export function parseEvent(body: string): CreemEvent | null {
  let event: { id?: unknown; eventType?: unknown; created_at?: unknown; object?: unknown };
  try {
    event = JSON.parse(body);
  } catch {
    return null;
  }
  if (!event || typeof event !== "object") return null;
  const { id, eventType, created_at: createdAt, object } = event;
  if (typeof id !== "string" || !id || typeof eventType !== "string" || !eventType) return null;
  if (typeof createdAt !== "number" || !Number.isFinite(createdAt)) return null;
  if (!object || typeof object !== "object" || Array.isArray(object)) return null;
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return null;
  return { id, type: eventType, createdAt: at, object: object as Record<string, unknown> };
}
