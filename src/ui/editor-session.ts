// What the page has for people who edit: who they are, what they may do, what
// they can do, and what is open.
import { useState } from "react";
import { canChange, canPublish } from "../auth/roles.ts";
import type { EditorNode, Node } from "../content/tree.ts";
import type { Features } from "../content/features.ts";
import type { SiteData } from "../server/api.ts";
import { isWithin } from "./address.ts";
import { type Commands, createCommands } from "./commands.ts";
import { type Panels, usePanels } from "./panels.ts";
import type { Place } from "./navigation.ts";
import type { Store } from "./site-store.ts";

export type Viewer = NonNullable<SiteData["viewer"]>;

export type Desk = {
  viewer: Viewer;
  /** What this person can do with an entry. The server checks it again. */
  can: (node: EditorNode) => { write: boolean; move: boolean; publish: boolean; hide: boolean; history: boolean };
  /** Only editors can take things out of the trash again. */
  canUndo: boolean;
  /** Where an entry can move to, in the order of the tree. */
  foldersFor: (node: Node) => { folder: Node; isHere: boolean }[];
  commands: Commands;
  panels: Panels;
  features: Features;
  /** Whatever people write in adds here how to save it. Returns how to take that away again. */
  addSaver: (save: () => Promise<boolean>) => () => void;
};

const isTextual = ({ kind }: Node) => kind === "folder" || kind === "note";

/** The desk, which only is there in edit, and `stop`, which saves and closes what is open on it. */
export function useDesk(site: SiteData, store: Store, place: Place, jump: () => void, showRow: (url: string) => void) {
  const panels = usePanels();
  const [savers] = useState(() => {
    const all = new Set<() => Promise<boolean>>();
    const add = (save: () => Promise<boolean>) => {
      all.add(save);
      return () => void all.delete(save);
    };
    return { add, saveAll: async () => (await Promise.all([...all].map((save) => save()))).every(Boolean) };
  });
  const stop = async () => {
    if (!(await savers.saveAll())) return false;
    panels.close();
    return true;
  };
  if (!site.isEditing) return { desk: null, stop };

  const { viewer, root, nodes } = site;
  const isEditor = canPublish(viewer.role);
  const desk: Desk = {
    viewer,
    can: (node) => {
      const isTop = node.url === "/";
      const isOwn = canChange(viewer.role, node.state);
      return {
        write: isOwn && isTextual(node),
        move: isOwn && !isTop,
        publish: isEditor,
        hide: isEditor && !isTop,
        history: site.features.history && isTextual(node),
      };
    },
    canUndo: isEditor,
    features: site.features,
    foldersFor: (node) =>
      [root, ...nodes]
        .filter(({ kind, url }) => kind === "folder" && !(node.kind === "folder" && isWithin(url, node.url)))
        .map((folder) => ({ folder, isHere: folder.url === node.parent })),
    commands: createCommands({ store, place, panels, saveAll: savers.saveAll, jump, showRow }),
    panels,
    addSaver: savers.add,
  };
  return { desk, stop };
}
