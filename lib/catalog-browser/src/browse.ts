import { classifyProduct, normalizeCatalogTerm, roomProductRank, type CategoryId } from "./taxonomy.js";

export interface BrowseProduct {
  id: string; name: string; category: string; imageUrl: string;
  productSubcategory?: string | null; browseCategory?: string | null; browseSubcategory?: string | null;
  brand?: string | null; retailer?: string | null; roomTypes?: readonly string[] | null;
  styleTags?: readonly string[] | null; styles?: readonly string[] | null;
  visualAttributes?: unknown; availableVariants?: readonly string[] | null;
  color?: string | null; material?: string | null;
  price?: number | null; widthIn?: number | null; depthIn?: number | null; heightIn?: number | null; diameterIn?: number | null;
  imageVerification?: { eligibleForRedesign?: boolean };
}
export type CatalogFilters = {
  query?: string; category?: "all" | CategoryId; subcategory?: string;
  color?: string; style?: string; brand?: string; material?: string;
  minPrice?: number; maxPrice?: number;
  minWidthIn?: number; maxWidthIn?: number; minDepthIn?: number; maxDepthIn?: number; minHeightIn?: number; maxHeightIn?: number;
};
export type Facets = { color: string[]; style: string[]; brand: string[]; material: string[] };
const texts = (xs: unknown[]): string[] => [...new Set(xs.filter((x): x is string => typeof x === "string" && !!x.trim())
  .map(x => x.trim()))];
export function productFacets(p: BrowseProduct): Facets {
  const a = p.visualAttributes && typeof p.visualAttributes === "object" && !Array.isArray(p.visualAttributes)
    ? p.visualAttributes as Record<string, unknown> : {};
  return { color: texts([p.color, a.dominantColor]), material: texts([p.material, a.primaryMaterial]),
    brand: texts([p.brand]), style: texts([...(p.styleTags ?? []), ...(p.styles ?? [])]) };
}
export function catalogFacets(products: readonly BrowseProduct[]): Facets {
  const out: Facets = { color: [], style: [], brand: [], material: [] };
  for (const k of Object.keys(out) as (keyof Facets)[])
    out[k] = texts(products.flatMap(p => productFacets(p)[k])).sort((a, b) => a.localeCompare(b));
  return out;
}
function range(value: number | null | undefined, min?: number, max?: number): boolean {
  if (min === undefined && max === undefined) return true;
  return typeof value === "number" && Number.isFinite(value) &&
    (min === undefined || value >= min) && (max === undefined || value <= max);
}
export function filterCatalog<T extends BrowseProduct>(products: readonly T[], filters: CatalogFilters, roomType: string): T[] {
  const query = normalizeCatalogTerm(filters.query ?? "").split("-").filter(Boolean);
  return products.filter(p => {
    const pair = classifyProduct(p), facets = productFacets(p);
    if (filters.category && filters.category !== "all" && pair.browseCategory !== filters.category) return false;
    if (filters.subcategory && filters.subcategory !== "all" && pair.browseSubcategory !== filters.subcategory) return false;
    for (const k of ["color", "style", "brand", "material"] as const)
      if (filters[k] && filters[k] !== "all" && !facets[k].some(v => normalizeCatalogTerm(v) === normalizeCatalogTerm(filters[k]!))) return false;
    const haystack = normalizeCatalogTerm([p.name, p.category, p.productSubcategory, pair.browseCategory,
      pair.browseSubcategory, p.brand, p.retailer, ...Object.values(facets).flat(), ...(p.availableVariants ?? [])].filter(Boolean).join(" "));
    if (!query.every(q => haystack.includes(q))) return false;
    return range(p.price, filters.minPrice, filters.maxPrice) &&
      range(p.widthIn ?? p.diameterIn, filters.minWidthIn, filters.maxWidthIn) &&
      range(p.depthIn ?? p.diameterIn, filters.minDepthIn, filters.maxDepthIn) &&
      range(p.heightIn, filters.minHeightIn, filters.maxHeightIn);
  }).map((product, index) => ({ product, index, rank: roomProductRank(product, roomType) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index).map(x => x.product);
}