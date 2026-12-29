export type CustomerChangeCategoryId = string;

export type CatalogProduct = {
  id: string;
  name: string;
  category: string;
  productSubcategory?: string | null;
  browseSubcategory?: string | null;
  roomTypes?: string[] | null;
  imageVerification?: { eligibleForRedesign?: boolean };
};

const sets: Record<string, { categories: Array<{ id: string; label: string }>; defaults: string[] }> = {
  'living-room': {
    categories: [
      { id: 'sofa-sectional', label: 'Sofa / sectional' }, { id: 'accent-chairs', label: 'Accent chairs' },
      { id: 'coffee-table', label: 'Coffee table' }, { id: 'side-tables', label: 'Side tables' },
      { id: 'console-table', label: 'Console table' }, { id: 'media-console', label: 'TV / media console' },
      { id: 'bench-seating', label: 'Ottomans / benches' }, { id: 'rug', label: 'Rug' },
      { id: 'storage-bookcase', label: 'Storage / bookcase' }, { id: 'other-furniture', label: 'Other furniture' },
      { id: 'lighting', label: 'Lighting' }, { id: 'wall-art', label: 'Wall art' },
      { id: 'window-treatments', label: 'Curtains / window treatments' }, { id: 'decor-plants', label: 'Decor / plants / mirrors' },
    ],
    defaults: ['sofa-sectional', 'accent-chairs', 'coffee-table', 'side-tables', 'rug', 'lighting', 'decor-plants'],
  },
  bedroom: {
    categories: [
      { id: 'bed', label: 'Bed' }, { id: 'nightstands', label: 'Nightstands' }, { id: 'dresser', label: 'Dresser' },
      { id: 'rug', label: 'Rug' }, { id: 'bench-seating', label: 'Bench / seating' },
      { id: 'storage-bookcase', label: 'Storage / wardrobe' }, { id: 'other-furniture', label: 'Other furniture' },
      { id: 'lighting', label: 'Lighting' }, { id: 'wall-art', label: 'Wall art' },
      { id: 'window-treatments', label: 'Curtains / window treatments' }, { id: 'decor-plants', label: 'Decor / plants / mirrors' },
    ],
    defaults: ['bed', 'nightstands', 'rug', 'lighting', 'decor-plants'],
  },
  'dining-room': {
    categories: [
      { id: 'dining-table', label: 'Dining table' }, { id: 'dining-chairs', label: 'Dining chairs' },
      { id: 'rug', label: 'Rug' }, { id: 'console-table', label: 'Console table' },
      { id: 'lighting', label: 'Lighting' }, { id: 'wall-art', label: 'Wall art' },
      { id: 'window-treatments', label: 'Curtains / window treatments' }, { id: 'decor-plants', label: 'Decor / plants / mirrors' },
    ],
    defaults: ['dining-table', 'dining-chairs', 'rug', 'lighting', 'decor-plants'],
  },
  'home-office': {
    categories: [
      { id: 'desk', label: 'Desk' }, { id: 'office-chair', label: 'Office chair' },
      { id: 'storage-bookcase', label: 'Storage / bookcase' }, { id: 'rug', label: 'Rug' },
      { id: 'lighting', label: 'Lighting' }, { id: 'wall-art', label: 'Wall art' },
      { id: 'window-treatments', label: 'Curtains / window treatments' }, { id: 'decor-plants', label: 'Decor / plants / mirrors' },
    ],
    defaults: ['desk', 'office-chair', 'storage-bookcase', 'lighting'],
  },
  entryway: {
    categories: [
      { id: 'console-table', label: 'Console table' }, { id: 'bench-seating', label: 'Bench / seating' },
      { id: 'rug', label: 'Rug / runner' }, { id: 'lighting', label: 'Lighting' },
      { id: 'wall-art', label: 'Wall art' }, { id: 'decor-plants', label: 'Decor / plants / mirrors' },
    ],
    defaults: ['console-table', 'bench-seating', 'rug', 'lighting', 'decor-plants'],
  },
  kitchen: {
    categories: [
      { id: 'dining-table', label: 'Kitchen table' }, { id: 'bar-seating', label: 'Bar / counter seating' },
      { id: 'kitchen-cart', label: 'Freestanding kitchen storage' }, { id: 'lighting', label: 'Lighting' },
      { id: 'decor-plants', label: 'Decor / plants / mirrors' },
    ],
    defaults: ['bar-seating', 'lighting', 'decor-plants'],
  },
  bathroom: {
    categories: [
      { id: 'bath-accessories', label: 'Bath accessories' }, { id: 'bath-mirror', label: 'Mirror' },
      { id: 'rug', label: 'Bath rug' }, { id: 'lighting', label: 'Lighting' },
    ],
    defaults: ['bath-accessories', 'bath-mirror', 'lighting'],
  },
  outdoor: {
    categories: [
      { id: 'outdoor-seating', label: 'Outdoor seating' }, { id: 'outdoor-table', label: 'Outdoor table' },
      { id: 'rug', label: 'Outdoor rug' }, { id: 'lighting', label: 'Outdoor lighting' },
      { id: 'decor-plants', label: 'Planters / decor' },
    ],
    defaults: ['outdoor-seating', 'outdoor-table', 'rug', 'lighting', 'decor-plants'],
  },
};

const roomKey = (value: string) => value.toLowerCase().replace(/[\s_]+/g, '-');

export function customerChangeCategoriesForRoom(roomType: string) {
  return sets[roomKey(roomType)] ?? sets['living-room']!;
}

export function changeCategoriesAfterKeep(roomType: string, keep: readonly string[]): string[] {
  const kept = new Set(keep);
  return customerChangeCategoriesForRoom(roomType).categories.map(category => category.id).filter(id => !kept.has(id));
}

function subcategory(product: CatalogProduct): string {
  return (product.browseSubcategory || product.productSubcategory || product.category || '').toLowerCase();
}

function matches(product: CatalogProduct, category: string): boolean {
  const sub = subcategory(product);
  const text = `${product.name} ${product.category} ${sub}`;
  if (category === 'sofa-sectional') return /sofa|sectional|couch/.test(text);
  if (category === 'accent-chairs') return /chair|recliner/.test(text) && !/office|dining|bar/.test(text);
  if (category === 'coffee-table') return /coffee/.test(text);
  if (category === 'side-tables') return /side-table|end-table|side table/.test(text);
  if (category === 'rug') return /rug|carpet/.test(text);
  if (category === 'lighting') return /lamp|light|chandelier|pendant|sconce/.test(text);
  if (category === 'window-treatments') return /curtain|drape|blind|shade/.test(text);
  if (category === 'console-table') return /console/.test(text) && !/media|tv/.test(text);
  return text.includes(category.replace(/-/g, ' ')) || sub.includes(category);
}

function fitsRoom(product: CatalogProduct, roomType: string): boolean {
  if (product.roomTypes?.length && !product.roomTypes.some(room => roomKey(room) === roomKey(roomType))) return false;
  const text = `${product.name} ${product.category} ${product.productSubcategory ?? ''}`;
  if (roomKey(roomType) === 'living-room' && /\b(foyer|entryway|entry|console)\b/i.test(text)) return false;
  return true;
}

export function selectCustomerCatalogProducts(products: readonly CatalogProduct[], roomType: string, changeCategories: readonly string[], limit = 7): CatalogProduct[] {
  const eligible = products.filter(product => product.imageVerification?.eligibleForRedesign === true);
  const defaults = customerChangeCategoriesForRoom(roomType).defaults.filter(id => changeCategories.includes(id));
  const rest = changeCategories.filter(id => !defaults.includes(id));
  const picked: CatalogProduct[] = [];
  for (const category of [...defaults, ...rest]) {
    if (picked.length >= limit) break;
    const preferred = eligible.find(product => !picked.some(item => item.id === product.id) && matches(product, category) && fitsRoom(product, roomType));
    if (!preferred) continue;
    if (/coffee/.test(`${preferred.name} ${preferred.category}`) && picked.some(item => /coffee/.test(`${item.name} ${item.category}`))) continue;
    picked.push(preferred);
  }
  return picked;
}
