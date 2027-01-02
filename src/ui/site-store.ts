// The tree that the page shows. It is read once; after that, every change
// answers with what is different, and only that is updated.
import { notifyManager, QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useMemo } from "react";
import { applyPatch, type Patch } from "../content/patch.ts";
import { isStatic } from "../content/paths.ts";
import { readBranch, readIndex } from "./static-site.ts";
import { getIndex, getBranch, getSite, type Result, type SiteData } from "../server/api.ts";

const KEY = ["site"];
/** Changes run one after the other, so that each starts from what the last one did. */
const SCOPE = { id: "site" };

// Without a delay, so that what comes after a change finds it on the page.
notifyManager.setScheduler(queueMicrotask);

/** `networkMode` lets requests fail without a network. Otherwise they would wait for one without a word. */
export const createCache = () =>
  new QueryClient({
    defaultOptions: {
      queries: { staleTime: Number.POSITIVE_INFINITY, gcTime: Number.POSITIVE_INFINITY, retry: false, networkMode: "always" },
      mutations: { networkMode: "always" },
    },
  });

export const cachedSite = (cache: QueryClient) => cache.getQueryData<SiteData>(KEY);

export type Store = {
  /** The tree as it is at this moment, and not when something was rendered. */
  now: () => SiteData;
  /** Sends a change and shows what it did. */
  change: <T>(request: (now: SiteData) => Promise<Result<{ value: T; patch: Patch }>>) => Promise<Result<T>>;
  /** Reads everything again. Throws if the site can't be reached. */
  reload: () => Promise<void>;
  index: () => Promise<void>;
  loadBranch: (url: string) => Promise<boolean>;
};

/** `loaded` is what the page was opened with. */
export function useSite(loaded: SiteData): { site: SiteData; store: Store } {
  const cache = useQueryClient();
  const router = useRouter();
  const { data: site } = useQuery({ queryKey: KEY, queryFn: () => getSite(), initialData: loaded });
  const { mutateAsync } = useMutation({ mutationFn: (work: () => Promise<unknown>) => work(), scope: SCOPE });
  const store = useMemo((): Store => {
    const now = () => cachedSite(cache) ?? loaded;
    const inTurn = <T>(work: () => Promise<T>) => mutateAsync(work) as Promise<T>;
    const read = async () => {
      cache.setQueryData<SiteData>(KEY, await getSite());
    };
    return {
      now,
      reload: () => inTurn(read),
      index: () =>
        inTurn(async () => {
          const before = now();
          if (before.isEditing || before.indexed || !before.isPartial) return;
          const index = new Map((await (isStatic ? readIndex() : getIndex())).map(({ id, passages }) => [id, passages]));
          // A complete refresh already carries the current passages. Never overlay the older index.
          if (before.nodes.length !== index.size || before.nodes.some((node) => !index.has(node.id))) return read();
          cache.setQueryData<SiteData>(KEY, { ...before, indexed: true, nodes: before.nodes.map((node) => ({ ...node, passages: index.get(node.id) })) });
        }),
      loadBranch: (url) =>
        inTurn(async () => {
          const before = now();
          if (!before.isPartial || before.loadedUrls?.includes(url)) return true;
          const branch = await (isStatic ? readBranch(url) : getBranch({ data: { url } }));
          const received = new Map(branch.map((node) => [node.url, node]));
          if (!received.has(url) || branch.some((node) => !before.nodes.some((old) => old.url === node.url && old.id === node.id))) return false;
          if (!before.isEditing)
            cache.setQueryData<SiteData>(KEY, {
              ...before,
              loadedUrls: [...(before.loadedUrls ?? []), ...received.keys()],
              nodes: before.nodes.map((old) => (received.has(old.url) ? { ...received.get(old.url)!, passages: old.passages } : old)),
            });
          return true;
        }),
      change: (request) =>
        inTurn(async () => {
          const result = await request(now());
          if (!result.ok) return result;
          const { value, patch } = result.value;
          const before = now();
          if (before.isEditing) {
            const updated = applyPatch(before, patch);
            cache.setQueryData<SiteData>(KEY, { ...before, ...updated });
            // Someone else has changed something too. The change itself worked, whatever comes of this.
            if (updated.outOfSync) await read().catch(() => {});
            // The title of the page may be another one now. This asks nobody.
            if (patch.changed.length) router.invalidate({ filter: ({ routeId }) => routeId !== "/_tree" });
          }
          return { ok: true, value };
        }),
    };
  }, [cache, router, mutateAsync, loaded]);
  return { site, store };
}
