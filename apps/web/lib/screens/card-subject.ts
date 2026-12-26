import type { ApprovalCard } from "./approval-card";

type Card = Pick<ApprovalCard, "id" | "body">;

/**
 * What a waiting card is about. Saving a photo or a rewrite raises a post's card again under a new id (what is approved
 * changed), and to the person reading it is still the same post: a list keeps its open card by this, not by the id.
 */
export function cardSubject(card: Card): string {
  return card.body.kind === "post" && card.body.itemId ? `post:${card.body.itemId}` : card.id;
}

/**
 * The React key of a card in a list. A post raised again with the same words keeps its key, so words typed and not yet
 * approved stay in the editor; new words (a newer draft) start the card afresh.
 */
export function cardKey(card: Card): string {
  return card.body.kind === "post" && card.body.itemId ? `${cardSubject(card)}:${JSON.stringify(card.body.platforms)}` : card.id;
}
