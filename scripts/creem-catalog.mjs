#!/usr/bin/env node
/**
 * Fills the billing catalogue of the local stack from Creem's TEST store: creates the products that are missing, then
 * writes their ids into `billing_catalog`.
 *
 * Test and live product ids differ, so no migration can hold them. This script only ever touches test data: it uses
 * the Creem CLI's stored login, refuses anything but a test key, and refuses a database that is not on this machine
 * (`apps/web/.env.local` in the main checkout points at production, so it reads `supabase status`, never that file).
 *
 *   node scripts/creem-catalog.mjs                  # products + catalogue
 *   node scripts/creem-catalog.mjs --products-only  # products only, no database needed
 *   node scripts/creem-catalog.mjs --live           # LIVE store: products, then prints the SQL for production
 *
 * `--live` needs the CLI logged in with a live key (`creem login --api-key creem_...`). It never writes to a database:
 * it prints the `billing_catalog` rows as SQL, for the owner to run on production (production writes wait for him).
 */
import { execFileSync } from "node:child_process";

/** One-time amounts, in dollars. 1 credit is $1; `billing_catalog_put_topup` writes the credits and the slug. */
const AMOUNTS = [10, 20, 50, 100];

const die = (message) => {
  console.error(`creem-catalog: ${message}`);
  process.exit(1);
};

const LIVE = process.argv.includes("--live");
const MODE = LIVE ? "live" : "test";

const creem = (...args) => JSON.parse(execFileSync("creem", [...args, "--environment", MODE, "--json"], { encoding: "utf8" }));

function ensureProduct(dollars, existing) {
  const name = `Ferreto $${dollars} of credits`;
  const cents = dollars * 100;
  const found = existing.find((product) => product.name === name && product.status !== "archived");
  if (found) {
    if (found.price !== cents) die(`${name} costs ${found.price} on Creem, expected ${cents}. A price change needs a new product.`);
    return found.id;
  }
  // The whole body through --data: a one-time product must leave the billing period out; "once" gets refused for a
  // missing period (CLI 0.9.0).
  const created = creem(
    "products", "create",
    "--idempotency-key", `ferreto-${MODE}-topup-${dollars}`,
    "--data", JSON.stringify({
      name,
      description: `${dollars} credits for Ferreto, one payment, no subscription`,
      price: cents,
      currency: "USD",
      billingType: "onetime",
      taxMode: "exclusive",
      taxCategory: "saas",
    }),
  );
  console.log(`created ${name}`);
  return created.id;
}

async function writeCatalog(rows) {
  const status = execFileSync("supabase", ["status", "-o", "env"], { encoding: "utf8" });
  const env = Object.fromEntries(status.split("\n").filter((line) => line.includes("=")).map((line) => {
    const index = line.indexOf("=");
    return [line.slice(0, index), line.slice(index + 1).replace(/^["']|["']$/g, "")];
  }));
  const host = new URL(env.API_URL ?? "http://invalid").hostname;
  if (host !== "127.0.0.1" && host !== "localhost") die(`refusing a database that is not local: ${host}`);
  for (const { id, dollars } of rows) {
    const response = await fetch(`${env.API_URL}/rest/v1/rpc/billing_catalog_put_topup`, {
      method: "POST",
      headers: { apikey: env.SERVICE_ROLE_KEY, authorization: `Bearer ${env.SERVICE_ROLE_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ p_product_id: id, p_dollars: dollars }),
    });
    if (!response.ok) die(`could not write billing_catalog: ${response.status} ${await response.text()}`);
  }
}

const login = creem("whoami");
if (LIVE) {
  if (!login.authenticated || login.environment !== "live" || login.api_url?.includes("test-api")) {
    die("log the Creem CLI in with a live key first: creem login --api-key creem_...");
  }
} else if (!login.authenticated || login.environment !== "test" || !login.api_url?.includes("test-api")) {
  die("log the Creem CLI in with a test key first: creem login --api-key creem_test_...");
}

const existing = creem("products", "list", "--all").items ?? [];
const rows = AMOUNTS.map((dollars) => ({ id: ensureProduct(dollars, existing), dollars }));

if (LIVE) {
  const calls = rows.map(({ id, dollars }) => `select public.billing_catalog_put_topup('${id.replace(/'/g, "''")}', ${dollars});`);
  console.log(`\n-- Production billing_catalog (run after review):\n${calls.join("\n")}\n`);
} else if (!process.argv.includes("--products-only")) await writeCatalog(rows);
console.table(rows);
