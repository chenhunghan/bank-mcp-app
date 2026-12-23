/** Something the person should hear; the message is written for their assistant. Any other error's text could hold personal data. */
export class Tell extends Error {}

/** The answer wasn't what this program knows. `got` holds only kinds of things, never what they say. */
export class Unexpected extends Tell {
  constructor(readonly got: string) {
    super(`Enable Banking answered in a way this program doesn't understand (${got}). Its interface may have changed. Nothing was guessed. Don't try again right away.`);
  }
}
