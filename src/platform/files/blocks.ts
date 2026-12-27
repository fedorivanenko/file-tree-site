import type { Files } from "../types.ts";

/** Hosts without servers take about 4.5 MB in one request. */
const SMALL_PART = 4_000_000;
/** What fits in a row of the database. Pieces are a whole number of these. */
const BLOCK = 1_000_000;

/**
 * Keeps files as numbered blocks in a storage for small ones: `key.0`, `key.1` and so on, and
 * `key.count` once all are there. S3's own pieces can't be used, because it wants at least 5 MB.
 */
export function createBlockFiles(store: Pick<Files, "get" | "put" | "delete">, largest: number, block = BLOCK): Files {
  const each = SMALL_PART / block;
  const read = async (key: string) => {
    const stream = await store.get(key);
    return stream && new Uint8Array(await new Response(stream).arrayBuffer());
  };
  const keysOf = (key: string, count: number) => Array.from({ length: count }, (_, at) => `${key}.${at}`);
  const countOf = async (key: string) => {
    const found = await read(`${key}.count`);
    return found && Number(new TextDecoder().decode(found));
  };
  const setCount = (key: string, count: number) =>
    store.put(`${key}.count`, new Uint8Array(new TextEncoder().encode(String(count))).buffer, "text/plain");
  async function putBlocks(key: string, first: number, data: ArrayBuffer, mime: string) {
    let at = 0;
    for (; at * block < data.byteLength; at++) {
      await store.put(`${key}.${first + at}`, data.slice(at * block, (at + 1) * block), mime);
    }
    return at;
  }

  return {
    largest,
    part: SMALL_PART,
    async get(key, range) {
      const count = await countOf(key);
      if (count === null) return store.get(key, range);
      const first = range?.first ?? 0;
      const last = range?.last ?? count * block - 1;
      let at = Math.floor(first / block);
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (at >= count || at * block > last) return controller.close();
          const data = await read(`${key}.${at}`);
          // Ends the answer with an error, so that nobody keeps half a file.
          if (!data) throw new Error(`File storage has no ${key}.${at}`);
          const start = at++ * block;
          controller.enqueue(data.subarray(Math.max(0, first - start), last - start + 1));
        },
      });
    },
    async put(key, data, mime) {
      if (data.byteLength <= block) return store.put(key, data, mime);
      await setCount(key, await putBlocks(key, 0, data, mime));
    },
    async delete(keys) {
      for (const key of keys) {
        const count = await countOf(key);
        await store.delete(count === null ? [key] : [...keysOf(key, count), `${key}.count`]);
      }
    },
    pieces: {
      // Kept until the upload ends, to know what to remove if it doesn't.
      start: async (_, mime, size) => `${Math.ceil(size / block)} ${mime}`,
      async put(key, upload, number, data) {
        await putBlocks(key, (number - 1) * each, data, upload.slice(upload.indexOf(" ") + 1));
        return String(number);
      },
      finish: (key, upload) => setCount(key, Number.parseInt(upload, 10)),
      abort: (key, upload) => store.delete(keysOf(key, Number.parseInt(upload, 10))),
    },
  };
}
