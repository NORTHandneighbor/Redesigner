import catalogFile from '../catalog.json';

export type CatalogProduct = {
  id: string;
  name: string;
  category: string;
  price: number | null;
  dimensions: { width: number | null; depth: number | null; height: number | null; unit: 'in' | 'cm' };
  material: string | null;
  color: string | null;
  styleTags: string[];
  roomTags: string[];
  imageUrl: string;
  retailer: string | null;
  productUrl: string | null;
  affiliateUrl: string | null;
  whyItWorks: string;
};

// Compatibility fields keep existing recommendation components unchanged.
export type MockProduct = CatalogProduct & { slot: string; why: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
const isNullableText = (value: unknown) => value === null || isText(value);
const isTags = (value: unknown) => Array.isArray(value) && value.every(isText);
const isNullableNumber = (value: unknown, positive = false) =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && (positive ? value > 0 : value >= 0));
const isLink = (value: unknown) => {
  if (value === null) return true;
  if (!isText(value)) return false;
  try { return ['https:', 'http:'].includes(new URL(value).protocol); } catch { return false; }
};
const isImage = (value: unknown) => isText(value) &&
  (value.startsWith('/__mockup/images/') || value.startsWith('data:image/') || isLink(value));

export function parseCatalog(value: unknown): MockProduct[] {
  if (!isRecord(value) || value.schemaVersion !== 1 || value.currency !== 'USD' || !Array.isArray(value.products)) {
    throw new Error('Mock catalog: expected schemaVersion 1, currency USD and a products array.');
  }
  const ids = new Set<string>();
  return value.products.map((item: unknown, index: number) => {
    const fail = (field: string): never => { throw new Error(`Mock catalog product ${index + 1}: invalid or missing ${field}.`); };
    if (!isRecord(item)) return fail('product object');
    for (const field of ['id', 'name', 'category', 'whyItWorks']) if (!isText(item[field])) fail(field);
    if (!isNullableNumber(item.price)) fail('price (nonnegative USD number or null)');
    for (const field of ['material', 'color', 'retailer']) if (!isNullableText(item[field])) fail(field);
    for (const field of ['styleTags', 'roomTags']) if (!isTags(item[field])) fail(field);
    if (!isImage(item.imageUrl)) fail('imageUrl');
    for (const field of ['productUrl', 'affiliateUrl']) if (!isLink(item[field])) fail(field);
    const dimensions = item.dimensions;
    if (!isRecord(dimensions) || !['in', 'cm'].includes(String(dimensions.unit))) fail('dimensions');
    for (const field of ['width', 'depth', 'height']) {
      if (!isNullableNumber((dimensions as Record<string, unknown>)[field], true)) fail(`dimensions.${field}`);
    }
    const product = item as unknown as CatalogProduct;
    if (ids.has(product.id)) fail('id (must be unique)');
    ids.add(product.id);
    return { ...product, slot: product.category, why: product.whyItWorks };
  });
}

export const MOCK_CATALOG = parseCatalog(catalogFile);

// File order preserves the existing one-per-category edit. Tags are metadata,
// not new eligibility filters; budget and customer intent remain in the flow.
export function getRecommendedProducts(catalog: MockProduct[] = MOCK_CATALOG): MockProduct[] {
  const categories = new Set<string>();
  return catalog.filter((product) => {
    if (categories.has(product.category)) return false;
    categories.add(product.category);
    return true;
  });
}

export function getNextAlternative(product: MockProduct, catalog: MockProduct[] = MOCK_CATALOG): MockProduct | undefined {
  const options = catalog.filter((item) => item.category === product.category);
  if (options.length < 2) return undefined;
  const current = options.findIndex((item) => item.id === product.id);
  return options[(current + 1) % options.length];
}

export function reconcileRecommendations(previous: MockProduct[], catalog = MOCK_CATALOG): MockProduct[] {
  return getRecommendedProducts(catalog).map((first) =>
    catalog.find((item) => item.category === first.category &&
      item.id === previous.find((old) => old.category === first.category)?.id) ?? first);
}

// The comparison/baseline screen also reads this same catalog.
export const SOFA_OPTIONS = MOCK_CATALOG.filter((product) => product.category === 'Sofa');
export const OTHER_PRODUCTS = getRecommendedProducts().filter((product) => product.category !== 'Sofa');