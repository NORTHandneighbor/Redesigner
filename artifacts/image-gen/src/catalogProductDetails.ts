export type ParsedProductDetails = {
  name?: string;
  shopUrl?: string;
  retailer?: string;
  brand?: string;
  category?: string;
  productSubcategory?: string;
  roomTypes?: string[];
  styles?: string[];
  styleTags?: string[];
  referenceImagePreference?: string;
  widthIn?: string;
  depthIn?: string;
  heightIn?: string;
  diameterIn?: string;
  dimensionsNote?: string;
  price?: string;
  availableVariantsText?: string;
  externalImageUrl?: string;
  externalImageUrls?: string[];
  notes?: string;
  varyingDimensions?: Array<'widthIn' | 'depthIn' | 'heightIn' | 'diameterIn'>;
  reviewFields: string[];
};

type Option = { id: string; label: string };
type ParsedField = keyof Omit<ParsedProductDetails, 'reviewFields' | 'varyingDimensions'>;

const LABELS: Record<string, ParsedField> = {
  'product name': 'name',
  'product link': 'shopUrl',
  retailer: 'retailer',
  'brand / manufacturer': 'brand',
  category: 'category',
  'product subcategory': 'productSubcategory',
  rooms: 'roomTypes',
  'supported styles': 'styles',
  'style tags': 'styleTags',
  'preferred ai reference': 'referenceImagePreference',
  width: 'widthIn',
  depth: 'depthIn',
  height: 'heightIn',
  diameter: 'diameterIn',
  price: 'price',
  'available sizes / variants': 'availableVariantsText',
  'product image url': 'externalImageUrl',
  'additional image urls': 'externalImageUrls',
  notes: 'notes',
};

const MULTILINE = new Set(['availableVariantsText', 'externalImageUrls', 'notes']);
const DIMENSIONS = new Set(['widthIn', 'depthIn', 'heightIn', 'diameterIn']);

function normalized(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function validUrl(value: string): boolean {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function parseMeasurement(value: string): { value?: string; varies?: boolean; uncertain?: boolean } {
  const text = value.trim();
  if (/^varies\s+by\s+(?:size|configuration)$/i.test(text)) return { varies: true };
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(?:"|”|in|inch|inches)?$/i);
  return match ? { value: match[1] } : { uncertain: true };
}

export function parseProductDetails(
  text: string,
  categories: readonly Option[],
  rooms: readonly Option[],
  styles: readonly Option[] = [],
): ParsedProductDetails {
  const raw: Partial<Record<ParsedField, string[]>> = {};
  let current: ParsedField | null = null;

  for (const line of text.split(/\r?\n/)) {
    const labelMatch = line.match(/^([^:]+):\s*(.*)$/);
    if (labelMatch) {
      const key = LABELS[normalized(labelMatch[1])];
      current = key ?? null;
      if (key) raw[key] = [labelMatch[2].trim()];
      continue;
    }
    if (current && MULTILINE.has(current) && line.trim()) raw[current] = [...(raw[current] ?? []), line.trim()];
  }

  const parsed: ParsedProductDetails = { reviewFields: [] };
  const review = (field: string) => {
    if (!parsed.reviewFields.includes(field)) parsed.reviewFields.push(field);
  };
  const first = (key: keyof typeof raw) => raw[key]?.join('\n').trim() ?? '';

  for (const [key, label] of [
    ['name', 'Product Name'],
    ['retailer', 'Retailer'],
    ['brand', 'Brand / Manufacturer'],
    ['productSubcategory', 'Product Subcategory'],
    ['referenceImagePreference', 'Preferred AI Reference'],
    ['notes', 'Notes'],
    ['availableVariantsText', 'Available Sizes / Variants'],
  ] as const) {
    const value = first(key);
    if (value) parsed[key] = value;
    else if (raw[key]) review(label);
  }

  for (const [key, label] of [['shopUrl', 'Product Link'], ['externalImageUrl', 'Product Image URL']] as const) {
    const value = first(key);
    if (!value) continue;
    if (validUrl(value)) parsed[key] = value;
    else review(label);
  }

  const additionalUrls = (raw.externalImageUrls ?? [])
    .flatMap((line) => line.split(/[\s,]+/))
    .map((url) => url.trim())
    .filter(Boolean);
  if (additionalUrls.length) {
    parsed.externalImageUrls = additionalUrls.filter(validUrl).slice(0, 6);
    if (parsed.externalImageUrls.length !== additionalUrls.length) review('Additional Image URLs');
  }

  const category = first('category');
  if (category) {
    const match = categories.find((option) =>
      normalized(option.id) === normalized(category) || normalized(option.label) === normalized(category));
    if (match) parsed.category = match.id;
    else review('Category');
  }

  const roomValues = first('roomTypes').split(',').map((room) => room.trim()).filter(Boolean);
  if (roomValues.length) {
    parsed.roomTypes = roomValues.flatMap((room) => {
      const match = rooms.find((option) =>
        normalized(option.id) === normalized(room) || normalized(option.label) === normalized(room));
      if (!match) {
        review(`Rooms (${room})`);
        return [];
      }
      return [match.id];
    });
  }

  const styleValues = first('styles').split(',').map((value) => value.trim()).filter(Boolean);
  if (styleValues.length) {
    parsed.styles = styleValues.flatMap((style) => {
      const match = styles.find((option) =>
        normalized(option.id) === normalized(style) || normalized(option.label) === normalized(style));
      if (!match) {
        review(`Supported Styles (${style})`);
        return [];
      }
      return [match.id];
    });
  }
  const styleTags = first('styleTags').split(',').map((value) => value.trim()).filter(Boolean);
  if (styleTags.length) parsed.styleTags = styleTags;

  const varyingDimensions: NonNullable<ParsedProductDetails['varyingDimensions']> = [];
  const dimensionNotes: string[] = [];
  for (const [key, label] of [
    ['widthIn', 'Width'],
    ['depthIn', 'Depth'],
    ['heightIn', 'Height'],
    ['diameterIn', 'Diameter'],
  ] as const) {
    const value = first(key);
    if (!value) continue;
    const measurement = parseMeasurement(value);
    if (measurement.value) parsed[key] = measurement.value;
    else if (measurement.varies) {
      varyingDimensions.push(key);
      dimensionNotes.push(`${label}: ${value}`);
    } else review(label);
  }
  if (varyingDimensions.length) {
    parsed.varyingDimensions = varyingDimensions;
    parsed.dimensionsNote = dimensionNotes.join('; ');
  }

  const price = first('price');
  if (price) {
    const match = price.match(/^(?:USD\s*)?\$?\s*(\d[\d,]*(?:\.\d{1,2})?)$/i);
    if (match) parsed.price = match[1].replace(/,/g, '');
    else review('Price');
  }

  return parsed;
}