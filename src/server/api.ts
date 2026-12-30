import { siteMetadata } from "../content/metadata.ts";
// What pages can ask the server for. Every function finds out who is asking;
// what they may do is decided in content/ and auth/.
import { platform } from "#platform";
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { whoIs } from "../auth/sessions.ts";
import * as content from "../content/changes.ts";
import { type Block, isBlock } from "../content/document.ts";
import { FEATURE_NAMES, featuresFor, stateOf } from "../content/features.ts";
import * as media from "../content/media.ts";
import * as uploads from "../content/uploads.ts";
import * as people from "../auth/people.ts";
import { disconnectApp, listApps, readRequest } from "../auth/apps.ts";
import { type ProblemCode, Problem } from "../db/problem.ts";
import { canManage, type Person, type Role } from "../auth/roles.ts";
import { updateIndex } from "../search/index.ts";
import { loadDraft, withPatch } from "../content/site-diff.ts";
import { searchable, findEntryByPath, loadSite, getRevision, getSettings } from "../content/tree.ts";
import { readMode } from "./mode.ts";

/** Problems are answers, not crashes: the page shows them next to the button. */
export type Result<T> = { ok: true; value: T } | { ok: false; problem: string; code?: ProblemCode };

async function answer<T>(work: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    if (error instanceof Problem) return { ok: false, code: error.code, problem: error.message };
    console.error(error);
    return { ok: false, code: "internal", problem: "Something went wrong. Refresh to check your changes before trying again." };
  }
}

const asPerson = <T>(work: (person: Person) => Promise<T>) =>
  answer(async () => {
    const person = await whoIs(platform, getRequest());
    if (!person) throw new Problem("You are not logged in any more. Log in on another tab, then try again.", "session");
    return work(person);
  });

/** For what has to do with earlier versions, which the site can have turned off. */
const withHistory = async <T>(work: () => Promise<T>) => {
  if (!featuresFor(await getSettings(platform.db), true).history) throw new Problem("The history is turned off on this site.");
  return work();
};

/** The same for what changes the tree: the answer also has what is different now. */
const asEditor = <T>(work: (person: Person) => Promise<T>) => asPerson((person) => withPatch(platform.db, () => work(person)));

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
  const { origin } = new URL(getRequest().url);
  const features = featuresFor(await getSettings(platform.db), person !== null);
  if (!person) {
    const site = await loadSite(platform.db, "public");
    return { ...site, nodes: site.nodes.map((node): typeof node => searchable(node)), origin, features, isEditing: false as const, viewer: null };
  }
  const viewer = { id: person.id, name: person.name, role: person.role, largest: platform.files.largest };
  if (!readMode(getRequest().headers.get("cookie"))) {
    const preview = await loadSite(platform.db, "preview");
    return { ...preview, nodes: preview.nodes.map((node): typeof node => searchable(node)), origin, features, isEditing: false as const, viewer };
  }
  return { ...(await loadDraft(platform.db)), origin, features, isEditing: true as const, viewer };
});

/** With `isPartial`, only the texts that were open when the page was asked for; see ui/deferred-content.ts. */
export type SiteData = Awaited<ReturnType<typeof getSite>> & { isPartial?: boolean; loadedUrls?: string[]; indexed?: boolean };

/** Only public nodes may be hydrated into a visitor's partial tree. */
export const getBranch = createServerFn({ method: "GET" })
  .validator(fields({ url: "string" }))
  .handler(async ({ data }) => {
    const site = await loadSite(platform.db, "public");
    return site.nodes.filter((node) => node.kind !== "file" && data.url.startsWith(node.url));
  });

export const getIndex = createServerFn({ method: "GET" }).handler(async () => {
  const site = await loadSite(platform.db, "public");
  return site.nodes.map((node) => ({ id: node.id, passages: searchable(node).passages }));
});
const post = createServerFn({ method: "POST" });

export const createEntry = post
  .validator((data: { folder: string; name: string; kind: "folder" | "note" }) => {
    fields({ folder: "string", name: "string" })(data);
    if (data.kind !== "folder" && data.kind !== "note") throw new Error("kind must be folder or note");
    return data;
  })
  .handler(({ data }) =>
    asEditor(async (person) => {
      const { id, url } = await content.create(platform, person, data);
      return { id, url };
    }),
  );

export const saveBody = post
  .validator((data: { id: string; edits: number; body: Block[]; keep: boolean }) => {
    // What is in the text is checked where it is stored.
    fields({ id: "string", edits: "number", keep: "boolean" })(data);
    return data;
  })
  .handler(({ data }) => asEditor((person) => content.saveBody(platform, person, data)));

export const setAttribute = post
  .validator((data: { id: string; name: string; value: Block }) => {
    if (typeof data?.id !== "string" || typeof data.name !== "string" || !isBlock(data.value)) throw new Error("id, name and value are needed");
    return data;
  })
  .handler(({ data }) => asEditor((person) => content.setAttribute(platform, person, data)));

export const reuseVersion = post
  .validator(fields({ id: "string", version: "number", edits: "number" }))
  .handler(({ data }) => asEditor((person) => withHistory(() => content.reuse(platform, person, data))));

export const discardDraft = post
  .validator(fields({ id: "string", edits: "number" }))
  .handler(({ data }) => asEditor((person) => content.discard(platform, person, data.id, data.edits)));

export const publishEntry = post.validator(fields({ id: "string", edits: "number" })).handler(({ data }) =>
  asEditor(async (person) => {
    await content.publish(platform, person, data.id, data.edits);
    platform.after(updateIndex(platform));
  }),
);

export const hideEntry = post.validator(fields({ id: "string" })).handler(({ data }) => asEditor((person) => content.hide(platform, person, data.id)));

export const renameEntry = post
  .validator(fields({ id: "string", name: "string" }))
  .handler(({ data }) => asEditor((person) => content.rename(platform, person, data.id, data.name)));

/** `folder` is the id of a folder. */
export const moveEntry = post
  .validator(fields({ id: "string", folder: "string" }))
  .handler(({ data }) => asEditor((person) => content.move(platform, person, data.id, data.folder)));

export const removeEntry = post.validator(fields({ id: "string" })).handler(({ data }) => asEditor((person) => content.remove(platform, person, data.id)));

export const publishRemoval = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asEditor((person) => content.publishRemoval(platform, person, data.id)));

export const keepEntry = post.validator(fields({ id: "string" })).handler(({ data }) => asEditor((person) => content.keep(platform, person, data.id)));

/** Adds a file that fits in one request. Larger ones come in pieces; see handler.ts. */
export const existingFile = post
  .validator(fields({ path: "string" }))
  .handler(({ data }) => asPerson(async () => Boolean(await findEntryByPath(platform.db, data.path))));
export const addFile = post
  .validator((data: FormData) => {
    const [folder, file, width, height] = ["folder", "file", "width", "height"].map((name) => data.get(name));
    if (typeof folder !== "string" || !(file instanceof File)) throw new Error("folder and file are needed");
    return { folder, file, width: Number(width), height: Number(height) };
  })
  .handler(({ data: { file, ...about } }) =>
    asPerson(async (person) => uploads.addFile(platform, person, { ...about, name: file.name, type: file.type }, await file.arrayBuffer())),
  );

export const getMedia = post.handler(() => asPerson(() => media.listMedia(platform)));

export const removeMedium = post.validator(fields({ id: "string" })).handler(({ data }) => asEditor((person) => media.removeMedium(platform, person, data.id)));

export const startUpload = post
  .validator(fields({ folder: "string", name: "string", type: "string", size: "number", width: "number", height: "number" }))
  .handler(({ data }) => asPerson((person) => uploads.startUpload(platform, person, data)));

export const cancelUpload = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson((person) => uploads.cancelUpload(platform, person, data.id)));
export const finishUpload = post
  .validator((data: { id: string; tags: string[] }) => {
    if (typeof data?.id !== "string" || !Array.isArray(data.tags)) throw new Error("id and tags are needed");
    return data;
  })
  .handler(({ data }) => asPerson((person) => uploads.finishUpload(platform, person, data.id, data.tags)));

export const getHistory = post.validator(fields({ id: "string" })).handler(({ data }) => asPerson(() => withHistory(() => content.history(platform, data.id))));

export const readVersion = post
  .validator(fields({ id: "string", version: "number" }))
  .handler(({ data }) => asPerson(() => withHistory(() => content.readVersion(platform, data.id, data.version))));

export const restoreEntry = post.validator(fields({ id: "string" })).handler(({ data }) => asEditor((person) => content.restore(platform, person, data.id)));

export const emptyTrash = post.handler(() => asPerson((person) => content.emptyTrash(platform, person)));

/** Everything on the admin page, or null for someone who is not logged in. */
export const getAdmin = createServerFn({ method: "GET" }).handler(async () => {
  const person = await whoIs(platform, getRequest());
  if (!person) return null;
  const isOwner = canManage(person.role);
  const settings = await getSettings(platform.db);
  const site = await loadSite(platform.db, "public");
  return {
    person,
    trash: await content.trash(platform),
    apps: await listApps(platform, person),
    people: isOwner ? await people.listPeople(platform, person) : null,
    invites: isOwner ? await people.listInvites(platform, person) : [],
    meta: siteMetadata(settings),
    front: isOwner ? { title: site.name, summary: site.root.summary, revision: await getRevision(platform.db) } : null,
    largest: platform.files.largest,
    domain: settings.get("domain") ?? "",
    features: isOwner ? FEATURE_NAMES.map((name) => ({ name, state: stateOf(settings, name) })) : null,
  };
});

export const invitePerson = post
  .validator(fields({ role: "string" }))
  .handler(({ data }) => asPerson((person) => people.invitePerson(platform, person, data.role as Role)));

export const cancelInvite = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson((person) => people.cancelInvite(platform, person, data.id)));

export const resetPassword = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson((person) => people.resetPassword(platform, person, data.id)));

export const setRole = post
  .validator(fields({ id: "string", role: "string" }))
  .handler(({ data }) => asPerson((person) => people.setRole(platform, person, data.id, data.role as Role)));

export const removePerson = post
  .validator(fields({ id: "string" }))
  .handler(({ data }) => asPerson((person) => people.removePerson(platform, person, data.id)));

/** `id` is that of an app, which only disconnects from the person who asks. */
export const removeApp = post.validator(fields({ id: "string" })).handler(({ data }) => asPerson((person) => disconnectApp(platform, person, data.id)));

/** What someone sees before they let an app in. */
export const getRequestOfApp = createServerFn({ method: "GET" })
  .validator((data: { request?: string }) => data)
  .handler(async ({ data }) => {
    const person = await whoIs(platform, getRequest());
    const app = data.request && person ? await readRequest(platform, data.request) : null;
    return app && person && { ...app, person: { name: person.name, email: person.email } };
  });

export const setSiteMetadata = post
  .validator(fields({ title: "string", description: "string", image: "string" }))
  .handler(({ data }) => asPerson((person) => content.setSiteMetadata(platform, person, data)));

export const setDomain = post
  .validator(fields({ domain: "string" }))
  .handler(({ data }) => asPerson((person) => content.setDomain(platform, person, data.domain)));

export const setFeature = post
  .validator(fields({ name: "string", state: "string" }))
  .handler(({ data }) => asPerson((person) => content.setFeature(platform, person, data.name, data.state)));

/** What the login page needs, or null for people who are already logged in. The salt is not a secret; see people.ts. */
export const getLogin = createServerFn({ method: "GET" }).handler(async () =>
  (await whoIs(platform, getRequest())) ? null : { salt: await people.readSalt(platform.db) },
);

export const readInvite = post.validator(fields({ token: "string" })).handler(({ data }) => answer(() => people.readInvite(platform, data.token)));

export const acceptInvite = post
  .validator(fields({ token: "string", name: "string", email: "string", password: "string" }))
  .handler(({ data }) => answer(() => people.acceptInvite(platform, data)));

export const compareText = post.validator(fields({ id: "string", version: "number" })).handler(({ data }) =>
  // Without a version, it is the draft beside what is published.
  asPerson(() => withHistory(() => content.compareText(platform, data.id, data.version))),
);

export const draftVersion = createServerFn({ method: "GET" }).handler(() => asPerson(async () => (await loadDraft(platform.db)).version));
