import type { BrowseProduct } from '@workspace/catalog-browser';

export const MOCK_LABEL = 'Mocked products and sample prices for layout review. Not catalog availability, live pricing or exact sizing.';
export const DEMO_PHOTO = 'customer/design-preview/hero-room.jpg';
export const CONCEPT_PHOTO = 'customer/design-preview/design-concept.jpg';

export const ROOM_TYPES = [
  ['living-room', 'Living room'], ['bedroom', 'Bedroom'], ['dining-room', 'Dining room'],
  ['home-office', 'Home office'], ['entryway', 'Entryway'],
] as const;
export const HELP = [
  'Better layout', 'New furniture', 'Rug', 'Lighting', 'Storage',
  'Window treatments', 'Decor', 'Color / paint direction',
  'Use what I already have better', 'Built-ins / millwork', 'Pull the whole space together',
] as const;
export const KEEP = ['Keep most of the room', 'Keep a few pieces', 'Start fresh'] as const;
export const STYLES = ['Warm + organic', 'Modern', 'Transitional', 'Traditional', 'Not sure — help me decide'] as const;
export const FEELS = ['Cozy + inviting', 'Light + airy', 'Warm + relaxed', 'Moody + layered', 'Clean + calm'] as const;

export type Intake = {
  photoUrl: string | null; photoName: string; roomType: string;
  width: string; length: string; height: string;
  help: string[]; keep: string; keepNote: string; style: string;
};
export const EMPTY_INTAKE: Intake = {
  photoUrl: null, photoName: '', roomType: 'living-room', width: '', length: '', height: '',
  help: ['Better layout', 'Rug', 'Lighting'], keep: 'Keep a few pieces', keepNote: '', style: 'Warm + organic',
};

const svg = (body: string, bg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="${bg}"/>${body}</svg>`)}`;

export type MockProduct = BrowseProduct & { why: string; slot: string };
const base = { imageVerification: { eligibleForRedesign: true } };

export const SOFA_OPTIONS: MockProduct[] = [
  { ...base, id: 'mock-sofa-a', slot: 'Sofa', name: 'Sample Linen Sofa, oat', category: 'furniture', browseCategory: 'furniture', browseSubcategory: 'sofas-sectionals', price: 1890,
    imageUrl: svg('<rect x="22" y="48" width="116" height="38" rx="8" fill="#b9a98a"/><rect x="30" y="34" width="100" height="26" rx="8" fill="#cdbf9f"/><rect x="30" y="86" width="6" height="10" fill="#4a5030"/><rect x="124" y="86" width="6" height="10" fill="#4a5030"/>', '#efe8d6'),
    why: 'Anchors the room on the longest wall and keeps a clear path to the window.' },
  { ...base, id: 'mock-sofa-b', slot: 'Sofa', name: 'Sample Boucle Sofa, cream', category: 'furniture', browseCategory: 'furniture', browseSubcategory: 'sofas-sectionals', price: 1290,
    imageUrl: svg('<rect x="26" y="50" width="108" height="36" rx="14" fill="#e6dcc6"/><rect x="34" y="36" width="92" height="26" rx="13" fill="#f1e9d6"/><rect x="34" y="86" width="6" height="8" fill="#6b6e4d"/><rect x="120" y="86" width="6" height="8" fill="#6b6e4d"/>', '#e4ddc8'),
    why: 'A softer, lower-priced seat with the same footprint class in this mock.' },
];
export const OTHER_PRODUCTS: MockProduct[] = [
  { ...base, id: 'mock-rug', slot: 'Rug', name: 'Sample Wool Rug, sage border', category: 'rugs', browseCategory: 'rugs', browseSubcategory: 'area-rugs', price: 640,
    imageUrl: svg('<rect x="24" y="30" width="112" height="64" rx="4" fill="#d9d2bf"/><rect x="32" y="38" width="96" height="48" fill="none" stroke="#6b7a3a" stroke-width="3"/>', '#f3eee0'),
    why: 'Grounds the seating group so the front legs sit on it.' },
  { ...base, id: 'mock-lamp', slot: 'Lighting', name: 'Sample Arc Floor Lamp, brass', category: 'lighting', browseCategory: 'lighting', browseSubcategory: 'floor-lamps', price: 320,
    imageUrl: svg('<path d="M50 100 V40 Q50 20 90 24" fill="none" stroke="#8a6d2f" stroke-width="4"/><circle cx="96" cy="28" r="12" fill="#d8b866"/><rect x="40" y="100" width="22" height="5" fill="#8a6d2f"/>', '#efe8d6'),
    why: 'Adds soft evening light beside the sofa without needing another table.' },
  { ...base, id: 'mock-console', slot: 'Storage', name: 'Sample Oak Media Console', category: 'furniture', browseCategory: 'storage-built-ins', browseSubcategory: 'media-consoles', price: 780,
    imageUrl: svg('<rect x="20" y="50" width="120" height="34" rx="3" fill="#a98d63"/><line x1="80" y1="50" x2="80" y2="84" stroke="#7d6642" stroke-width="2"/><rect x="28" y="84" width="6" height="12" fill="#7d6642"/><rect x="126" y="84" width="6" height="12" fill="#7d6642"/>', '#e4ddc8'),
    why: 'Hides everyday clutter and balances the visual weight of the sofa.' },
  { ...base, id: 'mock-curtain', slot: 'Window treatments', name: 'Sample Linen Curtain Pair, sand', category: 'window-treatments', browseCategory: 'window-treatments', browseSubcategory: 'curtains', price: 210,
    imageUrl: svg('<rect x="20" y="20" width="120" height="4" fill="#4a5030"/><rect x="28" y="24" width="34" height="76" fill="#cdbf9f"/><rect x="98" y="24" width="34" height="76" fill="#cdbf9f"/>', '#f3eee0'),
    why: 'Hung high to make the ceiling read taller and soften the window.' },
];
export const MOCK_CATALOG: BrowseProduct[] = [...SOFA_OPTIONS, ...OTHER_PRODUCTS];

export const REASONS = [
  ['Scale', 'Check each selected size against the room before confirming fit.'],
  ['Circulation', 'Keep the main walkway open; actual clearances still need checking.'],
  ['Balance', 'Heavy seating on one wall, storage opposite.'],
  ['Anchoring', 'The rug and sofa define one conversation zone.'],
] as const;
