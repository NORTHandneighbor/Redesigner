import { classifyProduct } from "./taxonomy.js";
import type { BrowseProduct } from "./browse.js";

export type CustomerChangeCategoryId =
  | "sofa-sectional" | "accent-chairs" | "coffee-table" | "side-tables" | "rug" | "lighting"
  | "wall-art" | "window-treatments" | "decor-plants" | "bed" | "nightstands" | "dresser"
  | "dining-table" | "dining-chairs" | "desk" | "office-chair" | "storage-bookcase"
  | "console-table" | "bench-seating" | "bar-seating" | "kitchen-cart" | "bath-accessories"
  | "bath-mirror" | "media-console" | "other-furniture" | "outdoor-seating" | "outdoor-table"
  | "outdoor-other-furniture";

export interface CustomerChangeCategory {
  id: CustomerChangeCategoryId;
  label: string;
}
type RoomCategorySet = { categories: CustomerChangeCategory[]; defaults: CustomerChangeCategoryId[] };
const category = (id: CustomerChangeCategoryId, label: string): CustomerChangeCategory => ({ id, label });
const commonDecor = [
  category("lighting", "Lighting"),
  category("wall-art", "Wall art"),
  category("window-treatments", "Curtains / window treatments"),
  category("decor-plants", "Decor / plants / mirrors"),
];
const sets: Record<string, RoomCategorySet> = {
  "living-room": {
    categories: [
      category("sofa-sectional", "Sofa / sectional"),
      category("accent-chairs", "Accent chairs"),
      category("coffee-table", "Coffee table"),
      category("side-tables", "Side tables"),
      category("console-table", "Console table"),
      category("media-console", "TV / media console"),
      category("bench-seating", "Ottomans / benches"),
      category("rug", "Rug"),
      category("storage-bookcase", "Storage / bookcase"),
      category("other-furniture", "Other furniture"),
      ...commonDecor,
    ],
    defaults: ["sofa-sectional", "accent-chairs", "coffee-table", "side-tables", "rug", "lighting", "decor-plants"],
  },
  bedroom: {
    categories: [category("bed", "Bed"), category("nightstands", "Nightstands"), category("dresser", "Dresser"),
      category("rug", "Rug"), category("bench-seating", "Bench / seating"),
      category("storage-bookcase", "Storage / wardrobe"), category("other-furniture", "Other furniture"), ...commonDecor],
    defaults: ["bed", "nightstands", "rug", "lighting", "decor-plants"],
  },
  "dining-room": {
    categories: [category("dining-table", "Dining table"), category("dining-chairs", "Dining chairs"),
      category("rug", "Rug"), category("console-table", "Console table"),
      category("bench-seating", "Bench / seating"), category("storage-bookcase", "Storage / sideboard"),
      category("other-furniture", "Other furniture"), ...commonDecor],
    defaults: ["dining-table", "dining-chairs", "rug", "lighting", "decor-plants"],
  },
  "home-office": {
    categories: [category("desk", "Desk"), category("office-chair", "Office chair"),
      category("storage-bookcase", "Storage / bookcase"), category("rug", "Rug"),
      category("bench-seating", "Bench / seating"), category("other-furniture", "Other furniture"), ...commonDecor],
    defaults: ["desk", "office-chair", "storage-bookcase", "lighting"],
  },
  entryway: {
    categories: [category("console-table", "Console table"), category("bench-seating", "Bench / seating"),
      category("rug", "Rug / runner"), category("other-furniture", "Other furniture"), ...commonDecor],
    defaults: ["console-table", "bench-seating", "rug", "lighting", "decor-plants"],
  },
  kitchen: {
    categories: [category("dining-table", "Kitchen table"), category("bar-seating", "Bar / counter seating"),
      category("kitchen-cart", "Freestanding kitchen storage"), category("other-furniture", "Other furniture"), ...commonDecor],
    defaults: ["bar-seating", "lighting", "decor-plants"],
  },
  bathroom: {
    categories: [category("bath-accessories", "Bath accessories"), category("bath-mirror", "Mirror"),
      category("rug", "Bath rug"), category("other-furniture", "Other furniture"), ...commonDecor],
    defaults: ["bath-accessories", "bath-mirror", "lighting"],
  },
  outdoor: {
    categories: [category("outdoor-seating", "Outdoor seating"), category("outdoor-table", "Outdoor table"),
      category("rug", "Outdoor rug"), category("lighting", "Outdoor lighting"),
      category("decor-plants", "Planters / decor"), category("outdoor-other-furniture", "Other outdoor furniture")],
    defaults: ["outdoor-seating", "outdoor-table", "rug", "lighting", "decor-plants"],
  },
};

export function customerChangeCategoriesForRoom(roomType: string): RoomCategorySet {
  const key = roomType.toLowerCase().replace(/[\s_]+/g, "-");
  return sets[key] ?? sets["living-room"]!;
}
export function isCustomerChangeCategoryForRoom(roomType: string, id: string): id is CustomerChangeCategoryId {
  return customerChangeCategoriesForRoom(roomType).categories.some(category => category.id === id);
}
export function defaultCustomerChangeCategories(roomType: string): CustomerChangeCategoryId[] {
  return [...customerChangeCategoriesForRoom(roomType).defaults];
}
export function customerChangeCategoryLabel(id: string, roomType = "living-room"): string {
  return customerChangeCategoriesForRoom(roomType).categories.find(c => c.id === id)?.label ?? id.replace(/-/g, " ");
}

type ChangeCategoryProduct = Pick<BrowseProduct, "name" | "category"> &
  Partial<Pick<BrowseProduct, "productSubcategory" | "browseCategory" | "browseSubcategory" | "roomTypes">>;
function productHas(product: ChangeCategoryProduct, expression: RegExp): boolean {
  return expression.test(`${product.name} ${product.category} ${product.productSubcategory ?? ""}`);
}
export function productMatchesCustomerChangeCategory(
  product: ChangeCategoryProduct, categoryId: CustomerChangeCategoryId,
): boolean {
  const subcategory = classifyProduct(product).browseSubcategory;
  switch (categoryId) {
    case "sofa-sectional": return subcategory === "sofas-sectionals";
    case "accent-chairs": return subcategory === "chairs" &&
      !productHas(product, /\b(?:office|task|dining|bar|counter)\b/i);
    case "coffee-table": return subcategory === "coffee-tables";
    case "side-tables": return subcategory === "side-tables";
    case "rug": return ["area-rugs", "runners", "outdoor-rugs", "other-rugs"].includes(subcategory);
    case "lighting": return classifyProduct(product).browseCategory === "lighting";
    case "wall-art": return subcategory === "artwork";
    case "window-treatments": return classifyProduct(product).browseCategory === "window-treatments";
    case "decor-plants": return ["plants-planters", "vases-objects", "pillows-throws", "other-decor", "mirrors"].includes(subcategory);
    case "bed": return subcategory === "beds";
    case "nightstands": return subcategory === "nightstands";
    case "dresser": return subcategory === "dressers";
    case "dining-table": return subcategory === "dining-tables";
    case "dining-chairs": return subcategory === "dining-chairs";
    case "desk": return subcategory === "desks";
    case "office-chair": return subcategory === "chairs" && productHas(product, /\b(?:office|task)\b/i);
    case "storage-bookcase": return ["storage-cabinets", "shelving-bookcases", "closets-wardrobes", "other-storage"].includes(subcategory);
    case "console-table": return subcategory === "consoles";
    case "media-console": return subcategory === "media-storage";
    case "other-furniture": return subcategory === "other-furniture";
    case "bench-seating": return subcategory === "benches";
    case "bar-seating": return subcategory === "dining-chairs" && productHas(product, /\b(?:bar|counter|stool)\b/i);
    case "kitchen-cart": return ["storage-cabinets", "other-storage"].includes(subcategory) &&
      productHas(product, /\b(?:cart|freestanding|rolling|mobile)\b/i);
    case "bath-accessories": return subcategory === "other-kitchen-bath" &&
      !productHas(product, /\b(?:cabinet|built-in|vanity|countertop|appliance|plumbing)\b/i);
    case "bath-mirror": return subcategory === "mirrors";
    case "outdoor-seating": return ["sofas-sectionals", "chairs", "benches"].includes(subcategory) &&
      (product.roomTypes?.some(room => room.toLowerCase() === "outdoor") === true || productHas(product, /\b(?:outdoor|patio)\b/i));
    case "outdoor-table": return ["dining-tables", "coffee-tables", "side-tables"].includes(subcategory) &&
      (product.roomTypes?.some(room => room.toLowerCase() === "outdoor") === true || productHas(product, /\b(?:outdoor|patio)\b/i));
    case "outdoor-other-furniture": return subcategory === "other-furniture" &&
      (product.roomTypes?.some(room => room.toLowerCase() === "outdoor") === true || productHas(product, /\b(?:outdoor|patio)\b/i));
  }
}
export function productAllowedForCustomerChanges(product: ChangeCategoryProduct, selected: readonly string[]): boolean {
  return selected.some(id => productMatchesCustomerChangeCategory(product, id as CustomerChangeCategoryId));
}
export function matchingCustomerChangeCategories(
  product: ChangeCategoryProduct, roomType: string,
): CustomerChangeCategoryId[] {
  return customerChangeCategoriesForRoom(roomType).categories.map(c => c.id)
    .filter(id => productMatchesCustomerChangeCategory(product, id));
}
