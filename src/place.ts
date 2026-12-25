/** Where it runs: on a person's own computer (files.ts), or in their own Cloudflare account (worker/). Everything else is the same. */
import type { Send } from "./bank/send.js";

export interface Place {
  /** What the answers call it */
  here: string;
  /** Whether the person's own address is known while they use the pages (bank/presence.ts) */
  knowsVisitor: boolean;
  send: Send;
  /** Waits until nothing else asks the bank for anything, runs, and lets go. */
  alone<T>(run: () => Promise<T>): Promise<T>;
  /** Between two requests of one run, so that someone who waits gets a turn. Missing where they come in turn anyway */
  turn?(): Promise<void>;
  /** How many requests one run may make before it has to go on in a new one, and how to ask for that. Without it, it goes on by itself. */
  runs?: { most: number; again: (ms: number) => void };
}
