import { cp } from "node:fs/promises";
import { join } from "node:path";
import { ROOT } from "./config.ts";

/** The content of a new site, and more to look at. */
export async function copyDemo(to: string) {
  for (const from of ["content", "demo"]) await cp(join(ROOT, from), to, { recursive: true });
}
