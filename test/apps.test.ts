import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { disconnectApp, forgetUnused, listApps, readRequest } from "../src/auth/apps.ts";
import { stretch } from "../src/auth/password.ts";
import * as people from "../src/auth/people.ts";
import { whoIs } from "../src/auth/sessions.ts";
import * as content from "../src/content/changes.ts";
import { fromMarkdown, lineFromMarkdown, toMarkdown } from "../src/content/markdown.ts";
import { loadSite } from "../src/content/tree.ts";
import { oauthClient } from "../src/db/schema.ts";
import { handle } from "../src/server/handler.ts";
import { create, createPlatform, person } from "./setup.ts";
import { block, image, link, text } from "./text.ts";

const SITE = "https://site.example";
const APP = "https://claude.ai/oauth/claude-code-client-metadata";
const BACK = "http://localhost:3118/callback";

// What an app says about itself. Nothing on the internet is really reached.
const realFetch = globalThis.fetch;
const reached: string[] = [];
globalThis.fetch = async (input) => {
  const address = String(input instanceof Request ? input.url : input);
  reached.push(address);
  const { origin } = new URL(address);
  return Response.json({
    client_id: address,
    client_name: "Claude Code",
    client_uri: origin,
    redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    application_type: "native",
    token_endpoint_auth_method: "none",
  });
};
after(() => void (globalThis.fetch = realFetch));

async function setup() {
  const { platform } = await createPlatform();
  const ask = (address: string, init: RequestInit = {}) =>
    handle(platform, new Request(new URL(address, SITE), { redirect: "manual", ...init }), async () => new Response("page"));
  const token = await people.createInvite(platform.db, "owner");
  const password = await stretch("salt", "ann@example.com", "a long password");
  await people.acceptInvite(platform, { token, name: "Ann", email: "ann@example.com", password });
  const post = (address: string, body: object, headers: Record<string, string> = {}) =>
    ask(address, { method: "POST", headers: { origin: SITE, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  const form = (body: Record<string, string>) =>
    ask("/api/auth/oauth2/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) });

  const verifier = "v".repeat(50);
  const start = (changed: Record<string, string> = {}, cookie = "") =>
    ask(
      `/api/auth/oauth2/authorize?${new URLSearchParams({
        response_type: "code",
        client_id: APP,
        redirect_uri: BACK,
        scope: "drafts offline_access",
        state: "abc",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        resource: `${SITE}/mcp`,
        ...changed,
      })}`,
      { headers: { cookie } },
    );
  const requestIn = (address: string | null) => new URL(address ?? "", SITE).searchParams.get("request") ?? "";

  /** The whole way from an app to the site and back, like a person goes it. */
  async function connect(changed: Record<string, string> = {}) {
    const first = await start(changed);
    assert.equal(new URL(first.headers.get("location") ?? "", SITE).pathname, "/login");
    const login = await post("/api/auth/sign-in/email", { email: "ann@example.com", password, oauth_query: requestIn(first.headers.get("location")) });
    const cookie = login.headers
      .getSetCookie()
      .map((each) => each.split(";")[0])
      .join("; ");
    const { url } = (await login.json()) as { url: string };
    assert.equal(new URL(url, SITE).pathname, "/connect");
    const request = new URL(url, SITE).search.slice(1);
    const accept = (yes: boolean, headers = {}) => post("/api/auth/oauth2/consent", { accept: yes, oauth_query: request }, { cookie, ...headers });
    return { request, cookie, accept };
  }
  async function tryWrongVerifier() {
    const { accept } = await connect();
    const back = new URL(((await (await accept(true)).json()) as { url: string }).url);
    assert.equal(back.origin + back.pathname, BACK);
    const code = back.searchParams.get("code") ?? "";
    const about = { grant_type: "authorization_code", code, redirect_uri: BACK, client_id: APP, resource: `${SITE}/mcp` };
    assert.notEqual((await form({ ...about, code_verifier: "w".repeat(50) })).status, 200, "the wrong verifier");
  }
  async function getKeys({ client_id = APP } = {}) {
    const { accept, cookie } = await connect({ client_id });
    const back = new URL(((await (await accept(true)).json()) as { url: string }).url);
    const response = await form({
      grant_type: "authorization_code",
      code: back.searchParams.get("code") ?? "",
      redirect_uri: BACK,
      client_id,
      resource: `${SITE}/mcp`,
      code_verifier: verifier,
    });
    const keys = (await response.json()) as { access_token: string; refresh_token: string };
    assert.equal(response.status, 200, JSON.stringify(keys));
    return { ...keys, cookie };
  }
  const mcp = (key: string, method: string, params: object = {}, origin = SITE) =>
    ask(`${origin}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  const read = async (response: Response) => {
    const body = await response.text();
    return JSON.parse(/^data: (.*)$/m.exec(body)?.[1] ?? body).result;
  };
  const use = (key: string) => async (name: string, values: object) => {
    const { content: parts, isError } = (await read(await mcp(key, "tools/call", { name, arguments: values }))) as {
      content: { text: string }[];
      isError?: boolean;
    };
    return { texts: parts.map(({ text }) => text), isError: isError === true };
  };
  const register = (about: object) =>
    ask("/api/auth/oauth2/register", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], ...about }),
    });
  return { platform, register, ask, start, connect, tryWrongVerifier, getKeys, mcp, read, use, form };
}

test("an app finds out how to connect", async () => {
  const { ask, mcp } = await setup();
  const refused = await mcp("nothing", "tools/list");
  assert.equal(refused.status, 401);
  const pointer = /resource_metadata="([^"]+)"/.exec(refused.headers.get("www-authenticate") ?? "")?.[1] ?? "";
  const resource = (await (await ask(pointer)).json()) as { resource: string; authorization_servers: string[] };
  assert.equal(resource.resource, `${SITE}/mcp`);
  const { pathname } = new URL(resource.authorization_servers[0]);
  const server = (await (await ask(`/.well-known/oauth-authorization-server${pathname}`)).json()) as Record<string, unknown>;
  assert.equal(server.client_id_metadata_document_supported, true);
  assert.ok((server.token_endpoint_auth_methods_supported as string[]).includes("none"));
  assert.deepEqual(server.code_challenge_methods_supported, ["S256"]);
  assert.equal(server.registration_endpoint, `${SITE}/api/auth/oauth2/register`);
  for (const field of ["authorization_endpoint", "token_endpoint"])
    assert.notEqual((await ask(String(server[field]), { method: field[0] === "t" ? "POST" : "GET" })).status, 404, field);
});

test("apps are only let in by the person, and can't make the site reach private addresses", async () => {
  const { start, connect, tryWrongVerifier, ask, platform } = await setup();
  reached.length = 0;
  const others: Record<string, string>[] = [
    { client_id: "http://169.254.169.254/x" },
    { client_id: "https://169.254.169.254/x" },
    { client_id: "https://10.0.0.1/x" },
    { client_id: "https://localhost/x" },
    { client_id: "unknown" },
    { redirect_uri: "https://evil.example/" },
  ];
  for (const changed of others) {
    const { status, headers } = await start(changed);
    const target = new URL(headers.get("location") ?? "/connect", SITE);
    assert.ok(status === 400 || (target.origin === SITE && target.pathname === "/connect"), JSON.stringify(changed));
    assert.equal(target.searchParams.get("request"), null);
  }
  assert.ok(
    reached.every((address) => new URL(address).host === "claude.ai"),
    reached.join(),
  );

  const { request, accept } = await connect();
  assert.deepEqual(await readRequest(platform, request), { name: "Claude Code", from: "claude.ai", to: "localhost:3118" });
  assert.equal(await readRequest(platform, request.replace("3118", "3119")), null);
  assert.equal((await accept(true, { origin: "https://evil.example" })).status, 403);
  assert.equal((await accept(true, { cookie: "" })).status, 401);
  assert.match(((await (await accept(false)).json()) as { url: string }).url, /error=access_denied/);
  await tryWrongVerifier();
  for (const path of ["oauth2/create-client", "token", "oauth2/introspect"]) {
    assert.equal((await ask(`/api/auth/${path}`, { method: "POST", headers: { origin: SITE } })).status, 404, path);
  }
  assert.equal((await ask("http://site.example/.well-known/oauth-protected-resource")).status, 308);
  // On a server that has no certificate.
  platform.https = false;
  assert.equal((await ask("http://site.example/.well-known/oauth-protected-resource")).status, 404);
  assert.equal((await ask("http://site.example/mcp", { method: "POST" })).status, 403);
});

test("an app without a document registers itself, and its name is not vouched for", async () => {
  const { register, start, connect, getKeys, mcp, use, platform } = await setup();
  for (const redirect_uris of [["javascript:alert(1)"], ["http://evil.example/"]]) assert.equal((await register({ redirect_uris })).status, 400);
  for (const back of [BACK, "cursor://anysphere.cursor-mcp/oauth/callback", "https://agent.example/callback"]) {
    const response = await register({ client_name: "Any Agent", redirect_uris: [back] });
    assert.ok(response.ok, await response.clone().text());
    const { client_id } = (await response.json()) as { client_id: string };
    const { request } = await connect({ client_id, redirect_uri: back });
    const to = back.startsWith("cursor") ? "cursor://anysphere.cursor-mcp" : new URL(back).host;
    assert.deepEqual(await readRequest(platform, request), { name: "Any Agent", from: null, to });
    const other = await start({ client_id, redirect_uri: "https://evil.example/" });
    assert.ok(!other.headers.get("location")?.startsWith("https://evil.example"));
    if (back !== BACK) continue;
    const { access_token: key } = await getKeys({ client_id });
    assert.equal((await mcp(key, "tools/list")).status, 200);
    assert.equal((await use(key)("create_entry", { folder: "/", name: "made", kind: "note", markdown: "Text" })).isError, false);
  }
  assert.equal((await register({ redirect_uris: [BACK] })).status, 429, "too many in a minute");
  // Only the first was let in.
  await platform.db.update(oauthClient).set({ createdAt: new Date(0) });
  await forgetUnused(platform);
  assert.equal((await platform.db.select().from(oauthClient)).length, 1);
});

test("a key works for its site only, can be renewed, and ends when the app is disconnected", async () => {
  const { getKeys, mcp, form, platform, ask } = await setup();
  const { access_token: key, refresh_token, cookie } = await getKeys();
  assert.equal((await mcp(key, "tools/list")).status, 200);
  assert.equal((await mcp(key, "tools/list", {}, "https://other.example")).status, 401);
  assert.equal(await whoIs(platform, new Request(SITE, { headers: { authorization: `Bearer ${key}` } })), null);
  assert.equal((await ask("/mcp", { method: "POST", headers: { cookie } })).status, 401);
  const renewed = await form({ grant_type: "refresh_token", refresh_token, client_id: APP, resource: `${SITE}/mcp` });
  assert.equal(renewed.status, 200);
  const { access_token: second, refresh_token: latest } = (await renewed.json()) as { access_token: string; refresh_token: string };
  await ask("/api/auth/sign-out", { method: "POST", headers: { origin: SITE, cookie } });
  assert.equal(await whoIs(platform, new Request(SITE, { headers: { cookie } })), null);
  const later = await form({ grant_type: "refresh_token", refresh_token: latest, client_id: APP, resource: `${SITE}/mcp` });
  const { refresh_token: next = "" } = (await later.json()) as { refresh_token?: string };
  assert.equal(later.status, 200, "logging out on the site keeps apps connected");
  assert.equal((await mcp(second, "tools/list")).status, 200);

  const [ann] = await people.listPeople(platform, person("owner"));
  const apps = await listApps(platform, ann as never);
  assert.deepEqual(apps, [{ id: APP, name: "Claude Code" }]);
  await disconnectApp(platform, ann as never, APP);
  assert.equal((await mcp(second, "tools/list")).status, 401);
  assert.equal((await form({ grant_type: "refresh_token", refresh_token: next, client_id: APP })).status, 400);

  const again = await getKeys();
  await people.removePerson(platform, person("owner"), ann.id);
  assert.equal((await mcp(again.access_token, "tools/list")).status, 401);
});

test("an app reads and writes drafts, and never changes what visitors see", async () => {
  const { getKeys, mcp, read, use, platform } = await setup();
  const owner = person("owner");
  await create(platform, owner, "notes/");
  const shown = await create(platform, owner, "notes/shown");
  const { edits } = await content.saveDraft(platform, owner, {
    id: shown.id,
    edits: 0,
    text: text([block("Shown", { style: "h1" }), "First words", "Second words"], { summary: "Old" }),
  });
  await content.publish(platform, owner, shown.id, edits);
  for (const id of [(await loadSite(platform.db, "drafts")).nodes[0].id]) await content.publish(platform, owner, id, 0);
  const before = JSON.stringify(await loadSite(platform.db, "public"));

  const { access_token: key } = await getKeys();
  const run = use(key);
  const { tools } = (await read(await mcp(key, "tools/list"))) as { tools: { name: string }[] };
  assert.equal(tools.length, 9);
  assert.ok(!tools.some(({ name }) => /publish|hide/.test(name)));

  const made = await run("create_entry", {
    folder: "/notes/",
    name: "made",
    kind: "note",
    markdown: "# Made\n\nWith a [link](/notes/shown/).",
    attributes: { summary: "By **Claude**", date: "2026-12-24" },
  });
  assert.match(made.texts[0], /https:\/\/site\.example\/notes\/made\//);
  const [about, markdown] = (await run("read_entry", { address: "/notes/made" })).texts;
  assert.equal(markdown, "# Made\n\nWith a [link](/notes/shown).");
  assert.deepEqual(JSON.parse(about).attributes, { summary: "By **Claude**", date: "2026-12-24" });
  assert.equal(JSON.parse(about).status, "draft");

  assert.equal((await run("edit_text", { address: "/notes/shown/", old: "First", new: "Better" })).isError, false);
  assert.match((await run("edit_text", { address: "/notes/shown/", old: "words", new: "x" })).texts[0], /more than once/);
  assert.match((await run("write_text", { address: "/notes/shown/", edits: 0, markdown: "x" })).texts[0], /^Ann \[Claude Code\] changed this text/);
  await platform.db.update(oauthClient).set({ name: " [Other]\n agent " });
  assert.equal((await run("edit_text", { address: "/notes/made/", old: "With a", new: "Has a" })).isError, false);
  assert.match((await run("write_text", { address: "/notes/made/", edits: 0, markdown: "x" })).texts[0], /^Ann \[Other agent\] changed this text/);
  await run("set_attributes", { address: "/notes/shown/", attributes: { summary: "New", status: "Done" } });
  assert.match((await run("set_attributes", { address: "/notes/shown/", attributes: { date: "soon" } })).texts[0], /YYYY/);
  const draft = (await run("read_entry", { address: "/notes/shown/" })).texts;
  assert.match(draft[1], /Better words\n\nSecond words/);
  assert.deepEqual(JSON.parse(draft[0]).attributes, { summary: "New", status: "Done" });
  assert.match((await run("search_entries", { query: "better words" })).texts[0], /notes\/shown/);
  assert.equal((await content.history(platform, shown.id)).length > 0, true);

  for (const address of ["/notes/", "/notes/shown/", "/"]) {
    assert.equal((await run("delete_entry", { address })).isError, true, address);
    assert.equal((await run("move_entry", { address, name: "other" })).isError, true, address);
  }
  assert.equal(JSON.stringify(await loadSite(platform.db, "public")), before);

  assert.match((await run("move_entry", { address: "/notes/made/", folder: "/", name: "moved" })).texts[0], /site\.example\/moved\/$/);
  await run("delete_entry", { address: "/moved/" });
  assert.equal((await run("read_entry", { address: "/moved/" })).isError, true);
});

test("Markdown changes only the blocks that it says something new about", () => {
  const before = text([
    block("Title", { style: "h1" }),
    block(["Some ", { text: "bold", marks: ["strong"] }, " and a ", link("link", "/a/")]),
    block("One", { listItem: "bullet", level: 1 }),
    block("Done", { listItem: "task", level: 1, checked: true }),
    image("/cat.png", "A cat"),
    { _type: "code", _key: "c", language: "ts", code: "const a = 1;" },
  ]).content;
  const markdown = toMarkdown(before);
  assert.deepEqual(fromMarkdown(markdown, before), { content: before, lost: [] });
  const { content: after } = fromMarkdown(markdown.replace("One", "Two"), before);
  assert.deepEqual(
    after.filter((_, at) => at !== 2),
    before.filter((_, at) => at !== 2),
  );
  assert.equal(after[2]._key, before[2]._key);

  const unsafe = fromMarkdown("<script>alert(1)</script>\n\n[x](javascript:alert(1))");
  assert.equal(unsafe.lost.length, 1);
  assert.ok(unsafe.content.every(({ markDefs }) => markDefs?.length === 0));
  for (const line of ["1. a list", "# a title", "- x"]) assert.equal(lineFromMarkdown(line).children?.length, 1, line);
});
