/**
 * What the business sells, one line each: the Product document's features. Onboarding fills them in from the website;
 * the Drafts tab asks for them only when it found none. Shared by the server and the screens.
 */
export const SERVICES_MAX = 12;
export const SERVICE_CHARS = 120;

export function servicesOf(product: Record<string, unknown> | null | undefined): string[] {
  const list = product?.features;
  return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string" && s.trim() !== "") : [];
}

/** One service a line, as typed. */
export const toServices = (text: string): string[] =>
  [...new Set(text.split("\n").map((s) => s.replace(/^[\s•*-]+/, "").trim().slice(0, SERVICE_CHARS)).filter(Boolean))].slice(0, SERVICES_MAX);
