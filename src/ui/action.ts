import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { Result } from "../server/api.ts";

/** Runs one request at a time and keeps the problem to show, if there was one. */
export function useAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  /** Returns what the server answered, or undefined if it didn't work. */
  async function run<T>(request: () => Promise<Result<T>>, refresh = true): Promise<{ value: T } | undefined> {
    setBusy(true);
    setProblem(null);
    try {
      const result = await request();
      if (!result.ok) {
        setProblem(result.problem);
        return undefined;
      }
      if (refresh) await router.invalidate();
      return { value: result.value };
    } catch {
      setProblem("The site can't be reached. Check your connection and try again.");
      return undefined;
    } finally {
      setBusy(false);
    }
  }

  return { busy, problem, setProblem, run };
}
