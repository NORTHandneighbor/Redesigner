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

/** Pick one verified catalog product per restyled category, core pieces first. */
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
    const candidates = eligible.filter(product =>
      !used.has(product.id) && productMatchesCustomerChangeCategory(product, category));
    const preferred = candidates.find(product => roomCompatible(product, roomType)) ?? candidates[0];
    if (!preferred) continue;
    picked.push(preferred);
    used.add(preferred.id);
  }
  return picked;
}
