// For a copy of the site that is only files, without a server; see cli/static.ts. Its pages have the
// texts that are open at their address, like all others. The rest is in one file, for when it is needed.
import { based } from "../content/paths.ts";
import type { PublicNode } from "../content/tree.ts";

let all: Promise<PublicNode[]> | null = null;

const readAll = () =>
  (all ??= fetch(based("/site.json"))
    .then((response) => {
      if (!response.ok) throw new Error(`site.json: ${response.status}`);
      return response.json() as Promise<PublicNode[]>;
    })
    .catch((error) => {
      // The next one may work.
      all = null;
      throw error;
    }));

/** The same answers as from the server; see server/api.ts. */
export const readBranch = async (url: string) => (await readAll()).filter((node) => node.kind !== "file" && url.startsWith(node.url));
export const readIndex = async () => (await readAll()).map(({ id, passages }) => ({ id, passages }));
