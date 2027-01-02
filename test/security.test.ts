import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import * as people from "../src/auth/people.ts";
import { stretch } from "../src/auth/password.ts";
import { saveBody } from "../src/content/changes.ts";
import { type Block, writeDocument } from "../src/content/document.ts";
import { write } from "../src/content/store.ts";
import { loadSite } from "../src/content/tree.ts";
import { entry, rateLimit } from "../src/db/schema.ts";
import { handle } from "../src/server/handler.ts";
import { NONCE_HEADER } from "../src/server/nonce.ts";
import { create, createPlatform, person } from "./setup.ts";

const SITE = "https://site.example";
const EMAIL = "ann@example.com";
const password = await stretch("salt", EMAIL, "a long password");
const wrong = "0".repeat(64);

async function setup() {
  const { platform } = await createPlatform();
  const ask = (at: string, init: RequestInit = {}, render: (request: Request) => Promise<Response> = async () => new Response("page")) =>
    handle(platform, new Request(new URL(at, SITE), init), render);
  await people.acceptInvite(platform, { token: await people.createInvite(platform.db, "owner"), name: "Ann", email: EMAIL, password });
  const login = (secret: string, address: string, cookie = "") =>
    ask("/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json", "x-address": address, cookie },
      body: JSON.stringify({ email: EMAIL, password: secret }),
    });
  const cookieOf = (response: Response) =>
    response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(";")[0])
      .join("; ");
  return { platform, ask, login, cookieOf };
}

test("nobody is served without https, except on this computer", async () => {
  const { platform, ask } = await setup();
  const page = await ask("http://site.example/notes/?q=a");
  assert.equal(page.status, 308);
  assert.equal(page.headers.get("location"), "https://site.example/notes/?q=a");
  assert.equal(
    (await ask("http://site.example/api/auth/sign-in/email", { method: "POST", headers: { origin: "http://site.example" }, body: "{}" })).status,
    403,
  );
  assert.match((await ask("/")).headers.get("strict-transport-security") ?? "", /^max-age=31536000$/);
  const local = await ask("http://localhost:3000/");
  assert.equal(local.status, 200);
  assert.equal(local.headers.get("strict-transport-security"), null);
  platform.https = false;
  assert.equal((await ask("http://192.168.1.2/")).status, 200);
});

test("large requests are refused before they are read, unless someone is logged in", async () => {
  const { ask, login, cookieOf } = await setup();
  const cookie = cookieOf(await login(password, "10.0.0.1"));
  let read = 0;
  const stream = (size: number) =>
    new ReadableStream({
      pull(controller) {
        if (read >= size) return controller.close();
        read += 50_000;
        controller.enqueue(new Uint8Array(50_000));
      },
    });
  const received = async (request: Request) => new Response(String((await request.arrayBuffer()).byteLength));
  const send = async (at: string, body: BodyInit, headers: Record<string, string> = {}) => {
    const response = await ask(at, { method: "POST", headers: { origin: SITE, ...headers }, body, duplex: "half" } as RequestInit, received);
    return [response.status, await response.text()];
  };
  const sized = (size: number) => ({ "content-length": String(size) });
  assert.deepEqual(await send("/_serverFn/x", "small", sized(5)), [200, "5"]);
  assert.equal((await send("/_serverFn/x", new Uint8Array(200_000), sized(200_000)))[0], 413);
  assert.deepEqual(await send("/_serverFn/x", new Uint8Array(200_000), { ...sized(200_000), cookie }), [200, "200000"]);
  assert.equal((await send("/_serverFn/x", "x", { ...sized(9_000_000), cookie }))[0], 413);
  assert.equal((await send("/api/auth/sign-in/email", "x", sized(200_000)))[0], 413);
  assert.equal((await send("/mcp", "x", sized(5_000_000)))[0], 413);
  // Without saying how large it is.
  assert.equal((await send("/_serverFn/x", stream(100_000_000)))[0], 413);
  assert.ok(read < 500_000, `stopped after ${read}`);
  read = 0;
  assert.deepEqual(await send("/_serverFn/x", stream(100_000)), [200, "100000"]);
});

test("many addresses can't guess one password, and can't lock its owner out", async () => {
  const { platform, login, cookieOf } = await setup();
  const known = cookieOf(await login(password, "10.0.0.1"));
  assert.match(known, /known-login=/);
  const statuses = new Set();
  for (let at = 0; at < 50; at++) statuses.add((await login(wrong, `10.1.0.${at}`)).status);
  assert.deepEqual([...statuses], [401]);
  assert.equal((await login(wrong, "10.2.0.1")).status, 429);
  for (const type of ["application/x-www-form-urlencoded", "application/json; a=application/x-www-form-urlencoded"]) {
    const form = new Request("https://site.example/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin: "https://site.example", "content-type": type, "x-address": "10.2.0.6" },
      body: new URLSearchParams({ email: "ann@example.com", password: wrong }).toString(),
    });
    assert.equal((await handle(platform, form, async () => new Response("page"))).status, 400, "a form would not be counted");
  }
  assert.equal((await login(password, "10.2.0.2")).status, 429, "also with the right one, or it would tell which it is");
  assert.equal((await login(password, "10.2.0.3", known)).status, 200, "a browser that is known");
  assert.equal((await login(password, "10.2.0.4", `known-login=${"a".repeat(64)}`)).status, 429);
  await platform.db
    .update(rateLimit)
    .set({ lastRequest: Date.now() - 61 * 60 * 1000 })
    .where(eq(rateLimit.count, 50));
  assert.equal((await login(password, "10.2.0.5")).status, 200, "an hour later");
});

test("owners see and cancel links, and lose theirs with their role", async () => {
  const { platform } = await setup();
  const [ann] = await people.listPeople(platform, person("owner"));
  const join = async (name: string) => {
    const email = `${name}@example.com`;
    await people.acceptInvite(platform, { token: await people.invitePerson(platform, ann, "owner"), name, email, password });
    return (await people.listPeople(platform, ann)).find((each) => each.email === email) as typeof ann;
  };
  await assert.rejects(people.listInvites(platform, person("editor")), /Only owners/);
  await assert.rejects(people.cancelInvite(platform, person("writer"), "x"), /Only owners/);
  const token = await people.invitePerson(platform, ann, "editor");
  const [open] = await people.listInvites(platform, ann);
  assert.equal(open.role, "editor");
  assert.notEqual(open.id, token);
  await people.cancelInvite(platform, ann, open.id);
  await assert.rejects(people.readInvite(platform, token), /already used/);

  const bob = await join("bob");
  const kept = await people.invitePerson(platform, ann, "writer");
  const backdoor = await people.invitePerson(platform, bob, "owner");
  await people.setRole(platform, ann, bob.id, "editor");
  await assert.rejects(people.readInvite(platform, backdoor), /already used/);
  const eve = await join("eve");
  const other = await people.resetPassword(platform, eve, ann.id);
  await people.removePerson(platform, ann, eve.id);
  await assert.rejects(people.readInvite(platform, other), /already used/);
  assert.equal((await people.readInvite(platform, kept)).role, "writer");
});

test("damaged texts are not saved, and one that is stored harms only itself", async () => {
  const { platform } = await setup();
  const writer = person("writer");
  const { id } = await create(platform, writer, "note");
  const block = (more: object) => ({ _type: "block", _key: "k", children: [{ _type: "span", _key: "s", text: "x" }], ...more }) as Block;
  const table = (rows: unknown) => ({ _type: "table", _key: "k", rows }) as Block;
  const save = (body: Block[], edits = 0) => saveBody(platform, writer, { id, edits, keep: false, body });
  const damaged = [
    table(undefined),
    table([{}]),
    table([{ cells: [{}] }]),
    table([{ cells: [{ value: [table(null)] }] }]),
    block({ level: 3000, listItem: "bullet" }),
    block({ children: [null] }),
    block({ markDefs: [null] }),
    block({ markDefs: [{ _type: "link", _key: "l", href: {} }] }),
    block({ children: [{ _type: "span", _key: "s", text: "x", marks: "l" }] }),
  ];
  for (const each of damaged) await assert.rejects(save([each]), { name: "Problem" }, JSON.stringify(each));
  const fine = [block({ level: 3, listItem: "bullet" }), table([{ _type: "row", _key: "r", cells: [{ _type: "cell", _key: "c", value: [block({})] }] }])];
  assert.equal((await save(fine)).saved, true);

  for (const each of damaged) {
    await write(platform.db, [
      platform.db
        .update(entry)
        .set({ draft: writeDocument({ attributes: [], content: [each] }) })
        .where(eq(entry.id, id)),
    ]);
    const { nodes } = await loadSite(platform.db, "drafts");
    assert.ok(
      nodes.some((node) => node.id === id),
      JSON.stringify(each),
    );
  }
});

test("every answer has its own nonce, also for a page that is reused", async () => {
  const { ask } = await setup();
  let count = 0;
  const render = async (request: Request) => {
    count++;
    const nonce = request.headers.get(NONCE_HEADER);
    return new Response(`<script nonce="${nonce}">1</script><script nonce="guess">2</script>`, { headers: { "content-type": "text/html" } });
  };
  const seen = new Set<string>();
  for (let at = 0; at < 3; at++) {
    const response = await ask("/", { headers: { [NONCE_HEADER]: "guess" } }, render);
    const nonce = /script-src 'self' 'nonce-([0-9a-f]{32})'/.exec(response.headers.get("content-security-policy") ?? "")?.[1] as string;
    assert.ok(nonce);
    assert.equal(await response.text(), `<script nonce="${nonce}">1</script><script nonce="guess">2</script>`);
    seen.add(nonce);
  }
  assert.equal(count, 1);
  assert.equal(seen.size, 3);
});
