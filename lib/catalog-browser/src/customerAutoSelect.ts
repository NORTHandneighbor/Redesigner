import type { BrowseProduct } from "./browse.js";
import {
  customerChangeCategoriesForRoom, defaultCustomerChangeCategories,
  productMatchesCustomerChangeCategory, type CustomerChangeCategoryId,
} from "./customerChangeCategories.js";

export const CUSTOMER_AUTO_PRODUCT_LIMIT = 7;

const roomKey = (value: string) => value.toLowerCase().replace(/[\s_]+/g, "-");

export function changeCategoriesAfterKeep(
  roomType: string, keepCategories: readonly string[],
): CustomerChangeCategoryId[] {
  const keep = new Set(keepCategories);
  return customerChangeCategoriesForRoom(roomType).categories
    .map(category => category.id)
    .filter(id => !keep.has(id));
}

function roomCompatible(product: BrowseProduct, roomType: string): boolean {
  if (!product.roomTypes?.length) return true;
  const wanted = roomKey(roomType);
  return product.roomTypes.some(room => roomKey(room) === wanted);
}

export function customerProductFitsRoom(
  product: Pick<BrowseProduct, "name" | "category" | "productSubcategory" | "roomTypes">,
  roomType: string,
): boolean {
  if (product.roomTypes?.length) {
    const wanted = roomKey(roomType);
    if (!product.roomTypes.some(room => roomKey(room) === wanted)) return false;
  }
  const text = `${product.name} ${product.category} ${product.productSubcategory ?? ""}`;
  if (roomKey(roomType) === "living-room" && /\b(foyer|entryway|entry|console)\b/i.test(text)) return false;
  return true;
}

function fitsSelectedRoom(product: BrowseProduct, roomType: string, category: CustomerChangeCategoryId): boolean {
  if (!customerProductFitsRoom(product, roomType)) return false;
  if (category === "console-table" && roomKey(roomType) === "living-room") return false;
  return true;
}

export function isCoffeeTableProduct(product: Pick<BrowseProduct, "name" | "category" | "productSubcategory">): boolean {
  return /\b(coffee[- ]table|cocktail[- ]table)\b/i.test(`${product.name} ${product.category} ${product.productSubcategory ?? ""}`);
}

/** Pick one verified catalog product per restyled category that fits the selected room. */
export function selectCustomerCatalogProducts(
  products: readonly BrowseProduct[],
  roomType: string,
  changeCategories: readonly CustomerChangeCategoryId[],
  limit = CUSTOMER_AUTO_PRODUCT_LIMIT,
): BrowseProduct[] {
  const eligible = products.filter(product => product.imageVerification?.eligibleForRedesign === true);
  const defaults = defaultCustomerChangeCategories(roomType).filter(id => changeCategories.includes(id));
  const rest = changeCategories.filter(id => !defaults.includes(id));
  const picked: BrowseProduct[] = [];
  const used = new Set<string>();
  for (const category of [...defaults, ...rest]) {
    if (picked.length >= limit) break;
    const preferred = eligible.find(product =>
      !used.has(product.id) &&
      productMatchesCustomerChangeCategory(product, category) &&
      fitsSelectedRoom(product, roomType, category));
    if (!preferred) continue;
    if (isCoffeeTableProduct(preferred) && picked.some(isCoffeeTableProduct)) continue;
    picked.push(preferred);
    used.add(preferred.id);
  }
  return picked;
}
