import type { CatalogProductImportMetadata } from "@workspace/api-zod";

type ObjectValue = Record<string, unknown>;
const object = (v: unknown): ObjectValue | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as ObjectValue : null;
const text = (v: unknown): string | null => typeof v === "string" && v.trim() ? v.trim() : null;
const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, " ").trim();
const tracking = /^(?:utm_.+|irgwc|irclickid|afsrc|gclid|fbclid|msclkid|affiliate.*|aff_.*|ref|referrer|source|campaign)$/i;
const variantKey = /^(?:variant(?:_id)?|sku|size|material|color|colour|finish|configuration|config|cover|frame_cover|bed_frame_size|.+_(?:size|material|color|colour|finish|configuration|cover))$/i;

export function isCastlery(url: URL): boolean {
  return url.hostname === "castlery.com" || url.hostname.endsWith(".castlery.com");
}

export function importMetadata(originalUrl: string, pageUrl: URL, html: string): CatalogProductImportMetadata {
  const requested = new URL(originalUrl);
  const selectedOptions = Object.fromEntries([...requested.searchParams].filter(([k]) => !tracking.test(k) && variantKey.test(k)));
  const clean = new URL(pageUrl);
  for (const key of [...clean.searchParams.keys()]) if (tracking.test(key)) clean.searchParams.delete(key);
  // A redirect must not erase the customer's requested configuration.
  for (const [key, value] of Object.entries(selectedOptions)) clean.searchParams.set(key, value);
  let canonicalUrl: string | null = null;
  for (const link of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/\brel\s*=\s*["']canonical["']/i.test(link[0])) continue;
    const href = link[0].match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1];
    try {
      const canonical = new URL((href ?? "").replace(/&amp;/g, "&"), pageUrl);
      if (href && ["http:", "https:"].includes(canonical.protocol) && canonical.hostname === pageUrl.hostname) canonicalUrl = canonical.toString();
    } catch { /* Missing/invalid retailer canonical stays unknown. */ }
  }
  return { originalUrl, productUrl: clean.toString(), canonicalUrl, selectedOptions,
    variantStatus: Object.keys(selectedOptions).length ? "unverified" : "not_requested",
    sku: null, size: null, configurationVariant: null, material: null, color: null,
    fabricCollection: null, fabricComposition: null, availability: null, currency: null,
    productType: null, dimensionSource: null, dimensionDetails: null };
}

/** Read JSON only. Never evaluate retailer JavaScript or execute hydration code. */
export function retailerHydration(html: string): string {
  const chunks: string[] = [];
  for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    const body = script[1].trim();
    if (!body.startsWith("self.__next_f.push(")) continue;
    try {
      const value = JSON.parse(body.slice("self.__next_f.push(".length, body.lastIndexOf(")")));
      if (Array.isArray(value) && typeof value[1] === "string") chunks.push(value[1]);
    } catch { /* Unsupported hydration is not variant evidence. */ }
  }
  return chunks.join("");
}

/** Extract one balanced JSON value from an embedded stream, with quoted braces respected. */
function embeddedJson(source: string, start: number): unknown {
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < source.length && i - start <= 2_000_000; i++) {
    const c = source[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") {
      if (--depth === 0) {
        try { return JSON.parse(source.slice(start, i + 1)); } catch { return null; }
      }
    }
  }
  return null;
}

export function castleryVariants(html: string): ObjectValue[] {
  const source = retailerHydration(html);
  const variants: ObjectValue[] = [];
  let attempts = 0;
  // Castlery's serialized variant record starts with id/name/sku. Its full
  // option tuple and properties, NOT its name or image filename, own identity.
  for (const match of source.matchAll(/\{"id":\d+,"name":"(?:[^"\\]|\\.)*","sku":/g)) {
    if (++attempts > 80) break;
    const v = object(embeddedJson(source, match.index!));
    if (v && Array.isArray(v.variant_option_values)) variants.push(v);
  }
  return variants;
}

function optionValues(v: ObjectValue): Record<string, { value: string; label: string }> {
  const result: Record<string, { value: string; label: string }> = {};
  for (const entry of Array.isArray(v.variant_option_values) ? v.variant_option_values : []) {
    const o = object(entry);
    const key = text(o?.option_type_name), value = text(o?.name);
    if (key && value) result[key] = { value, label: text(o?.presentation) ?? value };
  }
  return result;
}

function requestedMatch(v: ObjectValue, requested: Record<string, string>): boolean {
  const options = optionValues(v);
  return Object.entries(requested).every(([key, value]) =>
    key === "sku" ? text(v.sku) === value
      : /^(?:variant|variant_id)$/.test(key) ? String(v.id) === value
      : options[key]?.value === value);
}

export function selectCastleryVariant(html: string, metadata: CatalogProductImportMetadata): ObjectValue | null {
  const slug = new URL(metadata.productUrl!).pathname.split("/").filter(Boolean).at(-1);
  const matches = castleryVariants(html).filter((v) =>
    v.product_slug === slug && requestedMatch(v, metadata.selectedOptions));
  const identities = new Set(matches.map((v) => JSON.stringify({
    sku: v.sku, price: v.price, options: v.variant_option_values, properties: v.variant_properties, images: v.images,
  })));
  return identities.size === 1 && text(matches[0]?.sku) ? matches[0] : null;
}

export function selectedStructuredProduct(products: ObjectValue[], metadata: CatalogProductImportMetadata): ObjectValue | null {
  const matches = products.filter((product) => {
    const offer = object(product.offers);
    let url: URL | null = null;
    try { const value = text(offer?.url) ?? text(product.url); if (value) url = new URL(value, metadata.productUrl!); } catch { /* Unknown URL. */ }
    const expected = new URL(metadata.productUrl!);
    if (url && (url.origin !== expected.origin || url.pathname.replace(/\/$/, "") !== expected.pathname.replace(/\/$/, ""))) return false;
    if (!url && (!metadata.selectedOptions.sku || text(product.sku) !== metadata.selectedOptions.sku)) return false;
    const properties: Record<string, string> = {};
    for (const p of Array.isArray(product.additionalProperty) ? product.additionalProperty : []) {
      const o = object(p), key = text(o?.name), value = text(o?.value);
      if (key && value) properties[key.toLowerCase()] = value;
    }
    return Object.entries(metadata.selectedOptions).every(([key, value]) => {
      const actual = url?.searchParams.get(key) ?? (key === "sku" ? text(product.sku) : null)
        ?? text(product[key]) ?? properties[key];
      return actual !== null && actual !== undefined && normalize(actual) === normalize(value);
    });
  });
  // Multiple distinct matching records cannot be resolved by taking the first.
  return matches.length === 1 ? matches[0] : null;
}

export function positiveDimension(value: unknown): number | null {
  const q = object(value);
  const raw = q ? `${q.value ?? ""} ${q.unitCode ?? q.unitText ?? ""}` : value;
  if (typeof raw !== "string") return null;
  const m = raw.match(/^\s*(\d+(?:\.\d+)?)\s*(inches?|in|INH|cm|CMT|mm|MMT|m|MTR|ft|FOT|feet|foot|["”])\s*$/i);
  if (!m) return null;
  const unit = m[2].toLowerCase();
  const scale = /^(cm|cmt)$/.test(unit) ? 1 / 2.54 : /^(mm|mmt)$/.test(unit) ? 1 / 25.4
    : /^(m|mtr)$/.test(unit) ? 39.3700787 : /^(ft|fot|feet|foot)$/.test(unit) ? 12 : 1;
  const n = Number(m[1]) * scale;
  return Number.isFinite(n) && n > 0 && n <= 1200 ? Number(n.toFixed(2)) : null;
}

export function variantDimensions(v: ObjectValue) {
  const properties = object(v.variant_properties);
  const dims = Array.isArray(properties?.product_dimensions) ? properties.product_dimensions : [];
  const details = text(object(dims.find((d) => object(d)?.name === "general_dimensions"))?.value);
  // The first segment is the assembled product. Never use drawers, mattress
  // space or packaging as the overall footprint.
  const overall = details?.split(";")[0] ?? "";
  const read = (label: string) => {
    const m = overall.match(new RegExp(`\\b${label}\\s*:?\\s*(\\d+(?:\\.\\d+)?)\\s*(inches?|in|cm|mm|m|ft|feet|["”])`, "i"));
    return m ? positiveDimension(`${m[1]} ${m[2]}`) : null;
  };
  return { widthIn: read("W(?:idth)?"), depthIn: read("D(?:epth)?"), heightIn: read("H(?:eight)?"), diameterIn: null, details };
}

export function castleryVariantMetadata(v: ObjectValue, html: string, metadata: CatalogProductImportMetadata) {
  const options = optionValues(v);
  const label = options.material?.label ?? null;
  const parts = label?.split(",").map((s) => s.trim());
  let fabricCollection: string | null = null;
  let fabricComposition: string | null = null;
  const source = retailerHydration(html);
  const parentStart = typeof v.product_id === "number" ? source.indexOf(`{"id":${v.product_id},`) : -1;
  const parent = parentStart >= 0 ? object(embeddedJson(source, parentStart)) : null;
  const types = Array.isArray(parent?.option_types) ? parent.option_types : [];
  const materialType = object(types.find((t) => object(t)?.name === "material"));
  const fabrics = Array.isArray(materialType?.values) ? materialType.values : [];
  const fabric = object(fabrics.find((f) => object(f)?.name === options.material?.value));
  const description = text(object(fabric?.collection)?.description);
  fabricCollection = description?.match(/^([A-Za-z][A-Za-z -]{0,60}) is\b/)?.[1] ?? null;
  // Family-level fabric details apply only when this product exposes exactly
  // one material, matching the selected option. Other fabrics stay unknown.
  if (fabric && fabrics.length === 1) {
    for (const group of Object.values(object(parent?.product_properties) ?? {})) {
      for (const entry of Array.isArray(group) ? group : []) {
        const p = object(entry), value = text(p?.value);
        if (p?.name === "fabric" && value && /\d+(?:\.\d+)?%/.test(value)) fabricComposition = value.split(";")[0].trim();
      }
    }
  }
  // Composition is imported only from a labelled retailer field, never from
  // interpreting an image or assuming that all linen blends are alike.
  for (const group of Object.values(object(v.variant_properties) ?? {})) {
    for (const entry of Array.isArray(group) ? group : []) {
      const p = object(entry);
      if (p?.name === "fabric_composition") fabricComposition = text(p.value);
    }
  }
  return { ...metadata, variantStatus: "verified" as const, sku: text(v.sku),
    size: options.bed_frame_size?.label ?? options.size?.label ?? null,
    configurationVariant: options.frame_cover?.label ?? options.configuration?.label ?? null,
    material: parts?.length === 2 ? parts[0] : label, color: parts?.length === 2 ? parts[1] : null,
    fabricCollection, fabricComposition };
}

export function variantImages(v: ObjectValue): string[] {
  return (Array.isArray(v.images) ? v.images : [])
    .map((image) => {
      const links = object(object(image)?.links);
      return text(links?.feed) ?? text(links?.large);
    }).filter((s): s is string => Boolean(s));
}

export function matchingAvailability(product: ObjectValue | null, sku: string | null, selectedOptions: Record<string, string>): string | null {
  const offer = object(product?.offers);
  if (!offer) return null;
  if (sku) {
    const offerSku = text(offer.sku), productSku = text(product?.sku);
    if ((offerSku && offerSku !== sku) || (productSku && productSku !== sku) || (!offerSku && !productSku)) return null;
  }
  const raw = text(offer.availability);
  if (!raw) return null;
  // A matching SKU or an exact option URL is required for variant stock.
  if (Object.keys(selectedOptions).length && !sku) {
    try {
      const url = new URL(String(offer.url));
      if (!Object.entries(selectedOptions).every(([k, v]) => url.searchParams.get(k) === v)) return null;
    } catch { return null; }
  }
  const status = raw.split("/").at(-1);
  return status ? ({ InStock: "In stock", OutOfStock: "Out of stock", PreOrder: "Pre-order",
    BackOrder: "Backorder", Discontinued: "Discontinued", LimitedAvailability: "Limited availability" } as Record<string, string>)[status] ?? status : null;
}

export function structuredProducts(values: unknown[]): ObjectValue[] {
  const products: ObjectValue[] = [];
  let budget = 10_000;
  const visit = (value: unknown, depth: number) => {
    if (--budget < 0 || depth > 40) return;
    if (Array.isArray(value)) { for (const item of value) visit(item, depth + 1); return; }
    const record = object(value);
    if (!record) return;
    const types = Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]];
    if (types.includes("Product")) products.push(record);
    for (const child of Object.values(record)) visit(child, depth + 1);
  };
  visit(values, 0);
  return products;
}