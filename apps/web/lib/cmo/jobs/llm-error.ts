/** A model call that failed, with an English sentence the founder can be shown. */
export class LlmError extends Error {}

/** Claude cannot run on our key (no credit, or the key was refused). Nothing the founder does helps, so it says whose fault it is. */
export class AiDownError extends LlmError {
  constructor() {
    super("Our AI is down right now. The problem is on our side, not yours. Try again later.");
  }
}

/** The sentence for work that costs nothing when it fails: free, or its hold is given back. Not for a chat turn, which pays for the steps it finished. */
export const notChargedMessage = (error: LlmError): string =>
  error instanceof AiDownError ? "Our AI is down right now. The problem is on our side, and you were not charged. Try again later." : error.message;
