// Agents and other apps that people connect to the site. They log in with OAuth: the
// app sends the person here, they agree, and the app gets a key of its own that
// only works for /mcp. It can be taken back at any time on the admin page.
//
// Any app can ask. It says who it is with the address of a document that this server
// reads, or it registers itself and then nobody can check its name. Either way it gets
// nothing until someone who is logged in agrees.
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { and, asc, eq, lt, notInArray } from "drizzle-orm";
import { jwt } from "better-auth/plugins";
import { oauthAccessToken, oauthClient, oauthConsent, oauthRefreshToken, user } from "../db/schema.ts";
import type { Db, Platform } from "../platform/types.ts";
import type { Person } from "./roles.ts";

/** Reading and writing drafts is the only thing there is to ask for. */
export const SCOPE = "drafts";

export const resourceOf = (origin: string) => `${origin}/mcp`;

/** Keys must not travel in the open, so apps can only connect with https, or on this computer. */
export function canConnect(origin: string) {
  const { protocol, hostname } = new URL(origin);
  return protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

export const appPlugins = ({ fetchPublic }: Platform, origin: string) => [
  jwt({ disableSettingJwtHeader: true }),
  mcp({
    loginPage: "/login",
    consentPage: "/connect",
    resource: resourceOf(origin),
    scopes: [SCOPE, "offline_access"],
    grantTypes: ["authorization_code", "refresh_token"],
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    // Many apps on a computer don't say that they are one.
    clientRegistrationDefaultApplicationType: "infer",
  }),
  cimd({
    metadataProfile: "mcp-2026-07-28",
    fetchClientMetadataResource: fetchPublic,
  }),
];

/** Apps choose their own name, so it can't be long or look like more than one. */
const nameOf = (name: string | null) =>
  name
    ?.replace(/[[\]\p{C}\s]+/gu, " ")
    .trim()
    .slice(0, 60)
    .trim() || "agent";

/** What the page that asks for permission shows, or null if the request is too old or was changed. */
export async function readRequest({ db, secret }: Platform, request: string) {
  if (!(await verifyOAuthQueryParams(request, secret))) return null;
  const query = new URLSearchParams(request);
  const [client] = await db
    .select({ name: oauthClient.name, id: oauthClient.clientId })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, query.get("client_id") ?? ""));
  const target = query.get("redirect_uri") ?? "";
  if (!client || !URL.canParse(target)) return null;
  const { protocol, host } = new URL(target);
  return {
    name: nameOf(client.name),
    /** Where the app's document is. Without one, it registered itself and the name can't be checked. */
    from: URL.canParse(client.id) ? new URL(client.id).host : null,
    // Apps on a computer can have an address of their own, like cursor://.
    to: /^https?:$/.test(protocol) ? host : `${protocol}//${host}`,
  };
}

/** Someone that an app works for, and what the app calls itself. */
export type Agent = Person & { agent: string };

/** The person that an app works for, as long as they still let it. */
export async function whoLets({ db }: Platform, userId: string, clientId: string): Promise<Agent | null> {
  const [found] = await db
    .select({ id: user.id, name: user.name, email: user.email, role: user.role, agent: oauthClient.name })
    .from(user)
    .innerJoin(oauthConsent, eq(oauthConsent.userId, user.id))
    .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
    .where(and(eq(user.id, userId), eq(oauthConsent.clientId, clientId)))
    .limit(1);
  return found ? { ...found, agent: nameOf(found.agent) } : null;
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

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Anyone can register an app, so those that nobody uses don't stay. */
export const forgetUnused = ({ db }: Platform) =>
  db
    .delete(oauthClient)
    .where(
      and(
        lt(oauthClient.createdAt, new Date(Date.now() - WEEK)),
        notInArray(oauthClient.clientId, db.select({ id: oauthConsent.clientId }).from(oauthConsent)),
      ),
    );
