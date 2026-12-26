import "server-only";

import type { PublishAdapter } from "./types";

/** What the cleanup cron needs from the database (`lapsed_social_accounts`, `social_account_release`). */
export type LapsedStore = {
  lapsed(limit: number): Promise<{ id: string; userId: string; zernioAccountId: string }[]>;
  drop(userId: string, id: string): Promise<void>;
};

/**
 * Disconnects the posting accounts the credits no longer cover: Zernio bills each connected account by the day. The row
 * and its scheduled posts stay (`social_account_release`), so connecting it again after a top-up picks them up. Zernio first, then here, as a founder's own
 * Disconnect does: an account dropped only here would stay billable there. One account failing at Zernio leaves it
 * for the next daily run and does not stop the others.
 */
export async function disconnectLapsed(adapter: Pick<PublishAdapter, "disconnect">, store: LapsedStore, limit = 100): Promise<{ dropped: number; failed: number }> {
  let dropped = 0;
  let failed = 0;
  for (const account of await store.lapsed(limit)) {
    try {
      await adapter.disconnect(account.zernioAccountId);
      await store.drop(account.userId, account.id);
      dropped++;
    } catch (error) {
      failed++;
      console.error("[cleanup] could not disconnect a lapsed account", error instanceof Error ? error.message : error);
    }
  }
  return { dropped, failed };
}
