import { test, expect } from "@playwright/test";
import Module, { createRequire } from "node:module";
import path from "node:path";

// Exercise real review service logic with an in-memory store and mocked renderer.
const apiRoot = path.resolve(import.meta.dirname, "../../api-server");
const { build } = createRequire(path.join(apiRoot, "package.json"))("esbuild");
async function fixture() {
  const output = await build({ stdin: { contents: "export {offlineDraftReview} from './src/lib/draftReview.fixture.ts';",
    resolveDir: apiRoot }, bundle: true, platform: "node", format: "cjs", packages: "external", write: false, logLevel: "silent" });
  const m: any = new Module(path.join(apiRoot, "offline-review.cjs"));
  m.filename = path.join(apiRoot, "offline-review.cjs"); m.paths = (Module as any)._nodeModulePaths(apiRoot);
  m._compile(output.outputFiles[0].text, m.filename);
  return m.exports.offlineDraftReview();
}
test("approve, save, explicitly revise, download and reopen history without live providers", async ({ page }, testInfo) => {
  const f = await fixture(), id = f.status.id;
  let forbidden = 0, paidIntents = 0, savedBodies: any[] = [], failSave = false, externalRequests: string[] = [];
  const localOrigin = `http://127.0.0.1:${process.env.PW_PORT ?? 4174}`;
  await page.route("**/*", async route => {
    if (new URL(route.request().url()).origin !== localOrigin) {
      externalRequests.push(route.request().url()); return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript(id => localStorage.setItem("image-gen.draft.ref", JSON.stringify({ id, token: "offline" })), id);
  await page.route("**/api/**", async route => {
    const req = route.request(), u = new URL(req.url());
    if (u.pathname.endsWith("/catalog")) return route.fulfill({ json: [] });
    const prefix = `/api/image-gen/drafts/${id}`;
    if (!u.pathname.startsWith(prefix)) { forbidden++; return route.fulfill({ status: 500, json: { error: "Forbidden live endpoint" } }); }
    const action = u.pathname.slice(prefix.length);
    try {
      if (req.method() === "GET") {
        if (!action) return route.fulfill({ json: f.status });
        if (action === "/review") return route.fulfill({ json: await f.service.getReview(id) });
        if (action.startsWith("/assets/")) return route.fulfill({ contentType: "image/png", body: f.files.get(action.slice(8)) });
      }
      const body = req.postDataJSON();
      if (action === "/approve") return route.fulfill({ json: await f.service.approveRevision(id, body.revisionId) });
      if (action === "/corrections") {
        if (failSave) { failSave = false; return route.fulfill({ status: 409, json: { error: "Injected offline save failure" } }); }
        savedBodies.push(body); return route.fulfill({ json: await f.service.saveCorrections(id, body) });
      }
      if (action === "/revise") {
        expect(req.headers()["x-draft-intent"]).toBe("one-paid-revision"); paidIntents++;
        const r = await f.service.claimRevision(id, body);
        await f.service.runRevision(id, r.revisions.at(-1).id);
        return route.fulfill({ status: 202, json: await f.service.getReview(id) });
      }
      forbidden++; return route.fulfill({ status: 500, json: { error: "Original analysis/prepare/execute forbidden" } });
    } catch (e) { return route.fulfill({ status: 409, json: { error: String(e) } }); }
  });
  await page.goto("./?draft=1");
  await expect(page.getByRole("heading", { name: "Review this draft" })).toBeVisible();
  await expect(page.getByTestId("revision-draft-1")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("post-render-review-initial.png"), fullPage: true });
  const download = page.waitForEvent("download"); await page.getByTestId("link-download-draft-1").click();
  expect((await download).suggestedFilename()).toBe("draft-1.png");
  await page.getByTestId("button-approve-draft-1").click();
  await expect(page.getByTestId("button-approve-draft-1")).toHaveText("Approved");
  expect(f.renderCalls()).toBe(0);
  await page.getByTestId("button-select-draft-1").click();
  await page.getByTestId("button-add-correction").click();
  const row = page.locator('[data-testid^="correction-row-"]').first();
  await expect(row.getByTestId("select-kind-0").locator("option")).toHaveCount(8);
  expect(await row.getByTestId("select-kind-0").locator("option").allTextContents()).toEqual([
    "Move an item to a different spot", "Resize and reposition an item", "Remove an item",
    "Restore an item that was changed or removed", "This is the wrong product",
    "Change which way an item faces", "Item looks too big or too small", "Something else",
  ]);
  await expect(row.getByTestId("check-architecture-0")).not.toBeChecked();
  await row.getByRole("combobox").nth(1).selectOption("cabinet");
  await row.getByRole("textbox").fill("Move Cameron farther left and make it slightly narrower.");
  await row.getByRole("button", { name: /Draw region|Adjust marked area/ }).click();
  const region = page.locator('[data-testid^="region-"]').filter({ has: page.locator("img") }).first();
  await region.scrollIntoViewIfNeeded();
  const box = await region.boundingBox(); if (!box) throw new Error("Region picker missing");
  await page.mouse.move(box.x + box.width * .1, box.y + box.height * .1);
  await page.mouse.down(); await page.mouse.move(box.x + box.width * .5, box.y + box.height * .5); await page.mouse.up();
  await expect(page.getByTestId("button-save-corrections")).toBeEnabled();
  expect(f.renderCalls()).toBe(0);
  failSave = true; await page.getByTestId("button-save-corrections").click();
  await expect(page.getByTestId("text-review-action-error")).toContainText("Injected offline");
  await expect(row.getByRole("textbox")).toHaveValue("Move Cameron farther left and make it slightly narrower.");
  await page.getByTestId("button-save-corrections").click();
  await expect(page.getByTestId("panel-requested-changes")).toContainText("Keep Radley unchanged");
  await expect(page.getByTestId("panel-requested-changes")).toContainText("Keep Stripe Rug unchanged");
  await expect(page.getByTestId("panel-requested-changes")).toContainText("Keep Lucca unchanged");
  expect(savedBodies[0].corrections[0].productId).toBe("cabinet");
  expect(savedBodies[0].corrections[0].architectureChange).toBe(false);
  expect(f.renderCalls()).toBe(0);
  await page.reload(); await page.getByTestId("button-select-draft-1").click();
  await expect(page.getByTestId("panel-requested-changes")).toContainText("Move Cameron");
  await expect(page.getByTestId("button-create-revision")).toBeEnabled();
  await page.getByTestId("button-create-revision").click();
  await expect(page.getByText("Draft 2", { exact: true })).toBeVisible();
  expect(f.renderCalls()).toBe(1); expect(paidIntents).toBe(1);
  await page.getByTestId("button-select-draft-1").click();
  await expect(page.getByTestId("text-request-consumed")).toBeVisible();
  await expect(page.getByTestId("button-create-revision")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("post-render-review-revision-history.png"), fullPage: true });
  const r = await f.service.getReview(id), second = r.revisions[1].id;
  await page.getByTestId(`button-approve-${second}`).click();
  await expect(page.getByTestId(`button-approve-${second}`)).toHaveText("Approved");
  await page.reload(); await expect(page.getByTestId(`button-approve-${second}`)).toHaveText("Approved");
  await expect(page.getByTestId("revision-draft-1")).toBeVisible();
  await page.getByTestId("button-select-draft-1").click();
  await expect(page.getByTestId("text-request-consumed")).toBeVisible();
  expect(f.renderCalls()).toBe(1); expect(paidIntents).toBe(1); expect(forbidden).toBe(0);
  await page.goto("./");
  await expect(page.getByTestId("panel-sectional-review")).toBeVisible();
  await expect(page.getByText("Read-only evidence. These links do not approve the draft.")).toBeVisible();
  expect(forbidden).toBe(0);
  expect(externalRequests.every(url => url.startsWith("https://fonts.googleapis.com/css2?"))).toBe(true);
});