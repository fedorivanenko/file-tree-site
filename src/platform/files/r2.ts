/// <reference types="@cloudflare/workers-types" />
import { type Files, PART } from "../types.ts";

export const createR2Files = (bucket: R2Bucket): Files => ({
  largest: 2_000_000_000,
  part: PART,
  async get(key, range) {
    const options = range && { range: { offset: range.first, length: range.last - range.first + 1 } };
    const object = await bucket.get(key, options);
    return (object?.body as ReadableStream | undefined) ?? null;
  },
  async put(key, data, contentType) {
    await bucket.put(key, data, { httpMetadata: { contentType } });
  },
  async delete(keys) {
    for (let at = 0; at < keys.length; at += 1000) await bucket.delete(keys.slice(at, at + 1000));
  },
  pieces: {
    start: async (key, contentType) =>
      (await bucket.createMultipartUpload(key, { httpMetadata: { contentType } })).uploadId,
    put: async (key, upload, number, data) => (await bucket.resumeMultipartUpload(key, upload).uploadPart(number, data)).etag,
    async finish(key, upload, tags) {
      const parts = tags.map((etag, at) => ({ partNumber: at + 1, etag }));
      await bucket.resumeMultipartUpload(key, upload).complete(parts);
    },
    abort: (key, upload) => bucket.resumeMultipartUpload(key, upload).abort(),
  },
});
