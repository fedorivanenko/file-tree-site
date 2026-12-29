import type { DragEvent } from "react";
import type { Desk } from "./editor-session.ts";
import type { EditorNode, Node } from "../content/tree.ts";
import { announce } from "./feedback.tsx";
const MIME = "application/x-tree-entry";
let moving: EditorNode | null = null;

export function dragSource(desk: Desk | null, node: Node) {
  if (!desk || !node.state || !desk.can(node).move) return { draggable: false };
  return {
    draggable: true,
    onDragStart(event: DragEvent) {
      moving = node;
      event.dataTransfer.clearData();
      event.dataTransfer.setData(MIME, node.id);
      event.dataTransfer.effectAllowed = "move";
    },
    onDragEnd() {
      moving = null;
    },
  };
}

export function dropFolder(desk: Desk | null, folder: Node) {
  if (!desk || folder.kind !== "folder") return {};
  const accepts = () => moving && desk.foldersFor(moving).some((option) => !option.isHere && option.folder.id === folder.id);
  return {
    onDragOver(event: DragEvent) {
      if (!accepts()) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    async onDrop(event: DragEvent) {
      if (!moving || event.dataTransfer.getData(MIME) !== moving.id || !accepts()) return;
      event.preventDefault();
      const node = moving;
      moving = null;
      if (!window.confirm("Move " + node.name + " to " + folder.url + "? Published addresses change immediately.")) return;
      try {
        const result = await desk.commands.move(node, folder);
        if (!result.ok) announce(result.problem);
      } catch {
        announce("Move failed. Check your connection.");
      }
    },
  };
}
