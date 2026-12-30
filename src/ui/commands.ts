// What people who edit can do with entries. Every command answers with a Result,
// and the page shows what it did by then. Nobody else has to save first, count
// edits or read the tree again.
import { announce } from "./feedback.tsx";
import type { Block } from "../content/document.ts";
import type { Patch } from "../content/patch.ts";
import type { EditorNode, Node } from "../content/tree.ts";
import * as api from "../server/api.ts";
import type { Result, SiteData } from "../server/api.ts";
import type { Panels } from "./panels.ts";
import type { Place } from "./navigation.ts";
import type { Store } from "./site-store.ts";

const UNSAVED: Result<never> = { ok: false, problem: "What you wrote could not be saved, so nothing else was done." };
const GONE: Result<never> = { ok: false, problem: "This no longer exists. Reload the page." };
const DONE: Result<undefined> = { ok: true, value: undefined };

type Parts = {
  store: Store;
  place: Place;
  panels: Panels;
  /** Saves everything that is being written. False if something could not be saved. */
  saveAll: () => Promise<boolean>;
  /** What changes next happens at once, without motion. */
  jump: () => void;
  showRow: (url: string) => void;
};

const findIn = ({ root, nodes }: SiteData, id: string) => {
  const node = [root, ...nodes].find((each) => each.id === id);
  return node?.state && node;
};

export type Commands = ReturnType<typeof createCommands>;

export function createCommands({ store, place, panels, saveAll, jump, showRow }: Parts) {
  /** For an entry as a whole: what is being written in it comes first. */
  async function after<T>(node: EditorNode, request: (now: EditorNode) => Promise<Result<{ value: T; patch: Patch }>>): Promise<Result<T>> {
    if (!(await saveAll())) return UNSAVED;
    return store.change(async (site) => {
      // Saving has counted up its edits.
      const now = findIn(site, node.id);
      return now ? request(now) : GONE;
    });
  }
  /** Closes what is open in an entry, and opens the entry without motion. */
  const reveal = async ({ url }: Node) => {
    if (!(await saveAll())) return false;
    panels.close();
    if (url !== "/" && !place.isOpen(url)) {
      jump();
      await place.show(url);
    }
    return true;
  };

  return {
    startNaming: async (node: Node) => {
      if (!(await reveal(node))) return UNSAVED;
      panels.open("name", node.id);
      return DONE;
    },
    openHistory: async (node: Node) => {
      if (!(await reveal(node))) return UNSAVED;
      panels.open("history", node.id);
      return DONE;
    },
    create: async (folder: Node, name: string, kind: "folder" | "note") => {
      const result = await store.change(() => api.createEntry({ data: { folder: folder.id, name, kind } }));
      if (!result.ok) return result;
      jump();
      await place.show(result.value.url);
      if (kind === "note") panels.open("text", result.value.id);
      return result;
    },
    /** `edits` is what the person started from. Also answers with the text as the server has it now. */
    saveBody: async (id: string, edits: number, body: Block[], keep: boolean) => {
      const result = await store.change(() => api.saveBody({ data: { id, edits, body, keep } }));
      if (!result.ok) return result;
      const { value } = result;
      return { ok: true as const, value: value.saved ? { ...value, text: findIn(store.now(), id)?.state.text ?? null } : value };
    },
    setAttribute: (node: Node, name: string, value: Block) => store.change(() => api.setAttribute({ data: { id: node.id, name, value } })),
    rename: async (node: Node, name: string) => {
      const result = await store.change(() => api.renameEntry({ data: { id: node.id, name } }));
      if (result.ok) {
        await place.follow(result.value.url);
        announce("Renamed to " + name);
      }
      return result;
    },
    move: async (node: EditorNode, folder: Node) => {
      const result = await after(node, ({ id }) => api.moveEntry({ data: { id, folder: folder.id } }));
      if (!result.ok) return result;
      jump();
      await place.follow(result.value.url);
      showRow(result.value.url);
      announce("Moved to " + folder.url);
      return result;
    },
    publish: async (node: EditorNode) => {
      const result = await after(node, ({ id, state }) => api.publishEntry({ data: { id, edits: state.edits } }));
      if (result.ok) announce("Published " + node.url);
      return result;
    },
    hide: (node: EditorNode) => after(node, ({ id }) => api.hideEntry({ data: { id } })),
    discard: (node: EditorNode) => after(node, ({ id, state }) => api.discardDraft({ data: { id, edits: state.edits } })),
    reuse: (node: EditorNode, version: number) => after(node, ({ id, state }) => api.reuseVersion({ data: { id, version, edits: state.edits } })),
    remove: async (node: EditorNode) => {
      const { id, name, url } = node;
      const wasOpen = place.isOpen(url);
      const result = await after(node, () => api.removeEntry({ data: { id } }));
      if (!result.ok) return result;
      if (!result.value) {
        announce("Deleted " + url + ". Visitors see it until you publish that.");
        return result;
      }
      jump();
      panels.setRemoved({ id, name, url, wasOpen });
      await place.follow(url);
      return result;
    },
    /** The deletion of something that visitors can see. */
    publishRemoval: async (node: EditorNode) => {
      const result = await after(node, ({ id }) => api.publishRemoval({ data: { id } }));
      if (!result.ok) return result;
      jump();
      await place.follow(node.url);
      announce("Moved " + node.url + " to the trash");
      return result;
    },
    keep: (node: EditorNode) => after(node, ({ id }) => api.keepEntry({ data: { id } })),
    /** Takes back the last `remove`. */
    undo: async () => {
      if (!panels.removed) return DONE;
      const { id, url, wasOpen } = panels.removed;
      const result = await store.change(() => api.restoreEntry({ data: { id } }));
      if (!result.ok) return result;
      jump();
      panels.setRemoved(null);
      if (wasOpen) await place.show(url);
      showRow(url);
      return DONE;
    },
    /** Shows files that were uploaded into a folder. */
    showFiles: async (urls: string[]) => {
      await store.reload();
      jump();
      showRow(urls[urls.length - 1]);
    },
    removeMedium: (id: string) => store.change(() => api.removeMedium({ data: { id } })),
  };
}
