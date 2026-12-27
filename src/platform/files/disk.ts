import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { type Files, PART } from "../types.ts";

export function createDiskFiles(directory: string): Files {
  const at = (key: string) => {
    // Keys are ids that the app made. Anything else must not reach the disk.
    if (!/^[\w-]+$/.test(key)) throw new Error(`Bad key ${key}`);
    return path.join(directory, key);
  };
  const unfinished = (key: string) => `${at(key)}.part`;
  return {
    largest: 2_000_000_000,
    part: PART,
    async get(key, range) {
      const file = at(key);
      if (!(await stat(file).catch(() => null))) return null;
      const stream = createReadStream(file, range && { start: range.first, end: range.last });
      return Readable.toWeb(stream) as ReadableStream;
    },
    async put(key, data) {
      await mkdir(directory, { recursive: true });
      await writeFile(at(key), new Uint8Array(data));
    },
    async delete(keys) {
      await Promise.all(keys.map((key) => rm(at(key), { force: true })));
    },
    pieces: {
      async start(key) {
        await mkdir(directory, { recursive: true });
        await writeFile(unfinished(key), "");
        return key;
      },
      async put(key, _, number, data) {
        const file = await open(unfinished(key), "r+");
        try {
          await file.write(new Uint8Array(data), 0, data.byteLength, (number - 1) * PART);
        } finally {
          await file.close();
        }
        return String(number);
      },
      finish: (key) => rename(unfinished(key), at(key)),
      abort: (key) => rm(unfinished(key), { force: true }),
    },
  };
}
