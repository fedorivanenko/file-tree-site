import { AwsClient } from "aws4fetch";
import { type Files, PART } from "../types.ts";

export type S3Options = { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string };

/** Amazon S3 and everything that speaks its language: R2, Railway, MinIO and others. */
export function createS3Files({ endpoint, bucket, region, accessKeyId, secretAccessKey }: S3Options): Files {
  const client = new AwsClient({ accessKeyId, secretAccessKey, region, service: "s3" });
  const base = `${endpoint.replace(/\/$/, "")}/${bucket}`;
  async function ask(method: string, key: string, init: { query?: string; body?: BodyInit; headers?: Record<string, string> } = {}) {
    const { query = "", body, headers } = init;
    const response = await client.fetch(`${base}/${key}${query}`, { method, body, headers });
    if (response.ok || response.status === 404) return response;
    throw new Error(`File storage answered ${response.status} to ${method}: ${(await response.text()).slice(0, 300)}`);
  }
  async function must(...args: Parameters<typeof ask>) {
    const response = await ask(...args);
    if (response.status === 404) throw new Error(`File storage has no ${args[1]}. Does the bucket exist?`);
    return response;
  }
  return {
    largest: 2_000_000_000,
    part: PART,
    async get(key, range) {
      const headers = range && { range: `bytes=${range.first}-${range.last}` };
      const response = await ask("GET", key, { headers });
      return response.status === 404 ? null : response.body;
    },
    async put(key, data, mime) {
      await must("PUT", key, { body: data, headers: { "content-type": mime } });
    },
    async delete(keys) {
      for (const key of keys) await ask("DELETE", key);
    },
    pieces: {
      async start(key, mime) {
        const response = await must("POST", key, { query: "?uploads=", headers: { "content-type": mime } });
        const id = /<UploadId>([^<]+)<\/UploadId>/.exec(await response.text())?.[1];
        if (!id) throw new Error("File storage did not start the upload");
        return id;
      },
      async put(key, upload, number, data) {
        const query = `?partNumber=${number}&uploadId=${encodeURIComponent(upload)}`;
        const tag = (await must("PUT", key, { query, body: data })).headers.get("etag");
        if (!tag) throw new Error("File storage did not confirm the piece");
        return tag;
      },
      async finish(key, upload, tags) {
        const escape = (tag: string) => tag.replace(/[^\w"-]/g, "").replaceAll('"', "&quot;");
        const parts = tags.map((tag, at) => `<Part><PartNumber>${at + 1}</PartNumber><ETag>${escape(tag)}</ETag></Part>`);
        const body = `<CompleteMultipartUpload>${parts.join("")}</CompleteMultipartUpload>`;
        const response = await must("POST", key, { query: `?uploadId=${encodeURIComponent(upload)}`, body });
        // S3 can report a failure in a successful answer.
        const answer = await response.text();
        if (/<Error>/.test(answer)) throw new Error(`File storage could not finish: ${answer.slice(0, 300)}`);
      },
      async abort(key, upload) {
        await ask("DELETE", key, { query: `?uploadId=${encodeURIComponent(upload)}` });
      },
    },
  };
}
