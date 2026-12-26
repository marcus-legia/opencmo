/** `next/navigation` for a page with two addresses: `/` and `/editor/<id>`. */

const local = (href: string) => {
  const editor = /^\/app\/editor\/([0-9a-f-]{36})/.exec(href);
  return editor ? `/editor/${editor[1]}` : "/";
};
const router = {
  push: (href: string) => location.assign(local(href)),
  replace: (href: string) => history.replaceState(null, "", href.startsWith("/editor/") ? href : local(href)),
  back: () => history.back(),
  refresh: () => location.reload(),
  prefetch: () => undefined,
};
const search = new URLSearchParams();

export const useRouter = () => router;
export const usePathname = () => location.pathname;
export const useSearchParams = () => search;
export const notFound = (): never => {
  throw new Error("Not found");
};
export const redirect = (href: string): never => {
  location.assign(local(href));
  throw new Error("Redirecting");
};
