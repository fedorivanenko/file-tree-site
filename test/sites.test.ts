import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { configOf } from "../cli/config.ts";
import { checkDomain, checkServer, findToken, plain } from "../cli/hosts/text.ts";

const site = (...args: string[]) => {
  const { SITE_TARGET: _, ...env } = process.env;
  const { status, stderr } = spawnSync("node", [path.resolve(import.meta.dirname, "../cli/site.ts"), ...args], { encoding: "utf8", env });
  return { status, stderr };
};

test("a site gets its own settings", () => {
  const made = configOf("one", { account_id: "a", database_id: "d", bucket: "files", domains: ["example.com"], rate_limit_id: "7" });
  assert.deepEqual(made, { name: "one", account_id: "a", database_id: "d", bucket: "files", domains: ["example.com"], rate_limit_id: "7" });
});

test("nothing of the storage on this computer reaches a site", () => {
  const { account_id, database_id, bucket, domains } = configOf("one", { domains: [] });
  assert.deepEqual([account_id, database_id, bucket, domains], [undefined, undefined, undefined, undefined]);
});

test("sites have different search limits unless they say so", () => {
  const limit = (name: string) => configOf(name, {}).rate_limit_id;
  assert.match(limit("one"), /^[1-9]\d*$/);
  assert.equal(limit("one"), limit("one"));
  assert.notEqual(limit("one"), limit("two"));
  assert.equal(configOf("one", { rate_limit_id: "4001" }).rate_limit_id, "4001");
});

test("commands for an online site refuse to guess which one", () => {
  for (const args of [
    ["deploy"],
    ["domain", "add", "example.com"],
    ["invite"],
    ["password", "a@example.com"],
    ["export", "x"],
    ["import", "x"],
    ["static", "x", "--at", "https://example.com"],
  ]) {
    const { status, stderr } = site(...args);
    assert.equal(status, 1, args.join(" "));
    assert.match(stderr, /Say which site/, args.join(" "));
  }
});

test("wrong combinations and names are refused", () => {
  assert.match(site("deploy", "--site", "no-such-site-here").stderr, /There is no sites\/no-such-site-here/);
  assert.match(site("deploy", "--site", "../wrangler").stderr, /small letters/);
  assert.match(site("deploy", "--site", "a", "--all").stderr, /not both/);
  assert.match(site("invite", "--site", "a", "--local").stderr, /not both/);
  assert.match(site("import", "x", "--all").stderr, /only works with deploy/);
  assert.match(site("dev", "--site", "a").stderr, /does not work with dev/);
  assert.match(site("export", "x", "--local", "--at", "https://example.com").stderr, /only work with static/);
  assert.match(site("static", "x", "--local", "--from", "y", "--at", "https://example.com").stderr, /not several/);
  assert.match(site("static", "x", "--from", "content").stderr, /add --at/);
  assert.match(site("static", "x", "--from", "content", "--at", "example.com").stderr, /not an address/);
  assert.match(site("static", "x", "--from", "no-such-folder", "--at", "https://example.com").stderr, /There is no folder/);
});

test("nothing that is typed can become a command on a server", () => {
  assert.equal(checkServer("root@203.0.113.7"), "root@203.0.113.7");
  for (const bad of ["-oProxyCommand=x", "a b", "a;b", "$(x)", ""]) assert.throws(() => checkServer(bad), bad);
  assert.equal(plain("me+site@example.com"), "me+site@example.com");
  for (const bad of ["a b", "a;b", "`x`", "$(x)", "a'b", "a\nb", ""]) assert.throws(() => plain(bad), bad);
  for (const bad of ["example", "a.com;x", "a.com\nb"]) assert.throws(() => checkDomain(bad), bad);
});

test("the newest link in a log is found", () => {
  const [old, fresh] = ["a", "b"].map((letter) => letter.repeat(48));
  assert.equal(findToken(`x\n/invite#${old}\n/invite#${fresh}\nrunning`), fresh);
  assert.equal(findToken("The site is running on port 3000"), null);
});

test("setup only takes hosts that it knows", () => {
  assert.match(site("setup", "--site", "no-such-site-here", "--on", "geocities").stderr, /--on is one of: cloudflare, vercel/);
  assert.match(site("deploy", "--on", "vercel", "--all").stderr, /only works with setup/);
});

test("diagnostics reject incomplete credentials without printing values", async () => {
  const { validateEnv } = await import("../cli/doctor.ts");
  assert.throws(() => validateEnv({ DATABASE_TOKEN: "sensitive" }), /needs DATABASE_URL/);
  assert.throws(() => validateEnv({ S3_BUCKET: "site" }), /S3_ENDPOINT/);
  assert.throws(() => validateEnv({ PORT: "65536" }), /PORT/);
  assert.doesNotThrow(() => validateEnv({}));
});
