import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { Result } from "../server/api.ts";
import { reload } from "./shown.ts";

/** Runs one request at a time and keeps the problem to show, if there was one. */
export function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** Returns what the answer was, or undefined if it didn't work. */
  async function run<T>(request: () => Promise<Result<T>>): Promise<{ value: T } | undefined> {
    setBusy(true);
    setProblem(null);
    try {
      const result = await request();
      if (result.ok) return { value: result.value };
      setProblem(result.problem);
    } catch {
      setProblem("The site can't be reached. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  /** The same for what changes the page, which then shows it. The commands of a desk do this themselves. */
  const change = <T>(request: () => Promise<Result<T>>) =>
    run(async () => {
      const result = await request();
      if (result.ok) await reload(router);
      return result;
    });

  return { busy, problem, setProblem, run, change };
}
