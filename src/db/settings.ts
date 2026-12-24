import { eq } from "drizzle-orm";
import type { Db } from "../platform/types.ts";
import { setting } from "./schema.ts";

export const readSettings = async (db: Db) =>
  new Map((await db.select().from(setting)).map(({ key, value }) => [key, value]));

/** A random value that is made on first use and stays the same from then on. */
export async function readOrCreate(db: Db, key: string) {
  const read = async () => (await db.select().from(setting).where(eq(setting.key, key)))[0]?.value;
  const known = await read();
  if (known) return known;
  const value = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  await db.insert(setting).values({ key, value }).onConflictDoNothing();
  // Another request may have been first.
  return (await read()) as string;
}
