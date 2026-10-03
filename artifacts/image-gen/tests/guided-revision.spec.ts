import { test, expect, type Page } from "@playwright/test";
import Module, { createRequire } from "node:module";
import path from "node:path";

const apiRoot = path.resolve(import.meta.dirname, "../../api-server");
const { build } = createRequire(path.join(apiRoot, "package.json"))("esbuild");
async function fixture() {
  const output = await build({ stdin: { contents: "export {offlineGuidedRevision} from './src/lib/guidedRevision.fixture.ts';", resolveDir: apiRoot },
    bundle: true, platform: "node", format: "cjs", packages: "external", write: false, logLevel: "silent",
    alias: { "@workspace/catalog-browser": path.resolve(apiRoot, "../../lib/catalog-browser/src/index.ts") } });
  const filename = path.join(apiRoot, "offline-guided-browser.cjs"), mod = new Module(filename);
  mod.filename = filename; mod.paths = Module._nodeModulePaths(apiRoot);
  mod._compile(output.outputFiles[0].text, filename);
  return mod.exports.offlineGuidedRevision();
}
async function mark(page: Page) {
  const pick = page.getByTestId("guided-region");
  await pick.scrollIntoViewIfNeeded();
  const b = await pick.boundingBox(); if (!b) throw new Error("Missing region picker");
  await page.mouse.move(b.x + b.width * .1, b.y + b.height * .2);
  await page.mouse.down(); await page.mouse.move(b.x + b.width * .5, b.y + b.height * .5); await page.mouse.up();
}

test("guided changes: exact catalog alternatives, provider-free preparation, one explicit simulated attempt and retained history", async ({ page }, info) => {
  const f = await fixture(), id = f.status.id, prefix = `/api/image-gen/drafts/${id}`;
  // RoomAnalysisReview consumes the full observations shape. Keep this offline fixture
  // compatible with that UI contract without changing application code or live data.
  Object.assign(f.status.roomAnalysis.observations, {
    visibleWalls: [], doorsAndOpenings: [], windows: [], existingFurniture: [],
    circulationPaths: [], ceilingFixtures: [], unknowns: [], focalArea: { description: "Living room" },
    ceilingGeometry: { shape: "flat" },
  });
  f.files.set("state.json", Buffer.from(JSON.stringify(f.status)));
  let forbidden = 0, prepareCount = 0, paidCount = 0, failPaid = false;
  const origin = `http://127.0.0.1:${process.env.PW_PORT ?? 4174}`;
  await page.route("**/*", route => {
    if (new URL(route.request().url()).origin !== origin) return route.abort();
    return route.continue();
  });
  await page.addInitScript(({ id }) => {
    localStorage.setItem("north-neighbor.customer.saved-projects", JSON.stringify([{ id, token: "offline", name: "Offline revision example", createdAt: "2026-10-03T16:53:10Z" }]));
    localStorage.setItem("north-neighbor.customer.last-project", id);
  }, { id });
  await page.route("**/api/**", async route => {
    const r = route.request(), url = new URL(r.url()), action = url.pathname.slice(prefix.length);
    if (url.pathname === "/api/catalog") return route.fulfill({ json: [] });
    if (!url.pathname.startsWith(prefix)) { forbidden++; return route.fulfill({ status: 500, json: { error: "Live endpoint forbidden" } }); }
    try {
      if (r.method() === "GET") {
        if (!action) return route.fulfill({ json: f.status });
        if (action === "/resume") return route.fulfill({ json: { state: f.status, token: "offline", resumeToken: `12345.${"a".repeat(64)}` } });
        if (action === "/finds") return route.fulfill({ json: [] });
        if (action === "/review") return route.fulfill({ json: await f.service.getReview(id) });
        if (action.startsWith("/revision-options/")) return route.fulfill({ json: await f.service.getRevisionOptions(id, decodeURIComponent(action.split("/").pop()!)) });
        if (action.startsWith("/assets/")) return route.fulfill({ contentType: "image/png", body: f.files.get(action.slice(8)) });
      }
      if (r.method() === "POST") {
        const body = r.postDataJSON();
        if (action === "/prepare-revision") { prepareCount++; return route.fulfill({ json: await f.service.prepareRevision(id, body) }); }
        if (action === "/approve") return route.fulfill({ json: await f.service.approveRevision(id, body.revisionId) });
        if (action === "/revise") {
          paidCount++;
          expect(r.headers()["x-draft-intent"]).toBe("one-paid-revision"); expect(body.arrangementAccepted).toBe(true);
          if (failPaid) { failPaid = false; return route.abort("failed"); }
          const claimed = await f.service.claimRevision(id, body);
          await f.service.runRevision(id, claimed.revisions.at(-1).id); // mocked renderer only
          return route.fulfill({ json: await f.service.getReview(id) });
        }
      }
      forbidden++; return route.fulfill({ status: 500, json: { error: "Unexpected live or mutating endpoint" } });
    } catch (e) { return route.fulfill({ status: 422, json: { error: (e as Error).message } }); }
  });
  await page.goto("customer");
  await page.getByTestId("button-select-draft-1").click();
  const modal = page.getByTestId("dialog-guided-revision");
  await expect(modal).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const dialog = document.querySelector('[data-testid="dialog-guided-revision"]');
    return !!dialog?.contains(document.activeElement);
  })).toBe(true);
  await expect(modal).toContainText("What would you like to change?");
  await expect(page.getByTestId("select-guided-product")).toBeVisible();
  await modal.screenshot({ path: info.outputPath("01-request-changes-modal.png") });
  await page.getByTestId("chip-category-lighting").click();
  await page.getByTestId("select-guided-product").selectOption("light");
  await expect(page.getByTestId("chip-action-smaller")).toHaveCount(0);
  await expect(page.getByTestId("chip-action-larger")).toHaveCount(0);
  await modal.screenshot({ path: info.outputPath("02-fixed-chandelier-options.png") });
  await page.getByTestId("chip-category-furniture").click();
  await page.getByTestId("select-guided-product").selectOption("sofa");
  await page.getByTestId("chip-action-color").click();
  await page.getByTestId("select-replacement").selectOption("dark-sofa");
  await page.getByTestId("input-guided-text").fill("Keep the existing upholstery texture.");
  await mark(page);
  await page.getByTestId("button-add-change").click();
  await page.getByTestId("chip-category-rug").click();
  await page.getByTestId("select-guided-product").selectOption("rug");
  await page.getByTestId("chip-action-larger").click();
  await page.getByTestId("select-replacement").selectOption("large-rug");
  await modal.screenshot({ path: info.outputPath("03-rug-specific-options.png") });
  await mark(page); await page.getByTestId("button-add-change").click();
  await page.getByTestId("button-guided-review").click();
  const summary = page.getByTestId("panel-change-summary");
  await expect(summary).toContainText("darker beige"); await expect(summary).toContainText("6 × 9");
  await expect(summary).toContainText("Keep the existing upholstery texture.");
  await expect(summary).toContainText("Fixed Iron Chandelier: keep unchanged");
  await expect(summary).toContainText("Private Find Cabinet: keep unchanged");
  await modal.screenshot({ path: info.outputPath("04-change-summary.png") });
  expect(paidCount).toBe(0); expect(f.renderCalls()).toBe(0);
  await page.getByTestId("button-back-to-edit").click();
  await expect(page.getByTestId("list-queued-changes")).toContainText("darker beige");
  await expect(page.getByTestId("list-queued-changes")).toContainText("Keep the existing upholstery texture.");
  await page.getByTestId("button-guided-review").click();
  await page.getByTestId("button-prepare-revision").click();
  await expect(modal).not.toBeVisible();
  const arrangement = page.getByTestId("panel-arrangement-review");
  await expect(page.getByTestId("list-arrangement-products")).toContainText("Sofa — darker beige (requested change)");
  await expect(page.getByTestId("list-arrangement-products")).toContainText("Stripe Rug — 6 × 9 (requested change)");
  await expect(page.getByTestId("list-arrangement-products")).toContainText("Fixed Iron Chandelier (unchanged)");
  await expect(arrangement).toContainText("measured footprint fits");
  await expect(arrangement).toContainText("Fixed Iron Chandelier: keep unchanged");
  await expect(page.getByTestId("button-create-revision")).toBeDisabled();
  expect(prepareCount).toBe(1); expect(paidCount).toBe(0); expect(f.renderCalls()).toBe(0);
  await arrangement.screenshot({ path: info.outputPath("05-revised-arrangement-review.png") });
  await page.reload();
  await expect(page.getByTestId("panel-arrangement-review")).toContainText("6 × 9");
  await expect(modal).not.toBeVisible();
  await page.getByTestId("check-arrangement-reviewed").check();
  failPaid = true;
  await page.getByTestId("button-create-revision").click();
  await expect(page.getByTestId("panel-ambiguous")).toBeVisible();
  await expect(page.getByTestId("button-create-revision")).toBeDisabled();
  expect(f.renderCalls()).toBe(0);
  await page.getByTestId("button-recheck-status").click();
  await page.getByTestId("button-create-revision").dblclick();
  await expect(page.getByText("Draft 2", { exact: true })).toBeVisible();
  expect(paidCount).toBe(2); expect(f.renderCalls()).toBe(1);
  await page.getByTestId("button-select-draft-1").click();
  await expect(modal).toBeVisible(); await page.keyboard.press("Escape");
  await expect(page.getByTestId("button-select-draft-1")).toBeFocused();
  await expect(page.getByTestId("text-request-consumed")).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByTestId("link-download-draft-1").click();
  expect((await download).suggestedFilename()).toBe("draft-1.png");
  await page.getByTestId("panel-draft-review").screenshot({ path: info.outputPath("06-draft-history.png") });
  const review = await f.service.getReview(id), second = review.revisions[1].id;
  await page.getByTestId(`button-select-${second}`).click();
  await expect(modal).toBeVisible();
  await page.getByTestId("chip-category-furniture").click();
  await page.getByTestId("select-guided-product").selectOption("dark-sofa");
  await expect(page.getByTestId("select-guided-product")).not.toContainText("light beige");
  await page.keyboard.press("Escape");
  expect(forbidden).toBe(0);
});