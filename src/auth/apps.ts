// Apps that people connect to the site, like Claude. They log in with OAuth: the
// app sends the person here, they agree, and the app gets a key of its own that
// only works for /mcp. It can be taken back at any time on the admin page.
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { and, asc, eq } from "drizzle-orm";
import { jwt } from "better-auth/plugins";
import { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken, user } from "../db/schema.ts";
import type { Db, Platform } from "../platform/types.ts";
import type { Person } from "./roles.ts";

/**
 * Where apps that may connect come from. An app says who it is with the address of
 * a document, which this server then reads. Only these hosts can be read, so nobody
 * can use that to reach something else, or connect an app that looks like Claude.
 */
const TRUSTED = new Set(["claude.ai"]);

const isTrusted = (address: string | URL) => {
  const { protocol, host } = new URL(address);
  return protocol === "https:" && TRUSTED.has(host);
};

/** Reading and writing drafts is the only thing there is to ask for. */
export const SCOPE = "drafts";

export const resourceOf = (origin: string) => `${origin}/mcp`;

/** Keys must not travel in the open, so apps can only connect with https, or on this computer. */
export function canConnect(origin: string) {
  const { protocol, hostname } = new URL(origin);
  return protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

export const appPlugins = (origin: string) => [
  jwt({ disableSettingJwtHeader: true }),
  mcp({
    loginPage: "/login",
    consentPage: "/connect",
    resource: resourceOf(origin),
    scopes: [SCOPE, "offline_access"],
    grantTypes: ["authorization_code", "refresh_token"],
  }),
  cimd({
    metadataProfile: "mcp-2026-07-28",
    isMetadataDocumentUrlAllowed: (address) => isTrusted(address),
    fetchClientMetadataResource: (input, init) => {
      const address = input instanceof Request ? input.url : input;
      if (!isTrusted(address)) throw new Error("This host is not trusted");
      return fetch(address, { ...init, redirect: "manual" });
    },
  }),
];

/** What the page that asks for permission shows, or null if the request is too old or was changed. */
export async function readRequest({ db, secret }: Platform, request: string) {
  if (!(await verifyOAuthQueryParams(request, secret))) return null;
  const query = new URLSearchParams(request);
  const [client] = await db
    .select({ name: oauthClient.name, id: oauthClient.clientId })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, query.get("client_id") ?? ""));
  const target = query.get("redirect_uri") ?? "";
  if (!client || !URL.canParse(target) || !URL.canParse(client.id)) return null;
  return { name: client.name ?? "An app", from: new URL(client.id).host, to: new URL(target).host };
}

/** The person that an app works for, as long as they still let it. */
export async function whoLets({ db }: Platform, userId: string, clientId: string): Promise<Person | null> {
  const [found] = await db
    .select({ id: user.id, name: user.name, email: user.email, role: user.role })
    .from(user)
    .innerJoin(oauthConsent, eq(oauthConsent.userId, user.id))
    .where(and(eq(user.id, userId), eq(oauthConsent.clientId, clientId)))
    .limit(1);
  return found ?? null;
}

/** The apps that someone has connected. */
export const listApps = ({ db }: Platform, person: Person) =>
  db
    .selectDistinct({ id: oauthClient.clientId, name: oauthClient.name })
    .from(oauthConsent)
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(eq(oauthConsent.userId, person.id))
    .orderBy(asc(oauthClient.name));

/** Statements that disconnect one app of someone, or all of them. */
export const forgetApps = (db: Db, userId: string, clientId?: string) =>
  [oauthAccessToken, oauthRefreshToken, oauthConsent].map((table) =>
    db.delete(table).where(and(eq(table.userId, userId), clientId === undefined ? undefined : eq(table.clientId, clientId))),
  );

export async function disconnectApp({ db }: Platform, person: Person, clientId: string) {
  const [first, ...rest] = forgetApps(db, person.id, clientId);
  await db.batch([first, ...rest]);
}
