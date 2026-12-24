import { Skeleton } from "@/components/clipping/Skeleton";

/**
 * A channel agent's tab while its page is on the way. Without this boundary the whole move between two tabs waited for
 * the server and the tab's code: the old tab stayed lit after the click, and now and then the move never landed at all
 * (React missed the "it has loaded" of a move that had nothing to show meanwhile), until the founder clicked again.
 */
export default function AgentTabLoading() {
  return (
    <div className="flex flex-col gap-3.5" role="status" aria-label="Loading" aria-busy="true">
      <Skeleton width={220} height={26} />
      <Skeleton height={112} radius={12} />
      <Skeleton height={112} radius={12} />
    </div>
  );
}
