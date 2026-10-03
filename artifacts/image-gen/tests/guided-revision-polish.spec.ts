import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { mkdir } from "node:fs/promises";
import { offlineGuidedFixture } from "./offlineGuidedFixture";

async function mark(page: Page) {
  const pick = page.getByTestId("guided-region");
  await pick.scrollIntoViewIfNeeded();
  const b = await pick.boundingBox(); if (!b) throw new Error("Missing region picker");
  await page.mouse.move(b.x + b.width * .1, b.y + b.height * .2);
  await page.mouse.down(); await page.mouse.move(b.x + b.width * .5, b.y + b.height * .5); await page.mouse.up();
}
test("customer polish: readable summaries and details, unchanged guards, and retained history without any render", async ({ page }, info) => {
  const f = await offlineGuidedFixture(), id = f.status.id, prefix = `/api/image-gen/drafts/${id}`;
  const origin = `http://127.0.0.1:${process.env.PW_PORT ?? 4174}`;
  const shots = path.resolve(import.meta.dirname, "../../../screenshots/guided-polish", info.project.name.includes("mobile") ? "mobile" : "desktop");
  await mkdir(shots, { recursive: true });
  let unexpected = 0, prepares = 0;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.addInitScript(({ id }) => {
    localStorage.setItem("north-neighbor.customer.saved-projects", JSON.stringify([{ id, token: "offline", name: "Offline polish example", createdAt: "2026-10-03T16:53:10Z" }]));
    localStorage.setItem("north-neighbor.customer.last-project", id);
  }, { id });
  await page.route("**/api/**", async route => {
    const req = route.request(), url = new URL(req.url()), action = url.pathname.slice(prefix.length);
    if (req.method() === "GET" && url.pathname === "/api/catalog") return route.fulfill({ json: [] });
    if (url.pathname.startsWith(prefix)) {
      if (req.method() === "GET") {
        if (!action) return route.fulfill({ json: f.status });
        if (action === "/resume") return route.fulfill({ json: { state: f.status, token: "offline", resumeToken: `12345.${"a".repeat(64)}` } });
        if (action === "/finds") return route.fulfill({ json: [] });
        if (action === "/review") return route.fulfill({ json: await f.service.getReview(id) });
        if (action.startsWith("/revision-options/")) return route.fulfill({ json: await f.service.getRevisionOptions(id, decodeURIComponent(action.split("/").pop()!)) });
        if (action.startsWith("/assets/")) return route.fulfill({ contentType: "image/png", body: f.files.get(action.slice(8)) });
      }
      if (req.method() === "POST" && action === "/prepare-revision") {
        const body = req.postDataJSON();
        expect(body.changes.map((c: { category: string }) => c.category)).toEqual(["Furniture", "Rug"]);
        prepares++;
        return route.fulfill({ json: await f.service.prepareRevision(id, body) });
      }
    }
    unexpected++; return route.fulfill({ status: 500, json: { error: "All live or render requests are forbidden in this test" } });
  });
  await page.goto("customer");
  const history = page.getByTestId("panel-draft-review");
  await expect(history.getByRole("heading", { name: "Your room designs", exact: true })).toBeVisible();
  await page.getByTestId("button-select-draft-1").click();
  const modal = page.getByTestId("dialog-guided-revision");
  for (const name of ["Furniture", "Rug", "Lighting", "Storage", "Layout", "Color / finish", "Something else"])
    await expect(modal.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(page.getByTestId("button-guided-review")).toHaveText("Review changes");
  await modal.screenshot({ path: path.join(shots, "01-request-changes.png") });
  await modal.getByRole("button", { name: "Lighting", exact: true }).click();
  await page.getByTestId("select-guided-product").selectOption("light");
  await expect(page.getByTestId("chip-action-smaller")).toHaveCount(0);
  await expect(page.getByTestId("chip-action-larger")).toHaveCount(0);
  await expect(modal.getByRole("button", { name: "Another change", exact: true })).toBeVisible();
  await expect(modal).toContainText("We’ll only show options that work for this item.");
  await expect(page.getByTestId("button-add-change")).toHaveText("Add change");
  await modal.screenshot({ path: path.join(shots, "02-item-options.png") });
  await modal.getByRole("button", { name: "Furniture", exact: true }).click();
  await page.getByTestId("select-guided-product").selectOption("sofa");
  await page.getByTestId("chip-action-color").click();
  await page.getByTestId("select-replacement").selectOption("dark-sofa");
  await page.getByTestId("input-guided-text").fill("Keep the existing upholstery texture.");
  await mark(page); await page.getByTestId("button-add-change").click();
  await modal.getByRole("button", { name: "Rug", exact: true }).click();
  await page.getByTestId("select-guided-product").selectOption("rug");
  await page.getByTestId("chip-action-larger").click();
  await page.getByTestId("select-replacement").selectOption("large-rug");
  await mark(page); await page.getByTestId("button-add-change").click();
  await page.getByTestId("button-guided-review").click();
  const summary = page.getByTestId("panel-change-summary");
  for (const text of ["Your changes", "Sofa: darker beige", "Keep the existing upholstery texture.", "Rug: larger size, 6’ × 9’", "Chandelier: no change", "Cabinet: no change",
    "Your room stays the same. Only the changes listed above will be updated."]) await expect(summary).toContainText(text);
  expect(await summary.innerText()).not.toMatch(/replacement target|zone IDs|pixel|catalog assembly|unverified footprint|Fixed Iron|Private Find/);
  await modal.screenshot({ path: path.join(shots, "03-your-changes.png") });
  await page.getByTestId("button-prepare-revision").click();
  await expect(modal).not.toBeVisible();
  const arrangement = page.getByTestId("panel-arrangement-review");
  const details = page.getByTestId("details-arrangement");
  for (const text of ["What’s changing", "Staying the same", "Fit check", "Rug size fits the measured area", "Sofa fit still needs confirmation",
    "Room layout and architecture", "Nothing has been rendered yet. Review these changes before creating the revised image."])
    await expect(arrangement).toContainText(text);
  expect(await arrangement.innerText()).not.toMatch(/Zone:|Facing:|in W|pixel|unverified|Keep the exact|Fixed Iron|Private Find/);
  await expect(details).not.toHaveAttribute("open", "");
  await expect(page.getByTestId("button-create-revision")).toBeDisabled();
  await expect(page.getByTestId("check-arrangement-reviewed")).not.toBeChecked();
  await arrangement.screenshot({ path: path.join(shots, "04-arrangement-review.png") });
  await details.getByText("View details", { exact: true }).click();
  await expect(details).toHaveAttribute("open", "");
  await expect(details).toContainText("96in W");
  await expect(details).toContainText("overall circulation is not verified");
  await details.getByText("View details", { exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "I’ve reviewed these changes and I’m ready to create the revised image.", exact: true })).toBeVisible();
  await page.getByTestId("check-arrangement-reviewed").check();
  await expect(page.getByTestId("button-create-revision")).toBeEnabled(); // Never click: no render, even simulated.
  await page.reload();
  await expect(page.getByTestId("check-arrangement-reviewed")).not.toBeChecked();
  await expect(page.getByTestId("button-create-revision")).toBeDisabled();
  await expect(page.getByTestId("details-arrangement")).not.toHaveAttribute("open", "");
  expect(prepares).toBe(1); expect(f.renderCalls()).toBe(0);
  // Seed historical display data only, directly into the isolated Map. No renderer or claim.
  const review = await f.service.getReview(id), pa = review.requests[0].preparedArrangement;
  f.files.set("offline-draft-2.png", f.files.get("draft.png"));
  review.revisions.push({ ...review.revisions[0], id: "offline-draft-2", number: 2, approved: false,
    correctionSetId: review.currentRequestId, baseRevisionId: "draft-1", assetName: "offline-draft-2.png", productIds: pa.products.map((p: { productId: string }) => p.productId) });
  review.version++;
  f.files.set("review-state.json", Buffer.from(JSON.stringify(review)));
  await page.reload();
  const second = page.getByTestId("revision-offline-draft-2");
  await expect(second).toContainText("Draft 2");
  const lines = page.getByTestId("list-draft-changes-offline-draft-2");
  await expect(lines).toContainText("Sofa: darker beige"); await expect(lines).toContainText("Rug: 6’ × 9’");
  await expect(lines).not.toContainText("Chandelier"); await expect(lines).not.toContainText("Cabinet");
  await expect(page.getByTestId("revision-draft-1")).toBeVisible();
  await expect(page.getByTestId("link-download-draft-1")).toBeVisible();
  await expect(page.getByTestId("link-download-offline-draft-2")).toBeVisible();
  if (info.project.name.includes("mobile")) {
    expect(await history.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(false);
    const original = await page.getByTestId("img-review-original").boundingBox(), first = await page.getByTestId("revision-draft-1").boundingBox(), next = await second.boundingBox();
    expect(original && first && next && original.y < first.y && first.y < next.y).toBeTruthy();
  }
  await history.screenshot({ path: path.join(shots, "05-your-room-designs.png") });
  const download = page.waitForEvent("download");
  await page.getByTestId("link-download-draft-1").click();
  expect((await download).suggestedFilename()).toBe("draft-1.png");
  expect(unexpected).toBe(0); expect(f.renderCalls()).toBe(0);
});