import { classifyProduct, type CategoryId } from "@workspace/catalog-browser";
import { lookup } from "node:dns/promises";
import net from "node:net";
import type { CatalogProductImportMetadata } from "@workspace/api-zod";
import {
  importMetadata, isCastlery, selectCastleryVariant, selectedStructuredProduct,
  positiveDimension, variantDimensions, castleryVariantMetadata, variantImages,
  matchingAvailability, structuredProducts,
} from "./catalogVariantImport.js";

const MAX_HTML_BYTES = 4 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 3;
const MAX_IMAGES = 7;
const MAX_VARIANTS = 40;

export interface CatalogImportDraft {
  importMetadata?: CatalogProductImportMetadata;
  reviewStatus: "ready" | "needs_review";
  reviewMessage: string | null;
  sourceUrl: string;
  name: string;
  retailer: string | null;
  brand: string | null;
  price: number | null;
  currency: string | null;
  category: string;
  browseCategory?: CategoryId;
  browseSubcategory?: string;
  widthIn: number | null;
  depthIn: number | null;
  heightIn: number | null;
  diameterIn: number | null;
  dimensionsNote: string | null;
  availableVariants: string[];
  imageUrls: string[];
  description: string | null;
  notes: string | null;
}

export class ProductImportError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 422) {
    super(message);
    this.name = "ProductImportError";
    this.statusCode = statusCode;
  }
}

function decodeHtml(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x2F;|&#47;/gi, "/")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

function cleanText(value: unknown): string {
  return decodeHtml(String(value ?? ""))
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function clip(value: string | null, max: number): string | null {
  if (!value) return null;
  return value.length > max ? `${value.slice(0, max - 1).trim()}…` : value;
}

function absoluteUrl(value: unknown, pageUrl: URL): string | null {
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return absoluteUrl(record.url ?? record.contentUrl ?? record["@id"], pageUrl);
  }
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim(), pageUrl);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function extractAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const pattern = /([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  for (const match of tag.matchAll(pattern)) {
    attrs[match[1].toLowerCase()] = decodeHtml(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

function metaValue(html: string, keys: string[]): string | null {
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = extractAttributes(tag[0]);
    const key = (attrs.property ?? attrs.name ?? attrs.itemprop ?? "").toLowerCase();
    if (keys.includes(key) && attrs.content) return cleanText(attrs.content);
  }
  return null;
}

function titleValue(html: string): string | null {
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  return match ? cleanText(match[1]) : null;
}

function parseJsonLd(html: string): unknown[] {
  const values: unknown[] = [];
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      values.push(JSON.parse(decodeHtml(match[1].trim())));
    } catch {
      // Retailers frequently emit malformed JSON-LD alongside valid metadata.
    }
  }
  return values;
}

function walkJson(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(walkJson);
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  return [record, ...Object.values(record).flatMap(walkJson)];
}

function productObject(values: unknown[]): Record<string, unknown> | undefined {
  return values
    .flatMap(walkJson)
    .find((value) => {
      const type = value["@type"];
      return type === "Product" || (Array.isArray(type) && type.includes("Product"));
    });
}

function stringValue(value: unknown): string | null {
  if (typeof value === "string" || typeof value === "number") return cleanText(value);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["name", "value", "valueReference"]) {
      const result = stringValue(record[key]);
      if (result) return result;
    }
  }
  return null;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    const result = stringValue(value);
    if (result) return result;
  }
  return null;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") {
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      return numberValue(record.value ?? record.amount ?? record.price);
    }
    return null;
  }
  const match = value.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  const parsed = match ? Number(match[0]) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function unitMultiplier(value: string): number {
  if (/\b(?:cm|centimet(?:er|re)s?)\b/i.test(value)) return 1 / 2.54;
  if (/\b(?:mm|millimet(?:er|re)s?)\b/i.test(value)) return 1 / 25.4;
  if (/\b(?:m|met(?:er|re)s?)\b/i.test(value)) return 39.3700787;
  return 1;
}

function measurementValue(value: unknown): number | null {
  const text = stringValue(value);
  const raw = numberValue(value);
  if (raw === null) return null;
  return Number((raw * unitMultiplier(text ?? "")).toFixed(2));
}

function uniqueNumbers(values: number[]): number[] {
  return [...new Set(values.filter((value) => Number.isFinite(value)))];
}

function dimensionValues(
  product: Record<string, unknown> | undefined,
  pageText: string,
  label: string,
): number[] {
  const values: number[] = [];
  if (product) {
    const direct = measurementValue(product[label]);
    if (direct !== null) values.push(direct);
  }
  const pattern = new RegExp(
    `\\b(?:overall\\s+)?${label}\\s*[:\\-]?\\s*(\\d+(?:\\.\\d+)?)\\s*(in(?:ches?)?|["”]|cm|mm|m)\\b`,
    "gi",
  );
  for (const match of pageText.matchAll(pattern)) {
    const unit = match[2];
    const multiplier = /cm/i.test(unit) ? 1 / 2.54 : /mm/i.test(unit) ? 1 / 25.4 : /^m$/i.test(unit) ? 39.3700787 : 1;
    values.push(Number((Number(match[1]) * multiplier).toFixed(2)));
  }
  return uniqueNumbers(values);
}

function offersFor(product: Record<string, unknown> | undefined): Record<string, unknown>[] {
  if (!product) return [];
  const raw = product.offers;
  return Array.isArray(raw) ? raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")) :
    raw && typeof raw === "object" ? [raw as Record<string, unknown>] : [];
}

function extractVariants(
  html: string,
  product: Record<string, unknown> | undefined,
): string[] {
  const values: string[] = [];
  const variants = product?.hasVariant;
  if (Array.isArray(variants)) {
    for (const variant of variants) {
      if (variant && typeof variant === "object") {
        const record = variant as Record<string, unknown>;
        const name = firstString(record.name, record.sku, record.color, record.size);
        const offer = record.offers && typeof record.offers === "object" ? record.offers as Record<string, unknown> : record;
        const price = numberValue(offer.price ?? offer.lowPrice);
        if (name) values.push(price !== null ? `${name} — ${price}` : name);
      }
    }
  }
  for (const offer of offersFor(product)) {
    const name = firstString(offer.name, offer.sku, offer.size, offer.color);
    const price = numberValue(offer.price ?? offer.lowPrice);
    if (name) values.push(price !== null ? `${name} — ${price}` : name);
  }
  for (const match of html.matchAll(/<option\b[^>]*>([\s\S]*?)<\/option>/gi)) {
    const value = cleanText(match[1]);
    if (value && !/^(select|choose|please select)/i.test(value)) values.push(value);
  }
  return [...new Set(values)].slice(0, MAX_VARIANTS);
}

function normalizeCategory(value: string | null): string {
  const text = (value ?? "").toLowerCase();
  if (/\b(?:wall\s*art|wall\s*decor|poster|tapestry)\b/.test(text)) return "wall-art";
  if (/\b(?:bedside|nightstand|night\s*stand)\b/.test(text)) return "bedside-tables";
  if (/\b(?:sectionals?|sofas?|couches|loveseats?)\b/.test(text)) return "sofa";
  if (/\b(?:chandelier)\b/.test(text)) return "chandelier";
  if (/\b(?:lamp|lighting|sconce|pendant)\b/.test(text)) return "lamp";
  if (/\b(?:rugs?|carpets?|runners?)\b/.test(text)) return "rug";
  if (/\b(?:mirrors?)\b/.test(text)) return "mirror";
  if (/\b(?:dressers?|chest\s+of\s+drawers)\b/.test(text)) return "dresser";
  if (/\b(?:beds?|headboards?|mattresses)\b/.test(text)) return "bed";
  if (/\b(?:tables?|desks?|consoles?|sideboards?|cabinets?)\b/.test(text)) return "table";
  if (/\b(?:chairs?|stools?|benches|ottomans?|seating)\b/.test(text)) return "chair";
  if (/\b(?:storage|bookcase|bookshelf|shelf|shelving|cubby)\b/.test(text)) return "storage";
  if (/\b(?:plant|planter)\b/.test(text)) return "plant";
  if (/\b(?:art|print|painting)\b/.test(text)) return "art";
  return "decor";
}

function retailerName(hostname: string): string {
  const parts = hostname.replace(/^www\./i, "").split(".");
  const value = parts.length > 1 ? parts[parts.length - 2] : parts[0];
  return value.replace(/[-_]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function isPrivateAddress(address: string): boolean {
  const version = net.isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      a >= 224;
  }
  if (version === 6) {
    const normalized = address.toLowerCase();
    return normalized === "::" || normalized === "::1" || normalized.startsWith("fc") ||
      normalized.startsWith("fd") || normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") || normalized.startsWith("fea") ||
      normalized.startsWith("feb") || normalized.startsWith("ff");
  }
  return true;
}

async function validatePublicUrl(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ProductImportError("Enter a complete product URL starting with http:// or https://.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      (url.port && !["80", "443"].includes(url.port))) {
    throw new ProductImportError("Only public http(s) product URLs are supported.");
  }
  if (url.hostname === "localhost" || url.hostname.endsWith(".local") || url.hostname.endsWith(".internal")) {
    throw new ProductImportError("That URL points to a private network host.");
  }
  const addresses = await lookup(url.hostname, { all: true });
  if (!addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
    throw new ProductImportError("That URL does not resolve to a public retailer host.");
  }
  return url;
}

async function readHtmlBody(response: globalThis.Response, requireHtml: boolean): Promise<string> {
  const contentType = response.headers.get("content-type") ?? "";
  const isHtml = contentType.includes("text/html") || contentType.includes("application/xhtml");
  if (!isHtml) {
    if (requireHtml) throw new ProductImportError("That URL did not return a product page.", 422);
    return "";
  }
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > MAX_HTML_BYTES) {
    if (requireHtml) throw new ProductImportError("That product page is too large to preview.", 422);
    return "";
  }
  const reader = response.body?.getReader();
  if (!reader) {
    if (requireHtml) throw new ProductImportError("The retailer page had no readable content.", 502);
    return "";
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_HTML_BYTES) {
      await reader.cancel();
      if (requireHtml) throw new ProductImportError("That product page is too large to preview.", 422);
      return "";
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))));
}

async function fetchRetailerPage(inputUrl: string): Promise<{ url: URL; html: string; blocked: boolean }> {
  let url = await validatePublicUrl(inputUrl);
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const response = await fetch(url, {
      redirect: "manual",
      headers: {
        // Castlery serves a default-variant crawler document to custom bot
        // agents. A normal document request exposes its selected variant data.
        "user-agent": isCastlery(url)
          ? "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36"
          : "NorthNeighborCatalogImporter/1.0 (+product metadata preview)",
        accept: "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || redirect === MAX_REDIRECTS) {
        throw new ProductImportError("The retailer URL redirected too many times.", 502);
      }
      url = await validatePublicUrl(new URL(location, url).toString());
      continue;
    }
    if (response.status === 403) {
      return {
        url,
        html: await readHtmlBody(response, false),
        blocked: true,
      };
    }
    if (!response.ok) throw new ProductImportError(`The retailer page returned HTTP ${response.status}.`, 502);
    return { url, html: await readHtmlBody(response, true), blocked: false };
  }
  throw new ProductImportError("The retailer URL could not be followed safely.", 502);
}

function parseCatalogImportHtmlBase(
  pageUrl: string | URL,
  html: string,
  options: { allowIncomplete?: boolean } = {},
): CatalogImportDraft {
  const url = typeof pageUrl === "string" ? new URL(pageUrl) : pageUrl;
  const jsonLd = parseJsonLd(html);
  const product = productObject(jsonLd);
  const pageText = cleanText(html);
  const name = firstString(
    product?.name,
    metaValue(html, ["og:title", "twitter:title"]),
    titleValue(html),
  );
  if (!name && !options.allowIncomplete) throw new ProductImportError("The page did not expose a product name.");

  const brand = firstString(
    product?.brand,
    product?.manufacturer,
    metaValue(html, ["product:brand", "brand"]),
  );
  const description = clip(firstString(
    product?.description,
    metaValue(html, ["description", "og:description", "twitter:description"]),
  ), 2000);
  const categorySource = firstString(product?.category, metaValue(html, ["product:category", "category"]), name);
  const images = [
    ...(Array.isArray(product?.image) ? product.image : [product?.image]),
    metaValue(html, ["og:image", "twitter:image", "image"]),
  ]
    .map((value) => absoluteUrl(value, url))
    .filter((value): value is string => value !== null);
  const imageUrls = [...new Set(images)].slice(0, MAX_IMAGES);

  const price = numberValue(product?.offers && typeof product.offers === "object" && !Array.isArray(product.offers)
    ? (product.offers as Record<string, unknown>).price ?? (product.offers as Record<string, unknown>).lowPrice
    : null) ?? numberValue(metaValue(html, ["product:price:amount", "price"]));
  const currency = firstString(
    product?.offers && typeof product.offers === "object" && !Array.isArray(product.offers)
      ? (product.offers as Record<string, unknown>).priceCurrency : null,
    metaValue(html, ["product:price:currency", "currency"]),
  );
  const availableVariants = extractVariants(html, product);
  const variationText = `${pageText} ${availableVariants.join(" ")}`;
  const hasSizeVariation = availableVariants.length > 1 && /\b(?:size|configuration|configurations|width|length|diameter|finish|color|colour)\b/i.test(variationText);
  const dimensionsByField = {
    widthIn: dimensionValues(product, pageText, "width"),
    depthIn: dimensionValues(product, pageText, "depth"),
    heightIn: dimensionValues(product, pageText, "height"),
    diameterIn: dimensionValues(product, pageText, "diameter"),
  };
  const dimensionsVary = hasSizeVariation || Object.values(dimensionsByField).some((values) => values.length > 1);
  const dimensionsNote = dimensionsVary ? "varies by size/configuration" : null;
  const notesParts = [
    brand ? `Brand: ${brand}` : null,
    price !== null ? `Current price: ${currency ? `${currency} ` : ""}${price}.` : null,
    description ? `Product description: ${description}` : null,
    dimensionsNote ? `Dimensions: ${dimensionsNote}.` : null,
    availableVariants.length ? `Available sizes/variants: ${availableVariants.join("; ")}` : null,
  ].filter((part): part is string => Boolean(part));

  return {
    reviewStatus: "ready",
    reviewMessage: null,
    sourceUrl: url.toString(),
    name: name ?? "",
    retailer: retailerName(url.hostname),
    brand,
    price,
    currency,
    category: normalizeCategory(categorySource),
    ...classifyProduct({ name: name ?? "", category: normalizeCategory(categorySource) }),
    widthIn: dimensionsVary ? null : (dimensionsByField.widthIn[0] ?? null),
    depthIn: dimensionsVary ? null : (dimensionsByField.depthIn[0] ?? null),
    heightIn: dimensionsVary ? null : (dimensionsByField.heightIn[0] ?? null),
    diameterIn: dimensionsVary ? null : (dimensionsByField.diameterIn[0] ?? null),
    dimensionsNote,
    availableVariants,
    imageUrls,
    description,
    notes: notesParts.length ? notesParts.join("\n") : null,
  };
}

export function parseCatalogImportHtml(
  pageUrl: string | URL,
  html: string,
  options: { allowIncomplete?: boolean; originalUrl?: string } = {},
): CatalogImportDraft {
  const url = typeof pageUrl === "string" ? new URL(pageUrl) : pageUrl;
  const originalUrl = options.originalUrl ?? (typeof pageUrl === "string" ? pageUrl : pageUrl.toString());
  const metadata = importMetadata(originalUrl, url, html);
  const base = parseCatalogImportHtmlBase(url, html, options);
  const products = structuredProducts(parseJsonLd(html));
  const product = productObject(parseJsonLd(html));
  const category = firstString(product?.category);
  metadata.productType = category;
  const requested = Object.keys(metadata.selectedOptions).length > 0;
  if (!requested) {
    metadata.material = typeof product?.material === "string" ? product.material : null;
    metadata.color = typeof product?.color === "string" ? product.color : null;
    metadata.currency = base.currency;
    metadata.availability = matchingAvailability(product ?? null, null, {});
    return { ...base, sourceUrl: originalUrl, importMetadata: metadata };
  }

  if (isCastlery(url)) {
    const variant = selectCastleryVariant(html, metadata);
    if (variant) {
      const selected = castleryVariantMetadata(variant, html, metadata);
      const dimensions = variantDimensions(variant);
      const price = numberValue(variant.price);
      const matchingProduct = products.find((p) => p.sku === selected.sku) ?? null;
      const offer = matchingProduct?.offers as Record<string, unknown> | undefined;
      selected.currency = firstString(offer?.priceCurrency);
      selected.availability = matchingAvailability(matchingProduct, selected.sku ?? null, selected.selectedOptions);
      selected.dimensionDetails = dimensions.details;
      selected.dimensionSource = [dimensions.widthIn, dimensions.depthIn, dimensions.heightIn].some((v) => v !== null)
        ? "retailer-selected-variant" : null;
      if (/\bstorage\s+beds?\b/i.test(category ?? "") && /\b(?:linen|weave|fabric|velvet)\b/i.test(selected.material ?? "")) {
        selected.productType = "upholstered storage bed";
      }
      const imageUrls = [...new Set(variantImages(variant).map((value) => absoluteUrl(value, url)).filter((v): v is string => v !== null))].slice(0, MAX_IMAGES);
      const { details, ...measurements } = dimensions;
      return { ...base, sourceUrl: originalUrl, price, currency: selected.currency ?? null,
        ...measurements, dimensionsNote: details, imageUrls, importMetadata: selected,
        notes: [base.description, `Selected variant: ${Object.entries(selected.selectedOptions).map(([k, v]) => `${k}=${v}`).join("; ")}`,
          selected.material ? `Material: ${selected.material}` : null, selected.color ? `Color: ${selected.color}` : null,
          selected.availability ? `Availability: ${selected.availability}` : null, details ? `Retailer dimensions: ${details}` : null].filter(Boolean).join("\n") };
    }
  } else {
    const selected = selectedStructuredProduct(products, metadata);
    if (selected) {
      // Parse only the matched variant; page-level meta tags and sibling
      // dimensions must not fill holes in this record.
      const isolatedHtml = `<script type="application/ld+json">${JSON.stringify({
        ...selected, name: selected.name ?? base.name, brand: selected.brand ?? product?.brand,
        category: selected.category ?? category,
      }).replace(/<\/script/gi, "<\\/script")}</script>`;
      const exact = parseCatalogImportHtmlBase(url, isolatedHtml, { allowIncomplete: true });
      metadata.variantStatus = "verified";
      metadata.sku = firstString(selected.sku);
      metadata.size = firstString(selected.size) ?? metadata.selectedOptions.size ?? null;
      metadata.configurationVariant = metadata.selectedOptions.configuration ?? metadata.selectedOptions.config ?? null;
      metadata.material = typeof selected.material === "string" ? selected.material : null;
      metadata.color = typeof selected.color === "string" ? selected.color : null;
      metadata.currency = exact.currency;
      metadata.availability = matchingAvailability(selected, metadata.sku ?? null, metadata.selectedOptions);
      const dimensions = { widthIn: positiveDimension(selected.width), depthIn: positiveDimension(selected.depth),
        heightIn: positiveDimension(selected.height), diameterIn: positiveDimension(selected.diameter) };
      metadata.dimensionSource = Object.values(dimensions).some((v) => v !== null) ? "retailer-selected-variant" : null;
      const selectedOffer = selected.offers && typeof selected.offers === "object" && !Array.isArray(selected.offers)
        ? selected.offers as Record<string, unknown> : null;
      return { ...base, ...exact, ...dimensions,
        price: selectedOffer?.["@type"] === "AggregateOffer" ? null : numberValue(selectedOffer?.price), sourceUrl: originalUrl,
        availableVariants: base.availableVariants, dimensionsNote: null, importMetadata: metadata };
    }
  }
  return { ...base, sourceUrl: originalUrl, reviewStatus: "needs_review",
    reviewMessage: "The URL specifies a variant, but the retailer did not expose a verifiable match. Default-variant price, images, dimensions, material and availability were withheld. Confirm the exact configuration before saving.",
    price: null, currency: null, imageUrls: [], widthIn: null, depthIn: null, heightIn: null,
    diameterIn: null, dimensionsNote: "Selected variant not verified", importMetadata: metadata,
    notes: base.description };
}

export function createBlockedCatalogImportDraft(
  pageUrl: string | URL,
  html = "",
  originalUrl?: string,
): CatalogImportDraft {
  return {
    ...parseCatalogImportHtml(pageUrl, html, { allowIncomplete: true, originalUrl }),
    reviewStatus: "needs_review",
    reviewMessage: "The retailer blocked automatic page access (HTTP 403). Confirm or paste the missing details before saving.",
  };
}

export async function inspectProductUrl(inputUrl: string): Promise<CatalogImportDraft> {
  const { url, html, blocked } = await fetchRetailerPage(inputUrl.trim());
  return blocked ? createBlockedCatalogImportDraft(url, html, inputUrl.trim())
    : parseCatalogImportHtml(url, html, { originalUrl: inputUrl.trim() });
}

/** Customer Finds keep their separate category, unit and privacy contracts. */
function customerFindDimension(value: unknown): number | null {
  const scales: Record<string, number> = { inh: 1, in: 1, inch: 1, inches: 1, cmt: 1 / 2.54,
    cm: 1 / 2.54, mmt: 1 / 25.4, mm: 1 / 25.4, mtr: 39.3700787, m: 39.3700787,
    fot: 12, ft: 12, foot: 12, feet: 12 };
  let raw: unknown, unit: string;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const q = value as Record<string, unknown>;
    raw = q.value;
    unit = String(q.unitCode ?? q.unitText ?? "").toLowerCase().split("/").at(-1) ?? "";
  } else if (typeof value === "string") {
    const match = value.match(/^\s*(\d+(?:\.\d+)?)\s*(inches?|in|cm|mm|m|ft|feet|foot|["”])\s*$/i);
    if (!match) return null;
    raw = Number(match[1]); unit = /["”]/.test(match[2]) ? "in" : match[2].toLowerCase();
  } else return null; // An unlabelled number is not proof of inches.
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
  const inches = n * (scales[unit] ?? NaN);
  return Number.isFinite(inches) && inches > 0 && inches <= 1200 ? Number(inches.toFixed(2)) : null;
}
export function parseCustomerFindImportHtml(pageUrl: URL | string, html: string, blocked = false, originalUrl?: string): CatalogImportDraft & { color: string | null; material: string | null } {
  const url = typeof pageUrl === "string" ? new URL(pageUrl) : pageUrl;
  const draft = blocked ? createBlockedCatalogImportDraft(url, html, originalUrl) : parseCatalogImportHtml(url, html, { originalUrl });
  const product = productObject(parseJsonLd(html));
  const offers = product?.offers && typeof product.offers === "object" && !Array.isArray(product.offers)
    ? product.offers as Record<string, unknown> : null;
  // Aggregate lowPrice is a range, not the price of the customer's chosen SKU.
  const price = numberValue(offers?.price) ?? numberValue(metaValue(html, ["product:price:amount"]));
  const ambiguous = draft.availableVariants.length > 1 || draft.importMetadata?.variantStatus === "unverified";
  const rawCategory = typeof product?.category === "string" ? product.category : metaValue(html, ["product:category"]);
  const category = (rawCategory ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (draft.importMetadata?.variantStatus === "verified") {
    return { ...draft, category: category || draft.category,
      ...classifyProduct({ name: draft.name, category: category || draft.category }),
      color: draft.importMetadata.color ?? null, material: draft.importMetadata.material ?? null };
  }
  return { ...draft, category, ...classifyProduct({ name: draft.name, category }), price: ambiguous ? null : price,
    widthIn: ambiguous ? null : customerFindDimension(product?.width),
    depthIn: ambiguous ? null : customerFindDimension(product?.depth),
    heightIn: ambiguous ? null : customerFindDimension(product?.height),
    diameterIn: ambiguous ? null : customerFindDimension(product?.diameter),
    color: ambiguous ? null : (typeof product?.color === "string" ? product.color : null),
    material: ambiguous ? null : (typeof product?.material === "string" ? product.material : null) };
}
export async function inspectCustomerFindUrl(inputUrl: string) {
  const { url, html, blocked } = await fetchRetailerPage(inputUrl);
  return parseCustomerFindImportHtml(url, html, blocked, inputUrl);
}