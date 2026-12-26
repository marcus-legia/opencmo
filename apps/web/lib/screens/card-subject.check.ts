import assert from "node:assert/strict";

import { cardKey, cardSubject } from "./card-subject";

type Card = Parameters<typeof cardSubject>[0];
const post = (id: string, text: string, more: object = {}) =>
  ({ id, body: { kind: "post", itemId: "item-1", platforms: [{ platform: "x", versions: [text], limit: 280, visibleBeforeMore: null }], checks: [], why: null, ...more } }) as unknown as Card;

const card = post("a", "Hello");
const withPhoto = post("b", "Hello", { photos: ["u/item-1/p.png"] });
const rewritten = post("c", "Hello again");
assert.equal(cardSubject(card), cardSubject(withPhoto), "a photo raises a new card for the same post");
assert.equal(cardKey(card), cardKey(withPhoto), "the same words keep the editor");
assert.equal(cardSubject(card), cardSubject(rewritten), "new words are still the same post");
assert.notEqual(cardKey(card), cardKey(rewritten), "new words start the card afresh");
assert.notEqual(cardSubject(card), cardSubject(post("a", "Hello", { itemId: "item-2" })), "two posts are two subjects");

const reply = (id: string) => ({ id, body: { kind: "reply" } }) as unknown as Card;
assert.notEqual(cardSubject(reply("a")), cardSubject(reply("b")), "any other card is its own subject");
assert.equal(cardKey(post("a", "Hello", { itemId: undefined })), "a", "a post made outside the calendar has only its id");

console.log("card subjects: OK");
