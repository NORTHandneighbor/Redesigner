import { expect, test } from "@playwright/test";

const catalog = [
  { id: "20000000-0000-4000-8000-000000000001", name: "Ivory Linen Sofa", category: "sofa",
    imageUrl: "/image-gen/offline-catalog.svg", imageVerification: { eligibleForRedesign: true } },
];

test("customer start no longer asks shoppers to pick catalog products", async ({ page }) => {
  const apiCalls: string[] = [];
  await page.route("**/api/**", async r => {
    apiCalls.push(`${r.request().method()} ${new URL(r.request().url()).pathname}`);
    if (r.request().method() === "GET" && new URL(r.request().url()).pathname === "/api/catalog")
      return r.fulfill({ contentType: "application/json", body: JSON.stringify(catalog) });
    return r.abort();
  });
  await page.goto("customer/start");
  await expect(page.getByTestId("input-room-photo")).toBeVisible();
  await expect(page.getByTestId("select-room-type")).toBeVisible();
  await expect(page.getByTestId("customer-keep-categories")).toBeVisible();
  await expect(page.getByTestId("button-generate-redesign")).toBeVisible();
  await expect(page.getByTestId("customer-catalog")).toHaveCount(0);
  await expect(page.getByTestId("input-catalog-search")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /Choose products/ })).toHaveCount(0);
  await expect(page.getByTestId("input-room-width")).toHaveCount(0);
  await expect(page.getByTestId("input-architecture-request")).toHaveCount(0);
  expect(apiCalls).toEqual(["GET /api/catalog"]);
});
