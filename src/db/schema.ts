import { sql } from "drizzle-orm";
import { index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Everything in the tree. `file` entries keep their content outside the database, and so do
 * `media`, which belong to texts and are not in the tree.
 */
export const entry = sqliteTable(
  "entry",
  {
    id: text().primaryKey(),
    /** "" is the root, "collabs/" a folder, "collabs/note" a note, "collabs/cat.png" a file. */
    path: text().notNull(),
    /** Where it opens. Two entries can never share one; see paths.ts. */
    url: text().notNull(),
    kind: text({ enum: ["folder", "note", "file", "media"] }).notNull(),
    /** What visitors get: JSON with Portable Text, or plain text. */
    source: text().notNull().default(""),
    /** The text people are working on, if it differs. Saved while they type. */
    draft: text(),
    draftBy: text(),
    /** When this draft was started, or last copied to the history. */
    draftAt: integer(),
    /** Goes up with every save of the draft, so that nobody overwrites what they haven't seen. */
    edits: integer().notNull().default(0),
    published: integer({ mode: "boolean" }).notNull(),
    /** Someone has deleted it, with all that is in it, but visitors still have it until that is published. */
    removing: integer({ mode: "boolean" }).notNull().default(false),
    version: integer().notNull().default(1),
    /** The version whose passages are in the search index. */
    indexed: integer().notNull().default(0),
    size: integer().notNull().default(0),
    mime: text(),
    width: integer(),
    height: integer(),
    updatedAt: integer().notNull(),
    updatedBy: text().notNull(),
    deletedAt: integer(),
  },
  (table) => [uniqueIndex("entry_url").on(table.url).where(sql`${table.deletedAt} is null`)],
);

/** Where entries were before they moved, so that old addresses and links still work. */
export const moved = sqliteTable("moved", {
  path: text().primaryKey(),
  entryId: text().notNull(),
});

/** What was published, and drafts that were replaced. */
export const revision = sqliteTable(
  "revision",
  {
    entryId: text().notNull(),
    version: integer().notNull(),
    source: text().notNull(),
    savedAt: integer().notNull(),
    savedBy: text().notNull(),
    isDraft: integer({ mode: "boolean" }).notNull().default(false),
  },
  (table) => [primaryKey({ columns: [table.entryId, table.version] })],
);

/** The parts of a note that search can find, with their vectors in base64. */
export const passage = sqliteTable(
  "passage",
  {
    entryId: text().notNull(),
    position: integer().notNull(),
    model: text().notNull(),
    text: text().notNull(),
    vector: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.entryId, table.position] })],
);

/** Files, if the host has no better place for them. */
export const blob = sqliteTable("blob", {
  key: text().primaryKey(),
  /** Base64, because D1 is slow at handing over binary columns. */
  data: text().notNull(),
});

/** Uploads in pieces that are not finished yet. */
export const upload = sqliteTable("upload", {
  /** Becomes the id of the entry. */
  id: text().primaryKey(),
  path: text().notNull(),
  mime: text().notNull(),
  size: integer().notNull(),
  width: integer(),
  height: integer(),
  /** The storage's name for it. */
  storageId: text().notNull(),
  userId: text().notNull(),
  startedAt: integer().notNull(),
});

export const setting = sqliteTable("setting", {
  key: text().primaryKey(),
  value: text().notNull(),
});

/** One-time links. Only a hash of the token is kept. */
export const invite = sqliteTable("invite", {
  tokenHash: text().primaryKey(),
  role: text({ enum: ["owner", "editor", "writer"] }).notNull(),
  /** Set when the link gives an existing person a new password. */
  userId: text(),
  expiresAt: integer().notNull(),
  /** The owner who made it, or null if it was made on the command line. */
  createdBy: text(),
});

// The tables below belong to Better Auth, which decides their columns.

const date = () => integer({ mode: "timestamp_ms" });

export const user = sqliteTable("user", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: integer({ mode: "boolean" }).notNull().default(false),
  image: text(),
  createdAt: date().notNull(),
  updatedAt: date().notNull(),
  role: text({ enum: ["owner", "editor", "writer"] })
    .notNull()
    .default("writer"),
});

export const session = sqliteTable(
  "session",
  {
    id: text().primaryKey(),
    expiresAt: date().notNull(),
    token: text().notNull().unique(),
    createdAt: date().notNull(),
    updatedAt: date().notNull(),
    ipAddress: text(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_user").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: date(),
    refreshTokenExpiresAt: date(),
    scope: text(),
    password: text(),
    createdAt: date().notNull(),
    updatedAt: date().notNull(),
  },
  (table) => [index("account_user").on(table.userId)],
);

export const verification = sqliteTable("verification", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: date().notNull(),
  createdAt: date().notNull(),
  updatedAt: date().notNull(),
});

export const rateLimit = sqliteTable("rateLimit", {
  id: text().primaryKey(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: integer().notNull(),
});

/** The keys that sign the access of connected apps. */
export const jwks = sqliteTable("jwks", {
  id: text().primaryKey(),
  publicKey: text().notNull(),
  privateKey: text().notNull(),
  createdAt: date().notNull(),
  expiresAt: date(),
  alg: text(),
  crv: text(),
});

const flag = () => integer({ mode: "boolean" });
const ofUser = () => text().references(() => user.id, { onDelete: "cascade" });
const ofClient = () =>
  text()
    .notNull()
    .references(() => oauthClient.clientId, { onDelete: "cascade" });
const ofSession = () => text().references(() => session.id, { onDelete: "set null" });

/** Agents and other apps that asked to connect. Lists are JSON in all of these tables. */
export const oauthClient = sqliteTable("oauthClient", {
  id: text().primaryKey(),
  clientId: text().notNull().unique(),
  clientSecret: text(),
  clientDiscoveryId: text(),
  disabled: flag().default(false),
  skipConsent: flag(),
  enableEndSession: flag(),
  subjectType: text(),
  scopes: text(),
  clientCredentialsScopes: text(),
  userId: ofUser(),
  createdAt: date(),
  updatedAt: date(),
  name: text(),
  uri: text(),
  icon: text(),
  contacts: text(),
  tos: text(),
  policy: text(),
  softwareId: text(),
  softwareVersion: text(),
  softwareStatement: text(),
  redirectUris: text().notNull(),
  postLogoutRedirectUris: text(),
  backchannelLogoutUri: text(),
  backchannelLogoutSessionRequired: flag(),
  tokenEndpointAuthMethod: text(),
  applicationType: text(),
  jwks: text(),
  jwksUri: text(),
  grantTypes: text(),
  responseTypes: text(),
  requirePKCE: flag(),
  dpopBoundAccessTokens: flag().default(false),
  referenceId: text(),
  metadata: text(),
});

/** What they can connect to: the /mcp address, on every domain of the site. */
export const oauthResource = sqliteTable("oauthResource", {
  id: text().primaryKey(),
  identifier: text().notNull().unique(),
  name: text().notNull(),
  accessTokenTtl: integer(),
  refreshTokenTtl: integer(),
  signingAlgorithm: text(),
  signingKeyId: text(),
  allowedScopes: text(),
  customClaims: text(),
  dpopBoundAccessTokensRequired: flag().default(false),
  disabled: flag().default(false),
  createdAt: date(),
  updatedAt: date(),
  policyVersion: integer().default(1),
  metadata: text(),
});

export const oauthClientResource = sqliteTable(
  "oauthClientResource",
  {
    id: text().primaryKey(),
    clientId: ofClient(),
    resourceId: text()
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
    metadata: text(),
    createdAt: date(),
  },
  (table) => [uniqueIndex("oauthClientResource_pair").on(table.clientId, table.resourceId)],
);

export const oauthRefreshToken = sqliteTable(
  "oauthRefreshToken",
  {
    id: text().primaryKey(),
    token: text().notNull().unique(),
    clientId: ofClient(),
    sessionId: ofSession(),
    userId: ofUser().notNull(),
    referenceId: text(),
    authorizationCodeId: text(),
    resources: text(),
    requestedUserInfoClaims: text(),
    expiresAt: date().notNull(),
    createdAt: date().notNull(),
    revoked: date(),
    rotatedAt: date(),
    rotationReplayResponse: text(),
    rotationReplayExpiresAt: date(),
    authTime: date(),
    confirmation: text(),
    scopes: text().notNull(),
  },
  (table) => [index("oauthRefreshToken_user").on(table.userId), index("oauthRefreshToken_code").on(table.authorizationCodeId)],
);

export const oauthAccessToken = sqliteTable(
  "oauthAccessToken",
  {
    id: text().primaryKey(),
    token: text().notNull().unique(),
    clientId: ofClient(),
    sessionId: ofSession(),
    userId: ofUser(),
    referenceId: text(),
    authorizationCodeId: text(),
    resources: text(),
    requestedUserInfoClaims: text(),
    refreshId: text().references(() => oauthRefreshToken.id, { onDelete: "cascade" }),
    expiresAt: date().notNull(),
    createdAt: date().notNull(),
    revoked: date(),
    confirmation: text(),
    scopes: text().notNull(),
  },
  (table) => [index("oauthAccessToken_user").on(table.userId), index("oauthAccessToken_code").on(table.authorizationCodeId)],
);

/** Who let which app in. Without a row here an app gets nothing, whatever it still has. */
export const oauthConsent = sqliteTable(
  "oauthConsent",
  {
    id: text().primaryKey(),
    clientId: ofClient(),
    userId: ofUser(),
    referenceId: text(),
    resources: text(),
    requestedUserInfoClaims: text(),
    scopes: text().notNull(),
    createdAt: date().notNull(),
    updatedAt: date().notNull(),
  },
  (table) => [index("oauthConsent_user").on(table.userId)],
);

export const oauthClientAssertion = sqliteTable("oauthClientAssertion", {
  id: text().primaryKey(),
  expiresAt: date().notNull(),
});
