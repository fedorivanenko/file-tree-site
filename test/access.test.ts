import assert from "node:assert/strict";
import { test } from "node:test";
import { handle } from "../src/server/handler.ts";
import { hashPassword, stretch } from "../src/auth/password.ts";
import { setFeature, setSiteMetadata } from "../src/content/changes.ts";
import { featuresFor } from "../src/content/features.ts";
import { getSettings } from "../src/content/tree.ts";
import { addFile } from "../src/content/uploads.ts";
import * as people from "../src/auth/people.ts";
import { whoIs } from "../src/auth/sessions.ts";
import { create, createPlatform, person, publish } from "./setup.ts";

const SALT = "salt";
const A = "https://site.example";
const B = "https://site.account.workers.dev";
const password = await stretch(SALT, "Ann@Example.com ", "a long password");

async function setup() {
  const { platform } = await createPlatform();
  const ask = (url: string, init: RequestInit = {}) =>
    handle(platform, new Request(url, init), async () => new Response("page", { headers: { "content-type": "text/html" } }));
  const token = await people.createInvite(platform.db, "owner");
  await people.acceptInvite(platform, { token, name: "Ann", email: "Ann@Example.com", password });
  const login = (origin: string, body: object = { email: "ann@example.com", password }, headers = {}) =>
    ask(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const cookieOf = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  const who = (origin: string, cookie: string) => whoIs(platform, new Request(origin, { headers: { cookie } }));
  return { platform, ask, token, login, cookieOf, who };
}

test("the same login works on every domain", async () => {
  const { login, cookieOf, who, ask } = await setup();
  for (const origin of [A, B]) {
    const response = await login(origin);
    assert.equal(response.status, 200);
    const cookie = response.headers.getSetCookie()[0];
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /Secure/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.doesNotMatch(cookie, /Domain=/i);
    assert.equal((await who(origin, cookieOf(response)))?.role, "owner");
  }
  const cookie = cookieOf(await login(A, undefined, { "x-address": "10.0.0.2" }));
  await ask(`${A}/api/auth/sign-out`, { method: "POST", headers: { origin: A, cookie } });
  assert.equal(await who(A, cookie), null);
});

test("wrong passwords, foreign pages and sign-ups are refused", async () => {
  const { login, ask } = await setup();
  const wrong = await stretch(SALT, "ann@example.com", "another password");
  assert.equal((await login(A, { email: "ann@example.com", password: wrong })).status, 401);
  assert.equal((await login(A, undefined, { origin: "https://evil.example" })).status, 403);
  assert.equal((await ask(`${A}/anything`, { method: "POST" })).status, 403);
  for (const path of ["sign-up/email", "update-user", "change-password", "list-sessions"]) {
    assert.equal((await ask(`${A}/api/auth/${path}`, { method: "POST", headers: { origin: A } })).status, 404, path);
  }
  const statuses = [];
  for (let at = 0; at < 6; at++) statuses.push((await login(A, { email: "ann@example.com", password: wrong }, { "x-address": "10.0.0.9" })).status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 429]);
  await assert.rejects(hashPassword("a long password"), { name: "Problem" });
});

test("links work once, and a new password ends old sessions", async () => {
  const { platform, token, login, cookieOf, who } = await setup();
  const again = { token, name: "Eve", email: "eve@example.com", password };
  await assert.rejects(people.acceptInvite(platform, again), /already used/);
  const cookie = cookieOf(await login(A));
  const ann = await who(A, cookie);
  assert.ok(ann);
  const reset = await people.resetPassword(platform, ann, ann.id);
  assert.equal((await people.readInvite(platform, reset)).email, "ann@example.com");
  await assert.rejects(people.acceptInvite(platform, { ...again, token: reset }), /is for ann/);
  const next = await stretch(SALT, "ann@example.com", "a different password");
  await people.acceptInvite(platform, { token: reset, name: "Ann", email: "ann@example.com", password: next });
  assert.equal(await who(A, cookie), null);
  assert.equal((await login(A)).status, 401);
  assert.equal((await login(A, { email: "ann@example.com", password: next })).status, 200);
});

test("only owners manage people, and never themselves", async () => {
  const { platform, login, cookieOf, who } = await setup();
  await assert.rejects(people.listPeople(platform, person("editor")), /Only owners/);
  await assert.rejects(people.invitePerson(platform, person("editor"), "owner"), /Only owners/);
  const ann = await who(A, cookieOf(await login(A)));
  assert.ok(ann);
  await assert.rejects(people.setRole(platform, ann, ann.id, "writer"), /Another owner/);
  await assert.rejects(people.removePerson(platform, ann, ann.id), /Another owner/);
  const token = await people.invitePerson(platform, ann, "writer");
  await people.acceptInvite(platform, { token, name: "Bob", email: "bob@example.com", password });
  const bob = (await people.listPeople(platform, ann)).find(({ name }) => name === "Bob");
  assert.equal(bob?.role, "writer");
  await people.removePerson(platform, ann, bob.id);
  assert.equal((await people.listPeople(platform, ann)).length, 1);
});

test("files of drafts need a login, and can't run scripts", async () => {
  const { platform, ask, login, cookieOf } = await setup();
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><script>1</script></svg>').buffer;
  await addFile(platform, person("writer"), { folder: "", name: "x.svg", type: "image/svg+xml" }, svg);
  await addFile(platform, person("editor"), { folder: "", name: "y.html", type: "text/html" }, svg);
  assert.equal(await (await ask(`${A}/y.html`)).text(), "page", "also from an editor");
  await publish(platform, "y.html");
  assert.equal(await (await ask(`${A}/x.svg`)).text(), "page", "left to the page, which answers 404");
  const cookie = cookieOf(await login(A));
  const response = await ask(`${A}/x.svg`, { headers: { cookie } });
  assert.equal(response.headers.get("content-type"), "image/svg+xml");
  assert.match(response.headers.get("content-security-policy") ?? "", /sandbox/);
  const html = await ask(`${A}/y.html`);
  assert.equal(html.headers.get("content-type"), "application/octet-stream");
  assert.equal(html.headers.get("content-disposition"), "attachment");
  assert.equal((await ask(`${B}/`)).headers.get("x-robots-tag"), "noindex");
  assert.equal((await ask(`${A}/`)).headers.get("x-robots-tag"), null);
});

test("pages are rendered once, until something changes or someone logs in", async () => {
  const { platform } = await createPlatform();
  let count = 0;
  const ask = async (path: string, headers = {}) => {
    const render = async () => new Response(`${++count}`, { headers: { "content-type": "text/html" }, status: path === "/no/" ? 404 : 200 });
    return (await handle(platform, new Request(A + path, { headers }), render)).text();
  };
  assert.deepEqual([await ask("/"), await ask("/"), await ask("/?q=x")], ["1", "1", "2"]);
  assert.deepEqual([await ask("/", { cookie: "a=b" }), await ask("/no/"), await ask("/no/")], ["3", "4", "5"]);
  await create(platform, person("editor"), "new");
  assert.equal(await ask("/"), "6");
});

test("owners decide which parts of the site are there, and for whom", async () => {
  const { platform, ask, login, cookieOf } = await setup();
  const has = async (isLoggedIn: boolean) => featuresFor(await getSettings(platform.db), isLoggedIn).search;
  const cookie = cookieOf(await login(A));
  const search = async (headers = {}) => (await ask(`${A}/api/search?q=words`, { headers })).status;
  const states = [];
  for (const state of ["on", "team", "off"]) {
    await setFeature(platform, person("owner"), "search", state);
    states.push([state, await has(false), await has(true), await search(), await search({ cookie })]);
  }
  assert.deepEqual(states, [
    ["on", true, true, 200, 200],
    ["team", false, true, 404, 200],
    ["off", false, false, 404, 404],
  ]);
  await assert.rejects(setFeature(platform, person("editor"), "search", "on"), /Only owners/);
  await assert.rejects(setFeature(platform, person("owner"), "nothing", "on"), /no longer exists/);
  await assert.rejects(setFeature(platform, person("owner"), "search", "maybe"), /no longer exists/);
  // What nobody has set, or what an older version wrote, is as it was described.
  assert.equal(featuresFor(new Map([["feature:search", "maybe"]]), false).search, true);
});

test("request identifiers are unique even for reused HTML and timing is optional", async () => {
  const { platform } = await createPlatform();
  const read = () => handle(platform, new Request("https://site.example/"), async () => new Response("test", { headers: { "content-type": "text/html" } }));
  const first = await read();
  assert.ok(first.headers.get("x-request-id"));
  assert.equal(first.headers.get("server-timing"), null);
  platform.metrics = true;
  const second = await read();
  assert.notEqual(first.headers.get("x-request-id"), second.headers.get("x-request-id"));
  assert.match(second.headers.get("server-timing") ?? "", /^app;dur=/);
});

test("every flag combination preserves public, team and disabled states", async () => {
  const { FEATURE_NAMES, STATES, keyOf } = await import("../src/content/features.ts");
  for (let i = 0; i < STATES.length ** FEATURE_NAMES.length; i++) {
    const settings = new Map(FEATURE_NAMES.map((name, j) => [keyOf(name), STATES[Math.floor(i / STATES.length ** j) % STATES.length]]));
    for (const loggedIn of [false, true]) {
      const flags = featuresFor(settings, loggedIn);
      for (const name of FEATURE_NAMES) {
        const state = settings.get(keyOf(name));
        assert.equal(flags[name], state === "on" || (loggedIn && state === "team"));
      }
    }
  }
});

test("site metadata is owner-only and accepts local image paths", async () => {
  const { platform } = await createPlatform();
  const meta = { title: "Site title", description: "A short description", image: "/share.png" };
  await assert.rejects(setSiteMetadata(platform, person("editor"), meta), /Only owners/);
  await assert.rejects(setSiteMetadata(platform, person("owner"), { ...meta, image: "//other.test/path" }), /path on this site/);
  await setSiteMetadata(platform, person("owner"), meta);
  const settings = await getSettings(platform.db);
  assert.equal(settings.get("meta.title"), meta.title);
  assert.equal(settings.get("meta.description"), meta.description);
  assert.equal(settings.get("meta.image"), meta.image);
});
