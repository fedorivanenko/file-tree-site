import path from "node:path";
import { count } from "drizzle-orm";
import { createInvite } from "../src/auth/people.ts";
import { entry, user } from "../src/db/schema.ts";
import type { Db, Files } from "../src/platform/types.ts";
import { ROOT } from "./config.ts";
import { importFrom } from "./transfer.ts";

/** Fills an empty site with the sample content. Returns an owner's token while nobody has access. */
export async function firstRun(data: { db: Db; files: Files }) {
  const [{ entries }] = await data.db.select({ entries: count() }).from(entry);
  if (!entries) await importFrom(data, path.join(ROOT, "content"), false);
  const [{ users }] = await data.db.select({ users: count() }).from(user);
  return users ? null : createInvite(data.db, "owner");
}
