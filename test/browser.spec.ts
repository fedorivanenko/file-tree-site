import AxeBuilder from "@axe-core/playwright";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type Locator, type Page, expect, test } from "@playwright/test";

let origin: string;
let server: ChildProcess;
let directory: string;
let invite: string;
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
test("a slow note shows an inline placeholder until its text arrives", async ({ page }) => {
  await page.goto(origin + "/notes/");
  await expect(page.getByLabel("Search", { exact: true })).toBeEnabled();
  const gate = Promise.withResolvers<void>();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "fetch") await gate.promise;
    await route.continue();
  });
  const skeleton = page.locator('li[data-url="/notes/how-it-works/"] > .branch > .entry-skeleton');
  try {
    await page.locator(note).first().click();
    await expect(skeleton).toBeVisible();
    await expect(page.locator(".entry-skeleton")).toHaveCount(1);
    const row = page.locator('li[data-url="/notes/how-it-works/"] [data-search-row]').first();
    expect((await skeleton.boundingBox())?.height).toBe((await row.boundingBox())?.height);
  } finally {
    gate.resolve();
  }
  await expect(page.getByText("New notes are drafts", { exact: false })).toBeVisible();
  await expect(skeleton).toHaveCount(0);
});

test("a slow folder opens from its loading row without moving back", async ({ browser }) => {
  const page = await browser.newPage({ reducedMotion: "no-preference" });
  await page.goto(origin + "/");
  await expect(page.getByLabel("Search", { exact: true })).toBeEnabled();
  const gate = Promise.withResolvers<void>();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "fetch") await gate.promise;
    await route.continue();
  });
  const branch = page.locator('li[data-url="/notes/"] > .branch');
  try {
    await page.locator(notes).first().click();
    await expect(branch.locator("> .entry-skeleton")).toBeVisible();
    await branch.evaluate((element) => {
      const heights: number[] = [];
      Object.assign(window, { heights });
      const measure = () => {
        heights.push(element.getBoundingClientRect().height);
        requestAnimationFrame(measure);
      };
      measure();
    });
  } finally {
    gate.resolve();
  }
  await expect(page.locator(note).first()).toBeVisible();
  await expect.poll(() => branch.evaluate((element) => element.getAnimations({ subtree: true }).length)).toBe(0);
  const heights = await page.evaluate(() => (window as unknown as { heights: number[] }).heights);
  expect(heights.at(-1)).toBeGreaterThan(heights[0]);
  for (const [i, height] of heights.entries()) if (i) expect(height).toBeGreaterThanOrEqual(heights[i - 1] - 0.5);
  await page.close();
});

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

test("select an excerpt and open its text from the compact results", async ({ page }) => {
  await page.goto(origin);
  const input = page.getByLabel("Search", { exact: true });
  await input.fill("note");
  await page.locator(".results summary").click();
  const result = page.locator(".results button").filter({ hasText: "how-it-works" });
  await expect(result).toContainText("Notes, folders and drafts");
  expect((await result.innerText()).match(/how-it-works/g)).toHaveLength(1);
  await page.locator(".results button").filter({ hasText: "how-it-works" }).click();
  await input.press("Enter");
  await expect(page.locator(note)).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("New notes are drafts", { exact: false })).toBeVisible();
});

test("a note opens in a dialog over the page, from its row and from its address", async ({ page }) => {
  await page.goto(origin + "/notes/");
  await expect(page.getByLabel("Search", { exact: true })).toBeEnabled();
  await page.locator('li[data-url="/notes/how-it-works/"] .row').hover();
  await page.getByRole("button", { name: "Open how-it-works in a pop-up" }).click();
  const dialog = page.getByRole("dialog", { name: "notes/how-it-works" });
  await expect(dialog.getByRole("heading", { name: "How it works" })).toBeVisible();
  const box = (await dialog.boundingBox())!;
  const size = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - size.width / 2)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - size.height / 2)).toBeLessThan(2);
  expect(await dialog.evaluate((element) => element.scrollTop)).toBe(0);
  const cross = (await dialog.getByRole("button", { name: "close" }).boundingBox())!;
  expect(cross.y - box.y).toBeLessThan(30);
  expect(box.x + box.width - cross.x - cross.width).toBeLessThan(30);
  await expect(page).toHaveURL(/full=notes\/how-it-works/);
  // Without room for all of it, it is as far from the sides of the window as from its top and bottom.
  await page.setViewportSize({ width: 380, height: 300 });
  const small = (await dialog.boundingBox())!;
  for (const gap of [small.x, small.y, 380 - small.x - small.width, 300 - small.y - small.height]) expect(Math.abs(gap - 20)).toBeLessThan(1);
  await page.setViewportSize(size);
  await page.reload();
  // The server sends it with the page. It listens to the keyboard once the scripts have started.
  await expect(page.locator("dialog:modal")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/notes\/$/);
  await page.locator('li[data-url="/notes/how-it-works/"] .row').hover();
  await page.getByRole("button", { name: "Open how-it-works in a pop-up" }).click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(3, 3);
  await expect(dialog).toHaveCount(0);
  await page.goForward();
  await dialog.getByRole("button", { name: "close" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/notes\/$/);
});

test("touch navigation", async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 375, height: 720 } });
  await page.goto(origin);
  await page.locator(notes).first().tap();
  await expect(page.locator(note).first()).toBeVisible();
  await page.close();
});

test("a visitor without scripts can follow links", async ({ browser }) => {
  const page = await browser.newPage({ javaScriptEnabled: false });
  await page.goto(origin);
  await page.locator(notes).first().click();
  await page.locator(note).first().click();
  await expect(page.getByText("New notes are drafts", { exact: false })).toBeVisible();
  await page.close();
});

test("search keeps caret keys and cycles through results", async ({ page }) => {
  await page.goto(origin + "/");
  const field = page.getByLabel("Search", { exact: true });
  await expect(field).toBeEnabled();
  await field.fill("n");
  await expect(page.locator("output")).toContainText("2+");
  await field.fill("note");
  await expect(page.locator("output")).toContainText("1/");
  await field.press("ArrowLeft");
  expect(await field.evaluate((input) => (input as HTMLInputElement).selectionStart)).toBe(3);
  await field.press("ArrowDown");
  await expect(page.locator("output")).toContainText("2/");
  await field.press("ArrowUp");
  await expect(page.locator("output")).toContainText("1/");
  await field.press("Escape");
  await expect(field).toHaveValue("");
});

test("retry a failed search without losing the query", async ({ page }) => {
  await page.route("**/_serverFn/**", (route) => route.abort());
  await page.goto(origin + "/?q=restored");
  const retry = page.getByRole("button", { name: /retry search/ });
  await expect(retry).toBeVisible();
  await page.unrouteAll();
  await retry.click();
  await expect(page.locator(".match")).toContainText("restored");
  await expect(retry).toBeHidden();
});

test("visitor shortcuts explain search and omit editor commands", async ({ page }) => {
  await page.goto(origin + "/");
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  const panel = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(panel).toContainText("focuses search");
  await expect(panel).not.toContainText("Ctrl+E");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
});

test("accessible navigation and reading", async ({ page }) => {
  await page.goto(origin + "/notes/how-it-works/", { waitUntil: "networkidle" });
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(audit.violations.map((v) => [v.id, v.nodes.slice(0, 2).map((n) => n.target)])).toEqual([]);
});

test("keyboard opens a folder, enters it and returns", async ({ page }) => {
  await page.goto(origin, { waitUntil: "networkidle" });
  const folder = page.locator(notes);
  await folder.press("ArrowRight");
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  await folder.press("ArrowRight");
  await expect(page.locator('li[data-url="/notes/"] ul a:focus')).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await expect(folder).toBeFocused();
  await folder.press("ArrowLeft");
  await expect(folder).toHaveAttribute("aria-expanded", "false");
});

test("pointer movement does not fetch the full site", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/_serverFn/")) calls.push(r.url());
  });
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.mouse.move(20, 20);
  await page.keyboard.press("Tab");
  await page.locator(notes).click();
  await expect(page.locator(note)).toBeVisible();
  expect(calls).toHaveLength(1);
});

async function visual(page: Page, name: string) {
  await page.route("**/fixture.woff2", (route) =>
    route.fulfill({
      path: join(import.meta.dirname, "../node_modules/@fontsource/jetbrains-mono/files/jetbrains-mono-latin-400-normal.woff2"),
      contentType: "font/woff2",
    }),
  );
  await page.addStyleTag({
    content: '@font-face{font-family:Fixture;src:url("/fixture.woff2")}body,input,button,kbd{font-family:Fixture,monospace!important}',
  });
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
  await expect(page).toHaveScreenshot(name + ".png", { animations: "disabled", maxDiffPixelRatio: 0.015 });
}
for (const [name, width] of [
  ["desktop", 1100],
  ["mobile", 375],
  ["dark", 960],
] as const) {
  test("visual " + name, async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Compare one fixed renderer across releases");
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: name === "dark" ? "dark" : "light" });
    await page.goto(origin + "/notes/how-it-works/", { waitUntil: "networkidle" });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await visual(page, name);
  });
}
test("save and publish an inline edit", async ({ page, browser }) => {
  // It goes through all of editing, one thing after the other.
  test.setTimeout(90_000);
  await page.goto(origin + invite);
  await page.getByLabel("Name").fill("Editor");
  await page.getByLabel("Email").fill("editor@example.com");
  await page.getByLabel("Password").fill("sample test password for local use");
  await page.getByRole("button", { name: /join/ }).click();
  const toolbar = page.getByRole("complementary", { name: "Site tools" });
  const badge = toolbar.locator(".badge");
  await expect(badge).toHaveText("published");
  await badge.click();
  await toolbar.getByRole("button", { name: "edit", exact: true }).click();
  await expect(badge).toHaveText("editing");
  await page.locator(notes).first().click();
  await page.locator(note).first().click();
  const row = page.locator('li[data-url="/notes/how-it-works/"]');
  const search = page.getByLabel("Search", { exact: true });
  await expect(row.locator("[data-search-editor] [data-search-body][contenteditable]")).toBeAttached();
  await expect(page.locator(".draft-list")).toHaveCount(0);
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toContainText("Drafts only show while editing");
  await page.keyboard.press("Escape");
  const folder = page.locator('li[data-url="/notes/"]');
  const prompt = folder.getByText("[+ description]", { exact: true }).first();
  await expect(prompt).toBeVisible();
  const label = folder.locator("dt").first();
  expect(Math.abs((await prompt.boundingBox())!.x - (await label.boundingBox())!.x)).toBeLessThan(2);
  if (test.info().project.name === "chromium") await visual(page, "editor");
  // A discarded draft leaves the published text, and no mark.
  const words = row.locator("[data-search-body][contenteditable]").first();
  const published = await words.innerText();
  await words.click();
  await page.keyboard.type("Not for long ");
  await page.keyboard.press("Escape");
  await row.locator(".draft", { hasText: "edited" }).click();
  await row.getByRole("button", { name: "discard" }).click();
  await row.getByRole("button", { name: "discard" }).click();
  await expect(row.locator(".draft")).toHaveCount(0);
  await expect.poll(() => words.innerText()).toBe(published);
  // The badge opens a menu above it, which closes like every popup.
  const site = toolbar.getByRole("group", { name: "Site menu" });
  await badge.click();
  await expect(site.getByRole("button", { name: "view published" })).toBeFocused();
  await expect(site.getByRole("link", { name: "admin" })).toBeVisible();
  await expect(site.getByRole("button", { name: "log out" })).toContainText("Editor (owner)");
  const [above, below] = [(await site.boundingBox())!, (await badge.boundingBox())!];
  expect(above.y + above.height).toBeLessThanOrEqual(below.y);
  expect(Math.abs(above.x + above.width - below.x - below.width)).toBeLessThan(2);
  await page.keyboard.press("Escape");
  await expect(site).toBeHidden();
  await expect(badge).toBeFocused();
  const viewport = page.viewportSize()!;
  const actions = row.getByRole("button", { name: /Actions for how-it-works/ });
  for (const width of [375, 641, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    const panel = await toolbar.boundingBox();
    expect(width - panel!.x - panel!.width).toBeLessThan(30);
    expect(panel!.y + panel!.height).toBeGreaterThan(770);
    await expect(actions).toBeAttached();
    const fits = await actions.evaluate((button) => {
      const range = document.createRange();
      range.selectNodeContents(button);
      return range.getClientRects().length === 1 && range.getBoundingClientRect().right <= window.innerWidth + 1;
    });
    await actions.evaluate((button) => button.scrollIntoView({ block: "center" }));
    await actions.click();
    const menu = page.getByRole("group", { name: "how-it-works", exact: true });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("button", { name: "Move to another folder" })).toBeFocused();
    await expect(menu.getByRole("button", { name: "rename" })).toHaveCount(0);
    await expect(menu.getByRole("button", { name: "history" })).toHaveCount(0);
    const bounds = (await menu.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    const at = (await actions.boundingBox())!;
    expect(at.y - bounds.y - bounds.height, "right above its button").toBeGreaterThanOrEqual(0);
    expect(at.y - bounds.y - bounds.height).toBeLessThan(20);
    // A second click closes it, and deleting asks first.
    await actions.click();
    await expect(menu).toBeHidden();
    await actions.click();
    await menu.getByRole("button", { name: "delete" }).click();
    await expect(menu).toContainText("Delete");
    await expect(menu.getByRole("button", { name: "cancel" })).toBeFocused();
    const asking = (await menu.boundingBox())!;
    expect(asking.x).toBeGreaterThanOrEqual(0);
    // Without room for one line, it takes what there is.
    if (width === 1100) expect(Math.abs(asking.x + asking.width - bounds.x - bounds.width)).toBeLessThan(2);
    else expect(asking.x + asking.width).toBeLessThanOrEqual(width);
    await menu.getByRole("button", { name: "cancel" }).click();
    await expect(menu.getByRole("button", { name: "Copy link" })).toBeVisible();
    if (width === 375) await page.mouse.click(2, 2);
    else await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    expect(fits, `Menu trigger at ${width}px`).toBe(true);
  }
  await page.setViewportSize(viewport);
  // What only search engines and shared links show is not among the attributes on the page.
  for (const attribute of ["meta.title: Reading guide", "meta.description: Page description"]) {
    await row.getByRole("button", { name: "[+ attribute]" }).click();
    await page.keyboard.type(attribute);
    await page.keyboard.press("Enter");
    await expect(row.getByRole("button", { name: "[+ attribute]" })).toBeVisible();
  }
  await expect(row).not.toContainText("Reading guide");
  await actions.click();
  await page.getByRole("button", { name: "Move to another folder" }).click();
  await expect(page.getByRole("dialog", { name: "move how-it-works to" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await search.fill("restored");
  await expect(row.locator(".match")).toContainText("restored");
  await search.press("Escape");
  await row.getByLabel("name", { exact: true }).focus();
  await expect(row.getByText(/public address immediately/)).toBeVisible();
  const summary = row.getByLabel("summary", { exact: true });
  await summary.fill("Browser test summary");
  await summary.press("Escape");
  await row.getByRole("button", { name: "edited" }).click();
  // Comparing is part of the history, which is off at first.
  await expect(row.getByRole("button", { name: "publish" })).toBeVisible();
  await expect(page.getByRole("button", { name: "compare" })).toHaveCount(0);
  // The badge counts what is not published, and leads to it.
  await page.keyboard.press("Escape");
  await expect(badge).toContainText("1 draft");
  await badge.click();
  await site.getByRole("button", { name: "drafts" }).click();
  await expect(page.locator(".draft-list")).toHaveAttribute("open");
  // The other mode has what visitors see, and the draft is still there afterwards.
  await badge.click();
  await site.getByRole("button", { name: "view published" }).click();
  await expect(badge).toHaveText("published");
  await expect(row).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Browser test summary");
  await page.keyboard.press("ControlOrMeta+e");
  await expect(badge).toContainText("editing");
  await expect(row.locator(".summary").first()).toContainText("Browser test summary");
  await row.getByRole("button", { name: "edited" }).click();
  const visitor = await browser.newPage();
  await visitor.goto(origin + "/notes/");
  await expect(visitor.locator("main")).not.toContainText("Browser test summary");
  await row.getByRole("button", { name: "publish" }).click();
  await expect(row.locator(".draft")).toHaveCount(0);
  await visitor.reload();
  await expect(visitor.locator("main")).toContainText("Browser test summary");
  await visitor.goto(origin + "/notes/how-it-works/");
  await expect(visitor).toHaveTitle(/^Reading guide — /);
  await expect(visitor.locator("meta[name=description]")).toHaveAttribute("content", "Page description");
  await expect(visitor.locator("main")).not.toContainText("Page description");
  await visitor.close();

  await page.getByLabel("New folder in /", { exact: true }).click();
  const folderName = page.getByLabel("Name of the new folder in /", { exact: true });
  await folderName.fill("archive");
  await folderName.press("Enter");
  await expect(page.locator('li[data-url="/archive/"] .name').first()).toHaveText("archive/");

  // A second tab misses a creation, then saves its own edit while refresh is offline.
  const other = await page.context().newPage();
  await other.goto(origin + "/notes/how-it-works/");
  const second = other.locator('li[data-url="/notes/how-it-works/"]').getByLabel("summary", { exact: true });
  await expect(second).toBeVisible();
  await page.getByLabel("New note in /", { exact: true }).click();
  const name = page.getByLabel("Name of the new note in /", { exact: true });
  await name.fill("another");
  await name.press("Enter");
  const created = 'li[data-url="/another/"]';
  await expect(page.locator(created)).toBeVisible();

  // An upload is a draft, with the same mark as a note.
  const chosen = page.waitForEvent("filechooser");
  await page.getByLabel("Upload files into /", { exact: true }).click();
  await (await chosen).setFiles({ name: "hello.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  const uploaded = page.locator("li[data-url]").filter({ hasText: "hello.txt" });
  await expect(uploaded.locator(".draft")).toHaveText("draft");
  const outside = await browser.newPage();
  expect((await outside.goto(origin + "/hello.txt"))!.status()).toBe(404);
  await uploaded.locator(".draft").click();
  await uploaded.getByRole("group", { name: "hello.txt" }).getByRole("button", { name: "publish" }).click();
  await expect(uploaded.locator(".draft")).toHaveCount(0);
  expect([200, 304], "a browser may ask whether its copy is still good").toContain((await outside.goto(origin + "/hello.txt"))!.status());
  // It has no attributes, and gets its name from the menu.
  await uploaded.getByRole("button", { name: "Actions for hello.txt" }).click();
  await uploaded.getByRole("button", { name: "rename" }).click();
  await expect(uploaded.getByLabel("name", { exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  // Deleting it changes nothing for visitors until that is published.
  const entry = uploaded.getByRole("group", { name: "hello.txt" });
  const remove = async () => {
    await uploaded.getByRole("button", { name: "Actions for hello.txt" }).click();
    await entry.getByRole("button", { name: "delete" }).click();
    await expect(entry).toContainText("Delete? Live until you publish.");
    await entry.getByRole("button", { name: "delete" }).click();
    await expect(uploaded.locator(".draft")).toHaveText("deleted");
    await uploaded.locator(".draft").click();
  };
  await remove();
  const removal = uploaded.getByRole("group", { name: "hello.txt" });
  await removal.getByRole("button", { name: "restore" }).click();
  await expect(uploaded.locator(".draft")).toHaveCount(0);
  await remove();
  expect([200, 304], "a browser may ask whether its copy is still good").toContain((await outside.goto(origin + "/hello.txt"))!.status());
  await removal.getByRole("button", { name: "publish deletion" }).click();
  await expect(uploaded).toHaveCount(0);
  expect((await outside.goto(origin + "/hello.txt"))!.status()).toBe(404);
  await outside.close();

  // Media can be added beside the line that the cursor is in.
  const text = page.locator(created + " [data-search-body][contenteditable]");
  const add = page.getByRole("button", { name: "Add an image, video, sound or HTML file" });
  const middle = async (locator: typeof text) => {
    // The button is away for a moment while the cursor moves.
    const box = await locator.boundingBox();
    return box ? box.y + box.height / 2 : Number.NaN;
  };
  await text.click();
  await expect(add).toBeVisible();
  await page.keyboard.type(": first line"); // After its name, which it starts with.
  await page.keyboard.press("Enter");
  await expect.poll(async () => Math.abs((await middle(add)) - (await middle(text.locator("> *").nth(1))))).toBeLessThan(2);
  await page.keyboard.type("Second line");
  await page.keyboard.press("ArrowUp");
  await expect.poll(async () => Math.abs((await middle(add)) - (await middle(text.locator("> *").nth(0))))).toBeLessThan(2);
  const beside = (await add.boundingBox())!;
  expect(beside.x).toBeGreaterThanOrEqual(0);
  expect(beside.x + beside.width).toBeLessThanOrEqual((await text.boundingBox())!.x + 1);
  const offset = await page.evaluate(() => getSelection()?.focusOffset);
  expect(offset).toBeGreaterThan(0);
  await add.click();
  const gallery = page.getByRole("dialog", { name: "Images, videos, sounds and HTML files" });
  await expect(gallery).toBeVisible();
  const box = (await gallery.boundingBox())!;
  const size = page.viewportSize()!;
  expect(Math.abs(box.x + box.width / 2 - size.width / 2)).toBeLessThan(2);
  expect(Math.abs(box.y + box.height / 2 - size.height / 2)).toBeLessThan(2);
  await page.keyboard.press("Escape");
  await expect(gallery).toBeHidden();
  // The cursor is still there.
  await expect(text).toBeFocused();
  await expect.poll(() => page.evaluate(() => getSelection()?.focusOffset)).toBe(offset);
  await expect(add).toBeVisible();
  await add.click();
  await expect(add).toBeHidden();
  page.once("dialog", (dialog) => dialog.accept("A dot"));
  await gallery.locator("input[type=file]").setInputFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"),
  });
  await expect(gallery).toBeHidden();
  await expect(text.locator("> *").nth(0)).toHaveText("another: first line");
  await expect(text.locator("> *").nth(1).locator("img")).toHaveAttribute("alt", "A dot");
  await expect(text.locator("> *").nth(2)).toHaveText("Second line");

  // Deleting it from the gallery asks first. Escape only closes the question.
  await text.locator("> *").nth(2).click();
  await add.click();
  const asking = page.getByRole("group", { name: /^Delete dot/ });
  const gone = gallery.getByRole("button", { name: /^Delete dot/ });
  await gone.click();
  await expect(asking).toContainText("It is used in /another.");
  await expect(asking.getByRole("button", { name: "cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(asking).toHaveCount(0);
  await expect(gallery).toBeVisible();
  await expect(gone).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(gallery).toBeHidden();

  // A slash in an empty line opens the same dialog, and Escape leaves the slash.
  await text.locator("> *").nth(2).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  await expect(gallery).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(gallery).toBeHidden();
  await expect(text.locator("> *").nth(3)).toHaveText("/");

  // Selected text gets a panel above it.
  const panel = page.getByRole("group", { name: "Format" });
  const line = text.locator("> *").nth(2);
  await expect(panel).toBeHidden();
  // Just after the gallery closes, the editor can still put the cursor back where it was.
  await expect(async () => {
    await line.dblclick({ position: { x: 20, y: 10 } });
    await expect(panel).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 8000 });
  await expect(add).toBeHidden();
  const over = (await panel.boundingBox())!;
  expect(over.y + over.height).toBeLessThanOrEqual((await line.boundingBox())!.y + 2);
  for (const [name, tag] of [
    ["Italic", "em"],
    ["Bold", "strong"],
  ]) {
    const button = panel.getByRole("button", { name });
    await button.click();
    await expect(line.locator(tag)).toHaveText("Second");
    await expect(button).toHaveAttribute("aria-pressed", "true");
  }
  await panel.getByRole("button", { name: "Bold" }).click();
  await expect(line.locator("strong")).toHaveCount(0);
  const first = (await panel.boundingBox())!;
  const look = (popup: typeof panel) =>
    popup.evaluate((element) => {
      const { borderColor, borderWidth, backgroundColor } = getComputedStyle(element);
      return { borderColor, borderWidth, backgroundColor };
    });
  const before = await look(panel);
  await panel.getByRole("button", { name: "Link" }).click();
  const address = page.getByLabel("Address of the link");
  await expect(address).toBeFocused();
  await expect(panel).toBeHidden();
  // It takes the place of the buttons.
  const switched = (await page.getByRole("group", { name: "Link" }).boundingBox())!;
  for (const side of ["x", "y", "height"] as const) expect(Math.abs(switched[side] - first[side])).toBeLessThan(2);
  // The box looks the same with the focus inside.
  expect(await look(page.getByRole("group", { name: "Link" }))).toEqual(before);
  await expect(address).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await address.fill("https://example.com");
  await address.press("Enter");
  await expect(line.locator(".link")).toHaveText("Second");
  // With only the cursor in the link, the address is there without the focus.
  await line.click({ position: { x: 20, y: 10 } });
  await expect(address).toBeVisible();
  await expect(address).not.toBeFocused();
  expect(await look(page.getByRole("group", { name: "Link" }))).toEqual(before);
  // Right after a click in the same place, WebKit sometimes selects nothing.
  await expect(async () => {
    await line.dblclick({ position: { x: 20, y: 10 } });
    await expect(panel.getByRole("button", { name: "Link" })).toHaveAttribute("aria-pressed", "true", { timeout: 1000 });
  }).toPass({ timeout: 8000 });
  await panel.getByRole("button", { name: "Link" }).click();
  await expect(address).toBeFocused();
  await expect(address).toHaveValue("https://example.com");
  await address.press("Escape");
  await expect(line.locator(".link")).toHaveText("Second");
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Link" }).click();
  await address.fill("");
  await address.press("Enter");
  await expect(line.locator(".link")).toHaveCount(0);
  await text.blur();
  await expect(panel).toBeHidden();
  await expect(add).toBeHidden();

  // Attributes have the same panel, but no media.
  await page.locator(created).getByRole("button", { name: "[+ attribute]" }).click();
  await page.keyboard.type("Place: Garden");
  await page.keyboard.press("Enter");
  const value = page.locator(created).getByRole("textbox", { name: "Place" });
  await value.dblclick({ position: { x: 15, y: 10 } });
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Bold" }).click();
  await expect(value.locator("strong")).toHaveText("Garden");
  await expect(add).toBeHidden();
  await value.blur();
  await expect(panel).toBeHidden();
  await expect(page.locator(created + " .detail .save-status")).toHaveCount(0);

  await other.route("**/_serverFn/**", (route) => (route.request().method() === "GET" ? route.abort() : route.continue()));
  await second.fill("Saved offline refresh");
  await second.press("Escape");
  const retry = other.getByRole("button", { name: /retry sync/ });
  await expect(retry).toBeVisible();
  await other.unrouteAll();
  await retry.click();
  await expect(other.locator(created)).toBeVisible();
  await expect(retry).toBeHidden();
  await expect(second).toHaveText("Saved offline refresh");

  // Keep the server reachable for the document reload, but lose draft POSTs.
  const body = other.locator('li[data-url="/notes/how-it-works/"] [data-search-body][contenteditable]');
  await other.route("**/_serverFn/**", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await body.click();
  await other.keyboard.insertText("recoverable words");
  await expect(other.locator(".save-status")).toHaveText("unsaved");
  other.once("dialog", (dialog) => dialog.accept());
  await other.reload();
  await other.unrouteAll();
  await expect(other.getByRole("region", { name: "Recover draft" })).toContainText("recoverable words");
  await other.getByRole("button", { name: /restore draft/ }).click();
  await expect(body).toContainText("recoverable words");
  await expect(other.locator(".detail .save-status")).toHaveText("saved");
  await expect(other.locator(".save-status")).toHaveCount(0);
  await expect(other.locator('li[data-url="/notes/how-it-works/"] .detail .draft')).toHaveText("edited");
  await checkSiteMetadata(page);

  // What can't be undone asks beside its button.
  await page.goto(origin + "/admin");
  await page.getByRole("button", { name: "delete everything for good" }).click();
  const forever = page.getByRole("group", { name: "Delete everything in the trash for good?" });
  await forever.getByRole("button", { name: "cancel" }).click();
  await expect(forever).toHaveCount(0);
  await expect(page.getByText("Trash is empty.")).toHaveCount(0);
  await page.getByRole("button", { name: "delete everything for good" }).click();
  await forever.getByRole("button", { name: "delete" }).click();
  await expect(page.getByText("Trash is empty.")).toBeVisible();

  // The history is off until an owner turns it on. What was written before is in there.
  await page.goto(origin + "/admin");
  const saved = page.waitForResponse((response) => response.request().method() === "POST");
  await page.locator(".features li").filter({ hasText: "earlier versions" }).locator("select").selectOption("on");
  expect((await saved).ok()).toBe(true);
  await page.goto(origin + "/notes/how-it-works/");
  await actions.click();
  await page.getByRole("group", { name: "how-it-works", exact: true }).getByRole("button", { name: "history", exact: true }).click();
  await expect(page.getByRole("region", { name: "History of how-it-works" }).locator(".version").first()).toBeVisible();
  await page.getByRole("button", { name: "back to the text" }).click();
  const again = page.locator('li[data-url="/notes/how-it-works/"]');
  await again.getByLabel("summary", { exact: true }).fill("Compared summary");
  await again.getByLabel("summary", { exact: true }).press("Escape");
  await again.getByRole("button", { name: "edited" }).click();
  await again.getByRole("button", { name: "compare" }).click();
  const diff = page.getByRole("dialog", { name: "Compare saved text" });
  await expect(diff).toContainText("Compared summary");
  await diff.getByRole("button", { name: /close/ }).click();
  // Whoever has compared probably wants to publish.
  await expect(again.getByRole("button", { name: "publish" })).toBeVisible();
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

async function checkSiteMetadata(page: Page) {
  await page.goto(origin + "/admin");
  const original = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 640 });
  const people = page.getByRole("region", { name: "People" });
  const [name, tools] = [people.locator("li .entry").first(), people.locator("li .tools").first()];
  expect((await tools.boundingBox())!.y).toBeGreaterThan((await name.boundingBox())!.y);
  await expect(page.locator(".features select").first()).toBeVisible();
  // The switches stay beside the names.
  expect(
    await page
      .locator(".features .row")
      .evaluateAll((rows) => rows.every((row) => row.children[2].getBoundingClientRect().top < row.children[1].getBoundingClientRect().top)),
  ).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.setViewportSize(original);
  // What can be done is at the right edge in every row and foot.
  const edges = await page.locator(".admin li .tools").evaluateAll((all) => all.map((each) => Math.round(each.getBoundingClientRect().right)));
  expect(new Set(edges).size).toBe(1);
  await people.getByRole("button", { name: "Invite one editor" }).click();
  await expect(people.locator(".invitation")).toContainText("/invite#");
  await people.getByRole("button", { name: "cancel" }).click();
  await expect(people.locator(".invitation")).toHaveCount(0);
  await expect(people.getByText("one new editor")).toHaveCount(0);
  const audit = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(audit.violations.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => n.target)])).toEqual([]);
  await page.getByLabel("Site title").fill("Browser title");
  await page.getByLabel("Homepage description").fill("Site summary");
  // A look at the result, first with what the front page says.
  const card = page.getByRole("figure", { name: "A link to the site" });
  await expect(card).toContainText("Browser title");
  await expect(card).toContainText("Site summary");
  await expect(card.locator("img")).toHaveAttribute("src", /^\/api\/preview\.png/);
  await page.getByRole("button", { name: "choose image" }).click();
  const images = page.getByRole("dialog", { name: "Social image" });
  await images.locator("input[type=file]").setInputFiles({ name: "share.png", mimeType: "image/png", buffer: await page.screenshot() });
  await expect(images).toHaveCount(0);
  await expect(card.locator("img")).toHaveAttribute("src", "/media/share.png");
  // The same from the gallery.
  await page.getByRole("button", { name: "use default" }).click();
  await expect(card.locator("img")).toHaveAttribute("src", /^\/api\/preview\.png/);
  await page.getByRole("button", { name: "choose image" }).click();
  await images.getByTitle("Choose share.png").click();
  await expect(card.locator("img")).toHaveAttribute("src", "/media/share.png");
  await page.getByRole("button", { name: /save metadata/ }).click();
  await expect(page.locator(".site-meta [role=status]")).toHaveText("saved");
  await page.goto(origin + "/");
  await expect(page).toHaveTitle("Browser title");
  await expect(page.locator("meta[name=description]")).toHaveAttribute("content", "Site summary");
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute("content", /\/media\/share.png$/);
  // Sites that ask for it are not logged in.
  expect((await fetch(origin + "/media/share.png")).status).toBe(200);
  await expect(page.locator(".intro h1")).not.toHaveText("Browser title");

  // A sound plays in its row, and stops when that closes.
  const chosen = page.waitForEvent("filechooser");
  await page.getByLabel("Upload files into /", { exact: true }).click();
  await (await chosen).setFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: silence(20) });
  const tone = page.locator('li[data-url="/tone/"]');
  const player = tone.locator("audio");
  await expect(tone).toBeVisible();
  const play = tone.getByRole("button", { name: "play", exact: true });
  const position = tone.getByRole("slider", { name: "Position" });
  if (!(await play.isVisible())) await tone.locator(".name").first().click();
  await expect(play).toBeVisible();
  await expect.poll(() => player.evaluate((audio: HTMLAudioElement) => Math.round(audio.duration))).toBe(20);
  await expect(tone.getByText("0:00 / 0:20")).toBeVisible();
  await position.press("End");
  await expect(tone.getByText("0:19 / 0:20")).toBeVisible();
  expect(await player.evaluate((audio: HTMLAudioElement) => audio.error && `${audio.error.code} ${audio.error.message}`)).toBe(null);
  await position.press("Home");
  const downloading = page.waitForEvent("download");
  await tone.getByRole("link", { name: "Download" }).click();
  expect((await downloading).suggestedFilename()).toBe("tone.wav");
  await expect(tone.getByRole("link", { name: "Original" })).toBeHidden();
  await play.click();
  if (await isPlaying(player)) await expect(tone.getByRole("button", { name: "pause", exact: true })).toBeVisible();
  await tone.locator(".name").first().click();
  await expect(position).toBeHidden();
  expect(await player.evaluate((audio: HTMLAudioElement) => audio.paused)).toBe(true);

  // After a problem, the button tries again.
  await tone.locator(".name").first().click();
  await page.route("**/tone.wav", (route) => route.fulfill({ status: 404, body: "" }));
  await player.evaluate((audio: HTMLAudioElement) => audio.load());
  await expect(tone.getByText("can’t be played")).toBeVisible();
  await page.unroute("**/tone.wav");
  await play.click();
  if (await isPlaying(player)) await expect(tone.getByText("/ 0:20")).toBeVisible();
  expect(await player.evaluate((audio: HTMLAudioElement) => Math.round(audio.duration))).toBe(20);
  await tone.locator(".name").first().click();

  // A video has the same controls, and its picture starts and stops it too.
  const choosing = page.waitForEvent("filechooser");
  await page.getByLabel("Upload files into /", { exact: true }).click();
  await (await choosing).setFiles(join(import.meta.dirname, "fixtures/clip.webm"));
  const film = page.locator('li[data-url="/clip/"]');
  const watch = film.getByRole("button", { name: "play", exact: true });
  await expect(film).toBeVisible();
  if (!(await watch.isVisible())) await film.locator(".name").first().click();
  await expect(film.getByText("0:00 / 0:04")).toBeVisible();
  await expect(film.getByRole("link", { name: "Original" })).toBeHidden();
  const picture = film.locator("video");
  expect(await picture.evaluate((video: HTMLVideoElement) => video.controls)).toBe(false);
  await picture.click();
  await expect.poll(() => picture.evaluate((video: HTMLVideoElement) => video.currentTime)).toBeGreaterThan(0);
  await picture.click();
  expect(await picture.evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);
  await expect(film.getByRole("button", { name: "Full screen" })).toBeVisible();
  // In the dialog too, where the controls stay in view.
  await page.goto(origin + "/clip/?full=clip.webm");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("video")).toBeInViewport();
  await expect(dialog.getByRole("slider", { name: "Position" })).toBeInViewport({ ratio: 1 });

  // In a text that is being written, dragging along its line moves in the sound and not the sound in the text.
  await page.goto(origin + "/another/");
  const text = page.locator('li[data-url="/another/"] [data-search-body][contenteditable]');
  await text.click();
  await page.getByRole("button", { name: "Add an image, video, sound or HTML file" }).click();
  const gallery = page.getByRole("dialog", { name: "Images, videos, sounds and HTML files" });
  await gallery.locator("input[type=file]").setInputFiles({ name: "clip.wav", mimeType: "audio/wav", buffer: silence(20) });
  await expect(gallery).toBeHidden();
  await expect(text.getByText("0:00 / 0:20")).toBeVisible();
  const box = (await text.getByRole("slider", { name: "Position" }).boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  const clip = text.locator("audio");
  await expect.poll(() => clip.evaluate((audio: HTMLAudioElement) => Math.round(audio.currentTime))).toBe(10);
  await text.getByRole("button", { name: "play", exact: true }).click();
  await isPlaying(clip);
}

/** Waits until a sound plays. False where Firefox can't play any because there are no speakers, as on CI. */
async function isPlaying(sound: Locator) {
  const state = () =>
    sound.evaluate(({ paused, currentTime, error }: HTMLAudioElement) => {
      if (error) return error.message === "OnMediaSinkAudioError" ? "no speakers" : error.message;
      return paused ? "paused" : currentTime > 0 ? "playing" : "starting";
    });
  await expect.poll(state).toMatch(/^(playing|no speakers)$/);
  return (await state()) === "playing";
}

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

test("HTML files get their white page only once they are there", async ({ page }) => {
  const gate = Promise.withResolvers<void>();
  await page.route("**/late.html", async (route) => {
    await gate.promise;
    await route.fulfill({ contentType: "text/html", body: "<!doctype html><p>Late" });
  });
  await page.goto(origin + "/");
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.src = "/late.html";
    frame.style.display = "block";
    document.body.appendChild(frame);
  });
  const frame = page.locator('iframe[src="/late.html"]');
  await expect(frame).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  gate.resolve();
  await expect(frame).toHaveCSS("background-color", "rgb(255, 255, 255)");
});
