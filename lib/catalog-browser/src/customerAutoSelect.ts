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

function fitsSelectedRoom(product: BrowseProduct, roomType: string, category: CustomerChangeCategoryId): boolean {
  if (!roomCompatible(product, roomType)) return false;
  const text = `${product.name} ${product.category} ${product.productSubcategory ?? ""}`;
  if (roomKey(roomType) === "living-room" && /\b(foyer|entryway|entry)\b/i.test(text)) return false;
  if (category === "console-table" && /\bfoyer\b/i.test(text) && roomKey(roomType) !== "entryway") return false;
  return true;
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
    picked.push(preferred);
    used.add(preferred.id);
  }
  return picked;
}
