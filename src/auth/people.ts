import { and, asc, eq, gt, lt, ne, or } from "drizzle-orm";
import { forgetApps } from "./apps.ts";
import { hashPassword, normalizeEmail, sha256 } from "./password.ts";
import type { Db, Platform } from "../platform/types.ts";
import { Problem } from "../db/problem.ts";
import { canManage, type Person, type Role, ROLES } from "./roles.ts";
import { account, invite, session, user } from "../db/schema.ts";
import { readOrCreate } from "../db/settings.ts";

const WEEK = 7 * 24 * 60 * 60 * 1000;

/**
 * The site's own random salt. It is not a secret, but it makes the same password
 * different on every site, and guesses can't be prepared before knowing it.
 */
export const readSalt = (db: Db) => readOrCreate(db, "salt");

function mustManage(person: Person) {
  if (!canManage(person.role)) throw new Problem("Only owners can do this.");
}

/** Makes a one-time link's token. `userId` makes it a new-password link for that person. */
export async function createInvite(db: Db, role: Role, userId: string | null = null, createdBy: string | null = null) {
  if (!ROLES.includes(role)) throw new Problem("Choose owner, editor or writer.");
  const token = Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  await db.batch([
    db.delete(invite).where(lt(invite.expiresAt, Date.now())),
    db.insert(invite).values({ tokenHash: await sha256(token), role, userId, createdBy, expiresAt: Date.now() + WEEK }),
  ]);
  return token;
}

const valid = async (token: string) => and(eq(invite.tokenHash, await sha256(token)), gt(invite.expiresAt, Date.now()));

const EXPIRED = "This link was already used or has expired. Ask for a new one.";

/** What the invite page needs to know before the form is filled in. */
export async function readInvite({ db }: Platform, token: string) {
  const [found] = await db
    .select({ role: invite.role, name: user.name, email: user.email })
    .from(invite)
    .leftJoin(user, eq(user.id, invite.userId))
    .where(await valid(token));
  if (!found) throw new Problem(EXPIRED);
  return { ...found, salt: await readSalt(db) };
}

export async function acceptInvite({ db }: Platform, input: { token: string; name: string; email: string; password: string }) {
  const name = input.name.trim();
  const email = normalizeEmail(input.email);
  if (!name || name.length > 100) throw new Problem("Enter your name.");
  if (!/^\S+@\S+$/.test(email) || email.length > 200) throw new Problem("Enter your email address.");
  const password = await hashPassword(input.password);
  // Taking the link first means that only one request can use it.
  const [found] = await db
    .delete(invite)
    .where(await valid(input.token))
    .returning();
  if (!found) throw new Problem(EXPIRED);
  const now = new Date();
  try {
    if (found.userId) {
      const [person] = await db.select().from(user).where(eq(user.id, found.userId));
      if (!person) throw new Problem(EXPIRED);
      // The password is tied to the address it was stretched with.
      if (person.email !== email) throw new Problem(`This link is for ${person.email}.`);
      await db.batch([
        db
          .update(account)
          .set({ password, updatedAt: now })
          .where(and(eq(account.userId, person.id), eq(account.providerId, "credential"))),
        db.delete(session).where(eq(session.userId, person.id)),
        ...forgetApps(db, person.id),
      ]);
      return;
    }
    const [taken] = await db.select().from(user).where(eq(user.email, email));
    if (taken) throw new Problem("Someone with this email address already has access.");
    const id = crypto.randomUUID();
    await db.batch([
      db.insert(user).values({ id, name, email, role: found.role, createdAt: now, updatedAt: now }),
      db.insert(account).values({
        id: crypto.randomUUID(),
        accountId: id,
        providerId: "credential",
        userId: id,
        password,
        createdAt: now,
        updatedAt: now,
      }),
    ]);
  } catch (error) {
    await db.insert(invite).values(found);
    throw error;
  }
}

export async function listPeople({ db }: Platform, person: Person) {
  mustManage(person);
  return db.select({ id: user.id, name: user.name, email: user.email, role: user.role }).from(user).orderBy(asc(user.createdAt));
}

export async function invitePerson({ db }: Platform, person: Person, role: Role) {
  mustManage(person);
  return createInvite(db, role, null, person.id);
}

export async function resetPassword({ db }: Platform, person: Person, userId: string) {
  mustManage(person);
  const [found] = await db.select().from(user).where(eq(user.id, userId));
  if (!found) throw new Problem("This person no longer has access.");
  return createInvite(db, found.role, userId, person.id);
}

/** Links that still work. The id is a hash that nobody can make a link from. */
export async function listInvites({ db }: Platform, person: Person) {
  mustManage(person);
  return db
    .select({ id: invite.tokenHash, role: invite.role, expiresAt: invite.expiresAt, passwordOf: user.name })
    .from(invite)
    .leftJoin(user, eq(user.id, invite.userId))
    .where(gt(invite.expiresAt, Date.now()))
    .orderBy(asc(invite.expiresAt));
}

export async function cancelInvite({ db }: Platform, person: Person, id: string) {
  mustManage(person);
  await db.delete(invite).where(eq(invite.tokenHash, id));
}

/** Owners can't change or remove themselves, so there is always at least one. */
function mustBeSomeoneElse(person: Person, userId: string) {
  mustManage(person);
  if (person.id === userId) throw new Problem("Another owner has to do this for you.");
}

export async function setRole({ db }: Platform, person: Person, userId: string, role: Role) {
  mustBeSomeoneElse(person, userId);
  if (!ROLES.includes(role)) throw new Problem("Choose owner, editor or writer.");
  await db.batch([
    db
      .update(user)
      .set({ role })
      .where(and(eq(user.id, userId), ne(user.id, person.id))),
    // Or they could let themselves in again as an owner.
    ...(canManage(role) ? [] : [db.delete(invite).where(eq(invite.createdBy, userId))]),
  ]);
}

export async function removePerson({ db }: Platform, person: Person, userId: string) {
  mustBeSomeoneElse(person, userId);
  await db.batch([
    db.delete(invite).where(or(eq(invite.userId, userId), eq(invite.createdBy, userId))),
    ...forgetApps(db, userId),
    db.delete(session).where(eq(session.userId, userId)),
    db.delete(account).where(eq(account.userId, userId)),
    db.delete(user).where(eq(user.id, userId)),
  ]);
}
