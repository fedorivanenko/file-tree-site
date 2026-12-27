import { onCloudflare } from "../setup.ts";
import { onNetlify } from "./netlify.ts";
import { onRailway } from "./railway.ts";
import type { Host } from "./types.ts";
import { onVercel } from "./vercel.ts";
import { onVps } from "./vps.ts";

export const HOSTS = { cloudflare: onCloudflare, vercel: onVercel, netlify: onNetlify, railway: onRailway, vps: onVps } satisfies Record<string, Host>;
