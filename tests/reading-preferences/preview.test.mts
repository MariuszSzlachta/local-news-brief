import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import type { Page } from "playwright";
import type { BriefSizeCatalog } from "@/shared/core/reading-preferences/brief-size/brief-size.contract";

type SizeId = BriefSizeCatalog["defaultId"];
const origin = process.env["PREVIEW_ORIGIN"];
if (!origin) {
  throw new Error("PREVIEW_ORIGIN is required");
}
const originUrl = new URL(origin);
if (originUrl.protocol !== "http:" || originUrl.hostname !== "127.0.0.1" || !originUrl.port || originUrl.origin !== origin || originUrl.username || originUrl.password) {
  throw new Error("PREVIEW_ORIGIN must be a loopback HTTP origin with an explicit port");
}
const route = `${origin}/rozmiar-briefu`;
const examples: Record<SizeId, string> = {
  XS: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes.",
  S: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances.",
  M: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances. Trees line the paths leading to the bridge. Cyclists will also be able to use the bridge. The city says the opening will take place at ten o'clock.",
  L: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances. Trees line the paths leading to the bridge. Cyclists will also be able to use the bridge. The city says the opening will take place at ten o'clock. A guided walk will accompany the opening. Participants will learn the history of both riverbanks. The walk will be free.",
  XL: "The city will open a footbridge over the river on Saturday. It will connect the train station to the park. The walk between them will take five minutes. Gentle ramps lead up to both ends of the bridge. Lights in the railings will illuminate the bridge at night. Benches sit near the entrances. Trees line the paths leading to the bridge. Cyclists will also be able to use the bridge. The city says the opening will take place at ten o'clock. A guided walk will accompany the opening. Participants will learn the history of both riverbanks. The walk will be free. Construction took two years. The city funded the project from its budget. After opening, the area around the bridge will be accessible around the clock.",
};

const checkSelection = async (page: Page, id: SizeId): Promise<void> => {
  const article = page.getByRole("article", { name: "New footbridge over the river" });
  await article.getByText(examples[id], { exact: true }).waitFor();
  assert.equal(await article.getByText(`Version ${id}`, { exact: true }).count(), 1);
  assert.equal(await page.getByRole("radio", { name: id, exact: true }).isChecked(), true);
  assert.equal(await page.getByRole("radio", { checked: true }).count(), 1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
};

const storageSnapshot = async (page: Page): Promise<{ local: [string, string][]; session: [string, string][] }> => page.evaluate(() => ({
  local: Object.entries(localStorage).toSorted(([left], [right]) => left.localeCompare(right)),
  session: Object.entries(sessionStorage).toSorted(([left], [right]) => left.localeCompare(right)),
}));

void test("renders before hydration", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ javaScriptEnabled: false });
  t.after(() => context.close());
  const page = await context.newPage();
  const response = await page.goto(`${route}?size=XL`);
  assert.equal(response?.status(), 200);
  const heading = page.getByRole("heading", { name: "Brief length", level: 1 });
  assert.equal(await heading.evaluate((element) => element.closest("[lang]")?.getAttribute("lang")), "en");
  assert.equal(await page.getByText("Fictional example", { exact: true }).count(), 1);
  await checkSelection(page, "M");
});

void test("compares all sizes", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(route);
  await checkSelection(page, "M");
  page.on("request", (request) => assert.fail(`Unexpected request: ${request.url()}`));
  const initialUrl = page.url();
  await page.getByRole("radio", { name: "XS", exact: true }).click();
  assert.equal(await page.getByRole("radio", { name: "XS", exact: true }).isChecked(), true);
  for (const id of ["XS", "S", "M", "L", "XL"] satisfies SizeId[]) {
    await checkSelection(page, id);
    assert.equal(await page.getByRole("radio", { name: id, exact: true }).evaluate((element) => element === document.activeElement), true);
    if (id !== "XL") {
      await page.keyboard.press("ArrowRight");
    }
  }
  assert.equal(page.url(), initialUrl);
});

void test("resets on reload", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  t.after(() => context.close());
  const page = await context.newPage();
  await page.goto(route);
  const initialUrl = page.url();
  await page.getByRole("radio", { name: "XL", exact: true }).check();
  await checkSelection(page, "XL");
  assert.equal(page.url(), initialUrl);
  await page.reload();
  assert.equal(await page.getByRole("radio", { name: "M", exact: true }).isChecked(), true);
  await checkSelection(page, "M");
  await page.getByRole("radio", { name: "S", exact: true }).check();
  await checkSelection(page, "S");
  assert.equal(page.url(), initialUrl);
});

void test("isolates tabs", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  t.after(() => context.close());
  const first = await context.newPage();
  await first.goto(route);
  const beforeCookies = await context.cookies();
  const beforeStorage = await storageSnapshot(first);
  await first.getByRole("radio", { name: "XS", exact: true }).check();
  await checkSelection(first, "XS");
  const second = await context.newPage();
  await second.goto(route);
  await checkSelection(second, "M");
  await checkSelection(first, "XS");
  assert.deepEqual(await context.cookies(), beforeCookies);
  assert.deepEqual(await storageSnapshot(first), beforeStorage);
  assert.deepEqual(await storageSnapshot(second), beforeStorage);
});
