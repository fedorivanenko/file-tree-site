// What ordinary servers and hosts without servers have in common. Settings are
// environment variables; .env.example lists them.
import { createEmbedder } from "./embedder.ts";
import { createS3Files } from "./files/s3.ts";
import type { Files } from "./types.ts";

export type Env = Record<string, string | undefined>;

/** The header that the entry of each host writes the visitor's address in. */
export const ADDRESS_HEADER = "x-visitor-address";

export function readS3(env: Env): Files | null {
  if (!env.S3_BUCKET) return null;
  const need = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`S3_BUCKET is set, but ${name} is not.`);
    return value;
  };
  return createS3Files({
    bucket: env.S3_BUCKET,
    endpoint: need("S3_ENDPOINT"),
    region: env.S3_REGION || "auto",
    accessKeyId: need("S3_ACCESS_KEY_ID"),
    secretAccessKey: need("S3_SECRET_ACCESS_KEY"),
  });
}

export function readEmbedder({ CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token }: Env) {
  if (!account || !token) return null;
  return createEmbedder(async (model, input) => {
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new Error(`Workers AI answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    return ((await response.json()) as { result: { data: number[][] } }).result;
  });
}

const MINUTE = 60_000;
const MOST_SEARCHES = 60;

export function createLimit() {
  let started = 0;
  let counts = new Map<string, number>();
  return async (address: string) => {
    if (Date.now() - started > MINUTE) {
      started = Date.now();
      counts = new Map();
    }
    const count = (counts.get(address) ?? 0) + 1;
    counts.set(address, count);
    return count <= MOST_SEARCHES;
  };
}
