import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { Result } from "../server/api.ts";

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
      setProblem(result.code === "session" ? "Session expired. Open /login in another tab, then retry here." : result.problem);
    } catch {
      setProblem("The site can't be reached. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  /** The same for what changes a page other than the tree, which is then read again. */
  const change = <T>(request: () => Promise<Result<T>>) =>
    run(async () => {
      const result = await request();
      if (result.ok) await router.invalidate();
      return result;
    });

  return { busy, problem, setProblem, run, change };
}
