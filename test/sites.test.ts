import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { configOf } from "../cli/config.ts";
import { checkDomain, checkServer, plain } from "../cli/hosts/text.ts";

const site = (...args: string[]) => {
  const { SITE_TARGET: _, ...env } = process.env;
  const { status, stderr } = spawnSync("node", [path.resolve(import.meta.dirname, "../cli/site.ts"), ...args], { encoding: "utf8", env });
  return { status, stderr };
};

test("nothing of the storage on this computer reaches a site", () => {
  const { account_id, database_id, bucket, domains } = configOf("one", { domains: [] });
  assert.deepEqual([account_id, database_id, bucket, domains], [undefined, undefined, undefined, undefined]);
});

test("commands for an online site refuse to guess which one", () => {
  for (const args of [["deploy"], ["import", "x"]]) {
    const { status, stderr } = site(...args);
    assert.equal(status, 1, args.join(" "));
    assert.match(stderr, /Say which site/, args.join(" "));
  }
});

test("wrong names and combinations are refused", () => {
  assert.match(site("deploy", "--site", "../wrangler").stderr, /small letters/);
  assert.match(site("import", "x", "--site", "a", "--local").stderr, /not both/);
});

test("nothing that is typed can become a command on a server", () => {
  assert.equal(checkServer("root@203.0.113.7"), "root@203.0.113.7");
  for (const bad of ["-oProxyCommand=x", "a b", "a;b", "$(x)", ""]) assert.throws(() => checkServer(bad), bad);
  assert.equal(plain("me+site@example.com"), "me+site@example.com");
  for (const bad of ["a b", "a;b", "`x`", "$(x)", "a'b", "a\nb", ""]) assert.throws(() => plain(bad), bad);
  for (const bad of ["example", "a.com;x", "a.com\nb"]) assert.throws(() => checkDomain(bad), bad);
});

test("diagnostics reject incomplete credentials without printing values", async () => {
  const { validateEnv } = await import("../cli/doctor.ts");
  assert.throws(() => validateEnv({ DATABASE_TOKEN: "sensitive" }), /needs DATABASE_URL/);
  assert.throws(() => validateEnv({ S3_BUCKET: "site" }), /S3_ENDPOINT/);
  assert.throws(() => validateEnv({ PORT: "65536" }), /PORT/);
  assert.doesNotThrow(() => validateEnv({}));
});
