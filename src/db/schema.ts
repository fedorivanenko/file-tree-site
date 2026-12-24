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
  role: text({ enum: ["owner", "editor", "writer"] }).notNull().default("writer"),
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
    userId: text().notNull().references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_user").on(table.userId)],
);

export const account = sqliteTable(
  "account",
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text().notNull().references(() => user.id, { onDelete: "cascade" }),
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
