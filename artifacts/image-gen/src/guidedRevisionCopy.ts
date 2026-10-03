import { classifyProduct } from '@workspace/catalog-browser';
import type { GuidedRevisionChange, GuidedRevisionProduct } from '@workspace/api-client-react';

/** Display-only labels for stored category enums. */
export const CATEGORY_LABEL: Record<GuidedRevisionChange['category'], string> = {
  Furniture: 'Furniture', Rug: 'Rug', Lighting: 'Lighting', 'Storage / cabinetry': 'Storage',
  'Placement / layout': 'Layout', 'Color / finish': 'Color / finish', 'Something else': 'Something else',
};
export const ACTION_LABEL_CUSTOMER: Record<GuidedRevisionChange['action'], string> = {
  smaller: 'Try a smaller size', larger: 'Try a larger size', move: 'Move it', color: 'Try a different color',
  style: 'Try a different style', swap: 'Swap for another product', remove: 'Remove this item', other: 'Another change',
};

type Meta = Pick<GuidedRevisionProduct, 'productId' | 'name' | 'category'> & Partial<GuidedRevisionProduct>;

export function feet(inches: number): string {
  const f = Math.round((inches / 12) * 10) / 10;
  return `${Number.isInteger(f) ? f : f.toFixed(1)}\u2019`;
}
/** Width x depth in feet from real catalog inches; null if either is missing. */
export function sizeInFeet(p?: Pick<GuidedRevisionProduct, 'widthIn' | 'depthIn'>): string | null {
  if (!p || typeof p.widthIn !== 'number' || typeof p.depthIn !== 'number' ||
    !Number.isFinite(p.widthIn) || !Number.isFinite(p.depthIn) || p.widthIn <= 0 || p.depthIn <= 0) return null;
  return `${feet(p.widthIn)} \u00d7 ${feet(p.depthIn)}`;
}
export function friendlyRole(p: Meta): string {
  const c = classifyProduct({ name: p.name, category: p.category });
  const roles: Record<string, string> = {
    'sofas-sectionals': 'Sofa', chairs: 'Chair', 'coffee-tables': 'Coffee table',
    'side-tables': 'Side table', consoles: 'Console', 'dining-tables': 'Dining table',
    'dining-chairs': 'Dining chair', benches: 'Bench', beds: 'Bed', nightstands: 'Nightstand',
    dressers: 'Dresser', desks: 'Desk', 'area-rugs': 'Rug', runners: 'Runner', 'outdoor-rugs': 'Rug',
    chandeliers: 'Chandelier', pendants: 'Pendant', 'flush-mounts': 'Ceiling light',
    sconces: 'Wall light', 'floor-lamps': 'Floor lamp', 'table-lamps': 'Table lamp',
    'storage-cabinets': 'Cabinet', 'shelving-bookcases': 'Shelving', 'media-storage': 'Media cabinet',
    'closets-wardrobes': 'Wardrobe', 'built-in-cabinetry': 'Cabinetry',
    'curtains-drapes': 'Curtains', blinds: 'Blinds', shades: 'Shades', shutters: 'Shutters',
    artwork: 'Artwork', mirrors: 'Mirror', pillows: 'Pillow', throws: 'Throw',
  };
  return roles[c.browseSubcategory] ?? ({
    furniture: 'Furniture item', rugs: 'Rug', lighting: 'Lighting',
    'storage-built-ins': 'Storage', 'window-treatments': 'Window treatment', decor: 'Decor',
  } as Record<string, string>)[c.browseCategory] ?? 'Item';
}

export type ChangeLine = { role: string; label: string; short: string; note: string; raw: string };
type Lookup = (id: string) => Meta | undefined;

export function formatChange(c: Pick<GuidedRevisionChange, 'action' | 'productId' | 'replacementProductId' | 'destinationZoneId' | 'text'>, find: Lookup, zoneName?: (id: string) => string | undefined): ChangeLine {
  const base = find(c.productId);
  const rep = c.replacementProductId ? find(c.replacementProductId) : undefined;
  const role = base || rep ? friendlyRole(base ?? rep!) : 'Item';
  const size = sizeInFeet(rep);
  let detail = '';
  let short = '';
  switch (c.action) {
    case 'smaller': detail = 'smaller size'; short = size ?? 'smaller size'; break;
    case 'larger': detail = 'larger size'; short = size ?? 'larger size'; break;
    case 'color': detail = rep?.color?.trim() ? rep.color.trim().toLowerCase() : 'different color'; short = detail; break;
    case 'style': detail = 'different style'; short = detail; break;
    case 'swap': detail = 'new selection'; short = detail; break;
    case 'move': { const z = c.destinationZoneId ? zoneName?.(c.destinationZoneId) : undefined; detail = z ? `move to ${z}` : 'move'; short = detail; break; }
    case 'remove': detail = 'remove'; short = detail; break;
    default: detail = 'another change'; short = detail;
  }
  const label = (c.action === 'smaller' || c.action === 'larger') && size ? `${detail}, ${size}` : detail;
  const note = c.text.trim();
  return { role, label: `${role}: ${label}`, short: `${role}: ${short}`, note, raw: `${base?.name ?? c.productId}: ${c.action}${rep ? ` (${rep.name})` : ''}${note ? `. ${note}` : ''}` };
}

/** Items in the draft that have no requested change. */
export function unchangedRoles(products: Meta[], changedIds: string[]): string[] {
  return products.filter((p) => !changedIds.includes(p.productId)).map(friendlyRole);
}

/** Display translation of existing fit checks; never recomputes. */
export function fitMessages(fitChecks: string[], changed: Meta[]): string[] {
  const fits = (t: string) => {
    // The footprint result is independent of the later circulation disclaimer.
    const footprint = t.split(';', 1)[0];
    return /\b(?:measured (?:footprint|area) fits|fits (?:the )?measured (?:footprint|area))\b/i.test(footprint) &&
      !/\b(not|unverified|cannot|can't|unable|conflict|exceed|too)\b/i.test(footprint);
  };
  return changed.map((p) => {
    const prefix = `${p.name}:`.toLowerCase();
    const matches = fitChecks.map(f => f.trim()).filter(f => f.toLowerCase().startsWith(prefix));
    const hit = matches.length > 0 && matches.every(f => fits(f.slice(prefix.length)));
    return hit ? `${friendlyRole(p)} size fits the measured area` : `${friendlyRole(p)} fit still needs confirmation`;
  });
}
