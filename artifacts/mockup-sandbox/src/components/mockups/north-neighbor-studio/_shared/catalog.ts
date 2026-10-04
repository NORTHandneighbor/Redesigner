/** The preview reads the real catalog API. No JSON or illustrated-product fallback. */
export type CatalogProduct = {
  id: string; name: string; category: string; price: number | null; currency: string;
  dimensions: { width: number | null; depth: number | null; height: number | null; unit: 'in' };
  material: string | null; color: string | null; styleTags: string[]; roomTags: string[];
  imageUrl: string | null; retailer: string | null; productUrl: string | null;
  affiliateUrl: string | null; whyItWorks: string;
  size: string | null; configurationVariant: string | null; sku: string | null;
  availability: string | null; archivedAt: string | null;
};
// Retained as a type alias for the established flow, not a mock data source.
export type MockProduct = CatalogProduct & { slot: string; why: string };
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value : null;
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const tags = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
const label = (value: string) => ({ lamp: 'Lighting', art: 'Art', sofa: 'Sofa', rug: 'Rug', bed: 'Bed',
  chair: 'Chair', table: 'Table', storage: 'Storage', 'window-treatment': 'Window treatments' } as Record<string, string>)[value]
  ?? value.replace(/-/g, ' ').replace(/^\w/, c => c.toUpperCase());

export function parseApiCatalog(value: unknown): MockProduct[] {
  if (!Array.isArray(value)) throw new Error('The catalog API returned an invalid product list.');
  const ids = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object' || !text(item.id) || !text(item.name) || !text(item.category)) {
      throw new Error('A saved catalog record is missing its identity.');
    }
    if (ids.has(item.id)) throw new Error('The catalog API returned duplicate product identities.');
    ids.add(item.id);
    const meta = item.importMetadata ?? {};
    const category = label(item.category);
    const why = 'Saved catalog product. Suitability, placement and fit have not been evaluated for this space.';
    return { id: item.id, name: item.name, category, slot: category, price: number(item.price),
      // The historical catalog contract stores prices in USD; imported currency overrides it.
      currency: text(meta.currency) ?? 'USD',
      dimensions: { width: number(item.widthIn), depth: number(item.depthIn), height: number(item.heightIn), unit: 'in' as const },
      material: text(meta.material), color: text(meta.color), styleTags: tags(item.styleTags), roomTags: tags(item.roomTypes),
      imageUrl: text(item.imageUrl), retailer: text(item.retailer), productUrl: text(meta.productUrl) ?? text(item.shopUrl),
      affiliateUrl: text(meta.originalUrl), whyItWorks: why, why,
      size: text(meta.size), configurationVariant: text(meta.configurationVariant), sku: text(meta.sku),
      availability: text(meta.availability), archivedAt: text(item.archivedAt) };
  }).filter(item => !item.archivedAt);
}

export function productPriceLabel(product: CatalogProduct): string {
  if (product.price === null) return 'Price not recorded';
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: product.currency }).format(product.price); }
  catch { return `${product.price} · currency not recorded`; }
}

export function getRecommendedProducts(catalog: MockProduct[]): MockProduct[] {
  const categories = new Set<string>();
  return catalog.filter(product => {
    if (categories.has(product.category)) return false;
    categories.add(product.category); return true;
  });
}
export function getNextAlternative(product: MockProduct, catalog: MockProduct[]): MockProduct | undefined {
  const options = catalog.filter(item => item.category === product.category);
  if (options.length < 2) return undefined;
  const current = options.findIndex(item => item.id === product.id);
  return options[(current + 1) % options.length];
}
export function reconcileRecommendations(previous: MockProduct[], catalog: MockProduct[]): MockProduct[] {
  return getRecommendedProducts(catalog).map(first =>
    catalog.find(item => item.category === first.category &&
      item.id === previous.find(old => old.category === first.category)?.id) ?? first);
}