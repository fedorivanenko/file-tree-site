/** Something the person at the keyboard can fix. Its message is shown to them. */
export type ProblemCode = "invalid" | "access" | "session" | "missing" | "conflict" | "limit" | "internal";
export class Problem extends Error {
  readonly code: ProblemCode;
  constructor(message: string, code: ProblemCode = "invalid") {
    super(message);
    this.code = code;
  }
  override name = "Problem";
}
