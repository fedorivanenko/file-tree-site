// What a host has to provide. Everything else in the app is the same everywhere.
import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";
import type { BatchItem } from "drizzle-orm/batch";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type * as schema from "../db/schema.ts";

type Query = BatchItem<"sqlite">;

/** Any SQLite that Drizzle can reach. `batch` runs all statements or none. */
export type Db = BaseSQLiteDatabase<"async", unknown, typeof schema> & {
  batch(queries: readonly [Query, ...Query[]]): Promise<unknown>;
};

/** The first and last byte that are wanted, counted from 0. */
export type Range = { first: number; last: number };

export type Files = {
  /** The largest file it takes, in bytes. */
  largest: number;
  /** The size of one piece of an upload, in bytes. All but the last have it. */
  part: number;
  get(key: string, range?: Range): Promise<ReadableStream | null>;
  put(key: string, data: ArrayBuffer, mime: string): Promise<void>;
  delete(keys: string[]): Promise<void>;
  /** Uploads in pieces, for files that are too large for one request. */
  pieces?: {
    /** Returns the storage's own name for this upload. */
    start(key: string, mime: string, size: number): Promise<string>;
    /** `number` counts from 1. Returns a tag that `finish` needs back. */
    put(key: string, upload: string, number: number, data: ArrayBuffer): Promise<string>;
    finish(key: string, upload: string, tags: string[]): Promise<void>;
    abort(key: string, upload: string): Promise<void>;
  };
};

/** S3 needs at least 5 MB. Hosts that take less in one request use files/blocks.ts. */
export const PART = 8 * 1024 * 1024;

export type Embedder = {
  /** Vectors of different models cannot be compared, so each is stored with its model. */
  model: string;
  /** The lowest score that counts as a match, measured for this model. */
  least: number;
  /** How far behind the best match another one may be. */
  spread: number;
  documents(texts: string[]): Promise<number[][]>;
  query(text: string): Promise<number[]>;
};

export type Platform = {
  metrics?: boolean;
  db: Db;
  files: Files;
  /** Without one, search finds exact words only. */
  embedder: Embedder | null;
  /** Signs login cookies. */
  secret: string;
  /** The request header with the visitor's address, set by the host itself. */
  addressHeader: string;
  /** Whether visitors reach it with https. Then nobody is served without. */
  https: boolean;
  /** Whether this visitor may search again now. */
  allowSearch(address: string): Promise<boolean>;
  /** Reads what an app says about itself, at an address that anyone can choose. Never reaches a private network. */
  fetchPublic: ClientMetadataResourceFetch;
  /** Lets work finish after the response is sent. */
  after(work: Promise<unknown>): void;
};
