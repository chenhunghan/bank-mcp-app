/** One request to Enable Banking, sent once. */
export type Method = "GET" | "POST" | "DELETE";
export type Send = (method: Method, url: URL, headers: Record<string, string>, body?: string) => Promise<Answer>;

export interface Answer {
  status: number;
  type: string;
  retryAfter: string | undefined;
  body: string;
}

/** Nobody knows whether the request arrived, or did what it asked. */
export class NoAnswer extends Error {
  constructor() {
    super("No answer");
  }
}

/** Enable Banking waits for the bank, which can take long */
export const ANSWER_MS = 45_000;
export const MOST_BYTES = 8 * 1024 * 1024;

/** “Too many requests” is one as soon as it begins, also when the rest is lost: Enable Banking mustn't be asked again in spite of it. */
export const isNo = (status: number): boolean => status === 429;
