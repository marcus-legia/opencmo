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
const logo = `data:image/png;base64,${readFileSync(new URL("../public/email/logo.png", import.meta.url)).toString("base64")}`;
for (const [name, mail] of Object.entries(EMAIL_SAMPLES)) {
  writeFileSync(path.join(out, `${name}.html`), mail.html.replaceAll(EMAIL.logo, logo));
  writeFileSync(path.join(out, `${name}.txt`), `Subject: ${mail.subject}\n\n${mail.text}\n`);
}
console.log(`${Object.keys(EMAIL_SAMPLES).length} emails in ${out}`);
