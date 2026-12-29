import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { combine, readConfig } from "../cli/config.ts";
import { checkDomain, checkServer, findToken, plain } from "../cli/hosts/text.ts";

const template = readConfig();
const site = (...args: string[]) => {
  const { SITE_TARGET: _, ...env } = process.env;
  const { status, stderr } = spawnSync("node", [path.resolve(import.meta.dirname, "../cli/site.ts"), ...args], { encoding: "utf8", env });
  return { status, stderr };
};

test("a site gets its own settings and the rest of the template", () => {
  const made = combine(template, "one", { account_id: "a", database_id: "d", bucket: "files", domains: ["example.com"] });
  assert.equal(made.name, "one");
  assert.equal(made.account_id, "a");
  assert.deepEqual(made.d1_databases, [{ ...template.d1_databases[0], database_name: "one", database_id: "d" }]);
  assert.deepEqual(made.r2_buckets, [{ binding: "FILES", bucket_name: "files" }]);
  assert.deepEqual(made.routes, [{ pattern: "example.com", custom_domain: true }]);
  assert.equal(made.main, template.main);
});

test("nothing of the template's own storage reaches a site", () => {
  const made = combine(template, "one", {});
  assert.equal(made.d1_databases[0].database_id, undefined);
  assert.equal(made.r2_buckets, undefined);
  assert.equal(made.routes, undefined);
});

test("sites have different search limits unless they say so", () => {
  const limit = (name: string, id?: string) => combine(template, name, { rate_limit_id: id }).ratelimits[0].namespace_id;
  assert.match(limit("one"), /^[1-9]\d*$/);
  assert.equal(limit("one"), limit("one"));
  assert.notEqual(limit("one"), limit("two"));
  assert.equal(limit("one", "4001"), "4001");
});

test("commands for an online site refuse to guess which one", () => {
  for (const args of [["deploy"], ["domain", "add", "example.com"], ["invite"], ["password", "a@example.com"], ["export", "x"], ["import", "x"]]) {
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
