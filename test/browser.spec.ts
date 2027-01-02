// What people mostly do, in real browsers. Everything else is tested without one, which is
// faster and fails less often by chance. Each test works alone.
import AxeBuilder from "@axe-core/playwright";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";

let origin: string;
let server: ChildProcess;
let directory: string;
let invite: string;
/** Of the owner, once there is one. A retry starts again with a server of its own. */
let cookies: Parameters<BrowserContext["addCookies"]>[0] | undefined;
test.use({ reducedMotion: "reduce" });

test.beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "tree-browser-"));
  let seed = join(import.meta.dirname, "fixtures/content");
  if (process.env.TREE_BENCH) {
    seed = join(directory, "seed");
    await mkdir(seed);
    const { text } = await import("./text.ts");
    const count = Number(process.env.TREE_BENCH);
    if (![100, 500, 2000].includes(count)) throw new Error("Choose 100, 500 or 2000");
    for (let i = 0; i < count; i++)
      await writeFile(join(seed, "note-" + i + ".note.json"), JSON.stringify(text("A garden with ponds and trees. ".repeat(16) + (i === 0 ? "bluebell" : ""))));
  }
  server = spawn(process.execPath, ["cli/serve.ts"], {
    env: { DATA_DIR: directory, HOST: "127.0.0.1", PORT: "0", SEED_DIRECTORY: seed, SITE_TARGET: "node" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  for await (const line of createInterface({ input: server.stdout! })) {
    if (line.includes("/invite#")) invite = new URL(line).pathname + new URL(line).hash;
    if (line.startsWith("Listening ")) {
      origin = new URL(line.slice(10)).origin;
      return;
    }
  }
  throw new Error("Test server stopped before startup");
});

test.afterAll(async () => {
  if (server?.exitCode === null && !server.signalCode) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  if (directory) await rm(directory, { recursive: true });
});

const notes = '[data-toggle] a[href="/notes/"]';
const note = '[data-toggle] a[href="/notes/how-it-works/"]';
test("nested navigation survives history and reload", async ({ page }) => {
  await page.goto(origin + "/");
  await page.locator(notes).first().click();
  await page.locator(note).first().click();
  await expect(page).toHaveURL(/how-it-works\/$/);
  await page.goBack();
  await expect(page).toHaveURL(/notes\/$/);
  await page.goForward();
  await page.reload();
  await expect(page.getByText("New notes are drafts", { exact: false })).toBeVisible();
  await page.locator(notes).first().click();
  await expect(page.locator(note).first()).toBeHidden();
});

test("exact search reveals a matching passage", async ({ page }) => {
  await page.goto(origin + "/");
  const input = page.getByLabel("Search", { exact: true });
  await expect(input).toBeEnabled();
  await input.fill("restored");
  await expect(page.locator(".match")).toContainText("restored");
});

test("a visitor without scripts can follow links", async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(origin);
  await page.locator(notes).first().click();
  await page.locator(note).first().click();
  await expect(page.getByText("New notes are drafts", { exact: false })).toBeVisible();
  await page.close();
});

test("accessible navigation and reading", async ({ page }) => {
  await page.goto(origin + "/notes/how-it-works/", { waitUntil: "networkidle" });
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(audit.violations.map((v) => [v.id, v.nodes.slice(0, 2).map((n) => n.target)])).toEqual([]);
});

/** Opens this address in edit mode, as the owner. */
async function edit(page: Page, at: string) {
  const badge = page.getByRole("complementary", { name: "Site tools" }).locator(".badge");
  if (cookies) {
    await page.context().addCookies(cookies);
    await page.goto(origin);
  } else {
    await page.goto(origin + invite);
    await page.getByLabel("Name").fill("Editor");
    await page.getByLabel("Email").fill("editor@example.com");
    await page.getByLabel("Password").fill("sample test password for local use");
    await page.getByRole("button", { name: /join/ }).click();
  }
  await expect(badge).toHaveText("published");
  cookies = await page.context().cookies();
  await badge.click();
  await page.getByRole("button", { name: "edit", exact: true }).click();
  await expect(badge).toContainText("editing");
  await page.goto(origin + at);
}

test("an edit is only public once it is published", async ({ page, browser }) => {
  await edit(page, "/notes/how-it-works/");
  const row = page.locator('li[data-url="/notes/how-it-works/"]');
  const summary = row.getByLabel("summary", { exact: true });
  await summary.fill("Browser test summary");
  await summary.press("Escape");
  await row.getByRole("button", { name: "edited" }).click();
  const visitor = await browser.newPage();
  await visitor.goto(origin + "/notes/");
  await expect(visitor.locator("main")).not.toContainText("Browser test summary");
  await row.getByRole("button", { name: "publish" }).click();
  await expect(row.locator(".draft")).toHaveCount(0);
  await visitor.reload();
  await expect(visitor.locator("main")).toContainText("Browser test summary");
  await visitor.close();
});

test("words that could not be saved are still there after a reload", async ({ page }) => {
  await edit(page, "/notes/how-it-works/");
  const body = page.locator('li[data-url="/notes/how-it-works/"] [data-search-body][contenteditable]').first();
  await expect(body).toBeVisible();
  // The page can still be loaded, but nothing can be saved.
  await page.route("**/_serverFn/**", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await body.click();
  await page.keyboard.insertText("recoverable words");
  await expect(page.locator(".save-status")).toHaveText("unsaved");
  page.once("dialog", (dialog) => dialog.accept());
  await page.reload();
  await page.unrouteAll();
  await expect(page.getByRole("region", { name: "Recover draft" })).toContainText("recoverable words");
  await page.getByRole("button", { name: /restore draft/ }).click();
  await expect(body).toContainText("recoverable words");
  await expect(page.locator(".detail .save-status")).toHaveText("saved");
});

test("a sound can be uploaded and played", async ({ page }) => {
  await edit(page, "/");
  const chosen = page.waitForEvent("filechooser");
  await page.getByLabel("Upload files into /", { exact: true }).click();
  await (await chosen).setFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: silence(20) });
  const tone = page.locator('li[data-url="/tone/"]');
  await expect(tone).toBeVisible();
  const play = tone.getByRole("button", { name: "play", exact: true });
  if (!(await play.isVisible())) await tone.locator(".name").first().click();
  await expect(tone.getByText("0:00 / 0:20")).toBeVisible();
  await play.click();
  // Without speakers, as on CI, Firefox loads sounds but can't play them.
  const state = () =>
    tone.locator("audio").evaluate(({ currentTime, error }: HTMLAudioElement) => error?.message || (currentTime > 0 ? "playing" : "starting"));
  await expect.poll(state).toMatch(/^(playing|OnMediaSinkAudioError)$/);
});

if (process.env.TREE_BENCH)
  test("tree performance", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const start = performance.now();
    const response = await page.goto(origin);
    await page.keyboard.press("/");
    const input = page.getByLabel("Search", { exact: true });
    await expect(async () => {
      await page.keyboard.press("/");
      await expect(input).toBeFocused({ timeout: 100 });
    }).toPass({ timeout: 8000 });
    const ready = performance.now();
    await input.fill("bluebell");
    await expect(page.locator(".match")).toContainText("bluebell", { timeout: 8000 });
    const search = performance.now() - ready;
    const bytes = (await response!.body()).length;
    console.log({
      notes: process.env.TREE_BENCH,
      readyMs: Math.round(ready - start),
      searchMs: Math.round(search),
      htmlBytes: bytes,
      dom: await page.locator("*").count(),
    });
    expect(ready - start).toBeLessThan(8000);
    expect(search).toBeLessThan(5000);
    expect(bytes).toBeLessThan(100000 + Number(process.env.TREE_BENCH) * 3500);
  });

/** A WAV file with 8-bit samples. */
function silence(seconds: number) {
  const rate = 8000;
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + rate * seconds, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate, 28);
  header.writeUInt16LE(1, 32);
  header.writeUInt16LE(8, 34);
  header.write("data", 36);
  header.writeUInt32LE(rate * seconds, 40);
  return Buffer.concat([header, Buffer.alloc(rate * seconds, 128)]);
}
