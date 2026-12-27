import { createInterface } from "node:readline/promises";

export const step = (text: string) => console.log(`\n${text}`);

export async function ask(question: string, fallback = "") {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await prompt.question(`${question}${fallback ? ` (${fallback})` : ""}: `)).trim() || fallback;
  } finally {
    prompt.close();
  }
}

/** Asks only if there is something to choose. */
export async function choose<T>(question: string, options: T[], describe: (option: T) => string): Promise<T> {
  if (options.length === 1) return options[0];
  options.forEach((option, at) => console.log(`  ${at + 1}. ${describe(option)}`));
  const chosen = options[Number(await ask(question, "1")) - 1];
  if (!chosen) throw new Error("There is no such choice.");
  return chosen;
}

export const agree = async (question: string) => (await ask(`${question} Type yes`)) === "yes";
