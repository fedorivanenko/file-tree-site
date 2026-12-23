// What pages can ask the server for. Every function finds out who is asking;
// what they may do is decided in content/ and auth/.
import { platform } from "#platform";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { whoIs } from "../auth/sessions.ts";
import * as content from "../content/changes.ts";
import * as uploads from "../content/uploads.ts";
import * as people from "../auth/people.ts";
import { Problem } from "../db/problem.ts";
import type { Person, Role } from "../auth/roles.ts";
import { updateIndex } from "../search/index.ts";
import { loadSite, previewSite, snapshot } from "../content/tree.ts";

/** Problems are answers, not crashes: the page shows them next to the button. */
export type Result<T> = { ok: true; value: T } | { ok: false; problem: string };

async function answer<T>(work: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof Problem) return { ok: false, problem: error.message };
    console.error(error);
    return { ok: false, problem: "Something went wrong. Nothing was changed." };
  }
}

const asPerson = <T>(work: (person: Person) => Promise<T>) =>
  answer(async () => {
    const person = await whoIs(platform, getRequest());
    if (!person) throw new Problem("You are not logged in any more. Log in on another tab, then try again.");
    return work(person);
  });

/** Checks what a browser sent: the named fields must be there and have these types. */
const fields =
  <T extends Record<string, "string" | "number" | "boolean">>(shape: T) =>
  (data: { [K in keyof T]: T[K] extends "string" ? string : T[K] extends "number" ? number : boolean }) => {
    for (const [name, type] of Object.entries(shape)) {
      if (typeof data?.[name] !== type) throw new Error(`${name} must be a ${type}`);
    }
    return data;
  };

export const getSite = createServerFn({ method: "GET" }).handler(async () => {
  const person = await whoIs(platform, getRequest());
  const site = await loadSite(platform.db, person !== null);
  return { ...site, viewer: person && { name: person.name, role: person.role, largest: platform.files.largest } };
});

export type SiteData = Awaited<ReturnType<typeof getSite>>;

const post = createServerFn({ method: "POST" });

/** `texts` are pairs of an entry's id and its unsaved text. */
export const getPreview = post
  .validator((data: { texts: [string, string][] }) => {
    if (!Array.isArray(data?.texts) || !data.texts.every((pair) => pair.length === 2 && pair.every((text) => typeof text === "string"))) {
      throw new Error("texts must be pairs");
    }
    return data;
  })
  .handler(({ data }) => asPerson(() => previewSite(platform.db, new Map(data.texts))));

export const createEntry = post
  .validator(fields({ path: "string" }))
  .handler(({ data }) => asPerson(async (person) => (await content.create(platform, person, data.path)).url));

export const readEntry = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson(() => content.read(platform, data.id)));

export const saveEntry = post
  .validator(fields({ id: "string", version: "number", source: "string" }))
  .handler(({ data }) =>
    asPerson(async (person) => {
      const result = await content.save(platform, person, data);
      if (result.saved) platform.after(updateIndex(platform));
      return result;
    }),
  );

export const publishEntry = post
  .validator(fields({ id: "string", published: "boolean" }))
  .handler(({ data }) => asPerson((person) => content.setPublished(platform, person, data.id, data.published)));

export const moveEntry = post
  .validator(fields({ id: "string", path: "string" }))
  .handler(({ data }) => asPerson((person) => content.move(platform, person, data.id, data.path)));

export const removeEntry = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson((person) => content.remove(platform, person, data.id)));

/** Adds a file that fits in one request. Larger ones come in pieces; see handler.ts. */
export const addFile = post
  .validator((data: FormData) => {
    const [folder, file, width, height] = ["folder", "file", "width", "height"].map((name) => data.get(name));
    if (typeof folder !== "string" || !(file instanceof File)) throw new Error("folder and file are needed");
    return { folder, file, width: Number(width), height: Number(height) };
  })
  .handler(({ data: { file, ...about } }) =>
    asPerson(async (person) =>
      uploads.addFile(platform, person, { ...about, name: file.name, type: file.type }, await file.arrayBuffer()),
    ),
  );

export const startUpload = post
  .validator(fields({ folder: "string", name: "string", type: "string", size: "number", width: "number", height: "number" }))
  .handler(({ data }) => asPerson((person) => uploads.startUpload(platform, person, data)));

export const finishUpload = post
  .validator((data: { id: string; tags: string[] }) => {
    if (typeof data?.id !== "string" || !Array.isArray(data.tags)) throw new Error("id and tags are needed");
    return data;
  })
  .handler(({ data }) => asPerson((person) => uploads.finishUpload(platform, person, data.id, data.tags)));

export const getHistory = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson(() => content.history(platform, data.id)));

export const readVersion = post
  .validator(fields({ id: "string", version: "number" }))
  .handler(({ data }) => asPerson(() => content.readVersion(platform, data.id, data.version)));

export const restoreEntry = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson((person) => content.restore(platform, person, data.id)));

export const emptyTrash = post.handler(() => asPerson((person) => content.emptyTrash(platform, person)));

/** Everything on the admin page, or null for someone who is not logged in. */
export const getAdmin = createServerFn({ method: "GET" }).handler(async () => {
  const person = await whoIs(platform, getRequest());
  if (!person) return null;
  const isOwner = person.role === "owner";
  return {
    person,
    trash: await content.trash(platform),
    people: isOwner ? await people.listPeople(platform, person) : null,
    domain: (await snapshot(platform.db)).settings.get("domain") ?? "",
  };
});

export const invitePerson = post
  .validator(fields({ role: "string" }))
  .handler(({ data }) => asPerson((person) => people.invitePerson(platform, person, data.role as Role)));

export const resetPassword = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson((person) => people.resetPassword(platform, person, data.id)));

export const setRole = post
  .validator(fields({ id: "string", role: "string" }))
  .handler(({ data }) => asPerson((person) => people.setRole(platform, person, data.id, data.role as Role)));

export const removePerson = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson((person) => people.removePerson(platform, person, data.id)));

export const setDomain = post
  .validator(fields({ domain: "string" }))
  .handler(({ data }) => asPerson((person) => people.setDomain(platform, person, data.domain)));

/** What the login page needs, or null for people who are already logged in. The salt is not a secret; see people.ts. */
export const getLogin = createServerFn({ method: "GET" }).handler(async () =>
  (await whoIs(platform, getRequest())) ? null : { salt: await people.readSalt(platform.db) },
);

export const readInvite = post
  .validator(fields({ token: "string" }))
  .handler(({ data }) => answer(() => people.readInvite(platform, data.token)));

export const acceptInvite = post
  .validator(fields({ token: "string", name: "string", email: "string", password: "string" }))
  .handler(({ data }) => answer(() => people.acceptInvite(platform, data)));
