import { expect, test } from "@playwright/test";

const id = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const p = (n: number, name: string, category: string, extra = {}) => ({
  id: id(n), name, category, imageUrl: "/image-gen/offline-catalog.svg",
  imageVerification: { eligibleForRedesign: true }, ...extra,
});
const products = [
  p(1, "Ivory Linen Sofa", "sofa", { brand: "Oak & Loom", price: 1200, widthIn: 84, depthIn: 36, heightIn: 32,
    styleTags: ["classic"], visualAttributes: { dominantColor: "Ivory", primaryMaterial: "Linen" } }),
  p(2, "Oak Bed", "bed", { brand: "Timber", price: 950, widthIn: 64, depthIn: 82, heightIn: 44, styles: ["coastal"],
    visualAttributes: { dominantColor: "Natural", primaryMaterial: "Oak" } }),
  p(3, "Brass Table Lamp", "lamp", { brand: "Oak & Loom", price: 90, widthIn: 12, depthIn: 12, heightIn: 24, styleTags: ["classic"],
    visualAttributes: { dominantColor: "Brass", primaryMaterial: "Metal" } }),
  p(4, "Hall Runner", "rug"), p(5, "Bookcase", "bookcase"), p(6, "Linen Curtains", "curtain"),
  p(7, "Decorative Vase", "vase"), p(8, "Kitchen Sink", "sink"), p(9, "Remodel Tile", "tile"),
  p(10, "Dining Chair", "chair"), p(11, "Flush Mount", "lamp"), p(12, "Floor Lamp", "lamp"),
  p(13, "Other imported item", "unknown"),
  ...Array.from({ length: 15 }, (_, i) => p(14 + i, `Additional chair ${i + 1}`, "chair")),
];
test("customer catalog filters, room ordering and selections work without any generation request", async ({ page }, testInfo) => {
  const apiCalls: string[] = [];
  await page.route("**/api/**", async r => {
    apiCalls.push(`${r.request().method()} ${new URL(r.request().url()).pathname}`);
    if (r.request().method() === "GET" && new URL(r.request().url()).pathname === "/api/catalog")
      return r.fulfill({ contentType: "application/json", body: JSON.stringify(products) });
    return r.abort();
  });
  await page.route("**/offline-catalog.svg", r => r.fulfill({ contentType: "image/svg+xml",
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" fill="#ddd7c6"/></svg>' }));
  await page.route("**/*", r => new URL(r.request().url()).hostname === "127.0.0.1" ? r.fallback() : r.abort());
  await page.goto("customer/start");
  const catalog = page.getByTestId("customer-catalog");
  const cards = catalog.locator('[data-testid^="card-product-"]');
  const category = (key: string) => page.getByTestId(`chip-category-${key}`);
  const dialog = page.getByTestId("catalog-filter-dialog");
  const openFilters = () => page.getByTestId("button-catalog-filters").click();
  const closeFilters = () => page.getByTestId("button-close-filters").click();
  const reset = async () => {
    if (await dialog.isVisible()) await closeFilters();
    await page.getByTestId("button-reset-filters").click();
  };
  await expect(cards).toHaveCount(testInfo.project.name === "mobile-chromium" ? 6 : 24);
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId("select-filter-color")).not.toBeVisible();
  if (testInfo.project.name === "mobile-chromium") await expect(category("all")).toHaveText("All", { useInnerText: true });
  const searchBox = await page.getByTestId("input-catalog-search").boundingBox();
  const roomBox = await page.getByTestId("select-room-type").boundingBox();
  if (testInfo.project.name === "mobile-chromium") expect(searchBox!.y).toBeGreaterThan(roomBox!.y);
  await expect(cards.first()).toHaveAttribute("data-testid", `card-product-${id(1)}`);
  while (await cards.count() < products.length) await page.getByTestId("button-load-more").click();
  await expect(cards).toHaveCount(products.length);
  await page.getByTestId(`button-product-${id(1)}`).click();
  await expect(page.getByTestId(`button-product-${id(1)}`)).toHaveText("Selected ✓");
  await expect(page.getByTestId("catalog-selection-counter")).toContainText("1 of 12 selected");
  await cards.nth(7).scrollIntoViewIfNeeded();
  const counterBox = await page.getByTestId("catalog-selection-counter").boundingBox();
  expect(counterBox!.y).toBeGreaterThanOrEqual(0);
  expect(counterBox!.y + counterBox!.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  await expect(page.getByTestId(`selected-product-${id(1)}`)).toBeVisible();

  for (const key of ["furniture", "rugs", "lighting", "storage-built-ins", "window-treatments", "decor", "kitchen-bath", "architectural-remodel"])
    await expect(category(key)).toHaveCount(1);
  await category("lighting").click();
  await expect(cards).toHaveCount(3);
  await page.getByTestId("chip-subcategory-table-lamps").click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAttribute("data-testid", `card-product-${id(3)}`);
  await expect(page.getByTestId(`selected-product-${id(1)}`)).toBeVisible();
  await expect(page.getByTestId(`input-placement-${id(1)}`)).toBeVisible();
  await page.getByTestId("input-catalog-search").fill("not in this catalog");
  await expect(page.getByTestId("catalog-empty")).toBeVisible();
  await page.getByTestId("button-empty-reset").click();
  await expect(cards).toHaveCount(testInfo.project.name === "mobile-chromium" ? 6 : 24);
  await expect(category("all")).toHaveAttribute("aria-pressed", "true");

  await page.getByTestId("input-catalog-search").fill("Timber");
  await expect(cards).toHaveCount(1); await expect(cards.first()).toHaveAttribute("data-testid", `card-product-${id(2)}`);
  await reset();
  await openFilters();
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  await page.keyboard.press("Tab");
  expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
  for (const [key, value, expected] of [["color", "Ivory", 1], ["material", "Linen", 1], ["brand", "Oak & Loom", 2], ["style", "classic", 2]] as const) {
    await page.getByTestId(`select-filter-${key}`).selectOption(value); await expect(cards).toHaveCount(expected);
    await page.getByTestId(`select-filter-${key}`).selectOption("all");
  }
  await page.getByTestId("input-filter-maxPrice").fill("100");
  await expect(cards).toHaveCount(1); await expect(cards.first()).toHaveAttribute("data-testid", `card-product-${id(3)}`);
  await reset();
  await openFilters();
  await page.getByTestId("input-filter-minWidthIn").fill("84"); await page.getByTestId("input-filter-maxWidthIn").fill("84");
  await expect(cards).toHaveCount(1); await expect(cards.first()).toHaveAttribute("data-testid", `card-product-${id(1)}`);
  await page.getByTestId("input-filter-maxWidthIn").fill("20");
  await expect(page.getByTestId("error-filter-maxWidthIn")).toBeVisible();
  await reset();

  await openFilters();
  await page.getByTestId("select-filter-color").selectOption("Ivory");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.getByTestId("button-catalog-filters")).toBeFocused();
  await expect(cards).toHaveCount(1);
  await openFilters();
  await expect(page.getByTestId("select-filter-color")).toHaveValue("Ivory");
  expect(await dialog.evaluate(el => el.getBoundingClientRect().width)).toBeLessThanOrEqual(page.viewportSize()!.width);
  await reset();

  await page.getByTestId(`button-remove-selected-${id(1)}`).click();
  await page.getByTestId("select-room-type").selectOption("bedroom");
  await expect(cards.first()).toHaveAttribute("data-testid", `card-product-${id(2)}`);
  await page.getByTestId("select-room-type").selectOption("kitchen");
  await expect(catalog.locator('[data-testid^="chip-category-"]').nth(1)).toHaveAttribute("data-testid", "chip-category-kitchen-bath");
  // Selected change categories sort matching products first; kitchen defaults include lighting.
  await expect(cards.first()).toHaveAttribute("data-testid", `card-product-${id(3)}`);
  await expect(page.getByTestId(`card-product-${id(8)}`)).toBeVisible();
  await page.getByTestId("select-room-type").selectOption("bathroom");
  await expect(page.getByTestId("select-room-type")).toHaveValue("bathroom");
  await category("architectural-remodel").click();
  await expect(cards).toHaveCount(1);
  await expect(page.getByTestId(`selected-product-${id(1)}`)).toHaveCount(0);
  await category("all").click();
  await expect(cards).toHaveCount(testInfo.project.name === "mobile-chromium" ? 6 : 24);
  while (await cards.count() < products.length) await page.getByTestId("button-load-more").click();
  await expect(cards).toHaveCount(products.length);
  if (testInfo.project.name === "mobile-chromium") {
    for (const width of [375, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(category("all")).toHaveText("All", { useInnerText: true });
      const chipRow = page.getByTestId("catalog-categories");
      const rightGutter = await chipRow.evaluate(el => ({
        padding: parseFloat(getComputedStyle(el).paddingRight),
        border: parseFloat(getComputedStyle(el).borderRightWidth),
      }));
      expect(rightGutter.padding).toBeGreaterThanOrEqual(14);
      expect(rightGutter.border).toBeGreaterThanOrEqual(12);
      await chipRow.evaluate(el => { el.scrollLeft = el.scrollWidth; });
      const rowBounds = await chipRow.boundingBox();
      const lastChip = await chipRow.locator("button").last().boundingBox();
      expect(rowBounds!.x + rowBounds!.width - lastChip!.x - lastChip!.width).toBeGreaterThanOrEqual(24);
      await chipRow.evaluate(el => { el.scrollLeft = 0; });
      await catalog.evaluate(el => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 16));
      const initialSpacing = await catalog.evaluate(el => {
        const pill = el.querySelector(".cc-counter")!.getBoundingClientRect();
        const firstCard = el.querySelector(".cs-prod")!.getBoundingClientRect();
        return firstCard.top - pill.bottom;
      });
      expect(initialSpacing).toBeGreaterThanOrEqual(16);
      await cards.nth(7).scrollIntoViewIfNeeded();
      const safeSticky = await catalog.evaluate(el => {
        const bar = el.querySelector(".cc-sticky")!;
        const pill = el.querySelector(".cc-counter")!.getBoundingClientRect();
        const bounds = bar.getBoundingClientRect();
        const hit = document.elementFromPoint(pill.x + pill.width / 2, pill.y + pill.height / 2);
        return { top: pill.top, bottom: pill.bottom, background: getComputedStyle(bar).backgroundColor,
          gap: bounds.bottom - pill.bottom, productUnderCounter: !!hit?.closest(".cs-prod") };
      });
      expect(safeSticky.top).toBeGreaterThanOrEqual(0);
      expect(safeSticky.bottom).toBeLessThanOrEqual(844);
      expect(safeSticky.gap).toBeGreaterThanOrEqual(16);
      expect(safeSticky.background).toBe("rgb(251, 248, 239)");
      expect(safeSticky.productUnderCounter).toBe(false);
      await openFilters();
      await expect(dialog).toBeVisible();
      const bounds = await dialog.boundingBox();
      expect(bounds!.width).toBeLessThanOrEqual(width);
      expect(bounds!.y + bounds!.height).toBeCloseTo(844, 0);
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");
      await page.getByTestId("button-close-filters").focus();
      await page.keyboard.press("Shift+Tab");
      await expect(page.getByTestId("button-show-results")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByTestId("button-close-filters")).toBeFocused();
      await page.getByTestId("input-filter-maxHeightIn").scrollIntoViewIfNeeded();
      const footer = await page.getByTestId("button-show-results").boundingBox();
      expect(footer!.y + footer!.height).toBeLessThanOrEqual(844);
      await page.getByTestId("button-show-results").click();
      await expect(dialog).not.toBeVisible();
      await expect(page.getByTestId("button-catalog-filters")).toBeFocused();
      expect(await page.evaluate(() => document.body.style.overflow)).not.toBe("hidden");
      await openFilters();
      await page.mouse.click(2, 2);
      await expect(dialog).not.toBeVisible();
    }
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2)).toBe(true);
  expect(apiCalls).toEqual(["GET /api/catalog"]);
});