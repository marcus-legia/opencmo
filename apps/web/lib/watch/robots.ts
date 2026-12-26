/** The page could not be read, in words the founder reads. It never means that something on it is gone. */
export class ReadError extends Error {}

/** The product token of the reader's user agent (`FerretoBot/1.0`). */
const NAME = "ferretobot";

/** robots.txt for our name, else for everyone: the longest matching rule wins, and Allow wins a tie (RFC 9309). */
export function robotsAllow(robots: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  let naming = false;
  for (const line of robots.slice(0, 200_000).split(/\r?\n/)) {
    const match = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(line);
    if (!match) continue;
    const key = match[1]!.toLowerCase();
    const value = match[2]!.trim();
    if (key === "user-agent") {
      if (!naming) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(value.toLowerCase());
      naming = true;
    } else {
      naming = false;
      if (value) groups.at(-1)?.rules.push({ allow: key === "allow", path: value });
    }
  }
  const named = groups.filter((g) => g.agents.includes(NAME));
  const rules = (named.length ? named : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules);
  const hit = rules.filter((rule) => matches(rule.path, path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return hit?.allow ?? true;
}

/** `*` is any run of characters, `$` at the end is the end. Walked, not a regex: the rule is a stranger's text. */
function matches(rule: string, path: string): boolean {
  const end = rule.endsWith("$");
  const parts = (end ? rule.slice(0, -1) : rule).split("*");
  if (!path.startsWith(parts[0]!)) return false;
  let at = parts[0]!.length;
  for (const part of parts.slice(1)) {
    const next = path.indexOf(part, at);
    if (next < 0) return false;
    at = next + part.length;
  }
  return !end || at === path.length || (parts.length > 1 && path.endsWith(parts.at(-1)!));
}
