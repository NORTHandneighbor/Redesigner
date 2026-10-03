/** Shared by customer browsing and import previews. Never rewrite renderer categories. */
export const CATALOG_TAXONOMY_VERSION = 1;
export type CategoryId = "furniture" | "rugs" | "lighting" | "storage-built-ins" |
  "window-treatments" | "decor" | "kitchen-bath" | "architectural-remodel";
export type Subcategory = { id: string; label: string; aliases: readonly string[] };
export type Category = { id: CategoryId; label: string; aliases: readonly string[]; subcategories: readonly Subcategory[] };
const sub = (id: string, label: string, ...aliases: string[]): Subcategory => ({ id, label, aliases: [id, ...aliases] });
export const CATALOG_TAXONOMY: readonly Category[] = [
  { id: "furniture", label: "Furniture", aliases: ["furniture", "seating", "table"], subcategories: [
    sub("sofas-sectionals", "Sofas / Sectionals", "sofa", "sectional", "sofas", "sectionals", "couch", "loveseat", "chaise", "sofa-sectional"),
    sub("chairs", "Chairs", "chair", "armchair", "accent-chair", "lounge-chair", "recliner", "office-chair"),
    sub("coffee-tables", "Coffee tables", "coffee-table", "cocktail-table"),
    sub("side-tables", "Side tables", "side-table", "end-table", "occasional-table"),
    sub("consoles", "Consoles", "console", "console-table", "sofa-table"),
    sub("dining-tables", "Dining tables", "dining-table", "dining-room-table"),
    sub("dining-chairs", "Dining chairs", "dining-chair", "dining-room-chair", "bar-stool", "counter-stool"),
    sub("benches", "Benches", "bench", "ottoman", "pouf", "storage-bench"),
    sub("beds", "Beds", "bed", "bed-frame", "headboard", "daybed"),
    sub("nightstands", "Nightstands", "nightstand", "bedside-table", "bedside-cabinet"),
    sub("dressers", "Dressers", "dresser", "chest-of-drawers"),
    sub("desks", "Desks", "desk", "writing-desk"),
    sub("other-furniture", "Other furniture"),
  ] },
  { id: "rugs", label: "Rugs", aliases: ["rugs", "rug", "carpet"], subcategories: [
    sub("area-rugs", "Area rugs", "area-rug", "rug", "carpet"),
    sub("runners", "Runners", "runner", "rug-runner"),
    sub("outdoor-rugs", "Outdoor rugs", "outdoor-rug"),
    sub("other-rugs", "Other rugs"),
  ] },
  { id: "lighting", label: "Lighting", aliases: ["lighting", "light", "lamp", "lamps", "light-fixture"], subcategories: [
    sub("chandeliers", "Chandeliers", "chandelier", "lighting-chandelier"),
    sub("pendants", "Pendants", "pendant", "pendant-light", "lighting-pendant"),
    sub("flush-mounts", "Flush mounts", "flush-mount", "semi-flush-mount", "ceiling-light", "flushmount"),
    sub("sconces", "Sconces", "sconce", "wall-light", "wall-sconce"),
    sub("floor-lamps", "Floor lamps", "floor-lamp", "lighting-floor-lamp", "torchiere"),
    sub("table-lamps", "Table lamps", "table-lamp", "desk-lamp", "lighting-table-lamp"),
    sub("other-lighting", "Other lighting", "lampshade", "light-bulb"),
  ] },
  { id: "storage-built-ins", label: "Storage + Built-ins", aliases: ["storage", "storage-built-ins", "built-in", "built-ins", "cabinet", "cabinets"], subcategories: [
    sub("storage-cabinets", "Storage cabinets", "storage-cabinet", "cabinet", "credenza", "sideboard", "buffet"),
    sub("shelving-bookcases", "Shelving / Bookcases", "shelf", "shelves", "shelving", "bookcase", "bookshelf"),
    sub("media-storage", "Media storage", "media-console", "tv-stand", "entertainment-center"),
    sub("closets-wardrobes", "Closets / Wardrobes", "closet", "wardrobe", "armoire"),
    sub("built-in-cabinetry", "Built-in cabinetry", "built-in-cabinet", "built-in-cabinetry", "built-in"),
    sub("other-storage", "Other storage", "storage-basket"),
  ] },
  { id: "window-treatments", label: "Window Treatments", aliases: ["window-treatment", "window-treatments"], subcategories: [
    sub("curtains-drapes", "Curtains / Drapes", "curtain", "curtains", "drapes", "drapery", "curtain-panel"),
    sub("blinds", "Blinds", "blind", "blinds", "venetian-blind"),
    sub("shades", "Shades", "shade", "roman-shade", "roller-shade", "window-shade"),
    sub("shutters", "Shutters", "shutter", "shutters"),
    sub("window-hardware", "Window hardware", "curtain-rod", "drapery-hardware"),
    sub("other-window-treatments", "Other window treatments"),
  ] },
  { id: "decor", label: "Decor", aliases: ["decor", "accessory", "accessories", "decoration"], subcategories: [
    sub("artwork", "Artwork", "art", "wall-art", "artwork", "painting", "print"),
    sub("mirrors", "Mirrors", "mirror"),
    sub("pillows-throws", "Pillows / Throws", "pillow", "cushion", "throw", "blanket"),
    sub("vases-objects", "Vases / Decorative objects", "vase", "decorative-object", "sculpture", "candle", "tray"),
    sub("plants-planters", "Plants / Planters", "plant", "planter", "pot"),
    sub("other-decor", "Other decor"),
  ] },
  { id: "kitchen-bath", label: "Kitchen + Bath", aliases: ["kitchen", "bath", "bathroom", "kitchen-bath"], subcategories: [
    sub("sinks-faucets", "Sinks / Faucets", "sink", "faucet", "tap"),
    sub("vanities", "Vanities", "vanity", "bathroom-vanity"),
    sub("bath-fixtures", "Bath fixtures", "bathtub", "tub", "shower", "toilet"),
    sub("appliances", "Appliances", "appliance", "refrigerator", "oven", "dishwasher", "range", "microwave"),
    sub("kitchen-cabinets", "Kitchen cabinets", "kitchen-cabinet", "kitchen-cabinetry", "kitchen-island"),
    sub("countertops", "Countertops", "countertop", "worktop"),
    sub("kitchen-bath-hardware", "Kitchen / Bath hardware", "cabinet-hardware", "cabinet-pull", "towel-bar"),
    sub("other-kitchen-bath", "Other kitchen / bath"),
  ] },
  { id: "architectural-remodel", label: "Architectural / Remodel", aliases: ["architectural", "remodel", "architectural-remodel", "building-material"], subcategories: [
    sub("flooring-tile", "Flooring / Tile", "flooring", "tile", "tiles", "wood-flooring"),
    sub("wall-finishes", "Wall finishes", "wallpaper", "paint", "wall-panel", "wall-paneling", "wainscoting"),
    sub("doors-windows", "Doors / Windows", "door", "window"),
    sub("trim-moulding", "Trim / Moulding", "trim", "moulding", "molding", "baseboard", "crown-moulding"),
    sub("fireplaces", "Fireplaces", "fireplace", "mantel"),
    sub("stairs-railings", "Stairs / Railings", "stairs", "railing", "banister"),
    sub("other-architectural", "Other architectural / remodel"),
  ] },
];

export const normalizeCatalogTerm = (s: string): string => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
type Classifiable = { name: string; category: string; productSubcategory?: string | null; browseCategory?: string | null; browseSubcategory?: string | null };
export function classifyProduct(p: Classifiable): { browseCategory: CategoryId; browseSubcategory: string } {
  const pair = (c: Category, s: Subcategory) => ({ browseCategory: c.id, browseSubcategory: s.id });
  const explicit = CATALOG_TAXONOMY.find(c => c.id === p.browseCategory);
  if (explicit) {
    const leaf = explicit.subcategories.find(s => s.id === p.browseSubcategory);
    if (leaf) return pair(explicit, leaf);
  }
  // A real subtype wins over legacy broad category labels.
  const generic = new Set(["chair", "chairs", "rug", "rugs", "carpet", "lamp", "lamps", "cabinet", "cabinets"]);
  let categoryMatch: { c: Category; s: Subcategory } | undefined;
  for (const [index, value] of [p.productSubcategory, p.category].entries()) {
    if (!value) continue;
    const term = normalizeCatalogTerm(value);
    for (const c of CATALOG_TAXONOMY)
      for (const s of c.subcategories) if (s.aliases.includes(term)) {
        if (index === 1 && generic.has(term)) categoryMatch = { c, s };
        else return pair(c, s);
      }
  }
  const term = normalizeCatalogTerm(p.category), name = normalizeCatalogTerm(p.name);
  const broad = explicit ?? categoryMatch?.c ?? CATALOG_TAXONOMY.find(c => c.id === term || c.aliases.includes(term));
  const candidates = (broad ? [broad] : CATALOG_TAXONOMY).flatMap(c =>
    c.subcategories.flatMap(s => s.aliases.map(a => ({ c, s, a }))));
  const match = candidates.filter(({ a }) => (`-${name}-`).includes(`-${a}-`))
    .sort((a, b) => b.a.length - a.a.length)[0];
  if (match) return pair(match.c, match.s);
  if (categoryMatch) return pair(categoryMatch.c, categoryMatch.s);
  const fallback = broad ?? CATALOG_TAXONOMY.find(c => c.id === "decor")!;
  return pair(fallback, fallback.subcategories[fallback.subcategories.length - 1]);
}

const ROOM_PRIORITY: Record<string, readonly CategoryId[]> = {
  "living-room": ["furniture", "rugs", "lighting", "window-treatments", "storage-built-ins", "decor"],
  bedroom: ["furniture", "window-treatments", "lighting", "rugs", "storage-built-ins", "decor"],
  "dining-room": ["furniture", "lighting", "rugs", "storage-built-ins", "window-treatments", "decor"],
  kitchen: ["kitchen-bath", "storage-built-ins", "lighting", "architectural-remodel", "window-treatments"],
  bathroom: ["kitchen-bath", "lighting", "storage-built-ins", "architectural-remodel", "decor"],
  "home-office": ["furniture", "storage-built-ins", "lighting", "rugs", "window-treatments", "decor"],
  entryway: ["storage-built-ins", "furniture", "lighting", "rugs", "decor"],
  outdoor: ["furniture", "rugs", "lighting", "decor"],
};
const ROOM_SUBCATEGORIES: Record<string, readonly string[]> = {
  "living-room": ["sofas-sectionals", "chairs", "coffee-tables", "side-tables", "consoles", "area-rugs", "floor-lamps"],
  bedroom: ["beds", "nightstands", "dressers", "table-lamps", "curtains-drapes"],
  "dining-room": ["dining-tables", "dining-chairs", "chandeliers", "pendants", "storage-cabinets"],
  "home-office": ["desks", "chairs", "shelving-bookcases", "table-lamps"],
  kitchen: ["kitchen-cabinets", "countertops", "sinks-faucets", "appliances", "pendants"],
  bathroom: ["vanities", "sinks-faucets", "bath-fixtures", "sconces"],
  entryway: ["consoles", "benches", "closets-wardrobes", "mirrors", "runners"],
};
export function categoriesForRoom(roomType: string): readonly Category[] {
  const room = normalizeCatalogTerm(roomType), priority = ROOM_PRIORITY[room] ?? [];
  return [...CATALOG_TAXONOMY].sort((a, b) =>
    (priority.indexOf(a.id) < 0 ? 99 : priority.indexOf(a.id)) -
    (priority.indexOf(b.id) < 0 ? 99 : priority.indexOf(b.id)));
}
export function roomProductRank(p: Classifiable & { roomTypes?: readonly string[] | null }, roomType: string): number {
  const room = normalizeCatalogTerm(roomType), pair = classifyProduct(p);
  const explicit = p.roomTypes?.map(normalizeCatalogTerm).includes(room) ? -1000 : 0;
  const categories = categoriesForRoom(room), subs = ROOM_SUBCATEGORIES[room] ?? [];
  return explicit + (subs.includes(pair.browseSubcategory) ? -100 : 0) + categories.findIndex(c => c.id === pair.browseCategory);
}