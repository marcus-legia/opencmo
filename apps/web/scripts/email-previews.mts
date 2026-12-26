/**
 * Writes every email (`lib/notify/samples.ts`) as an HTML file, to open in a browser and look at. Sends nothing.
 *
 *     cd apps/web && NODE_OPTIONS=--conditions=react-server npx tsx scripts/email-previews.mts <folder>
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { EMAIL } from "../lib/notify/layout";
import { EMAIL_SAMPLES } from "../lib/notify/samples";

const out = path.resolve(process.argv[2] ?? "email-previews");
mkdirSync(out, { recursive: true });
// The logo is served by production; here it comes from this checkout.
const local = (file: string, type: string) => `data:${type};base64,${readFileSync(new URL(`../public/email/${file}`, import.meta.url)).toString("base64")}`;
const logo = local("logo.gif", "image/gif");
const still = local("logo.png", "image/png");
for (const [name, mail] of Object.entries(EMAIL_SAMPLES)) {
  writeFileSync(path.join(out, `${name}.html`), mail.html.replaceAll(EMAIL.logo, logo).replaceAll(EMAIL.logoStill, still));
  writeFileSync(path.join(out, `${name}.txt`), `Subject: ${mail.subject}\n\n${mail.text}\n`);
}
console.log(`${Object.keys(EMAIL_SAMPLES).length} emails in ${out}`);
